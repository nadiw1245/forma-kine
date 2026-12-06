import { useState } from "react";
import {
  BookmarkPlus,
  Check,
  CheckCircle2,
  Copy,
  Ghost,
  Loader2,
  RotateCcw,
  Wand2,
  XCircle,
} from "lucide-react";
import type {
  BuildAnalysis,
  DesignSpaceResult,
  DetectedJoint,
  JointConfig,
  ParamSpec,
  ProcessProfile,
  RectifyResult,
  SweepResult,
  ToleranceStudyResult,
  TxSnapshot,
} from "../engine/types.ts";
import { fmtNum } from "../engine/math.ts";
import { ClearanceChart } from "./ClearanceChart.tsx";
import { DesignSpacePanel } from "./DesignSpacePanel.tsx";
import { TolerancePanel } from "./TolerancePanel.tsx";

export type InspectorTab = "sweep" | "map" | "yield" | "asserts" | "facts";

interface RightInspectorProps {
  analysis: BuildAnalysis | null;
  joint: JointConfig | null;
  onUpdateJoint: (next: JointConfig) => void;
  scrubValue: number;
  onScrub: (value: number) => void;
  params: ParamSpec[];
  defaultSpaceAxes: [string, string];
  rectifyParam: string;
  onChangeRectifyParam: (param: string) => void;
  rectifyDescription: string;
  onAutoRectify: (extraMargin?: number) => void;
  rectifying: boolean;
  lastRectify: RectifyResult | null;
  compareSweep: SweepResult | null;
  onClearCompare: () => void;
  hasBeforeGhost: boolean;
  showBeforeGhost: boolean;
  onToggleBeforeGhost: () => void;
  designSpace: DesignSpaceResult | null;
  mappingSpace: boolean;
  spaceProgress: { done: number; total: number } | null;
  onRunDesignSpace: (paramX: string, paramY: string, gridSize: number) => void;
  onSelectSpaceCell: (paramX: string, xVal: number, paramY: string, yVal: number) => void;
  toleranceStudy: ToleranceStudyResult | null;
  runningTolerance: boolean;
  toleranceProgress: { done: number; total: number } | null;
  onRunTolerance: (profile: ProcessProfile, samples: number) => void;
  onApplyWorstCase: (deltas: Record<string, number>) => void;
  snapshots: TxSnapshot[];
  onSaveCheckpoint: () => void;
  onRestoreSnapshot: (snap: TxSnapshot) => void;
  onCompareSnapshot: (snap: TxSnapshot) => void;
  onApplyDetectedJoint: (dj: DetectedJoint) => void;
  busy: boolean;
}

