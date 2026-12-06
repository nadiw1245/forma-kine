import { useCallback, useEffect, useRef, useState } from "react";
import { FormaWorkerClient } from "./engine/client.ts";
import { extractScalarMap, updateParamInCode } from "./engine/parser.ts";
import type {
  BuildAnalysis,
  DesignSpaceResult,
  DetectedJoint,
  JointConfig,
  ProcessProfile,
  RectifyResult,
  SectionQueryResult,
  SweepResult,
  SweepSample,
  ToleranceStudyResult,
  TxSnapshot,
} from "./engine/types.ts";
import { MECHANISM_PRESETS, getPresetById } from "./presets/mechanisms.ts";
import { TopBar, type ExportFormat, type StageViewMode } from "./components/TopBar.tsx";
import { LeftPane } from "./components/LeftPane.tsx";
import { Viewport3D } from "./components/Viewport3D.tsx";
import { MotionScrubber } from "./components/MotionScrubber.tsx";
import { QuadPngView } from "./components/QuadPngView.tsx";
import { BlueprintSvgView } from "./components/BlueprintSvgView.tsx";
import { ContactGraphView } from "./components/ContactGraphView.tsx";
import { RightInspector } from "./components/RightInspector.tsx";
import { fmtNum } from "./engine/math.ts";

