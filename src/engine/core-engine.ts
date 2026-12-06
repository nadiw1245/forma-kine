import type {
  FormaEngine,
  FormaFeaturesReport,
  FormaLintReport,
  FormaObservation,
  FormaSession,
} from "./edge.mjs";
import {
  addVec3,
  buildPartTransformPipe,
  dotVec3,
  estimateTokens,
  fmtNum,
  metersPerUnit,
  normalizeVec3,
  pointLineDistance,
  scaleVec3,
  subVec3,
} from "./math.ts";
import {
  evalCompare,
  extractScalarMap,
  parseClearanceForPair,
  parseParams,
  parseSectionLine,
  parseUnit,
  splitExecutableAndContracts,
  updateParamInCode,
} from "./parser.ts";
import type {
  BuildAnalysis,
  ContractResult,
  DesignSpaceCell,
  DesignSpaceResult,
  DetectedJoint,
  JointConfig,
  ModelUnit,
  ParamChange,
  ParamSensitivity,
  ParsedContract,
  ProcessProfile,
  RectifyIteration,
  RectifyResult,
  RectifyTarget,
  SectionQueryResult,
  SweepResult,
  SweepSample,
  ToleranceStudyResult,
  ToleranceTrial,
  Vec3,
  VerificationReceipt,
} from "./types.ts";

function nowMs(): number {
  return typeof performance !== "undefined" && typeof performance.now === "function"
    ? performance.now()
    : Date.now();
}

/** Deterministic seeded PRNG (Mulberry32) so tolerance studies are reproducible across CLI & browser. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Box-Muller truncated normal sample clamped to [-3, 3] sigma. */
function randNormal3(rng: () => number): number {
  const u1 = Math.max(1e-7, rng());
  const u2 = rng();
  const z = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
  return Math.max(-3, Math.min(3, z));
}

/** Build a clean unified diff between two Forma-Pipe scripts. */
export function buildUnifiedDiff(
  beforeCode: string,
  afterCode: string,
  filename = "mechanism.forma"
): string {
  const a = beforeCode.split("\n");
  const b = afterCode.split("\n");
  const lines: string[] = [`--- a/${filename}`, `+++ b/${filename}`];
  const max = Math.max(a.length, b.length);
  let changed = false;
  for (let i = 0; i < max; i++) {
    const la = a[i];
    const lb = b[i];
    if (la !== lb) {
      changed = true;
      const ctxStart = Math.max(0, i - 1);
      lines.push(`@@ -${i + 1},1 +${i + 1},1 @@`);
      if (ctxStart < i && a[ctxStart] !== undefined && a[ctxStart] === b[ctxStart]) {
        lines.push(` ${a[ctxStart]}`);
      }
      if (la !== undefined) lines.push(`-${la}`);
      if (lb !== undefined) lines.push(`+${lb}`);
      if (i + 1 < max && a[i + 1] !== undefined && a[i + 1] === b[i + 1]) {
        lines.push(` ${a[i + 1]}`);
      }
    }
  }
  return changed ? lines.join("\n") : "";
}

/**
 * Deterministic auto-joint discovery from Forma's compiled `features(part)` cylindrical facts.
 * Finds coaxial bore/boss (pin joint) and bore/bore alignments across distinct parts.
 */
export function discoverJoints(
  featuresByPart: Record<string, FormaFeaturesReport["features"]>
): DetectedJoint[] {
  const partNames = Object.keys(featuresByPart);
  const candidates: DetectedJoint[] = [];

  for (let i = 0; i < partNames.length; i++) {
    const partA = partNames[i];
    const fA = featuresByPart[partA];
    const diagA = Math.hypot(fA.size[0], fA.size[1], fA.size[2]);

    for (let j = i + 1; j < partNames.length; j++) {
      const partB = partNames[j];
      const fB = featuresByPart[partB];
      const diagB = Math.hypot(fB.size[0], fB.size[1], fB.size[2]);

      for (const cA of fA.cylinders) {
        if (cA.arc_deg < 170 || cA.radius <= 0) continue;
        if (cA.kind === "boss" && cA.radius > diagA * 0.44) continue;
        const axisA = normalizeVec3(cA.axis);

        for (const cB of fB.cylinders) {
          if (cB.arc_deg < 170 || cB.radius <= 0) continue;
          if (cB.kind === "boss" && cB.radius > diagB * 0.44) continue;
          const axisB = normalizeVec3(cB.axis);

          const alignment = Math.abs(dotVec3(axisA, axisB));
          if (alignment < 0.992) continue;

          const minR = Math.min(cA.radius, cB.radius);
          const maxR = Math.max(cA.radius, cB.radius);
          const axisOffset = pointLineDistance(cA.center, axisA, cB.center);
          const offsetTol = Math.max(0.35, minR * 0.14);
          if (axisOffset > offsetTol) continue;

          const projA = dotVec3(cA.center, axisA);
          const projB = dotVec3(cB.center, axisA);
          const a0 = projA - cA.height * 0.5;
          const a1 = projA + cA.height * 0.5;
          const b0 = projB - cB.height * 0.5;
          const b1 = projB + cB.height * 0.5;
          const overlap = Math.min(a1, b1) - Math.max(a0, b0);
          const axialGap = Math.max(0, -overlap);

          const isBoreBoss =
            (cA.kind === "bore" && cB.kind === "boss") ||
            (cA.kind === "boss" && cB.kind === "bore");
          const isBoreBore = cA.kind === "bore" && cB.kind === "bore";
          if (!isBoreBoss && !isBoreBore) continue;

          if (isBoreBoss) {
            const rBore = cA.kind === "bore" ? cA.radius : cB.radius;
            const rBoss = cA.kind === "boss" ? cA.radius : cB.radius;
            const clr = rBore - rBoss;
            if (clr < -0.5 || clr > Math.max(3.5, rBore * 0.45)) continue;
            if (overlap <= -2.0) continue;

            const midCenter = scaleVec3(addVec3(cA.center, cB.center), 0.5);
            const confidence = Math.max(
              0.5,
              Math.min(
                0.99,
                alignment * 0.6 +
                  (overlap > 0 ? 0.25 : 0.08) +
                  Math.max(0, 1 - axisOffset / offsetTol) * 0.15
              )
            );
            candidates.push({
              id: `${partA}__${partB}__${cA.radius.toFixed(1)}_${cB.radius.toFixed(1)}`,
              kind: "revolute_pin",
              partA,
              partB,
              roleA: cA.kind as "bore" | "boss",
              roleB: cB.kind as "bore" | "boss",
              origin: midCenter,
              axis: axisA,
              radiusA: cA.radius,
              radiusB: cB.radius,
              radialClearance: clr,
              axialOverlap: Math.max(0, overlap),
              confidence,
            });
          } else if (isBoreBore) {
            if (maxR / minR > 1.65) continue;
            if (axialGap > Math.max(cA.height, cB.height) * 4.5) continue;
            const midCenter = scaleVec3(addVec3(cA.center, cB.center), 0.5);
            const confidence = Math.max(
              0.42,
              Math.min(
                0.9,
                alignment * 0.5 +
                  (1 - Math.abs(cA.radius - cB.radius) / maxR) * 0.25 +
                  Math.max(0, 1 - axisOffset / offsetTol) * 0.15
              )
            );
            candidates.push({
              id: `${partA}__${partB}__coax_${cA.radius.toFixed(1)}`,
              kind: "coaxial_bore",
              partA,
              partB,
              roleA: "bore",
              roleB: "bore",
              origin: midCenter,
              axis: axisA,
              radiusA: cA.radius,
              radiusB: cB.radius,
              radialClearance: Math.abs(cA.radius - cB.radius),
              axialOverlap: Math.max(0, overlap),
              confidence,
            });
          }
        }
      }
    }
  }

  candidates.sort((a, b) => {
    if (a.kind !== b.kind) return a.kind === "revolute_pin" ? -1 : 1;
    return b.confidence - a.confidence;
  });

  const deduped: DetectedJoint[] = [];
  for (const c of candidates) {
    const dup = deduped.some(
      (d) =>
        d.partA === c.partA &&
        d.partB === c.partB &&
        Math.abs(dotVec3(d.axis, c.axis)) > 0.99 &&
        pointLineDistance(d.origin, d.axis, c.origin) < 1.0 &&
        Math.hypot(...subVec3(d.origin, c.origin)) < 15.0
    );
    if (!dup) deduped.push(c);
  }
  return deduped.slice(0, 12);
}

