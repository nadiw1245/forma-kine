import type {
  FormaFeaturesReport,
  FormaLintReport,
  FormaObservation,
} from "./edge.mjs";

export type Vec3 = [number, number, number];

export type ModelUnit = "um" | "mm" | "cm" | "m" | "in" | "ft";

export type JointKind = "revolute" | "prismatic";

export interface CoupledFollower {
  part: string;
  kind: JointKind;
  origin: Vec3;
  axis: Vec3;
  ratio: number;
}

export interface JointConfig {
  id: string;
  label: string;
  kind: JointKind;
  movingPart: string;
  targetPart: string;
  secondaryTargets?: string[];
  origin: Vec3;
  axis: Vec3; // unit vector (rotation axis for revolute, travel direction for prismatic)
  min: number; // degrees or model units
  max: number;
  tol: number; // overtravel tolerance margin
  minClearance: number; // required clearance threshold in model units
  steps: number;
  coupled?: CoupledFollower[];
}

export interface ParamSpec {
  name: string;
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  unit: string;
  lineIndex: number;
  rectifiable?: boolean;
  direction?: "up" | "down" | "both";
}

export interface RectifyTarget {
  param: string;
  min: number;
  max: number;
  step: number;
  direction: "up" | "down" | "both";
  description: string;
}

export interface SweepSample {
  value: number; // angle (deg) or offset (model unit)
  zone: "nominal" | "tol_low" | "tol_high";
  status: "clear" | "warn" | "intersecting";
  minDist: number;
  closestA: Vec3 | null;
  closestB: Vec3 | null;
  hitPart: string;
}

export interface SweepResult {
  joint: JointConfig;
  samples: SweepSample[];
  minNominalDist: number;
  minNominalAt: number;
  minEnvelopeDist: number;
  minEnvelopeAt: number;
  firstHitAt: number | null; // exact bisected collision value
  firstHitPoint: Vec3 | null;
  safeMaxStroke: number; // furthest clear value from min
  passNominal: boolean;
  passEnvelope: boolean;
  elapsedMs: number;
  bisectionEvals: number;
}

export interface DetectedJoint {
  id: string;
  kind: "revolute_pin" | "coaxial_bore";
  partA: string;
  partB: string;
  roleA: "bore" | "boss";
  roleB: "bore" | "boss";
  origin: Vec3;
  axis: Vec3;
  radiusA: number;
  radiusB: number;
  radialClearance: number;
  axialOverlap: number;
  confidence: number;
}

export type ContractKind =
  | "watertight"
  | "no_intersections"
  | "clearance"
  | "grounded"
  | "section_loops"
  | "wall_min"
  | "swing_clear"
  | "slide_clear";

export type CompareOp = ">=" | "<=" | "==" | ">" | "<";

export interface ParsedContract {
  id: string;
  raw: string;
  lineIndex: number;
  kind: ContractKind;
  op?: CompareOp;
  expected?: number;
  partA?: string;
  partB?: string;
  z?: number;
  origin?: Vec3;
  axis?: Vec3;
  dir?: Vec3;
  min?: number;
  max?: number;
  tol?: number;
}

export interface ContractResult {
  contract: ParsedContract;
  passed: boolean;
  actualLabel: string;
  expectedLabel: string;
  deltaLabel: string;
  actualValue: number | null;
  elapsedMs: number;
  detail: string;
}

export interface SectionQueryResult {
  part: string;
  z: number;
  loops: number;
  area: number;
  perimeter: number;
  size: [number, number];
}

export interface BuildAnalysis {
  ok: boolean;
  error?: string;
  unit: ModelUnit;
  metersPerUnit: number;
  code: string;
  tokenEstimate: number;
  evalMs: number;
  observation: FormaObservation | null;
  lint: FormaLintReport | null;
  features: Record<string, FormaFeaturesReport["features"]>;
  detectedJoints: DetectedJoint[];
  params: ParamSpec[];
  glbBytes: Uint8Array | null;
  sweep: SweepResult | null;
  contracts: ContractResult[];
  allContractsPass: boolean;
  revision: number;
}

export interface RectifyIteration {
  iter: number;
  value: number;
  minEnvelopeDist: number;
  firstHitAt: number | null;
  passed: boolean;
  watertight: boolean;
  evalMs: number;
}

export interface ParamChange {
  param: string;
  before: number;
  after: number;
  unit: string;
}

export interface RectifyResult {
  success: boolean;
  param: string;
  changes: ParamChange[];
  beforeValue: number;
  afterValue: number;
  beforeMinDist: number;
  afterMinDist: number;
  beforeHitAt: number | null;
  afterHitAt: number | null;
  iterations: RectifyIteration[];
  totalMs: number;
  updatedCode: string;
  unifiedDiff: string;
  message: string;
  beforeSweep: SweepResult | null;
  beforeGlbBytes?: Uint8Array | null;
  analysis: BuildAnalysis | null;
}

/* ─── Manufacturing Tolerance & Monte Carlo Yield ─── */

export type ProcessProfileId =
  | "fdm_draft"
  | "fdm_precision"
  | "sls_pa12"
  | "sla_resin"
  | "cnc_mill";

export interface ProcessProfile {
  id: ProcessProfileId;
  name: string;
  shortName: string;
  linearTol: number; // +/- mm (3-sigma half-width)
  angularTol: number; // +/- deg
  boreShrink: number; // mm systematic radial bore shrink
  minWall: number; // mm recommended minimum wall
  notes: string;
}