export function RightInspector({
  analysis,
  joint,
  onUpdateJoint,
  scrubValue,
  onScrub,
  params,
  defaultSpaceAxes,
  rectifyParam,
  onChangeRectifyParam,
  rectifyDescription,
  onAutoRectify,
  rectifying,
  lastRectify,
  compareSweep,
  onClearCompare,
  hasBeforeGhost,
  showBeforeGhost,
  onToggleBeforeGhost,
  designSpace,
  mappingSpace,
  spaceProgress,
  onRunDesignSpace,
  onSelectSpaceCell,
  toleranceStudy,
  runningTolerance,
  toleranceProgress,
  onRunTolerance,
  onApplyWorstCase,
  snapshots,
  onSaveCheckpoint,
  onRestoreSnapshot,
  onCompareSnapshot,
  onApplyDetectedJoint,
  busy,
}: RightInspectorProps) {
  const [tab, setTab] = useState<InspectorTab>("sweep");
  const [factsSub, setFactsSub] = useState<"cad" | "history">("cad");
  const [copiedDiff, setCopiedDiff] = useState(false);

  const sweep = analysis?.sweep ?? null;
  const unit = analysis?.unit ?? "mm";
  const strokeSym = joint?.kind === "revolute" ? "deg" : unit;
  const partNames = analysis?.observation ? Object.keys(analysis.observation.parts) : [];

  const passedCount = analysis?.contracts.filter((c) => c.passed).length ?? 0;
  const totalCount = analysis?.contracts.length ?? 0;

  const copyDiff = () => {
    if (!lastRectify?.unifiedDiff) return;
    navigator.clipboard?.writeText(lastRectify.unifiedDiff).then(() => {
      setCopiedDiff(true);
      window.setTimeout(() => setCopiedDiff(false), 1600);
    });
  };

  return (
    <aside className="pane pane-right" aria-label="Metrology and verification inspector">
      <div className="pane-tabs pane-tabs-five" role="tablist">
        <button
          type="button"
          className="pane-tab"
          role="tab"
          aria-selected={tab === "sweep"}
          onClick={() => setTab("sweep")}
        >
          Sweep
        </button>
        <button
          type="button"
          className="pane-tab"
          role="tab"
          aria-selected={tab === "map"}
          onClick={() => setTab("map")}
        >
          2D map
        </button>
        <button
          type="button"
          className="pane-tab"
          role="tab"
          aria-selected={tab === "yield"}
          onClick={() => setTab("yield")}
        >
          Yield
        </button>
        <button
          type="button"
          className="pane-tab"
          role="tab"
          aria-selected={tab === "asserts"}
          onClick={() => setTab("asserts")}
        >
          Asserts{totalCount > 0 ? ` ${passedCount}/${totalCount}` : ""}
        </button>
        <button
          type="button"
          className="pane-tab"
          role="tab"
          aria-selected={tab === "facts"}
          onClick={() => setTab("facts")}
        >
          Facts
        </button>
      </div>

      <div className="pane-scroll">
        {tab === "sweep" && (
          <>
            {sweep && joint ? (
              <>
                <div className="section-block">
                  <div className="row-between" style={{ marginBottom: 4 }}>
                    <h2 className="section-heading" style={{ margin: 0 }}>
                      {sweep.passEnvelope
                        ? "Motion envelope verified"
                        : sweep.firstHitAt !== null
                          ? `Interference at ${fmtNum(sweep.firstHitAt, 1)} ${strokeSym}`
                          : "Clearance below threshold"}
                    </h2>
                    <span
                      className={`status-cell ${
                        sweep.passEnvelope
                          ? "pass"
                          : sweep.firstHitAt !== null
                            ? "fail"
                            : "warn"
                      }`}
                    >
                      {sweep.passEnvelope ? "PASS" : sweep.firstHitAt !== null ? "CLASH" : "WARN"}
                    </span>
                  </div>
                  <p className="section-sub">
                    Exact BVH distance across [{fmtNum(joint.min - joint.tol, 1)},{" "}
                    {fmtNum(joint.max + joint.tol, 1)}] {strokeSym} including +/-
                    {fmtNum(joint.tol, 1)} {strokeSym} overtravel tolerance.
                  </p>

                  <ClearanceChart
                    sweep={sweep}
                    beforeSweep={compareSweep}
                    currentValue={scrubValue}
                    unit={unit}
                    onScrub={onScrub}
                  />

                  <div className="metric-grid" style={{ marginTop: 6 }}>
                    <div>
                      <div className="metric-cell-label">Envelope minimum</div>
                      <div
                        className="metric-cell-val"
                        style={{
                          color: sweep.passEnvelope
                            ? "var(--clear)"
                            : sweep.minEnvelopeDist <= 1e-4
                              ? "var(--clash)"
                              : "var(--warn)",
                        }}
                      >
                        {fmtNum(sweep.minEnvelopeDist, 3)} {unit}
                      </div>
                    </div>
                    <div>
                      <div className="metric-cell-label">First collision</div>
                      <div className="metric-cell-val">
                        {sweep.firstHitAt !== null
                          ? `${fmtNum(sweep.firstHitAt, 2)} ${strokeSym}`
                          : "None"}
                      </div>
                    </div>
                    <div>
                      <div className="metric-cell-label">Safe max stroke</div>
                      <div className="metric-cell-val">
                        {fmtNum(sweep.safeMaxStroke, 1)} {strokeSym}
                      </div>
                    </div>
                    <div>
                      <div className="metric-cell-label">Sweep latency</div>
                      <div className="metric-cell-val">{fmtNum(sweep.elapsedMs, 0)} ms</div>
                    </div>
                  </div>
                </div>

                {/* Transactional Auto-Rectification */}
                <div className="section-block">
                  <h2 className="section-heading">Transactional auto-rectify</h2>
                  <p className="section-sub">{rectifyDescription}</p>

                  <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                    <select
                      className="select-field"
                      style={{ flex: 1, minWidth: 0 }}
                      value={rectifyParam}
                      onChange={(e) => onChangeRectifyParam(e.target.value)}
                      disabled={busy || rectifying || params.length === 0}
                      aria-label="Parameter to rectify"
                    >
                      {params.map((p) => (
                        <option key={p.name} value={p.name}>
                          {p.name} ({fmtNum(p.value, p.step < 0.1 ? 2 : 1)} {p.unit})
                        </option>
                      ))}
                    </select>

                    <button
                      type="button"
                      className="btn-primary"
                      onClick={() => onAutoRectify(0)}
                      disabled={busy || rectifying || !rectifyParam}
                    >
                      {rectifying ? (
                        <>
                          <Loader2 size={14} style={{ animation: "spin 0.9s linear infinite" }} />
                          Solving...
                        </>
                      ) : (
                        <>
                          <Wand2 size={14} />
                          Auto-rectify
                        </>
                      )}
                    </button>
                  </div>

                  {lastRectify && (
                    <div
                      className={`rectify-callout ${lastRectify.success ? "pass" : "fail"}`}
                      role="status"
                    >
                      <div className="row-between">
                        <strong className="mono">
                          {lastRectify.param}: {fmtNum(lastRectify.beforeValue, 2)} -&gt;{" "}
                          {fmtNum(lastRectify.afterValue, 2)}
                        </strong>
                        <span className="mono" style={{ color: "var(--ink-muted)" }}>
                          {fmtNum(lastRectify.totalMs, 0)} ms
                        </span>
                      </div>
                      <div style={{ color: "var(--ink-secondary)" }}>{lastRectify.message}</div>

                      <div style={{ display: "flex", gap: 14, flexWrap: "wrap" }}>
                        {compareSweep && (
                          <button
                            type="button"
                            className="btn-text-link"
                            style={{ padding: 0 }}
                            onClick={onClearCompare}
                          >
                            Hide ghost curve
                          </button>
                        )}
                        {hasBeforeGhost && (
                          <button
                            type="button"
                            className="btn-text-link"
                            style={{ padding: 0 }}
                            onClick={onToggleBeforeGhost}
                          >
                            <Ghost size={12} />
                            {showBeforeGhost ? "Hide 3D diff ghost" : "Show 3D diff ghost"}
                          </button>
                        )}
                      </div>

                      {lastRectify.unifiedDiff && (
                        <div className="diff-block">
                          <div className="row-between" style={{ padding: "4px 8px", borderBottom: "1px solid var(--border)" }}>
                            <span className="mono" style={{ color: "var(--ink-muted)" }}>Unified diff</span>
                            <button
                              type="button"
                              className="btn-text-link"
                              style={{ padding: 0 }}
                              onClick={copyDiff}
                            >
                              {copiedDiff ? <Check size={12} /> : <Copy size={12} />}
                              {copiedDiff ? "Copied" : "Copy patch"}
                            </button>
                          </div>
                          <div className="diff-lines mono">
                            {lastRectify.unifiedDiff.split("\n").map((line, i) => {
                              const cls = line.startsWith("+") && !line.startsWith("+++")
                                ? "diff-add"
                                : line.startsWith("-") && !line.startsWith("---")
                                  ? "diff-del"
                                  : line.startsWith("@@")
                                    ? "diff-hunk"
                                    : "";
                              return (
                                <div key={i} className={cls}>
                                  {line}
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      )}

                      {lastRectify.iterations.length > 0 && (
                        <details>
                          <summary
                            style={{
                              cursor: "pointer",
                              color: "var(--ink-muted)",
                              fontWeight: 500,
                            }}
                          >
                            Bisection trace ({lastRectify.iterations.length} strict evals)
                          </summary>
                          <table className="trace-table">
                            <thead>
                              <tr>
                                <th>#</th>
                                <th>Value</th>
                                <th>Min ({unit})</th>
                                <th>Result</th>
                              </tr>
                            </thead>
                            <tbody>
                              {lastRectify.iterations.map((it) => (
                                <tr key={it.iter}>
                                  <td className="mono">{it.iter}</td>
                                  <td className="mono">{fmtNum(it.value, 2)}</td>
                                  <td className="mono">{fmtNum(it.minEnvelopeDist, 3)}</td>
                                  <td
                                    className="mono"
                                    style={{
                                      color: it.passed
                                        ? "var(--clear)"
                                        : it.watertight
                                          ? "var(--clash)"
                                          : "var(--warn)",
                                    }}
                                  >
                                    {it.passed ? "pass" : it.watertight ? "fail" : "rollback"}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </details>
                      )}
                    </div>
                  )}
                </div>

                {/* Editable joint parameters */}
                <div className="section-block">
                  <details>
                    <summary
                      style={{
                        cursor: "pointer",
                        fontSize: "var(--text-body)",
                        fontWeight: 600,
                        color: "var(--ink)",
                      }}
                    >
                      Configure sweep envelope
                    </summary>
                    <div
                      style={{
                        display: "grid",
                        gridTemplateColumns: "1fr 1fr",
                        gap: 8,
                        marginTop: 10,
                      }}
                    >
                      <label className="field-label">
                        Moving part
                        <select
                          className="select-field"
                          value={joint.movingPart}
                          onChange={(e) =>
                            onUpdateJoint({ ...joint, movingPart: e.target.value })
                          }
                        >
                          {partNames.map((n) => (
                            <option key={n} value={n}>
                              {n}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label className="field-label">
                        Target obstacle
                        <select
                          className="select-field"
                          value={joint.targetPart}
                          onChange={(e) =>
                            onUpdateJoint({ ...joint, targetPart: e.target.value })
                          }
                        >
                          {partNames
                            .filter((n) => n !== joint.movingPart)
                            .map((n) => (
                              <option key={n} value={n}>
                                {n}
                              </option>
                            ))}
                        </select>
                      </label>
                    </div>
                    <div className="field-grid">
                      <label className="field-label">
                        Min ({strokeSym})
                        <input
                          type="number"
                          className="num-input"
                          value={joint.min}
                          onChange={(e) =>
                            onUpdateJoint({ ...joint, min: Number(e.target.value) || 0 })
                          }
                        />
                      </label>
                      <label className="field-label">
                        Max ({strokeSym})
                        <input
                          type="number"
                          className="num-input"
                          value={joint.max}
                          onChange={(e) =>
                            onUpdateJoint({ ...joint, max: Number(e.target.value) || 0 })
                          }
                        />
                      </label>
                      <label className="field-label">
                        Tol (+/-)
                        <input
                          type="number"
                          className="num-input"
                          min={0}
                          step={0.5}
                          value={joint.tol}
                          onChange={(e) =>
                            onUpdateJoint({
                              ...joint,
                              tol: Math.max(0, Number(e.target.value) || 0),
                            })
                          }
                        />
                      </label>
                    </div>
                    <div style={{ marginTop: 8 }}>
                      <label className="field-label">
                        Required clearance ({unit})
                        <input
                          type="number"
                          className="num-input"
                          min={0}
                          step={0.05}
                          value={joint.minClearance}
                          onChange={(e) =>
                            onUpdateJoint({
                              ...joint,
                              minClearance: Math.max(0, Number(e.target.value) || 0),
                            })
                          }
                        />
                      </label>
                    </div>
                  </details>
                </div>
              </>
            ) : (
              <p className="section-sub">
                Evaluate a multi-part assembly to run a stateless articulation clearance sweep.
              </p>
            )}
          </>
        )}

        {tab === "map" && (
          <DesignSpacePanel
            params={params}
            defaultAxes={defaultSpaceAxes}
            unit={unit}
            result={designSpace}
            running={mappingSpace}
            progress={spaceProgress}
            onRunMap={onRunDesignSpace}
            onSelectCell={onSelectSpaceCell}
            disabled={busy || rectifying || runningTolerance}
          />
        )}

        {tab === "yield" && (
          <TolerancePanel
            unit={unit}
            result={toleranceStudy}
            running={runningTolerance}
            progress={toleranceProgress}
            onRunStudy={onRunTolerance}
            onApplyWorstCase={onApplyWorstCase}
            onRectifyWithMargin={(m) => {
              setTab("sweep");
              onAutoRectify(m);
            }}
            disabled={busy || rectifying || mappingSpace}
          />
        )}

        {tab === "asserts" && (
          <>
            <div className="section-block">
              <div className="row-between">
                <h2 className="section-heading" style={{ margin: 0 }}>
                  Declarative spatial assertions
                </h2>
                {totalCount > 0 && (
                  <span
                    className={`status-cell ${passedCount === totalCount ? "pass" : "fail"}`}
                  >
                    {passedCount}/{totalCount}
                  </span>
                )}
              </div>
              <p className="section-sub" style={{ marginTop: 4, marginBottom: 0 }}>
                Parsed directly from <code className="mono">assert</code> statements inside the active Forma-Pipe script. Mirrors the headless CI gate exit status.
              </p>
            </div>

            {analysis?.contracts.length ? (
              <div className="data-list">
                {analysis.contracts.map((res) => (
                  <div className="data-row" key={res.contract.id}>
                    <div className="row-between" style={{ alignItems: "flex-start" }}>
                      <span
                        className="mono"
                        style={{
                          fontSize: "var(--text-sm)",
                          color: "var(--ink)",
                          wordBreak: "break-word",
                          fontWeight: 500,
                        }}
                      >
                        {res.contract.raw}
                      </span>
                      <span className={`status-cell ${res.passed ? "pass" : "fail"}`}>
                        {res.passed ? (
                          <CheckCircle2 size={12} />
                        ) : (
                          <XCircle size={12} />
                        )}
                        {res.passed ? "PASS" : "FAIL"}
                      </span>
                    </div>
                    <div
                      className="row-between mono"
                      style={{ fontSize: "var(--text-sm)", color: "var(--ink-secondary)" }}
                    >
                      <span>Actual: {res.actualLabel}</span>
                      <span>Delta: {res.deltaLabel}</span>
                    </div>
                    <div style={{ fontSize: "var(--text-sm)", color: "var(--ink-muted)" }}>
                      {res.detail}
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <p className="section-sub">
                No <code className="mono">assert</code> statements declared in this script.
              </p>
            )}
          </>
        )}

        {tab === "facts" && (
          <>
            <div style={{ marginBottom: 14 }}>
              <div className="segmented" style={{ width: "100%" }} role="tablist">
                <button
                  type="button"
                  role="tab"
                  aria-selected={factsSub === "cad"}
                  onClick={() => setFactsSub("cad")}
                  style={{ flex: 1, justifyContent: "center" }}
                >
                  Joints &amp; CAD ({analysis?.detectedJoints.length ?? 0})
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={factsSub === "history"}
                  onClick={() => setFactsSub("history")}
                  style={{ flex: 1, justifyContent: "center" }}
                >
                  TX History ({snapshots.length})
                </button>
              </div>
            </div>

            {factsSub === "cad" ? (
              <>
                <div className="section-block">
                  <h2 className="section-heading">Auto-detected coaxial joints</h2>
                  <p className="section-sub">
                    Extracted deterministically from <code className="mono">forma.wasm</code> cylinder facts without manual rigging metadata.
                  </p>

                  {analysis?.detectedJoints.length ? (
                    <div className="data-list">
                      {analysis.detectedJoints.map((dj) => (
                        <div className="data-row" key={dj.id}>
                          <div className="row-between">
                            <span className="mono" style={{ fontWeight: 600 }}>
                              {dj.partA} / {dj.partB}
                            </span>
                            <span className="mono" style={{ fontSize: "var(--text-sm)", color: "var(--ink-muted)" }}>
                              {Math.round(dj.confidence * 100)}% fit
                            </span>
                          </div>
                          <div className="mono" style={{ fontSize: "var(--text-sm)", color: "var(--ink-secondary)" }}>
                            {dj.kind === "revolute_pin" ? "Pin-in-bore" : "Coaxial bores"} · clr{" "}
                            {fmtNum(dj.radialClearance, 2)} {unit} · axis (
                            {dj.axis.map((v) => fmtNum(v, 0)).join(", ")})
                          </div>
                          <div className="row-between">
                            <span className="mono" style={{ fontSize: "var(--text-sm)", color: "var(--ink-muted)" }}>
                              origin ({dj.origin.map((v) => fmtNum(v, 1)).join(", ")})
                            </span>
                            <button
                              type="button"
                              className="btn-text-link"
                              style={{ padding: 0 }}
                              onClick={() => {
                                onApplyDetectedJoint(dj);
                                setTab("sweep");
                              }}
                            >
                              Use axis
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="section-sub">
                      No coaxial cylindrical bore/boss pairs detected across separate parts (typical for linear prismatic sliders).
                    </p>
                  )}
                </div>

                <div className="section-block">
                  <h2 className="section-heading">Compiled CAD facts</h2>
                  <div className="data-list">
                    {partNames.map((name) => {
                      const f = analysis?.features[name];
                      if (!f) return null;
                      const bores = f.cylinders.filter((c) => c.kind === "bore").length;
                      const bosses = f.cylinders.filter((c) => c.kind === "boss").length;
                      const sym = (["X", "Y", "Z"] as const)
                        .filter((_, idx) => f.symmetry[idx])
                        .join(" ");
                      return (
                        <div className="data-row" key={name}>
                          <div className="row-between">
                            <span className="mono" style={{ fontWeight: 600 }}>
                              {name}
                            </span>
                            <span className="mono" style={{ fontSize: "var(--text-sm)", color: "var(--ink-muted)" }}>
                              {f.size.map((s) => fmtNum(s, 1)).join(" x ")} {unit}
                            </span>
                          </div>
                          <div className="mono" style={{ fontSize: "var(--text-sm)", color: "var(--ink-secondary)" }}>
                            {f.planes.length} planes · {bores} bores · {bosses} bosses · sym{" "}
                            {sym || "none"}
                          </div>
                          {f.wall_thickness && (
                            <div className="mono" style={{ fontSize: "var(--text-sm)", color: "var(--ink-muted)" }}>
                              Wall p01 {fmtNum(f.wall_thickness.p01, 2)} · med{" "}
                              {fmtNum(f.wall_thickness.median, 2)} {unit} ({f.wall_thickness.samples} rays)
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              </>
            ) : (
              <>
                <div className="section-block">
                  <div className="row-between" style={{ marginBottom: 6 }}>
                    <h2 className="section-heading" style={{ margin: 0 }}>
                      Transactional snapshots
                    </h2>
                    <button
                      type="button"
                      className="btn-secondary"
                      style={{ padding: "4px 10px" }}
                      onClick={onSaveCheckpoint}
                      disabled={!analysis?.ok || busy}
                    >
                      <BookmarkPlus size={13} />
                      Checkpoint
                    </button>
                  </div>
                  <p className="section-sub" style={{ marginBottom: 0 }}>
                    Restore any prior design iteration or overlay its clearance curve against the active build.
                  </p>
                </div>

                <div className="data-list">
                  {snapshots.map((snap, idx) => {
                    const prev = snapshots[idx + 1];
                    const dVol = prev ? snap.totalVolume - prev.totalVolume : 0;
                    const dDist =
                      prev && snap.minEnvelopeDist !== null && prev.minEnvelopeDist !== null
                        ? snap.minEnvelopeDist - prev.minEnvelopeDist
                        : null;
                    return (
                      <div className="data-row" key={snap.id}>
                        <div className="row-between">
                          <span style={{ fontWeight: 600 }}>{snap.tag}</span>
                          <span
                            className={`status-cell ${
                              snap.contractsPassed === snap.contractsTotal ? "pass" : "fail"
                            }`}
                          >
                            {snap.contractsPassed}/{snap.contractsTotal}
                          </span>
                        </div>
                        <div className="mono" style={{ fontSize: "var(--text-sm)", color: "var(--ink-secondary)" }}>
                          min{" "}
                          {snap.minEnvelopeDist !== null
                            ? `${fmtNum(snap.minEnvelopeDist, 3)} ${snap.unit}`
                            : "n/a"}
                          {dDist !== null && Math.abs(dDist) > 1e-4
                            ? ` (${dDist >= 0 ? "+" : ""}${fmtNum(dDist, 2)})`
                            : ""}{" "}
                          · {snap.totalFaces} F
                          {prev && Math.abs(dVol) > 1
                            ? ` · dVol ${dVol >= 0 ? "+" : ""}${fmtNum(dVol / 1000, 1)} cm3`
                            : ""}
                        </div>
                        <div style={{ display: "flex", gap: 14, marginTop: 2 }}>
                          <button
                            type="button"
                            className="btn-text-link"
                            style={{ padding: 0 }}
                            onClick={() => onRestoreSnapshot(snap)}
                            disabled={busy}
                          >
                            <RotateCcw size={12} />
                            Restore
                          </button>
                          {snap.sweep && (
                            <button
                              type="button"
                              className="btn-text-link"
                              style={{ padding: 0, color: "var(--ink-secondary)" }}
                              onClick={() => {
                                onCompareSnapshot(snap);
                                setTab("sweep");
                              }}
                            >
                              Overlay curve
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </>
            )}
          </>
        )}
      </div>
    </aside>
  );
}
