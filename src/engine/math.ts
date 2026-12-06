import type { ModelUnit, Vec3 } from "./types.ts";

export const UNIT_TO_METERS: Record<ModelUnit, number> = {
  um: 1e-6,
  mm: 1e-3,
  cm: 1e-2,
  m: 1.0,
  in: 0.0254,
  ft: 0.3048,
};

export function metersPerUnit(unit: ModelUnit): number {
  return UNIT_TO_METERS[unit] ?? 1.0;
}

export function normalizeVec3(v: Vec3): Vec3 {
  const len = Math.hypot(v[0], v[1], v[2]);
  if (len < 1e-12) return [0, 0, 1];
  return [v[0] / len, v[1] / len, v[2] / len];
}

export function dotVec3(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

export function subVec3(a: Vec3, b: Vec3): Vec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

export function addVec3(a: Vec3, b: Vec3): Vec3 {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}

export function scaleVec3(a: Vec3, s: number): Vec3 {
  return [a[0] * s, a[1] * s, a[2] * s];
}

export function distVec3(a: Vec3, b: Vec3): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

/**
 * Convert Forma's right-handed Z-up point (in model units) to glTF / Three.js Y-up meters.
 * Matches crates/forma-core/src/export.rs: [x * s, z * s, -y * s] (det = +1 proper rotation).
 */
export function zUpToYUpPoint(p: Vec3, scale = 1): Vec3 {
  return [p[0] * scale, p[2] * scale, -p[1] * scale];
}

/**
 * Convert a unit direction/axis vector from Z-up to Y-up.
 */
export function zUpToYUpDir(d: Vec3): Vec3 {
  return normalizeVec3([d[0], d[2], -d[1]]);
}

/**
 * Convert an axis-angle rotation (right-handed, degrees) in Forma Z-up coordinates
 * into extrinsic XYZ (`Rz * Ry * Rx`) Euler degrees matching `forma_core::math::Vec3::rotate_euler_xyz_deg`.
 */
export function axisAngleToFormaEulerDeg(axis: Vec3, angleDeg: number): Vec3 {
  const [ux, uy, uz] = normalizeVec3(axis);
  // Fast exact paths for cardinal axes to avoid floating-point noise
  if (Math.abs(Math.abs(ux) - 1) < 1e-10) return [angleDeg * Math.sign(ux), 0, 0];
  if (Math.abs(Math.abs(uy) - 1) < 1e-10) return [0, angleDeg * Math.sign(uy), 0];
  if (Math.abs(Math.abs(uz) - 1) < 1e-10) return [0, 0, angleDeg * Math.sign(uz)];

  const rad = (angleDeg * Math.PI) / 180;
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  const t = 1 - c;

  // Rodrigues rotation matrix R (only entries needed for extrinsic XYZ extraction)
  const r00 = t * ux * ux + c;
  const r10 = t * ux * uy + s * uz;
  const r11 = t * uy * uy + c;
  const r12 = t * uy * uz - s * ux;
  const r20 = t * ux * uz - s * uy;
  const r21 = t * uy * uz + s * ux;
  const r22 = t * uz * uz + c;

  // Extract R = Rz(rz) * Ry(ry) * Rx(rx)
  // r20 = -sin(ry), r10 = sin(rz)*cos(ry), r00 = cos(rz)*cos(ry)
  // r21 = cos(ry)*sin(rx), r22 = cos(ry)*cos(rx)
  const clampR20 = Math.max(-1, Math.min(1, r20));
  const ry = Math.asin(-clampR20);
  const cy = Math.cos(ry);
  let rx = 0;
  let rz = 0;
  if (Math.abs(cy) > 1e-8) {
    rx = Math.atan2(r21, r22);
    rz = Math.atan2(r10, r00);
  } else {
    rx = Math.atan2(-r12, r11);
    rz = 0;
  }
  const toDeg = 180 / Math.PI;
  return [rx * toDeg, ry * toDeg, rz * toDeg];
}

export function fmtNum(n: number, digits = 2): string {
  if (!Number.isFinite(n)) return "0";
  const rounded = Math.abs(n) < Math.pow(10, -(digits + 2)) ? 0 : n;
  return rounded.toFixed(digits);
}

/**
 * Build a crisp Forma-Pipe rotation/translation transform statement for a part.
 */
export function buildPartTransformPipe(
  part: string,
  kind: "revolute" | "prismatic",
  origin: Vec3,
  axis: Vec3,
  value: number
): string {
  const n = normalizeVec3(axis);
  if (Math.abs(value) < 1e-9) return "";
  if (kind === "prismatic") {
    const dx = n[0] * value;
    const dy = n[1] * value;
    const dz = n[2] * value;
    return `${part} = ${part} | move(${dx.toFixed(6)}, ${dy.toFixed(6)}, ${dz.toFixed(6)})`;
  }
  const [rx, ry, rz] = axisAngleToFormaEulerDeg(n, value);
  const [ox, oy, oz] = origin;
  if (Math.abs(ox) < 1e-9 && Math.abs(oy) < 1e-9 && Math.abs(oz) < 1e-9) {
    return `${part} = ${part} | rot(${rx.toFixed(6)}, ${ry.toFixed(6)}, ${rz.toFixed(6)})`;
  }
  return `${part} = ${part} | move(${(-ox).toFixed(6)}, ${(-oy).toFixed(6)}, ${(-oz).toFixed(6)}) | rot(${rx.toFixed(6)}, ${ry.toFixed(6)}, ${rz.toFixed(6)}) | move(${ox.toFixed(6)}, ${oy.toFixed(6)}, ${oz.toFixed(6)})`;
}

/**
 * Perpendicular distance from point pB to the infinite line passing through pA with unit direction dir.
 */
export function pointLineDistance(pA: Vec3, dir: Vec3, pB: Vec3): number {
  const diff = subVec3(pB, pA);
  const proj = dotVec3(diff, dir);
  const perp = subVec3(diff, scaleVec3(dir, proj));
  return Math.hypot(perp[0], perp[1], perp[2]);
}

/**
 * Lightweight deterministic token estimator approximating o200k_base on Forma-Pipe code.
 */
export function estimateTokens(code: string): number {
  const stripped = code
    .split("\n")
    .filter((line) => {
      const t = line.trim();
      return t.length > 0 && !t.startsWith("#");
    })
    .join("\n");
  if (!stripped) return 0;
  const pieces = stripped.match(/[A-Za-z_][A-Za-z0-9_]*|\d+\.\d+|\d+|[^\s\w]/g);
  return pieces ? Math.max(1, Math.round(pieces.length * 0.72)) : 0;
}
