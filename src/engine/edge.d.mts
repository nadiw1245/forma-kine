export interface FormaPartInvariants {
  verts: number;
  edges: number;
  faces: number;
  tris: number;
  euler: number;
  genus: number;
  watertight: boolean;
  consistent_winding: boolean;
  non_manifold_edges: number;
  non_manifold_verts: number;
  boundary_edges: number;
  degenerate_faces: number;
  nan_verts: number;
  components: number;
  signed_volume: number;
  volume: number;
  surface_area: number;
  bbox_min: [number, number, number];
  bbox_max: [number, number, number];
  size: [number, number, number];
  tags: Record<string, number>;
}

export interface FormaObservation {
  ok: boolean;
  elapsed_ms: number;
  parts: Record<string, FormaPartInvariants>;
  diff: string;
  warnings: string[];
  text: string;
}

export interface FormaLintContact {
  a: string;
  b: string;
  kind: "FlushContact" | "Intersecting" | "NearGap" | "Disjoint" | string;
  min_distance: number;
}

export interface FormaLintFinding {
  code: string;
  message: string;
  part: string;
  severity: "warn" | "error" | "info" | string;
}

export interface FormaLintReport {
  clean: boolean;
  contacts: FormaLintContact[];
  critique: string | null;
  findings: FormaLintFinding[];
  text: string;
}

export interface FormaCylinderFeature {
  arc_deg: number;
  axis: [number, number, number];
  axis_label: string;
  center: [number, number, number];
  diameter: number;
  face_count: number;
  height: number;
  kind: "bore" | "boss" | string;
  radius: number;
}

export interface FormaPlaneFeature {
  area: number;
  bbox_max: [number, number, number];
  bbox_min: [number, number, number];
  normal?: [number, number, number];
  offset?: number;
  face_count?: number;
}

export interface FormaWallThickness {
  min: number;
  p01: number;
  median: number;
  samples: number;
}

export interface FormaFeaturesReport {
  features: {
    bbox_max: [number, number, number];
    bbox_min: [number, number, number];
    center: [number, number, number];
    cylinders: FormaCylinderFeature[];
    planes: FormaPlaneFeature[];
    size: [number, number, number];
    surface_area: number;
    symmetry: [boolean, boolean, boolean];
    wall_thickness: FormaWallThickness | null;
  };
}

export class FormaSession {
  setUnit(unit: string): string;
  insertAsset(name: string, bytes: Uint8Array): string;
  eval(
    code: string,
    opts?: { dialect?: string; strict?: boolean; unit?: string }
  ): FormaObservation;
  inspect(): FormaObservation;
  inspectPart(part: string): string;
  syncStatus(): { rev: number; stale_render: boolean; stale_export: boolean; text: string };
  lint(opts?: { includeRawBox?: boolean }): FormaLintReport;
  tx(action: "checkpoint" | "rollback" | "undo" | "reset", tag?: string): string;
  exportBytes(
    format: string,
    opts?: { part?: string; size?: number; view?: string }
  ): Uint8Array;
  exportSceneBytes(format?: string): Uint8Array;
  exportScenePngBytes(size?: number, view?: string): Uint8Array;
  exportViewPngBytes(opts?: {
    part?: string;
    size?: number;
    view?: string;
    scene?: boolean;
  }): Uint8Array;
  exportSceneSvg(): string;
  invariants(part?: string): FormaPartInvariants;
  features(part?: string): FormaFeaturesReport;
  free(): void;
}

export class FormaEngine {
  spec(opts?: { dialect?: string; gbnf?: boolean }): string;
  specTopic(topic: string): string;
  createSession(): FormaSession;
}

export function loadForma(
  wasmSource?:
    | WebAssembly.Module
    | WebAssembly.Instance
    | ArrayBuffer
    | ArrayBufferView
    | Response
    | Promise<Response>
    | URL
    | string,
  opts?: { fresh?: boolean }
): Promise<FormaEngine>;
