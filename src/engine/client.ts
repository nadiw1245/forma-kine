import type {
  BuildAnalysis,
  ContractResult,
  DesignSpaceResult,
  JointConfig,
  ProcessProfile,
  RectifyResult,
  RectifyTarget,
  SectionQueryResult,
  SweepResult,
  SweepSample,
  ToleranceStudyResult,
  VerificationReceipt,
} from "./types.ts";

interface PendingCall {
  resolve: (value: unknown) => void;
  reject: (err: Error) => void;
  onProgress?: (done: number, total: number) => void;
}

export class FormaWorkerClient {
  private worker: Worker;
  private nextId = 1;
  private pending = new Map<number, PendingCall>();

  constructor() {
    this.worker = new Worker(new URL("./worker.ts", import.meta.url), {
      type: "module",
    });
    this.worker.onmessage = (
      ev: MessageEvent<{
        id: number;
        ok?: boolean;
        progress?: boolean;
        done?: number;
        total?: number;
        payload?: unknown;
        error?: string;
      }>
    ) => {
      const { id, ok, progress, done, total, payload, error } = ev.data;
      const entry = this.pending.get(id);
      if (!entry) return;
      if (progress) {
        entry.onProgress?.(done ?? 0, total ?? 1);
        return;
      }
      this.pending.delete(id);
      if (ok) {
        entry.resolve(payload);
      } else {
        entry.reject(new Error(error ?? "Forma worker error"));
      }
    };
    this.worker.onerror = (ev) => {
      const err = new Error(ev.message || "Web Worker crashed");
      for (const [, p] of this.pending) p.reject(err);
      this.pending.clear();
    };
  }

  private call<T>(
    message: Record<string, unknown>,
    opts: { transfer?: Transferable[]; onProgress?: (done: number, total: number) => void } = {}
  ): Promise<T> {
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, {
        resolve: resolve as (v: unknown) => void,
        reject,
        onProgress: opts.onProgress,
      });
      if (opts.transfer?.length) {
        this.worker.postMessage({ ...message, id }, opts.transfer);
      } else {
        this.worker.postMessage({ ...message, id });
      }
    });
  }

  init(): Promise<{ ready: boolean }> {
    return this.call({ type: "init" });
  }

  insertAsset(name: string, bytes: Uint8Array): Promise<{ info: string }> {
    const copy = bytes.slice();
    return this.call(
      { type: "insertAsset", name, bytes: copy },
      { transfer: [copy.buffer] }
    );
  }

  analyze(
    code: string,
    joint: JointConfig | null,
    sweepSteps?: number
  ): Promise<BuildAnalysis> {
    return this.call({ type: "analyze", code, joint, sweepSteps });
  }

  resweep(
    code: string,
    joint: JointConfig
  ): Promise<{
    sweep: SweepResult | null;
    contracts: ContractResult[];
    allContractsPass: boolean;
  }> {
    return this.call({ type: "resweep", code, joint });
  }

  probePose(joint: JointConfig, value: number): Promise<SweepSample | null> {
    return this.call({ type: "probePose", joint, value });
  }

  querySection(z: number): Promise<SectionQueryResult[]> {
    return this.call({ type: "querySection", z });
  }

  exportArtifact(
    format: "glb" | "step" | "3mf" | "stl" | "obj" | "svg" | "png",
    opts: { size?: number; view?: string; pose?: { joint: JointConfig; value: number } } = {}
  ): Promise<{ bytes: Uint8Array; elapsedMs: number }> {
    return this.call({
      type: "exportArtifact",
      format,
      size: opts.size,
      view: opts.view,
      pose: opts.pose,
    });
  }

  autoRectify(
    code: string,
    joint: JointConfig,
    target: RectifyTarget,
    presetId?: string,
    extraMargin?: number
  ): Promise<RectifyResult> {
    return this.call({
      type: "autoRectify",
      code,
      joint,
      target,
      presetId,
      extraMargin,
    });
  }

  runToleranceStudy(
    code: string,
    joint: JointConfig,
    profile: ProcessProfile,
    opts: {
      samples?: number;
      seed?: number;
      presetId?: string;
      onProgress?: (done: number, total: number) => void;
    } = {}
  ): Promise<ToleranceStudyResult> {
    return this.call(
      {
        type: "toleranceStudy",
        code,
        joint,
        profile,
        samples: opts.samples ?? 24,
        seed: opts.seed,
        presetId: opts.presetId,
      },
      { onProgress: opts.onProgress }
    );
  }

  runDesignSpaceMap(
    code: string,
    joint: JointConfig,
    paramX: string,
    paramY: string,
    opts: {
      gridSize?: number;
      presetId?: string;
      onProgress?: (done: number, total: number) => void;
    } = {}
  ): Promise<DesignSpaceResult> {
    return this.call(
      {
        type: "designSpaceMap",
        code,
        joint,
        paramX,
        paramY,
        gridSize: opts.gridSize ?? 6,
        presetId: opts.presetId,
      },
      { onProgress: opts.onProgress }
    );
  }

  buildReceipt(presetId: string, presetName: string): Promise<VerificationReceipt> {
    return this.call({ type: "receipt", presetId, presetName });
  }

  terminate(): void {
    this.worker.terminate();
    this.pending.clear();
  }
}