export const PROCESS_PROFILES: ProcessProfile[] = [
  {
    id: "fdm_draft",
    name: "FDM draft (0.28 mm layer)",
    shortName: "FDM draft",
    linearTol: 0.3,
    angularTol: 0.9,
    boreShrink: 0.18,
    minWall: 1.6,
    notes: "Desktop FFF draft profile with noticeable hole undersize.",
  },
  {
    id: "fdm_precision",
    name: "FDM precision (0.16 mm layer)",
    shortName: "FDM precision",
    linearTol: 0.18,
    angularTol: 0.5,
    boreShrink: 0.1,
    minWall: 1.2,
    notes: "Tuned CoreXY printer (PLA/PETG/ABS) with calibrated flow.",
  },
  {
    id: "sls_pa12",
    name: "SLS nylon PA12",
    shortName: "SLS PA12",
    linearTol: 0.15,
    angularTol: 0.4,
    boreShrink: 0.06,
    minWall: 0.9,
    notes: "Powder-bed laser sintering, isotropic with minor thermal shrink.",
  },
  {
    id: "sla_resin",
    name: "SLA engineering resin",
    shortName: "SLA resin",
    linearTol: 0.06,
    angularTol: 0.2,
    boreShrink: 0.03,
    minWall: 0.6,
    notes: "Photopolymer stereolithography with fine mating bores.",
  },
  {
    id: "cnc_mill",
    name: "CNC 3-axis aluminum",
    shortName: "CNC mill",
    linearTol: 0.03,
    angularTol: 0.08,
    boreShrink: 0.0,
    minWall: 0.8,
    notes: "ISO 2768-f machined metal tolerances.",
  },
];

export interface ToleranceTrial {
  index: number;
  deltas: Record<string, number>;
  minDist: number;
  passed: boolean;
  clashed: boolean;
  watertight: boolean;
}

export interface ParamSensitivity {
  param: string;
  label: string;
  correlation: number; // Pearson r in [-1, 1]
  sharePct: number; // normalized variance contribution %
  deltaWorst: number; // effect size across +/- tol
}

export interface ToleranceStudyResult {
  profile: ProcessProfile;
  sampleCount: number;
  seed: number;
  requiredClearance: number;
  nominalMinDist: number;
  yieldPct: number;
  clashRatePct: number;
  passCount: number;
  warnCount: number;
  clashCount: number;
  rollbackCount: number;
  meanDist: number;
  stdDev: number;
  p05Dist: number;
  p50Dist: number;
  p95Dist: number;
  worstDist: number;
  bestDist: number;
  cpk: number; // one-sided Cpl = (mean - LSL) / (3 * sigma)
  worstDeltas: Record<string, number>;
  histogram: Array<{ binMin: number; binMax: number; count: number; status: "clash" | "warn" | "clear" }>;
  sensitivities: ParamSensitivity[];
  trials: ToleranceTrial[];
  elapsedMs: number;
}

/* ─── 2D Parametric Feasibility & Pareto Design-Space Map ─── */

export interface DesignSpaceCell {
  ix: number;
  iy: number;
  xVal: number;
  yVal: number;
  minDist: number;
  firstHitAt: number | null;
  volume: number;
  status: "clear" | "warn" | "intersecting" | "invalid";
}

export interface DesignSpaceResult {
  paramX: string;
  paramY: string;
  unitX: string;
  unitY: string;
  xValues: number[];
  yValues: number[];
  currentX: number;
  currentY: number;
  requiredClearance: number;
  cells: DesignSpaceCell[];
  feasibleCount: number;
  totalCount: number;
  feasiblePct: number;
  optimalCell: DesignSpaceCell | null; // closest feasible cell to current (x, y)
  lightestCell: DesignSpaceCell | null; // lowest solid volume feasible cell
  elapsedMs: number;
}

export interface TxSnapshot {
  id: string;
  tag: string;
  timestamp: number;
  code: string;
  joint: JointConfig;
  partCount: number;
  totalFaces: number;
  totalVolume: number;
  unit: ModelUnit;
  minEnvelopeDist: number | null;
  firstHitAt: number | null;
  contractsPassed: number;
  contractsTotal: number;
  tokenEstimate: number;
  watertight: boolean;
  sweep: SweepResult | null;
}

export interface VerificationReceipt {
  schema: "forma-kine/receipt/v1";
  generatedAt: string;
  presetId: string;
  presetName: string;
  engine: "wrong-nebula/forma-wasm";
  unit: ModelUnit;
  glbSha256: string;
  glbBytes: number;
  tokenEstimate: number;
  watertightAll: boolean;
  totalParts: number;
  totalVerts: number;
  totalFaces: number;
  lintClean: boolean;
  lintFindings: number;
  contacts: Array<{ a: string; b: string; kind: string; min_distance: number }>;
  detectedJoints: DetectedJoint[];
  sweepSummary: {
    kind: JointKind;
    movingPart: string;
    targetPart: string;
    nominalRange: [number, number];
    tolerance: number;
    requiredClearance: number;
    minNominalDist: number;
    minEnvelopeDist: number;
    firstHitAt: number | null;
    safeMaxStroke: number;
    passEnvelope: boolean;
  } | null;
  contracts: Array<{
    expression: string;
    passed: boolean;
    actual: string;
    expected: string;
    delta: string;
  }>;
  sourceCode: string;
}

export interface MechanismPreset {
  id: string;
  name: string;
  shortName: string;
  category: string;
  summary: string;
  jointLabel: string;
  code: string;
  defaultJoint: (scalars: Record<string, number>) => JointConfig;
  rectifyTarget: RectifyTarget;
  defaultSpaceAxes: [string, string];
  initialScrub: number;
  cameraHint: {
    position: Vec3;
    targetOffset?: Vec3;
  };
}