function buildSweepValues(joint: JointConfig, stepsOverride?: number): number[] {
  const steps = Math.max(4, stepsOverride ?? joint.steps);
  const raw: number[] = [];
  const lo = Math.min(joint.min, joint.max);
  const hi = Math.max(joint.min, joint.max);
  const tol = Math.max(0, joint.tol);

  for (let i = 0; i <= steps; i++) {
    raw.push(lo + ((hi - lo) * i) / steps);
  }
  if (tol > 0) {
    raw.push(lo - tol);
    raw.push(hi + tol);
    if (steps >= 14) {
      raw.push(lo - tol * 0.5);
      raw.push(hi + tol * 0.5);
    }
  }
  if (0 >= lo - tol && 0 <= hi + tol) {
    raw.push(0);
  }
  raw.sort((a, b) => a - b);

  const unique: number[] = [];
  for (const v of raw) {
    if (unique.length === 0 || Math.abs(v - unique[unique.length - 1]) > 1e-5) {
      unique.push(v);
    }
  }
  return unique;
}

function evaluatePose(
  session: FormaSession,
  joint: JointConfig,
  targets: string[],
  value: number,
  checkpointTag: string
): Omit<SweepSample, "zone"> {
  session.tx("rollback", checkpointTag);
  const stmts: string[] = [];

  const mainStmt = buildPartTransformPipe(
    joint.movingPart,
    joint.kind,
    joint.origin,
    joint.axis,
    value
  );
  if (mainStmt) stmts.push(mainStmt);

  if (joint.coupled) {
    for (const f of joint.coupled) {
      const fStmt = buildPartTransformPipe(
        f.part,
        f.kind,
        f.origin,
        f.axis,
        value * f.ratio
      );
      if (fStmt) stmts.push(fStmt);
    }
  }

  for (const t of targets) {
    stmts.push(`clearance(${joint.movingPart}, ${t})`);
  }

  const obs = session.eval(stmts.join("\n"), { strict: false });

  let bestDist = Infinity;
  let bestStatus: "clear" | "warn" | "intersecting" = "clear";
  let bestA: Vec3 | null = null;
  let bestB: Vec3 | null = null;
  let bestTarget = targets[0] ?? joint.targetPart;

  for (const t of targets) {
    const parsed = parseClearanceForPair(obs.text, joint.movingPart, t);
    if (parsed.status === "intersecting") {
      return {
        value,
        status: "intersecting",
        minDist: 0,
        closestA: null,
        closestB: null,
        hitPart: t,
      };
    }
    if (parsed.status === "clear" && parsed.minDist < bestDist) {
      bestDist = parsed.minDist;
      bestA = parsed.closestA;
      bestB = parsed.closestB;
      bestTarget = t;
    }
  }

  if (!Number.isFinite(bestDist)) bestDist = 0;
  bestStatus =
    bestDist <= 1e-5
      ? "intersecting"
      : bestDist < joint.minClearance
        ? "warn"
        : "clear";

  return {
    value,
    status: bestStatus,
    minDist: bestDist,
    closestA: bestA,
    closestB: bestB,
    hitPart: bestTarget,
  };
}

/**
 * Stateless articulation clearance sweep (`swing_clear` / `slide_clear`) with:
 * - exact nominal range endpoints `[min, max]`
 * - tolerance overtravel envelope `[min - tol, max + tol]`
 * - coupled multi-part follower transforms (gears, dual-jaw grippers)
 * - 7-step bisection hit-angle/distance localization
 */
export function runArticulationSweep(
  session: FormaSession,
  joint: JointConfig,
  existingParts: Set<string>,
  opts: { checkpointTag?: string; stepsOverride?: number; bisect?: boolean; focusValues?: number[] } = {}
): SweepResult | null {
  const checkpointTag = opts.checkpointTag ?? "__sweep_rest";
  if (!existingParts.has(joint.movingPart)) return null;

  const targets = [joint.targetPart, ...(joint.secondaryTargets ?? [])].filter(
    (t, idx, arr) => t !== joint.movingPart && existingParts.has(t) && arr.indexOf(t) === idx
  );
  if (targets.length === 0) return null;

  const t0 = nowMs();
  const lo = Math.min(joint.min, joint.max);
  const hi = Math.max(joint.min, joint.max);
  const values = opts.focusValues
    ? [...opts.focusValues].sort((a, b) => a - b)
    : buildSweepValues(joint, opts.stepsOverride);
  const samples: SweepSample[] = [];
  let bisectionEvals = 0;

  session.tx("checkpoint", checkpointTag);
  try {
    for (const v of values) {
      const zone: SweepSample["zone"] =
        v < lo - 1e-6 ? "tol_low" : v > hi + 1e-6 ? "tol_high" : "nominal";
      const res = evaluatePose(session, joint, targets, v, checkpointTag);
      samples.push({ ...res, zone });
    }

    let firstHitAt: number | null = null;
    let firstHitPoint: Vec3 | null = null;

    const doBisect = opts.bisect !== false;
    const nominalStartIdx = Math.max(
      0,
      samples.findIndex((s) => s.value >= lo - 1e-5)
    );
    const orderedPairs: Array<[SweepSample, SweepSample]> = [];
    for (let i = nominalStartIdx; i < samples.length - 1; i++) {
      orderedPairs.push([samples[i], samples[i + 1]]);
    }
    for (let i = nominalStartIdx; i > 0; i--) {
      orderedPairs.push([samples[i], samples[i - 1]]);
    }

    for (const [sClear, sHit] of orderedPairs) {
      if (sClear.status !== "intersecting" && sHit.status === "intersecting") {
        let a = sClear.value;
        let b = sHit.value;
        let lastA = sClear.closestA;
        let lastB = sClear.closestB;
        if (doBisect) {
          for (let k = 0; k < 7; k++) {
            const mid = (a + b) * 0.5;
            const probe = evaluatePose(session, joint, targets, mid, checkpointTag);
            bisectionEvals++;
            if (probe.status === "intersecting") {
              b = mid;
            } else {
              a = mid;
              if (probe.closestA && probe.closestB) {
                lastA = probe.closestA;
                lastB = probe.closestB;
              }
            }
          }
        }
        firstHitAt = b;
        if (lastA && lastB) {
          firstHitPoint = scaleVec3(addVec3(lastA, lastB), 0.5);
        }
        break;
      }
    }

    if (firstHitAt === null && samples.some((s) => s.status === "intersecting")) {
      const hit = samples.find((s) => s.status === "intersecting")!;
      firstHitAt = hit.value;
    }

    let minNominalDist = Infinity;
    let minNominalAt = lo;
    let minEnvelopeDist = Infinity;
    let minEnvelopeAt = lo;

    for (const s of samples) {
      if (s.minDist < minEnvelopeDist) {
        minEnvelopeDist = s.minDist;
        minEnvelopeAt = s.value;
      }
      if (s.zone === "nominal" && s.minDist < minNominalDist) {
        minNominalDist = s.minDist;
        minNominalAt = s.value;
      }
    }

    if (!Number.isFinite(minNominalDist)) minNominalDist = 0;
    if (!Number.isFinite(minEnvelopeDist)) minEnvelopeDist = 0;

    let safeMaxStroke = lo;
    for (let i = nominalStartIdx; i < samples.length; i++) {
      const s = samples[i];
      if (s.status === "intersecting" || s.minDist < joint.minClearance) {
        break;
      }
      safeMaxStroke = Math.min(hi, s.value);
    }
    if (firstHitAt !== null && firstHitAt > lo && firstHitAt < safeMaxStroke) {
      safeMaxStroke = firstHitAt;
    }

    const passNominal =
      minNominalDist >= joint.minClearance - 1e-6 &&
      !samples.some((s) => s.zone === "nominal" && s.status === "intersecting");
    const passEnvelope =
      minEnvelopeDist >= joint.minClearance - 1e-6 &&
      !samples.some((s) => s.status === "intersecting");

    return {
      joint,
      samples,
      minNominalDist,
      minNominalAt,
      minEnvelopeDist,
      minEnvelopeAt,
      firstHitAt,
      firstHitPoint,
      safeMaxStroke,
      passNominal,
      passEnvelope,
      elapsedMs: Number((nowMs() - t0).toFixed(2)),
      bisectionEvals,
    };
  } finally {
    session.tx("rollback", checkpointTag);
  }
}

