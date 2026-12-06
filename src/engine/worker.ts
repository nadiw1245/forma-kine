import { loadForma } from "./edge.mjs";
import { FormaKineKernel, buildVerificationReceipt } from "./core-engine.ts";
import { MECHANISM_PRESETS } from "../presets/mechanisms.ts";
import type {
  BuildAnalysis,
  JointConfig,
  ProcessProfile,
  RectifyTarget,
} from "./types.ts";

let kernelPromise: Promise<FormaKineKernel> | null = null;
let lastAnalysis: BuildAnalysis | null = null;

function ensureKernel(): Promise<FormaKineKernel> {
  if (!kernelPromise) {
    const base = import.meta.env.BASE_URL || "/";
    const normalizedBase = base.endsWith("/") ? base : `${base}/`;
    const wasmUrl = new URL(`${normalizedBase}forma.wasm`, self.location.origin);
    kernelPromise = loadForma(fetch(wasmUrl)).then((engine) => new FormaKineKernel(engine));
  }
  return kernelPromise;
}

export type WorkerRequest =
  | { id: number; type: "init" }
  | { id: number; type: "insertAsset"; name: string; bytes: Uint8Array }
  | {
      id: number;
      type: "analyze";
      code: string;
      joint: JointConfig | null;
      sweepSteps?: number;
    }
  | { id: number; type: "resweep"; code: string; joint: JointConfig }
  | { id: number; type: "probePose"; joint: JointConfig; value: number }
  | { id: number; type: "querySection"; z: number }
  | {
      id: number;
      type: "exportArtifact";
      format: "glb" | "step" | "3mf" | "stl" | "obj" | "svg" | "png";
      size?: number;
      view?: string;
      pose?: { joint: JointConfig; value: number };
    }
  | {
      id: number;
      type: "autoRectify";
      code: string;
      joint: JointConfig;
      target: RectifyTarget;
      presetId?: string;
      extraMargin?: number;
    }
  | {
      id: number;
      type: "toleranceStudy";
      code: string;
      joint: JointConfig;
      profile: ProcessProfile;
      samples: number;
      seed?: number;
      presetId?: string;
    }
  | {
      id: number;
      type: "designSpaceMap";
      code: string;
      joint: JointConfig;
      paramX: string;
      paramY: string;
      gridSize: number;
      presetId?: string;
    }
  | { id: number; type: "receipt"; presetId: string; presetName: string };

self.onmessage = async (ev: MessageEvent<WorkerRequest>) => {
  const msg = ev.data;
  try {
    const kernel = await ensureKernel();

    if (msg.type === "init") {
      self.postMessage({ id: msg.id, ok: true, payload: { ready: true } });
      return;
    }

    if (msg.type === "insertAsset") {
      const info = kernel.insertAsset(msg.name, msg.bytes);
      self.postMessage({ id: msg.id, ok: true, payload: { info } });
      return;
    }

    if (msg.type === "analyze") {
      const result = kernel.analyze(msg.code, msg.joint, {
        includeGlb: true,
        sweepSteps: msg.sweepSteps,
      });
      lastAnalysis = result;
      const glbCopy = result.glbBytes ? result.glbBytes.slice() : null;
      const transfer: Transferable[] = glbCopy ? [glbCopy.buffer] : [];
      self.postMessage(
        { id: msg.id, ok: true, payload: { ...result, glbBytes: glbCopy } },
        transfer
      );
      return;
    }

    if (msg.type === "resweep") {
      const result = kernel.resweep(msg.code, msg.joint);
      if (lastAnalysis) {
        lastAnalysis = {
          ...lastAnalysis,
          sweep: result.sweep,
          contracts: result.contracts,
          allContractsPass: result.allContractsPass,
        };
      }
      self.postMessage({ id: msg.id, ok: true, payload: result });
      return;
    }

    if (msg.type === "probePose") {
      const sample = kernel.probePose(msg.joint, msg.value);
      self.postMessage({ id: msg.id, ok: true, payload: sample });
      return;
    }

    if (msg.type === "querySection") {
      const rows = kernel.querySection(msg.z);
      self.postMessage({ id: msg.id, ok: true, payload: rows });
      return;
    }

    if (msg.type === "exportArtifact") {
      const out = kernel.exportArtifact(msg.format, {
        size: msg.size,
        view: msg.view,
        pose: msg.pose,
      });
      const copy = out.bytes.slice();
      self.postMessage(
        { id: msg.id, ok: true, payload: { bytes: copy, elapsedMs: out.elapsedMs } },
        [copy.buffer]
      );
      return;
    }

    if (msg.type === "autoRectify") {
      const preset = msg.presetId
        ? MECHANISM_PRESETS.find((p) => p.id === msg.presetId)
        : undefined;
      const res = kernel.autoRectify(
        msg.code,
        msg.joint,
        msg.target,
        preset?.defaultJoint,
        { includeBeforeGlb: true, extraMargin: msg.extraMargin }
      );
      if (res.analysis) {
        lastAnalysis = res.analysis;
      }
      const glbCopy = res.analysis?.glbBytes ? res.analysis.glbBytes.slice() : null;
      const beforeCopy = res.beforeGlbBytes ? res.beforeGlbBytes.slice() : null;
      const transfer: Transferable[] = [];
      if (glbCopy) transfer.push(glbCopy.buffer);
      if (beforeCopy) transfer.push(beforeCopy.buffer);
      self.postMessage(
        {
          id: msg.id,
          ok: true,
          payload: {
            ...res,
            beforeGlbBytes: beforeCopy,
            analysis: res.analysis ? { ...res.analysis, glbBytes: glbCopy } : null,
          },
        },
        transfer
      );
      return;
    }

    if (msg.type === "toleranceStudy") {
      const preset = msg.presetId
        ? MECHANISM_PRESETS.find((p) => p.id === msg.presetId)
        : undefined;
      const result = kernel.runToleranceStudy(msg.code, msg.joint, msg.profile, {
        samples: msg.samples,
        seed: msg.seed,
        resolveJoint: preset?.defaultJoint,
        onProgress: (done, total) => {
          self.postMessage({ id: msg.id, progress: true, done, total });
        },
      });
      self.postMessage({ id: msg.id, ok: true, payload: result });
      return;
    }

    if (msg.type === "designSpaceMap") {
      const preset = msg.presetId
        ? MECHANISM_PRESETS.find((p) => p.id === msg.presetId)
        : undefined;
      const result = kernel.runDesignSpaceMap(
        msg.code,
        msg.joint,
        msg.paramX,
        msg.paramY,
        {
          gridSize: msg.gridSize,
          resolveJoint: preset?.defaultJoint,
          onProgress: (done, total) => {
            self.postMessage({ id: msg.id, progress: true, done, total });
          },
        }
      );
      self.postMessage({ id: msg.id, ok: true, payload: result });
      return;
    }

    if (msg.type === "receipt") {
      if (!lastAnalysis || !lastAnalysis.ok) {
        throw new Error("No valid build available to certify.");
      }
      const receipt = await buildVerificationReceipt(
        msg.presetId,
        msg.presetName,
        lastAnalysis
      );
      self.postMessage({ id: msg.id, ok: true, payload: receipt });
    }
  } catch (err) {
    self.postMessage({
      id: msg.id,
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    });
  }
};