function createSnapshot(
  tag: string,
  code: string,
  joint: JointConfig,
  analysis: BuildAnalysis
): TxSnapshot {
  const parts = analysis.observation ? Object.values(analysis.observation.parts) : [];
  const totalFaces = parts.reduce((s, p) => s + p.faces, 0);
  const totalVolume = parts.reduce((s, p) => s + p.volume, 0);
  return {
    id: `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    tag,
    timestamp: Date.now(),
    code,
    joint,
    partCount: parts.length,
    totalFaces,
    totalVolume,
    unit: analysis.unit,
    minEnvelopeDist: analysis.sweep?.minEnvelopeDist ?? null,
    firstHitAt: analysis.sweep?.firstHitAt ?? null,
    contractsPassed: analysis.contracts.filter((c) => c.passed).length,
    contractsTotal: analysis.contracts.length,
    tokenEstimate: analysis.tokenEstimate,
    watertight: parts.every((p) => p.watertight && p.non_manifold_edges === 0),
    sweep: analysis.sweep,
  };
}

function triggerDownload(bytes: Uint8Array, filename: string, mime: string) {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const blob = new Blob([copy.buffer], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function encodeBase64Url(str: string): string {
  const bytes = new TextEncoder().encode(str);
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function decodeBase64Url(b64: string): string | null {
  try {
    const padded = b64.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((b64.length + 3) % 4);
    const bin = atob(padded);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder().decode(bytes);
  } catch {
    return null;
  }
}

function readInitialFromHash(): { presetId: string; code: string } | null {
  try {
    const raw = window.location.hash.replace(/^#/, "");
    if (!raw) return null;
    const params = new URLSearchParams(raw);
    const p = params.get("p");
    const c = params.get("c");
    const preset = p ? getPresetById(p) : MECHANISM_PRESETS[0];
    if (c) {
      const decoded = decodeBase64Url(c);
      if (decoded && decoded.trim().length > 0) {
        return { presetId: preset.id, code: decoded };
      }
    }
    if (p) return { presetId: preset.id, code: preset.code };
  } catch {
    // ignore malformed hash
  }
  return null;
}

export function App() {
  const hashInit = useRef(readInitialFromHash());
  const initialPreset = hashInit.current
    ? getPresetById(hashInit.current.presetId)
    : MECHANISM_PRESETS[0];
  const initialCode = hashInit.current?.code ?? initialPreset.code;
  const initialScalars = extractScalarMap(initialCode);

  const clientRef = useRef<FormaWorkerClient | null>(null);
  const evalSeqRef = useRef(0);
  const sliderDebounceRef = useRef<number | null>(null);
  const probeDebounceRef = useRef<number | null>(null);

  const [presetId, setPresetId] = useState(initialPreset.id);
  const [code, setCode] = useState(initialCode);
  const [draftCode, setDraftCode] = useState(initialCode);
  const [joint, setJoint] = useState<JointConfig>(() =>
    initialPreset.defaultJoint(initialScalars)
  );
  const [stageView, setStageView] = useState<StageViewMode>("3d");
  const [analysis, setAnalysis] = useState<BuildAnalysis | null>(null);
  const [loadingInit, setLoadingInit] = useState(true);
  const [busy, setBusy] = useState(false);
  const [rectifying, setRectifying] = useState(false);
  const [scrubValue, setScrubValue] = useState(initialPreset.initialScrub);
  const [liveSample, setLiveSample] = useState<SweepSample | null>(null);
  const [playing, setPlaying] = useState(false);
  const [rectifyParam, setRectifyParam] = useState(initialPreset.rectifyTarget.param);
  const [lastRectify, setLastRectify] = useState<RectifyResult | null>(null);
  const [compareSweep, setCompareSweep] = useState<SweepResult | null>(null);
  const [beforeGlbBytes, setBeforeGlbBytes] = useState<Uint8Array | null>(null);
  const [showBeforeGhost, setShowBeforeGhost] = useState(false);

  const [designSpace, setDesignSpace] = useState<DesignSpaceResult | null>(null);
  const [mappingSpace, setMappingSpace] = useState(false);
  const [spaceProgress, setSpaceProgress] = useState<{ done: number; total: number } | null>(null);

  const [toleranceStudy, setToleranceStudy] = useState<ToleranceStudyResult | null>(null);
  const [runningTolerance, setRunningTolerance] = useState(false);
  const [toleranceProgress, setToleranceProgress] = useState<{ done: number; total: number } | null>(null);

  const [snapshots, setSnapshots] = useState<TxSnapshot[]>([]);
  const [sectionRows, setSectionRows] = useState<SectionQueryResult[]>([]);
  const [toast, setToast] = useState<string | null>(null);

  const preset = getPresetById(presetId);

  const showToast = useCallback((message: string) => {
    setToast(message);
    window.setTimeout(() => {
      setToast((prev) => (prev === message ? null : prev));
    }, 3200);
  }, []);

  const runAnalyze = useCallback(
    async (
      nextCode: string,
      nextJoint: JointConfig,
      opts: { snapshotTag?: string; replaceSnapshots?: boolean; quiet?: boolean } = {}
    ) => {
      const client = clientRef.current;
      if (!client) return;
      const seq = ++evalSeqRef.current;
      if (!opts.quiet) setBusy(true);
      try {
        const res = await client.analyze(nextCode, nextJoint);
        if (seq !== evalSeqRef.current) return;
        setAnalysis(res);
        setLiveSample(null);
        if (res.ok && opts.snapshotTag) {
          const snap = createSnapshot(opts.snapshotTag, nextCode, nextJoint, res);
          setSnapshots((prev) => (opts.replaceSnapshots ? [snap] : [snap, ...prev].slice(0, 16)));
        }
      } catch (err) {
        if (seq !== evalSeqRef.current) return;
        showToast(err instanceof Error ? err.message : "Evaluation failed");
      } finally {
        if (seq === evalSeqRef.current) {
          setBusy(false);
          setLoadingInit(false);
        }
      }
    },
    [showToast]
  );

  // Boot dedicated Web Worker with real forma.wasm
  useEffect(() => {
    const client = new FormaWorkerClient();
    clientRef.current = client;

    client
      .init()
      .then(() =>
        runAnalyze(initialCode, initialPreset.defaultJoint(initialScalars), {
          snapshotTag: "Initial preset",
          replaceSnapshots: true,
        })
      )
      .catch((err) => {
        console.error(err);
        setLoadingInit(false);
        showToast("Failed to load forma.wasm kernel.");
      });

    return () => {
      client.terminate();
      clientRef.current = null;
    };
  }, []);

  // Smooth ping-pong oscillation when playing
  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    let last = performance.now();
    let dir = 1;
    const lo = Math.min(joint.min, joint.max);
    const hi = Math.max(joint.min, joint.max);
    const speed = Math.max(5, (hi - lo) / 3.4);

    const tick = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      setScrubValue((prev) => {
        let next = prev + dir * speed * dt;
        if (next >= hi) {
          next = hi;
          dir = -1;
        } else if (next <= lo) {
          next = lo;
          dir = 1;
        }
        return next;
      });
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, joint.min, joint.max]);

  // Exact single-pose probe on scrub pause
  useEffect(() => {
    if (playing || busy || rectifying || mappingSpace || runningTolerance || !analysis?.ok) return;
    if (probeDebounceRef.current) window.clearTimeout(probeDebounceRef.current);
    probeDebounceRef.current = window.setTimeout(() => {
      const client = clientRef.current;
      if (!client) return;
      client
        .probePose(joint, scrubValue)
        .then((sample) => {
          if (sample) setLiveSample(sample);
        })
        .catch(() => {});
    }, 60);
    return () => {
      if (probeDebounceRef.current) window.clearTimeout(probeDebounceRef.current);
    };
  }, [scrubValue, playing, busy, rectifying, mappingSpace, runningTolerance, analysis?.revision, joint]);

  const handleSelectPreset = (id: string) => {
    const next = getPresetById(id);
    const scalars = extractScalarMap(next.code);
    const nextJoint = next.defaultJoint(scalars);
    setPlaying(false);
    setPresetId(next.id);
    setCode(next.code);
    setDraftCode(next.code);
    setJoint(nextJoint);
    setScrubValue(next.initialScrub);
    setRectifyParam(next.rectifyTarget.param);
    setLastRectify(null);
    setCompareSweep(null);
    setBeforeGlbBytes(null);
    setShowBeforeGhost(false);
    setDesignSpace(null);
    setToleranceStudy(null);
    setSectionRows([]);
    if (window.location.hash) {
      window.history.replaceState(null, "", window.location.pathname);
    }
    runAnalyze(next.code, nextJoint, {
      snapshotTag: "Initial preset",
      replaceSnapshots: true,
    });
  };

  const handleResetPreset = () => {
    handleSelectPreset(preset.id);
    showToast(`Reset ${preset.shortName} to default dimensions`);
  };

  const handleParamInput = (name: string, value: number) => {
    const nextCode = updateParamInCode(code, name, value);
    const scalars = extractScalarMap(nextCode);
    const syncedJoint: JointConfig = {
      ...preset.defaultJoint(scalars),
      min: joint.min,
      max: joint.max,
      tol: joint.tol,
      minClearance: joint.minClearance,
      movingPart: joint.movingPart,
      targetPart: joint.targetPart,
    };
    setCode(nextCode);
    setDraftCode(nextCode);
    setJoint(syncedJoint);
    setLastRectify(null);
    setDesignSpace((prev) =>
      prev
        ? {
            ...prev,
            currentX: prev.paramX === name ? value : prev.currentX,
            currentY: prev.paramY === name ? value : prev.currentY,
          }
        : null
    );

    if (sliderDebounceRef.current) window.clearTimeout(sliderDebounceRef.current);
    sliderDebounceRef.current = window.setTimeout(() => {
      runAnalyze(nextCode, syncedJoint, { quiet: true });
    }, 100);
  };

  const handleRunCode = (nextCode: string) => {
    const scalars = extractScalarMap(nextCode);
    const syncedJoint: JointConfig = {
      ...preset.defaultJoint(scalars),
      min: joint.min,
      max: joint.max,
      tol: joint.tol,
      minClearance: joint.minClearance,
      movingPart: joint.movingPart,
      targetPart: joint.targetPart,
    };
    setCode(nextCode);
    setDraftCode(nextCode);
    setJoint(syncedJoint);
    setLastRectify(null);
    runAnalyze(nextCode, syncedJoint, { snapshotTag: "Manual eval" });
  };

  const handleImportFile = async (file: File) => {
    const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
    if (ext === "forma" || ext === "txt") {
      const text = await file.text();
      handleRunCode(text);
      showToast(`Loaded ${file.name}`);
      return;
    }
    if (ext === "stl" || ext === "obj" || ext === "glb") {
      const client = clientRef.current;
      if (!client) return;
      const bytes = new Uint8Array(await file.arrayBuffer());
      await client.insertAsset(file.name, bytes);
      const safeVar = file.name
        .replace(/\.[^.]+$/, "")
        .replace(/[^a-zA-Z0-9_]/g, "_")
        .replace(/^(\d)/, "mesh_$1")
        .toLowerCase();
      const nextCode = `${code.trimEnd()}\n${safeVar} = load("${file.name}")\n`;
      handleRunCode(nextCode);
      showToast(`Imported ${file.name} into forma.wasm as "${safeVar}"`);
      return;
    }
    showToast(`Unsupported file ".${ext}". Drop .forma, .stl, .obj, or .glb.`);
  };

  const handleUpdateJoint = async (nextJoint: JointConfig) => {
    setJoint(nextJoint);
    const client = clientRef.current;
    if (!client || !analysis?.ok) return;
    try {
      const res = await client.resweep(code, nextJoint);
      setAnalysis((prev) =>
        prev
          ? {
              ...prev,
              sweep: res.sweep,
              contracts: res.contracts,
              allContractsPass: res.allContractsPass,
            }
          : prev
      );
      setLiveSample(null);
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Re-sweep failed");
    }
  };

  const handleApplyDetectedJoint = (dj: DetectedJoint) => {
    const partNames = analysis?.observation ? Object.keys(analysis.observation.parts) : [];
    const movingPart = dj.roleA === "bore" ? dj.partA : dj.partB;
    const other =
      partNames.find((n) => n !== movingPart && n !== dj.partA && n !== dj.partB) ??
      (movingPart === dj.partA ? dj.partB : dj.partA);
    const nextJoint: JointConfig = {
      id: `auto_${dj.id}`,
      label: `Auto ${movingPart} swing`,
      kind: "revolute",
      movingPart,
      targetPart: other,
      origin: dj.origin,
      axis: dj.axis,
      min: 0,
      max: 90,
      tol: 2,
      minClearance: 0.5,
      steps: 22,
    };
    setScrubValue(0);
    handleUpdateJoint(nextJoint);
    showToast(`Applied coaxial axis from ${dj.partA} / ${dj.partB}`);
  };

  const handleAutoRectify = async (extraMargin = 0) => {
    const client = clientRef.current;
    if (!client || !analysis?.ok) return;
    const spec = analysis.params.find((p) => p.name === rectifyParam);
    const target =
      rectifyParam === preset.rectifyTarget.param
        ? preset.rectifyTarget
        : {
            param: rectifyParam,
            min: spec?.min ?? 0,
            max: spec?.max ?? 100,
            step: spec?.step ?? 0.5,
            direction: spec?.direction ?? ("both" as const),
            description: `Optimize ${rectifyParam} for envelope clearance.`,
          };

    setPlaying(false);
    setRectifying(true);
    try {
      const preSnap = createSnapshot(
        `Before rectify (${rectifyParam}=${fmtNum(spec?.value ?? 0, 2)})`,
        code,
        joint,
        analysis
      );
      const res = await client.autoRectify(code, joint, target, preset.id, extraMargin);
      setLastRectify(res);
      if (res.beforeSweep) setCompareSweep(res.beforeSweep);
      if (res.beforeGlbBytes) {
        setBeforeGlbBytes(res.beforeGlbBytes);
        setShowBeforeGhost(true);
      }
      if (res.analysis && res.analysis.ok) {
        const nextScalars = extractScalarMap(res.updatedCode);
        const nextJoint: JointConfig = {
          ...preset.defaultJoint(nextScalars),
          min: joint.min,
          max: joint.max,
          tol: joint.tol,
          minClearance: joint.minClearance,
          movingPart: joint.movingPart,
          targetPart: joint.targetPart,
        };
        setCode(res.updatedCode);
        setDraftCode(res.updatedCode);
        setJoint(nextJoint);
        setAnalysis(res.analysis);
        setLiveSample(null);
        setDesignSpace((prev) =>
          prev
            ? {
                ...prev,
                currentX: prev.paramX === res.param ? res.afterValue : prev.currentX,
                currentY: prev.paramY === res.param ? res.afterValue : prev.currentY,
              }
            : null
        );
        if (res.success && res.afterValue !== res.beforeValue) {
          const marginLabel = extraMargin > 0 ? ` +${fmtNum(extraMargin, 2)}` : "";
          const postSnap = createSnapshot(
            `Rectified${marginLabel} (${res.param}=${fmtNum(res.afterValue, 2)})`,
            res.updatedCode,
            nextJoint,
            res.analysis
          );
          setSnapshots((prev) => [postSnap, preSnap, ...prev].slice(0, 16));
          showToast(
            `Rectified ${res.param}: ${fmtNum(res.beforeValue, 2)} -> ${fmtNum(res.afterValue, 2)}`
          );
        } else {
          showToast(res.message);
        }
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Auto-rectify failed");
    } finally {
      setRectifying(false);
    }
  };

  const handleRunDesignSpace = async (paramX: string, paramY: string, gridSize: number) => {
    const client = clientRef.current;
    if (!client || !analysis?.ok) return;
    setPlaying(false);
    setMappingSpace(true);
    setSpaceProgress({ done: 0, total: gridSize * gridSize });
    try {
      const res = await client.runDesignSpaceMap(code, joint, paramX, paramY, {
        gridSize,
        presetId: preset.id,
        onProgress: (done, total) => setSpaceProgress({ done, total }),
      });
      setDesignSpace(res);
      showToast(
        `Mapped ${res.totalCount} designs in ${fmtNum(res.elapsedMs / 1000, 1)} s (${res.feasibleCount} feasible)`
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Design space map failed");
    } finally {
      setMappingSpace(false);
      setSpaceProgress(null);
    }
  };

  const handleSelectSpaceCell = (
    paramX: string,
    xVal: number,
    paramY: string,
    yVal: number
  ) => {
    let nextCode = updateParamInCode(code, paramX, xVal);
    nextCode = updateParamInCode(nextCode, paramY, yVal);
    const scalars = extractScalarMap(nextCode);
    const nextJoint: JointConfig = {
      ...preset.defaultJoint(scalars),
      min: joint.min,
      max: joint.max,
      tol: joint.tol,
      minClearance: joint.minClearance,
      movingPart: joint.movingPart,
      targetPart: joint.targetPart,
    };
    setCode(nextCode);
    setDraftCode(nextCode);
    setJoint(nextJoint);
    setDesignSpace((prev) =>
      prev ? { ...prev, currentX: xVal, currentY: yVal } : null
    );
    runAnalyze(nextCode, nextJoint, {
      snapshotTag: `Map (${paramX}=${fmtNum(xVal, 1)}, ${paramY}=${fmtNum(yVal, 1)})`,
    });
  };

  const handleRunTolerance = async (profile: ProcessProfile, samples: number) => {
    const client = clientRef.current;
    if (!client || !analysis?.ok) return;
    setPlaying(false);
    setRunningTolerance(true);
    setToleranceProgress({ done: 0, total: samples });
    try {
      const res = await client.runToleranceStudy(code, joint, profile, {
        samples,
        presetId: preset.id,
        onProgress: (done, total) => setToleranceProgress({ done, total }),
      });
      setToleranceStudy(res);
      showToast(
        `${profile.shortName}: ${fmtNum(res.yieldPct, 1)}% yield (Cpk ${fmtNum(res.cpk, 2)})`
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Tolerance study failed");
    } finally {
      setRunningTolerance(false);
      setToleranceProgress(null);
    }
  };

  const handleApplyWorstCase = (deltas: Record<string, number>) => {
    const scalars = extractScalarMap(code);
    let nextCode = code;
    for (const [k, d] of Object.entries(deltas)) {
      if (k in scalars) {
        nextCode = updateParamInCode(nextCode, k, Number((scalars[k] + d).toFixed(3)));
      }
    }
    const nextScalars = extractScalarMap(nextCode);
    const nextJoint: JointConfig = {
      ...preset.defaultJoint(nextScalars),
      min: joint.min,
      max: joint.max,
      tol: joint.tol,
      minClearance: joint.minClearance,
      movingPart: joint.movingPart,
      targetPart: joint.targetPart,
    };
    setCode(nextCode);
    setDraftCode(nextCode);
    setJoint(nextJoint);
    runAnalyze(nextCode, nextJoint, { snapshotTag: "Worst-case sample" });
    showToast("Loaded worst-case tolerance sample in 3D");
  };

  const handleSaveCheckpoint = () => {
    if (!analysis?.ok) return;
    const tag = `Checkpoint #${snapshots.length + 1}`;
    const snap = createSnapshot(tag, code, joint, analysis);
    setSnapshots((prev) => [snap, ...prev].slice(0, 16));
    showToast(`Saved ${tag}`);
  };

  const handleRestoreSnapshot = (snap: TxSnapshot) => {
    setPlaying(false);
    setCode(snap.code);
    setDraftCode(snap.code);
    setJoint(snap.joint);
    setLastRectify(null);
    setShowBeforeGhost(false);
    runAnalyze(snap.code, snap.joint);
    showToast(`Restored "${snap.tag}"`);
  };

  const handleShareLink = () => {
    const isModified = code !== preset.code;
    const hash = isModified
      ? `#p=${encodeURIComponent(preset.id)}&c=${encodeBase64Url(code)}`
      : `#p=${encodeURIComponent(preset.id)}`;
    const url = `${window.location.origin}${window.location.pathname}${hash}`;
    window.history.replaceState(null, "", hash);
    navigator.clipboard?.writeText(url).then(
      () => showToast("Shareable design URL copied to clipboard"),
      () => showToast("URL hash updated in address bar")
    );
  };

  const handleRequestSectionZ = useCallback((z: number | null) => {
    if (z === null) {
      setSectionRows([]);
      return;
    }
    const client = clientRef.current;
    if (!client) return;
    client
      .querySection(z)
      .then((rows) => setSectionRows(rows))
      .catch(() => {});
  }, []);

  const handleExport = async (format: ExportFormat) => {
    const client = clientRef.current;
    if (!client || !analysis?.ok) return;

    try {
      if (format === "forma") {
        const bytes = new TextEncoder().encode(code);
        triggerDownload(bytes, `${preset.id}.forma`, "text/plain;charset=utf-8");
        showToast(`Exported ${preset.id}.forma`);
        return;
      }
      if (format === "receipt") {
        const receipt = await client.buildReceipt(preset.id, preset.name);
        const bytes = new TextEncoder().encode(JSON.stringify(receipt, null, 2));
        triggerDownload(
          bytes,
          `${preset.id}-receipt.json`,
          "application/json;charset=utf-8"
        );
        showToast(
          `Certified receipt saved (SHA-256 ${receipt.glbSha256.slice(0, 10)}...)`
        );
        return;
      }

      const { bytes, elapsedMs } = await client.exportArtifact(format, {
        size: format === "png" ? 768 : undefined,
        view: format === "png" ? "quad" : undefined,
      });
      const mimeMap: Record<string, string> = {
        glb: "model/gltf-binary",
        step: "application/step",
        "3mf": "model/3mf",
        stl: "model/stl",
        obj: "text/plain;charset=utf-8",
        svg: "image/svg+xml;charset=utf-8",
        png: "image/png",
      };
      triggerDownload(bytes, `${preset.id}.${format}`, mimeMap[format] ?? "application/octet-stream");
      showToast(
        `Exported ${preset.id}.${format} (${(bytes.byteLength / 1024).toFixed(1)} KB in ${fmtNum(elapsedMs, 1)} ms)`
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : `Export .${format} failed`);
    }
  };

  const anyBusy = busy || rectifying || mappingSpace || runningTolerance;

  return (
    <div className="studio-shell">
      <TopBar
        presets={MECHANISM_PRESETS}
        activePresetId={presetId}
        onSelectPreset={handleSelectPreset}
        stageView={stageView}
        onChangeStageView={setStageView}
        analysis={analysis}
        busy={anyBusy}
        onExport={handleExport}
        onShareLink={handleShareLink}
      />

      <main className="workspace-grid">
        <LeftPane
          preset={preset}
          code={code}
          draftCode={draftCode}
          onChangeDraftCode={setDraftCode}
          onRunCode={handleRunCode}
          onPickFile={handleImportFile}
          params={analysis?.params ?? []}
          onParamInput={handleParamInput}
          onResetPreset={handleResetPreset}
          analysis={analysis}
          busy={anyBusy}
        />

        <section className="stage-pane" aria-label="Interactive CAD viewport">
          {stageView === "3d" && (
            <>
              <Viewport3D
                analysis={analysis}
                beforeGlbBytes={beforeGlbBytes}
                showBeforeGhost={showBeforeGhost}
                onToggleBeforeGhost={() => setShowBeforeGhost((v) => !v)}
                joint={joint}
                sweep={analysis?.sweep ?? null}
                scrubValue={scrubValue}
                liveSample={liveSample}
                cameraHint={preset.cameraHint.position}
                presetKey={presetId}
                sectionRows={sectionRows}
                onRequestSectionZ={handleRequestSectionZ}
                onDropFile={handleImportFile}
              />
              <MotionScrubber
                joint={joint}
                sweep={analysis?.sweep ?? null}
                value={scrubValue}
                unit={analysis?.unit ?? "mm"}
                playing={playing}
                onTogglePlay={() => setPlaying((p) => !p)}
                onChange={(v) => {
                  setPlaying(false);
                  setScrubValue(v);
                }}
                onResetPose={() => {
                  setPlaying(false);
                  setScrubValue(0);
                }}
              />
            </>
          )}

          {stageView === "png" && (
            <QuadPngView
              client={clientRef.current}
              revision={analysis?.revision ?? 0}
              joint={joint}
              scrubValue={scrubValue}
              presetId={preset.id}
            />
          )}

          {stageView === "svg" && (
            <BlueprintSvgView
              client={clientRef.current}
              revision={analysis?.revision ?? 0}
              joint={joint}
              scrubValue={scrubValue}
              presetId={preset.id}
            />
          )}

          {stageView === "graph" && (
            <ContactGraphView analysis={analysis} joint={joint} />
          )}

          {loadingInit && (
            <div className="loading-overlay" role="status">
              <strong style={{ color: "var(--ink)" }}>Loading pure-Rust forma.wasm kernel</strong>
              <span>Evaluating watertight geometry and running initial BVH clearance sweep...</span>
            </div>
          )}
        </section>

        <RightInspector
          analysis={analysis}
          joint={joint}
          onUpdateJoint={handleUpdateJoint}
          scrubValue={scrubValue}
          onScrub={(v) => {
            setPlaying(false);
            setScrubValue(v);
          }}
          params={analysis?.params ?? []}
          defaultSpaceAxes={preset.defaultSpaceAxes}
          rectifyParam={rectifyParam}
          onChangeRectifyParam={setRectifyParam}
          rectifyDescription={
            rectifyParam === preset.rectifyTarget.param
              ? preset.rectifyTarget.description
              : `Run transactional bisection search on ${rectifyParam} to satisfy envelope clearance with strict manifold checks.`
          }
          onAutoRectify={handleAutoRectify}
          rectifying={rectifying}
          lastRectify={lastRectify}
          compareSweep={compareSweep}
          onClearCompare={() => setCompareSweep(null)}
          hasBeforeGhost={Boolean(beforeGlbBytes)}
          showBeforeGhost={showBeforeGhost}
          onToggleBeforeGhost={() => setShowBeforeGhost((v) => !v)}
          designSpace={designSpace}
          mappingSpace={mappingSpace}
          spaceProgress={spaceProgress}
          onRunDesignSpace={handleRunDesignSpace}
          onSelectSpaceCell={handleSelectSpaceCell}
          toleranceStudy={toleranceStudy}
          runningTolerance={runningTolerance}
          toleranceProgress={toleranceProgress}
          onRunTolerance={handleRunTolerance}
          onApplyWorstCase={handleApplyWorstCase}
          snapshots={snapshots}
          onSaveCheckpoint={handleSaveCheckpoint}
          onRestoreSnapshot={handleRestoreSnapshot}
          onCompareSnapshot={(snap) => setCompareSweep(snap.sweep)}
          onApplyDetectedJoint={handleApplyDetectedJoint}
          busy={busy}
        />
      </main>

      {toast && (
        <div className="toast" role="status" aria-live="polite">
          {toast}
        </div>
      )}
    </div>
  );
}