export function evaluateContracts(
  session: FormaSession,
  contracts: ParsedContract[],
  obs: FormaObservation,
  lint: FormaLintReport,
  features: Record<string, FormaFeaturesReport["features"]>,
  activeSweep: SweepResult | null,
  unit: ModelUnit
): ContractResult[] {
  const results: ContractResult[] = [];
  const partSet = new Set(Object.keys(obs.parts));

  for (const c of contracts) {
    const t0 = nowMs();

    if (c.kind === "watertight") {
      const entries = Object.entries(obs.parts);
      const failing = entries.filter(
        ([, inv]) => !inv.watertight || inv.non_manifold_edges > 0 || inv.boundary_edges > 0
      );
      const passed = entries.length > 0 && failing.length === 0;
      results.push({
        contract: c,
        passed,
        actualLabel: passed ? `${entries.length}/${entries.length} WT` : `${failing.length} open`,
        expectedLabel: "all WT, NM=0",
        deltaLabel: passed ? "0 defects" : failing.map(([n]) => n).join(", "),
        actualValue: failing.length,
        elapsedMs: Number((nowMs() - t0).toFixed(2)),
        detail: passed
          ? "Every named solid is strictly closed and manifold."
          : `Non-manifold parts: ${failing.map(([n]) => n).join(", ")}`,
      });
      continue;
    }

    if (c.kind === "no_intersections") {
      const clashes = lint.contacts.filter((k) => k.kind === "Intersecting");
      const passed = clashes.length === 0;
      results.push({
        contract: c,
        passed,
        actualLabel: `${clashes.length} clash${clashes.length === 1 ? "" : "es"}`,
        expectedLabel: "0 clashes",
        deltaLabel: passed ? "clear" : clashes.map((k) => `${k.a}/${k.b}`).join(", "),
        actualValue: clashes.length,
        elapsedMs: Number((nowMs() - t0).toFixed(2)),
        detail: passed
          ? "No volumetric rest-pose intersections detected by BVH contact graph."
          : `Intersecting pairs: ${clashes.map((k) => `${k.a} <-> ${k.b}`).join("; ")}`,
      });
      continue;
    }

    if (c.kind === "grounded" && c.partA) {
      const inv = obs.parts[c.partA];
      const targetZ = c.z ?? 0;
      if (!inv) {
        results.push({
          contract: c,
          passed: false,
          actualLabel: "missing",
          expectedLabel: `z=${fmtNum(targetZ)} ${unit}`,
          deltaLabel: "not found",
          actualValue: null,
          elapsedMs: Number((nowMs() - t0).toFixed(2)),
          detail: `Part "${c.partA}" does not exist in scene.`,
        });
        continue;
      }
      const zMin = inv.bbox_min[2];
      const delta = zMin - targetZ;
      const passed = Math.abs(delta) <= 0.05;
      results.push({
        contract: c,
        passed,
        actualLabel: `${fmtNum(zMin, 3)} ${unit}`,
        expectedLabel: `${fmtNum(targetZ, 2)} ${unit}`,
        deltaLabel: `${delta >= 0 ? "+" : ""}${fmtNum(delta, 3)} ${unit}`,
        actualValue: zMin,
        elapsedMs: Number((nowMs() - t0).toFixed(2)),
        detail: passed
          ? `"${c.partA}" rests cleanly on datum Z = ${fmtNum(targetZ, 2)} ${unit}.`
          : `"${c.partA}" bottom Z is offset by ${fmtNum(delta, 3)} ${unit}.`,
      });
      continue;
    }

    if (c.kind === "clearance" && c.partA && c.partB && c.op && c.expected !== undefined) {
      if (!partSet.has(c.partA) || !partSet.has(c.partB)) {
        results.push({
          contract: c,
          passed: false,
          actualLabel: "missing",
          expectedLabel: `${c.op} ${fmtNum(c.expected, 2)} ${unit}`,
          deltaLabel: "n/a",
          actualValue: null,
          elapsedMs: Number((nowMs() - t0).toFixed(2)),
          detail: `Part "${c.partA}" or "${c.partB}" missing.`,
        });
        continue;
      }
      const qObs = session.eval(`clearance(${c.partA}, ${c.partB})`, { strict: false });
      const parsed = parseClearanceForPair(qObs.text, c.partA, c.partB);
      const actual = parsed.status === "intersecting" ? 0 : parsed.minDist;
      const passed = parsed.status !== "intersecting" && evalCompare(actual, c.op, c.expected);
      const delta = actual - c.expected;
      results.push({
        contract: c,
        passed,
        actualLabel:
          parsed.status === "intersecting" ? "CLASH (0.00)" : `${fmtNum(actual, 3)} ${unit}`,
        expectedLabel: `${c.op} ${fmtNum(c.expected, 2)} ${unit}`,
        deltaLabel: `${delta >= 0 ? "+" : ""}${fmtNum(delta, 3)} ${unit}`,
        actualValue: actual,
        elapsedMs: Number((nowMs() - t0).toFixed(2)),
        detail:
          parsed.status === "intersecting"
            ? `${c.partA} and ${c.partB} interpenetrate at rest pose.`
            : `Rest-pose minimum BVH distance between ${c.partA} and ${c.partB}.`,
      });
      continue;
    }

    if (c.kind === "section_loops" && c.partA && c.z !== undefined && c.op && c.expected !== undefined) {
      if (!partSet.has(c.partA)) {
        results.push({
          contract: c,
          passed: false,
          actualLabel: "missing",
          expectedLabel: `${c.op} ${c.expected}`,
          deltaLabel: "n/a",
          actualValue: null,
          elapsedMs: Number((nowMs() - t0).toFixed(2)),
          detail: `Part "${c.partA}" missing.`,
        });
        continue;
      }
      const qObs = session.eval(`section(${c.partA}, ${c.z})`, { strict: false });
      const sec = parseSectionLine(qObs.text, c.partA);
      const loops = sec?.loops ?? 0;
      const passed = evalCompare(loops, c.op, c.expected);
      const delta = loops - c.expected;
      results.push({
        contract: c,
        passed,
        actualLabel: `${loops} loops`,
        expectedLabel: `${c.op} ${c.expected} loops`,
        deltaLabel: delta === 0 ? "exact" : `${delta > 0 ? "+" : ""}${delta}`,
        actualValue: loops,
        elapsedMs: Number((nowMs() - t0).toFixed(2)),
        detail: sec
          ? `Slice Z=${fmtNum(c.z, 2)} ${unit}: area ${fmtNum(sec.area, 1)} ${unit}^2, perimeter ${fmtNum(sec.perimeter, 1)} ${unit}.`
          : `No cross-section loop found at Z=${fmtNum(c.z, 2)} ${unit}.`,
      });
      continue;
    }

    if (c.kind === "wall_min" && c.partA && c.op && c.expected !== undefined) {
      const wt = features[c.partA]?.wall_thickness;
      if (!wt) {
        results.push({
          contract: c,
          passed: false,
          actualLabel: "n/a",
          expectedLabel: `${c.op} ${fmtNum(c.expected, 2)} ${unit}`,
          deltaLabel: "no samples",
          actualValue: null,
          elapsedMs: Number((nowMs() - t0).toFixed(2)),
          detail: `No inward-ray wall thickness samples for "${c.partA}".`,
        });
        continue;
      }
      const actual = wt.p01;
      const passed = evalCompare(actual, c.op, c.expected);
      const delta = actual - c.expected;
      results.push({
        contract: c,
        passed,
        actualLabel: `${fmtNum(actual, 2)} ${unit}`,
        expectedLabel: `${c.op} ${fmtNum(c.expected, 2)} ${unit}`,
        deltaLabel: `${delta >= 0 ? "+" : ""}${fmtNum(delta, 2)} ${unit}`,
        actualValue: actual,
        elapsedMs: Number((nowMs() - t0).toFixed(2)),
        detail: `p01=${fmtNum(wt.p01, 2)}, min=${fmtNum(wt.min, 2)}, med=${fmtNum(wt.median, 2)} ${unit} (${wt.samples} rays).`,
      });
      continue;
    }

    if (
      (c.kind === "swing_clear" || c.kind === "slide_clear") &&
      c.partA &&
      c.partB &&
      c.op &&
      c.expected !== undefined
    ) {
      const wantKind = c.kind === "swing_clear" ? "revolute" : "prismatic";
      const reuse =
        activeSweep &&
        activeSweep.joint.kind === wantKind &&
        activeSweep.joint.movingPart === c.partA &&
        activeSweep.joint.targetPart === c.partB &&
        Math.abs(activeSweep.joint.max - (c.max ?? activeSweep.joint.max)) < 0.01 &&
        Math.abs(activeSweep.joint.tol - (c.tol ?? activeSweep.joint.tol)) < 0.01;

      const sweep = reuse
        ? activeSweep
        : runArticulationSweep(
            session,
            {
              id: c.id,
              label: c.raw,
              kind: wantKind,
              movingPart: c.partA,
              targetPart: c.partB,
              origin: c.origin ?? [0, 0, 0],
              axis: normalizeVec3(c.axis ?? c.dir ?? [0, 0, 1]),
              min: c.min ?? 0,
              max: c.max ?? (wantKind === "revolute" ? 90 : 30),
              tol: c.tol ?? 0,
              minClearance: c.expected,
              steps: 20,
            },
            partSet,
            { checkpointTag: "__contract_rest" }
          );

      if (!sweep) {
        results.push({
          contract: c,
          passed: false,
          actualLabel: "missing",
          expectedLabel: `${c.op} ${fmtNum(c.expected, 2)} ${unit}`,
          deltaLabel: "n/a",
          actualValue: null,
          elapsedMs: Number((nowMs() - t0).toFixed(2)),
          detail: `Unable to sweep ${c.partA} against ${c.partB}.`,
        });
        continue;
      }

      const unitSym = wantKind === "revolute" ? "deg" : unit;
      const actual = sweep.minEnvelopeDist;
      const hasHit = sweep.samples.some((s) => s.status === "intersecting");
      const passed = !hasHit && evalCompare(actual, c.op, c.expected);
      const delta = actual - c.expected;
      results.push({
        contract: c,
        passed,
        actualLabel: hasHit
          ? `HIT @ ${fmtNum(sweep.firstHitAt ?? sweep.minEnvelopeAt, 1)} ${unitSym}`
          : `${fmtNum(actual, 3)} ${unit}`,
        expectedLabel: `${c.op} ${fmtNum(c.expected, 2)} ${unit}`,
        deltaLabel: `${delta >= 0 ? "+" : ""}${fmtNum(delta, 3)} ${unit}`,
        actualValue: actual,
        elapsedMs: reuse ? sweep.elapsedMs : Number((nowMs() - t0).toFixed(2)),
        detail: hasHit
          ? `Collision begins at ${fmtNum(sweep.firstHitAt ?? sweep.minEnvelopeAt, 2)} ${unitSym} inside [${fmtNum(sweep.joint.min - sweep.joint.tol, 1)}, ${fmtNum(sweep.joint.max + sweep.joint.tol, 1)}] ${unitSym} envelope.`
          : `Envelope min ${fmtNum(actual, 3)} ${unit} at ${fmtNum(sweep.minEnvelopeAt, 1)} ${unitSym} (incl. +/-${fmtNum(sweep.joint.tol, 1)} ${unitSym} tol).`,
      });
    }
  }

  return results;
}

function pearsonCorrelation(xs: number[], ys: number[]): number {
  const n = xs.length;
  if (n < 3) return 0;
  let mx = 0;
  let my = 0;
  for (let i = 0; i < n; i++) {
    mx += xs[i];
    my += ys[i];
  }
  mx /= n;
  my /= n;
  let num = 0;
  let dx = 0;
  let dy = 0;
  for (let i = 0; i < n; i++) {
    const a = xs[i] - mx;
    const b = ys[i] - my;
    num += a * b;
    dx += a * a;
    dy += b * b;
  }
  if (dx < 1e-12 || dy < 1e-12) return 0;
  return num / Math.sqrt(dx * dy);
}

export class FormaKineKernel {
  private engine: FormaEngine;
  private session: FormaSession;
  private revision = 0;

  constructor(engine: FormaEngine) {
    this.engine = engine;
    this.session = engine.createSession();
  }

  insertAsset(name: string, bytes: Uint8Array): string {
    return this.session.insertAsset(name, bytes);
  }

  resetSession(): void {
    this.session.free();
    this.session = this.engine.createSession();
  }

  dispose(): void {
    this.session.free();
  }

  analyze(
    code: string,
    joint: JointConfig | null,
    opts: { includeGlb?: boolean; sweepSteps?: number } = {}
  ): BuildAnalysis {
    const unit = parseUnit(code);
    const mpu = metersPerUnit(unit);
    const params = parseParams(code, unit);
    const tokenEstimate = estimateTokens(code);
    const { executableCode, contracts } = splitExecutableAndContracts(code);

    const t0 = nowMs();
    this.session.tx("reset", "root");

    try {
      const obs = this.session.eval(executableCode, { strict: true, unit });
      const evalMs = Number((nowMs() - t0).toFixed(2));
      const lint = this.session.lint({ includeRawBox: false });

      const features: Record<string, FormaFeaturesReport["features"]> = {};
      const partNames = Object.keys(obs.parts);
      for (const name of partNames) {
        try {
          const rep = this.session.features(name);
          features[name] = rep.features;
        } catch {
          // Skip tiny/non-analytic shapes cleanly
        }
      }

      const detectedJoints = discoverJoints(features);
      const partSet = new Set(partNames);

      let glbBytes: Uint8Array | null = null;
      if (opts.includeGlb !== false && partNames.length > 0) {
        glbBytes = this.session.exportSceneBytes("glb");
      }

      const sweep = joint
        ? runArticulationSweep(this.session, joint, partSet, {
            checkpointTag: "__rest",
            stepsOverride: opts.sweepSteps,
            bisect: true,
          })
        : null;

      const contractResults = evaluateContracts(
        this.session,
        contracts,
        obs,
        lint,
        features,
        sweep,
        unit
      );

      this.revision++;

      return {
        ok: true,
        unit,
        metersPerUnit: mpu,
        code,
        tokenEstimate,
        evalMs,
        observation: obs,
        lint,
        features,
        detectedJoints,
        params,
        glbBytes,
        sweep,
        contracts: contractResults,
        allContractsPass: contractResults.every((r) => r.passed),
        revision: this.revision,
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return {
        ok: false,
        error: message,
        unit,
        metersPerUnit: mpu,
        code,
        tokenEstimate,
        evalMs: Number((nowMs() - t0).toFixed(2)),
        observation: null,
        lint: null,
        features: {},
        detectedJoints: [],
        params,
        glbBytes: null,
        sweep: null,
        contracts: [],
        allContractsPass: false,
        revision: this.revision,
      };
    }
  }

  resweep(code: string, joint: JointConfig): {
    sweep: SweepResult | null;
    contracts: ContractResult[];
    allContractsPass: boolean;
  } {
    const unit = parseUnit(code);
    const { contracts } = splitExecutableAndContracts(code);
    const obs = this.session.inspect();
    const lint = this.session.lint({ includeRawBox: false });
    const features: Record<string, FormaFeaturesReport["features"]> = {};
    for (const name of Object.keys(obs.parts)) {
      try {
        features[name] = this.session.features(name).features;
      } catch {
        // ignore
      }
    }
    const sweep = runArticulationSweep(this.session, joint, new Set(Object.keys(obs.parts)), {
      checkpointTag: "__rest",
      bisect: true,
    });
    const contractResults = evaluateContracts(
      this.session,
      contracts,
      obs,
      lint,
      features,
      sweep,
      unit
    );
    return {
      sweep,
      contracts: contractResults,
      allContractsPass: contractResults.every((r) => r.passed),
    };
  }

  probePose(joint: JointConfig, value: number): SweepSample | null {
    const obs = this.session.inspect();
    const existing = new Set(Object.keys(obs.parts));
    if (!existing.has(joint.movingPart)) return null;
    const targets = [joint.targetPart, ...(joint.secondaryTargets ?? [])].filter(
      (t, idx, arr) => t !== joint.movingPart && existing.has(t) && arr.indexOf(t) === idx
    );
    if (targets.length === 0) return null;
    const lo = Math.min(joint.min, joint.max);
    const hi = Math.max(joint.min, joint.max);
    const zone: SweepSample["zone"] =
      value < lo - 1e-6 ? "tol_low" : value > hi + 1e-6 ? "tol_high" : "nominal";
    this.session.tx("checkpoint", "__probe_rest");
    try {
      const res = evaluatePose(this.session, joint, targets, value, "__probe_rest");
      return { ...res, zone };
    } finally {
      this.session.tx("rollback", "__probe_rest");
    }
  }

  querySection(z: number): SectionQueryResult[] {
    const obs = this.session.inspect();
    const names = Object.keys(obs.parts);
    if (names.length === 0) return [];
    const stmts = names.map((n) => `section(${n}, ${z.toFixed(4)})`).join("\n");
    const out = this.session.eval(stmts, { strict: false });
    const rows: SectionQueryResult[] = [];
    for (const n of names) {
      const parsed = parseSectionLine(out.text, n);
      if (parsed && parsed.loops > 0) {
        rows.push({ part: n, z, ...parsed });
      }
    }
    return rows;
  }

  exportArtifact(
    format: "glb" | "step" | "3mf" | "stl" | "obj" | "svg" | "png",
    opts: { size?: number; view?: string; pose?: { joint: JointConfig; value: number } } = {}
  ): { bytes: Uint8Array; elapsedMs: number } {
    const t0 = nowMs();
    const usePose = opts.pose && Math.abs(opts.pose.value) > 1e-5;
    if (usePose && opts.pose) {
      this.session.tx("checkpoint", "__export_rest");
      const { joint, value } = opts.pose;
      const stmts: string[] = [];
      const mainStmt = buildPartTransformPipe(
        joint.movingPart,
        joint.kind,
        joint.origin,
        joint.axis,
        value
      );
      if (mainStmt) stmts.push(mainStmt);
      if (joint.coupled) {
        for (const f of joint.coupled) {
          const fStmt = buildPartTransformPipe(
            f.part,
            f.kind,
            f.origin,
            f.axis,
            value * f.ratio
          );
          if (fStmt) stmts.push(fStmt);
        }
      }
      if (stmts.length > 0) {
        this.session.eval(stmts.join("\n"), { strict: false });
      }
    }

    try {
      let bytes: Uint8Array;
      if (format === "png") {
        bytes = this.session.exportScenePngBytes(opts.size ?? 640, opts.view ?? "quad");
      } else if (format === "svg") {
        bytes = new TextEncoder().encode(this.session.exportSceneSvg());
      } else {
        bytes = this.session.exportSceneBytes(format);
      }
      return { bytes, elapsedMs: Number((nowMs() - t0).toFixed(2)) };
    } finally {
      if (usePose) {
        this.session.tx("rollback", "__export_rest");
      }
    }
  }

  /**
   * Deterministic transactional auto-rectification (bisection search under strict manifold gate).
   * Returns beforeSweep, beforeGlbBytes (for 3D ghost overlay), unified diff, and iteration trace.
   */
  autoRectify(
    code: string,
    baseJoint: JointConfig,
    target: RectifyTarget,
    resolveJoint?: (scalars: Record<string, number>) => JointConfig,
    opts: { includeBeforeGlb?: boolean; extraMargin?: number } = {}
  ): RectifyResult {
    const tStart = nowMs();
    const unit = parseUnit(code);
    const params = parseParams(code, unit);
    const paramMeta = params.find((p) => p.name === target.param);
    const paramUnit = paramMeta?.unit ?? unit;
    const scalars0 = extractScalarMap(code);
    const beforeValue = scalars0[target.param];

    if (beforeValue === undefined) {
      return {
        success: false,
        param: target.param,
        changes: [],
        beforeValue: 0,
        afterValue: 0,
        beforeMinDist: 0,
        afterMinDist: 0,
        beforeHitAt: null,
        afterHitAt: null,
        iterations: [],
        totalMs: Number((nowMs() - tStart).toFixed(2)),
        updatedCode: code,
        unifiedDiff: "",
        message: `Scalar parameter "${target.param}" was not found in script.`,
        beforeSweep: null,
        beforeGlbBytes: null,
        analysis: null,
      };
    }

    const beforeAnalysis = this.analyze(code, baseJoint, {
      includeGlb: opts.includeBeforeGlb !== false,
    });
    const beforeSweep = beforeAnalysis.sweep;
    const beforeGlbBytes = beforeAnalysis.glbBytes ? beforeAnalysis.glbBytes.slice() : null;
    const beforeMinDist = beforeSweep?.minEnvelopeDist ?? 0;
    const beforeHitAt = beforeSweep?.firstHitAt ?? null;
    const required = baseJoint.minClearance + (opts.extraMargin ?? 0);
    const margin = Math.max(0.015, required * 0.04);

    if (
      beforeAnalysis.ok &&
      beforeSweep &&
      beforeSweep.minEnvelopeDist >= required - 1e-6 &&
      !beforeSweep.samples.some((s) => s.status === "intersecting")
    ) {
      const full = this.analyze(code, baseJoint, { includeGlb: true });
      return {
        success: true,
        param: target.param,
        changes: [],
        beforeValue,
        afterValue: beforeValue,
        beforeMinDist,
        afterMinDist: beforeMinDist,
        beforeHitAt,
        afterHitAt: beforeHitAt,
        iterations: [],
        totalMs: Number((nowMs() - tStart).toFixed(2)),
        updatedCode: code,
        unifiedDiff: "",
        message: `Envelope already clears >= ${fmtNum(required, 2)} ${unit} (min ${fmtNum(beforeMinDist, 3)} ${unit}).`,
        beforeSweep,
        beforeGlbBytes: null,
        analysis: full,
      };
    }

    const iterations: RectifyIteration[] = [];
    const evalCandidate = (
      val: number,
      stepsOverride = 14
    ): { passed: boolean; dist: number; hitAt: number | null; watertight: boolean } => {
      const t0 = nowMs();
      const candCode = updateParamInCode(code, target.param, val);
      const candScalars = { ...scalars0, [target.param]: val };
      const candJoint = resolveJoint
        ? {
            ...resolveJoint(candScalars),
            min: baseJoint.min,
            max: baseJoint.max,
            tol: baseJoint.tol,
            minClearance: baseJoint.minClearance,
            steps: baseJoint.steps,
          }
        : baseJoint;
      const { executableCode } = splitExecutableAndContracts(candCode);
      this.session.tx("reset", "root");
      try {
        const obs = this.session.eval(executableCode, { strict: true, unit });
        const lint = this.session.lint({ includeRawBox: false });
        const hasRestClash = lint.contacts.some(
          (k) =>
            k.kind === "Intersecting" &&
            (k.a === candJoint.movingPart || k.b === candJoint.movingPart)
        );
        const sweep = runArticulationSweep(
          this.session,
          candJoint,
          new Set(Object.keys(obs.parts)),
          { checkpointTag: "__rect_rest", stepsOverride, bisect: false }
        );
        const dist = !sweep || hasRestClash ? 0 : sweep.minEnvelopeDist;
        const hitAt = sweep?.firstHitAt ?? null;
        const passed =
          !hasRestClash &&
          !!sweep &&
          sweep.minEnvelopeDist >= required + margin &&
          !sweep.samples.some((s) => s.status === "intersecting");
        iterations.push({
          iter: iterations.length + 1,
          value: Number(val.toFixed(3)),
          minEnvelopeDist: Number(dist.toFixed(4)),
          firstHitAt: hitAt !== null ? Number(hitAt.toFixed(2)) : null,
          passed,
          watertight: true,
          evalMs: Number((nowMs() - t0).toFixed(1)),
        });
        return { passed, dist, hitAt, watertight: true };
      } catch {
        iterations.push({
          iter: iterations.length + 1,
          value: Number(val.toFixed(3)),
          minEnvelopeDist: 0,
          firstHitAt: null,
          passed: false,
          watertight: false,
          evalMs: Number((nowMs() - t0).toFixed(1)),
        });
        return { passed: false, dist: 0, hitAt: null, watertight: false };
      }
    };

    const searchDirections: Array<"up" | "down"> =
      target.direction === "up"
        ? ["up"]
        : target.direction === "down"
          ? ["down"]
          : ["up", "down"];

    let bestSolution: number | null = null;
    let bestDelta = Infinity;

    for (const dir of searchDirections) {
      const bound = dir === "up" ? target.max : target.min;
      if (Math.abs(bound - beforeValue) < target.step * 0.5) continue;

      let passBound: number | null = null;
      let failBound = beforeValue;
      const endCheck = evalCandidate(bound, 12);
      if (endCheck.passed) {
        passBound = bound;
      } else {
        for (const frac of [0.25, 0.5, 0.75]) {
          const probeV = beforeValue + (bound - beforeValue) * frac;
          const p = evalCandidate(probeV, 12);
          if (p.passed) {
            passBound = probeV;
            break;
          }
          failBound = probeV;
        }
      }

      if (passBound === null) continue;

      let loFail = failBound;
      let hiPass = passBound;
      for (let k = 0; k < 8; k++) {
        if (Math.abs(hiPass - loFail) <= target.step * 0.65) break;
        const mid = (loFail + hiPass) * 0.5;
        const r = evalCandidate(mid, 14);
        if (r.passed) {
          hiPass = mid;
        } else {
          loFail = mid;
        }
      }

      const snapped =
        dir === "up"
          ? Math.min(target.max, Math.ceil(hiPass / target.step) * target.step)
          : Math.max(target.min, Math.floor(hiPass / target.step) * target.step);

      const finalVal = Number(snapped.toFixed(3));
      const d = Math.abs(finalVal - beforeValue);
      if (d < bestDelta) {
        bestDelta = d;
        bestSolution = finalVal;
      }
    }

    if (bestSolution === null) {
      const restored = this.analyze(code, baseJoint, { includeGlb: true });
      return {
        success: false,
        param: target.param,
        changes: [],
        beforeValue,
        afterValue: beforeValue,
        beforeMinDist,
        afterMinDist: beforeMinDist,
        beforeHitAt,
        afterHitAt: beforeHitAt,
        iterations,
        totalMs: Number((nowMs() - tStart).toFixed(2)),
        updatedCode: code,
        unifiedDiff: "",
        message: `No watertight solution found for ${target.param} within [${target.min}, ${target.max}].`,
        beforeSweep,
        beforeGlbBytes: null,
        analysis: restored,
      };
    }

    let chosen = bestSolution;
    let updatedCode = updateParamInCode(code, target.param, chosen);
    let finalJoint = resolveJoint
      ? {
          ...resolveJoint({ ...scalars0, [target.param]: chosen }),
          min: baseJoint.min,
          max: baseJoint.max,
          tol: baseJoint.tol,
          minClearance: baseJoint.minClearance,
          steps: baseJoint.steps,
        }
      : baseJoint;
    let finalAnalysis = this.analyze(updatedCode, finalJoint, { includeGlb: true });

    for (let nudge = 0; nudge < 3; nudge++) {
      if (
        finalAnalysis.ok &&
        finalAnalysis.sweep &&
        finalAnalysis.sweep.minEnvelopeDist >= required - 1e-6 &&
        !finalAnalysis.sweep.samples.some((s) => s.status === "intersecting")
      ) {
        break;
      }
      const stepSign = chosen >= beforeValue ? 1 : -1;
      const next = Number(
        Math.max(target.min, Math.min(target.max, chosen + stepSign * target.step)).toFixed(3)
      );
      if (next === chosen) break;
      chosen = next;
      updatedCode = updateParamInCode(code, target.param, chosen);
      finalJoint = resolveJoint
        ? {
            ...resolveJoint({ ...scalars0, [target.param]: chosen }),
            min: baseJoint.min,
            max: baseJoint.max,
            tol: baseJoint.tol,
            minClearance: baseJoint.minClearance,
            steps: baseJoint.steps,
          }
        : baseJoint;
      finalAnalysis = this.analyze(updatedCode, finalJoint, { includeGlb: true });
    }

    const afterMinDist = finalAnalysis.sweep?.minEnvelopeDist ?? 0;
    const afterHitAt = finalAnalysis.sweep?.firstHitAt ?? null;
    const success = Boolean(
      finalAnalysis.ok &&
        finalAnalysis.sweep &&
        finalAnalysis.sweep.minEnvelopeDist >= required - 1e-6 &&
        !finalAnalysis.sweep.samples.some((s) => s.status === "intersecting")
    );

    const changes: ParamChange[] =
      Math.abs(chosen - beforeValue) > 1e-6
        ? [{ param: target.param, before: beforeValue, after: chosen, unit: paramUnit }]
        : [];
    const unifiedDiff = buildUnifiedDiff(code, updatedCode);

    return {
      success,
      param: target.param,
      changes,
      beforeValue,
      afterValue: chosen,
      beforeMinDist,
      afterMinDist,
      beforeHitAt,
      afterHitAt,
      iterations,
      totalMs: Number((nowMs() - tStart).toFixed(2)),
      updatedCode,
      unifiedDiff,
      message: success
        ? `Adjusted ${target.param}: ${fmtNum(beforeValue, 2)} -> ${fmtNum(chosen, 2)} ${paramUnit} (${iterations.length} evals). Envelope min clearance is now ${fmtNum(afterMinDist, 3)} ${unit}.`
        : `Closest valid ${target.param}=${fmtNum(chosen, 2)} reached ${fmtNum(afterMinDist, 3)} ${unit} (below target ${fmtNum(required, 2)} ${unit}).`,
      beforeSweep,
      beforeGlbBytes,
      analysis: finalAnalysis,
    };
  }

  /**
   * Real Monte Carlo manufacturing tolerance stack-up & first-pass assembly yield simulator.
   * Perturbs all top-level scalar parameters simultaneously using Gaussian 3-sigma distributions
   * matching real FDM / SLS / SLA / CNC process tolerances + systematic radial bore shrink.
   * Computes Yield %, Cpk, P05/P50/P95, worst-case parameter corner, histogram, and sensitivity tornado.
   */
  runToleranceStudy(
    code: string,
    baseJoint: JointConfig,
    profile: ProcessProfile,
    opts: {
      samples?: number;
      seed?: number;
      resolveJoint?: (scalars: Record<string, number>) => JointConfig;
      onProgress?: (done: number, total: number) => void;
    } = {}
  ): ToleranceStudyResult {
    const t0 = nowMs();
    const unit = parseUnit(code);
    const sampleCount = Math.max(8, Math.min(80, opts.samples ?? 28));
    const seed = opts.seed ?? 202612;
    const rng = mulberry32(seed);
    const params = parseParams(code, unit);
    const baseScalars = extractScalarMap(code);
    const required = baseJoint.minClearance;

    // Identify nominal baseline & tightest critical stroke poses so each trial stays fast & accurate
    const nom = this.analyze(code, baseJoint, { includeGlb: false, sweepSteps: 18 });
    const nomSweep = nom.sweep;
    const nominalMinDist = nomSweep?.minEnvelopeDist ?? 0;

    // Build smart focused pose list around tightest 5 nominal samples + exact endpoints
    const lo = Math.min(baseJoint.min, baseJoint.max);
    const hi = Math.max(baseJoint.min, baseJoint.max);
    const tol = Math.max(0, baseJoint.tol);
    const poseSet = new Set<number>([lo - tol, lo, (lo + hi) * 0.5, hi, hi + tol]);
    if (nomSweep) {
      const sorted = [...nomSweep.samples].sort((a, b) => a.minDist - b.minDist);
      for (const s of sorted.slice(0, 5)) {
        poseSet.add(s.value);
      }
      if (nomSweep.firstHitAt !== null) poseSet.add(nomSweep.firstHitAt);
    }
    const focusValues = Array.from(poseSet).sort((a, b) => a - b);

    const trials: ToleranceTrial[] = [];
    const paramDeltasMatrix: Record<string, number[]> = {};
    for (const p of params) paramDeltasMatrix[p.name] = [];
    const validDists: number[] = [];

    let passCount = 0;
    let warnCount = 0;
    let clashCount = 0;
    let rollbackCount = 0;
    let worstDist = Infinity;
    let bestDist = -Infinity;
    let worstDeltas: Record<string, number> = {};

    for (let i = 0; i < sampleCount; i++) {
      let candCode = code;
      const candScalars: Record<string, number> = { ...baseScalars };
      const deltas: Record<string, number> = {};

      for (const p of params) {
        const isAngle = p.unit === "deg";
        const sigma = (isAngle ? profile.angularTol : profile.linearTol) / 3.0;
        const isBoreClr = /clr|clear|gap|offset/i.test(p.name) && !isAngle;
        const bias = isBoreClr ? -profile.boreShrink : 0;
        // Scale tolerance gently for very fine gear module parameters
        const scale = p.name === "mod" ? 0.12 : 1.0;
        const delta = Number((bias + randNormal3(rng) * sigma * scale).toFixed(4));
        const val = Math.max(p.min - Math.abs(delta), Math.min(p.max + Math.abs(delta), p.value + delta));
        deltas[p.name] = Number((val - p.value).toFixed(4));
        candScalars[p.name] = val;
        candCode = updateParamInCode(candCode, p.name, val);
      }

      const candJoint = opts.resolveJoint
        ? {
            ...opts.resolveJoint(candScalars),
            min: baseJoint.min,
            max: baseJoint.max,
            tol: baseJoint.tol,
            minClearance: baseJoint.minClearance,
          }
        : baseJoint;

      const { executableCode } = splitExecutableAndContracts(candCode);
      this.session.tx("reset", "root");

      try {
        const obs = this.session.eval(executableCode, { strict: true, unit });
        const sweep = runArticulationSweep(
          this.session,
          candJoint,
          new Set(Object.keys(obs.parts)),
          { checkpointTag: "__mc_rest", focusValues, bisect: false }
        );
        const clashed = !sweep || sweep.samples.some((s) => s.status === "intersecting");
        const minDist = clashed ? 0 : (sweep?.minEnvelopeDist ?? 0);
        const passed = !clashed && minDist >= required - 1e-6;

        if (passed) passCount++;
        else if (clashed) clashCount++;
        else warnCount++;

        if (minDist < worstDist) {
          worstDist = minDist;
          worstDeltas = deltas;
        }
        if (minDist > bestDist) bestDist = minDist;

        for (const p of params) paramDeltasMatrix[p.name].push(deltas[p.name]);
        validDists.push(minDist);

        trials.push({
          index: i + 1,
          deltas,
          minDist: Number(minDist.toFixed(4)),
          passed,
          clashed,
          watertight: true,
        });
      } catch {
        rollbackCount++;
        clashCount++;
        trials.push({
          index: i + 1,
          deltas,
          minDist: 0,
          passed: false,
          clashed: true,
          watertight: false,
        });
      }

      opts.onProgress?.(i + 1, sampleCount);
    }

    // Restore clean nominal scene in session memory
    const { executableCode: origExec } = splitExecutableAndContracts(code);
    this.session.tx("reset", "root");
    try {
      this.session.eval(origExec, { strict: true, unit });
    } catch {
      // ignore
    }

    const sortedD = [...validDists].sort((a, b) => a - b);
    const n = sortedD.length;
    const meanDist = n > 0 ? sortedD.reduce((s, v) => s + v, 0) / n : 0;
    const variance =
      n > 1 ? sortedD.reduce((s, v) => s + (v - meanDist) ** 2, 0) / (n - 1) : 0;
    const stdDev = Math.sqrt(variance);
    const pct = (q: number) => (n === 0 ? 0 : sortedD[Math.min(n - 1, Math.max(0, Math.floor(q * (n - 1))))]);
    const p05Dist = pct(0.05);
    const p50Dist = pct(0.5);
    const p95Dist = pct(0.95);
    if (!Number.isFinite(worstDist)) worstDist = 0;
    if (!Number.isFinite(bestDist)) bestDist = 0;

    // One-sided lower capability index Cpl = (mean - LSL) / (3 * sigma)
    const cpk =
      stdDev > 1e-5
        ? (meanDist - required) / (3 * stdDev)
        : meanDist >= required
          ? 2.0
          : -1.0;

    // Histogram (10 crisp bins covering [0, max(bestDist, required * 1.35)])
    const binCount = 10;
    const hMax = Math.max(bestDist * 1.05, required * 1.4, 0.5);
    const binW = hMax / binCount;
    const histogram: ToleranceStudyResult["histogram"] = [];
    for (let b = 0; b < binCount; b++) {
      const bMin = b * binW;
      const bMax = (b + 1) * binW;
      const count = sortedD.filter((d) =>
        b === binCount - 1 ? d >= bMin && d <= bMax + 1e-6 : d >= bMin && d < bMax
      ).length;
      const mid = (bMin + bMax) * 0.5;
      const status: "clash" | "warn" | "clear" =
        b === 0 && sortedD.some((d) => d <= 1e-4)
          ? "clash"
          : mid < required
            ? "warn"
            : "clear";
      histogram.push({
        binMin: Number(bMin.toFixed(3)),
        binMax: Number(bMax.toFixed(3)),
        count,
        status,
      });
    }

    // Variance-contribution sensitivity tornado using Pearson r^2 across valid trials
    const rawSens = params.map((p) => {
      const xs = paramDeltasMatrix[p.name];
      const r = pearsonCorrelation(xs, validDists);
      const halfSpan = p.unit === "deg" ? profile.angularTol : profile.linearTol;
      return {
        param: p.name,
        label: p.label,
        correlation: Number(r.toFixed(3)),
        r2: r * r,
        deltaWorst: Number((r * stdDev * 2 * (halfSpan > 0 ? 1 : 0)).toFixed(3)),
      };
    });
    const r2Sum = rawSens.reduce((s, x) => s + x.r2, 0) || 1;
    const sensitivities: ParamSensitivity[] = rawSens
      .map((x) => ({
        param: x.param,
        label: x.label,
        correlation: x.correlation,
        sharePct: Math.round((x.r2 / r2Sum) * 100),
        deltaWorst: x.deltaWorst,
      }))
      .sort((a, b) => b.sharePct - a.sharePct);

    return {
      profile,
      sampleCount,
      seed,
      requiredClearance: required,
      nominalMinDist,
      yieldPct: Number(((passCount / sampleCount) * 100).toFixed(1)),
      clashRatePct: Number(((clashCount / sampleCount) * 100).toFixed(1)),
      passCount,
      warnCount,
      clashCount,
      rollbackCount,
      meanDist: Number(meanDist.toFixed(4)),
      stdDev: Number(stdDev.toFixed(4)),
      p05Dist: Number(p05Dist.toFixed(4)),
      p50Dist: Number(p50Dist.toFixed(4)),
      p95Dist: Number(p95Dist.toFixed(4)),
      worstDist: Number(worstDist.toFixed(4)),
      bestDist: Number(bestDist.toFixed(4)),
      cpk: Number(Math.max(-3, Math.min(5, cpk)).toFixed(2)),
      worstDeltas,
      histogram,
      sensitivities,
      trials,
      elapsedMs: Number((nowMs() - t0).toFixed(1)),
    };
  }

  /**
   * Real 2D parametric feasibility & volume-Pareto design-space heatmap.
   * Evaluates a gridSize x gridSize matrix of (paramX, paramY) pairs through strict forma.wasm + BVH sweep.
   */
  runDesignSpaceMap(
    code: string,
    baseJoint: JointConfig,
    paramXName: string,
    paramYName: string,
    opts: {
      gridSize?: number;
      resolveJoint?: (scalars: Record<string, number>) => JointConfig;
      onProgress?: (done: number, total: number) => void;
    } = {}
  ): DesignSpaceResult {
    const t0 = nowMs();
    const unit = parseUnit(code);
    const gridSize = Math.max(4, Math.min(9, opts.gridSize ?? 6));
    const params = parseParams(code, unit);
    const pX = params.find((p) => p.name === paramXName) ?? params[0];
    const pY = params.find((p) => p.name === paramYName && p.name !== pX?.name) ?? params[1] ?? params[0];
    const baseScalars = extractScalarMap(code);
    const required = baseJoint.minClearance;

    const linspace = (min: number, max: number, n: number) => {
      const out: number[] = [];
      for (let i = 0; i < n; i++) {
        out.push(Number((min + ((max - min) * i) / Math.max(1, n - 1)).toFixed(3)));
      }
      return out;
    };

    const xValues = linspace(pX.min, pX.max, gridSize);
    const yValues = linspace(pY.min, pY.max, gridSize);
    const cells: DesignSpaceCell[] = [];
    const total = gridSize * gridSize;
    let done = 0;

    let optimalCell: DesignSpaceCell | null = null;
    let bestNormDist = Infinity;
    let lightestCell: DesignSpaceCell | null = null;
    const xSpan = Math.max(1e-6, pX.max - pX.min);
    const ySpan = Math.max(1e-6, pY.max - pY.min);

    for (let iy = 0; iy < gridSize; iy++) {
      const yVal = yValues[iy];
      for (let ix = 0; ix < gridSize; ix++) {
        const xVal = xValues[ix];
        let candCode = updateParamInCode(code, pX.name, xVal);
        if (pY.name !== pX.name) {
          candCode = updateParamInCode(candCode, pY.name, yVal);
        }
        const candScalars = { ...baseScalars, [pX.name]: xVal, [pY.name]: yVal };
        const candJoint = opts.resolveJoint
          ? {
              ...opts.resolveJoint(candScalars),
              min: baseJoint.min,
              max: baseJoint.max,
              tol: baseJoint.tol,
              minClearance: baseJoint.minClearance,
            }
          : baseJoint;

        const { executableCode } = splitExecutableAndContracts(candCode);
        this.session.tx("reset", "root");

        let cell: DesignSpaceCell;
        try {
          const obs = this.session.eval(executableCode, { strict: true, unit });
          const vol = Object.values(obs.parts).reduce((s, p) => s + p.volume, 0);
          const sweep = runArticulationSweep(
            this.session,
            candJoint,
            new Set(Object.keys(obs.parts)),
            { checkpointTag: "__ds_rest", stepsOverride: 10, bisect: false }
          );
          const clashed = !sweep || sweep.samples.some((s) => s.status === "intersecting");
          const minDist = clashed ? 0 : (sweep?.minEnvelopeDist ?? 0);
          const status: DesignSpaceCell["status"] = clashed
            ? "intersecting"
            : minDist < required - 1e-6
              ? "warn"
              : "clear";

          cell = {
            ix,
            iy,
            xVal,
            yVal,
            minDist: Number(minDist.toFixed(4)),
            firstHitAt: sweep?.firstHitAt ?? null,
            volume: Number(vol.toFixed(1)),
            status,
          };

          if (status === "clear") {
            const nd = Math.hypot((xVal - pX.value) / xSpan, (yVal - pY.value) / ySpan);
            if (nd < bestNormDist) {
              bestNormDist = nd;
              optimalCell = cell;
            }
            if (!lightestCell || vol < lightestCell.volume) {
              lightestCell = cell;
            }
          }
        } catch {
          cell = {
            ix,
            iy,
            xVal,
            yVal,
            minDist: 0,
            firstHitAt: null,
            volume: 0,
            status: "invalid",
          };
        }

        cells.push(cell);
        done++;
        opts.onProgress?.(done, total);
      }
    }

    // Restore pristine nominal scene
    const { executableCode: origExec } = splitExecutableAndContracts(code);
    this.session.tx("reset", "root");
    try {
      this.session.eval(origExec, { strict: true, unit });
    } catch {
      // ignore
    }

    const feasibleCount = cells.filter((c) => c.status === "clear").length;

    return {
      paramX: pX.name,
      paramY: pY.name,
      unitX: pX.unit,
      unitY: pY.unit,
      xValues,
      yValues,
      currentX: pX.value,
      currentY: pY.value,
      requiredClearance: required,
      cells,
      feasibleCount,
      totalCount: total,
      feasiblePct: Number(((feasibleCount / total) * 100).toFixed(1)),
      optimalCell,
      lightestCell,
      elapsedMs: Number((nowMs() - t0).toFixed(1)),
    };
  }
}

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const digest = await crypto.subtle.digest("SHA-256", copy.buffer);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export async function buildVerificationReceipt(
  presetId: string,
  presetName: string,
  analysis: BuildAnalysis
): Promise<VerificationReceipt> {
  const glb = analysis.glbBytes ?? new Uint8Array(0);
  const hash = await sha256Hex(glb);
  const parts = analysis.observation ? Object.values(analysis.observation.parts) : [];
  const totalVerts = parts.reduce((acc, p) => acc + p.verts, 0);
  const totalFaces = parts.reduce((acc, p) => acc + p.faces, 0);
  const watertightAll =
    parts.length > 0 && parts.every((p) => p.watertight && p.non_manifold_edges === 0);

  return {
    schema: "forma-kine/receipt/v1",
    generatedAt: new Date().toISOString(),
    presetId,
    presetName,
    engine: "wrong-nebula/forma-wasm",
    unit: analysis.unit,
    glbSha256: hash,
    glbBytes: glb.byteLength,
    tokenEstimate: analysis.tokenEstimate,
    watertightAll,
    totalParts: parts.length,
    totalVerts,
    totalFaces,
    lintClean: analysis.lint?.clean ?? false,
    lintFindings: analysis.lint?.findings.length ?? 0,
    contacts: (analysis.lint?.contacts ?? []).map((c) => ({
      a: c.a,
      b: c.b,
      kind: c.kind,
      min_distance: c.min_distance,
    })),
    detectedJoints: analysis.detectedJoints,
    sweepSummary: analysis.sweep
      ? {
          kind: analysis.sweep.joint.kind,
          movingPart: analysis.sweep.joint.movingPart,
          targetPart: analysis.sweep.joint.targetPart,
          nominalRange: [analysis.sweep.joint.min, analysis.sweep.joint.max],
          tolerance: analysis.sweep.joint.tol,
          requiredClearance: analysis.sweep.joint.minClearance,
          minNominalDist: Number(analysis.sweep.minNominalDist.toFixed(4)),
          minEnvelopeDist: Number(analysis.sweep.minEnvelopeDist.toFixed(4)),
          firstHitAt:
            analysis.sweep.firstHitAt !== null
              ? Number(analysis.sweep.firstHitAt.toFixed(3))
              : null,
          safeMaxStroke: Number(analysis.sweep.safeMaxStroke.toFixed(3)),
          passEnvelope: analysis.sweep.passEnvelope,
        }
      : null,
    contracts: analysis.contracts.map((r) => ({
      expression: r.contract.raw,
      passed: r.passed,
      actual: r.actualLabel,
      expected: r.expectedLabel,
      delta: r.deltaLabel,
    })),
    sourceCode: analysis.code,
  };
}
