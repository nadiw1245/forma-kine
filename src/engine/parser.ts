import type {
  CompareOp,
  ModelUnit,
  ParamSpec,
  ParsedContract,
  Vec3,
} from "./types.ts";

const UNIT_ALIASES: Record<string, ModelUnit> = {
  um: "um",
  micron: "um",
  microns: "um",
  mm: "mm",
  millimeter: "mm",
  millimeters: "mm",
  cm: "cm",
  centimeter: "cm",
  centimeters: "cm",
  m: "m",
  meter: "m",
  meters: "m",
  in: "in",
  inch: "in",
  inches: "in",
  ft: "ft",
  foot: "ft",
  feet: "ft",
};

export function parseUnit(code: string): ModelUnit {
  const match = code.match(/^\s*units\(\s*["']([^"']+)["']\s*\)/m);
  if (!match) return "m";
  return UNIT_ALIASES[match[1].trim().toLowerCase()] ?? "m";
}

function humanizeParam(name: string): string {
  return name
    .replace(/_/g, " ")
    .replace(/\b\w/, (c) => c.toUpperCase());
}

/**
 * Parse top-level scalar numeric assignments. Supports rich `@param` metadata annotations:
 *   stop_h = 28.0  # @param min=8 max=36 step=0.5 unit=mm label="Stop height"
 */
export function parseParams(code: string, defaultUnit: ModelUnit): ParamSpec[] {
  const lines = code.split("\n");
  const params: ParamSpec[] = [];
  const lineRe = /^\s*([a-zA-Z][a-zA-Z0-9_]*)\s*=\s*(-?\d+(?:\.\d+)?)\s*(?:#\s*(.*))?$/;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const m = line.match(lineRe);
    if (!m) continue;
    const name = m[1];
    if (name === "units" || name.startsWith("_")) continue;
    const value = Number(m[2]);
    if (!Number.isFinite(value)) continue;
    const comment = m[3] ?? "";

    const hasParamTag = comment.includes("@param");
    let min = value === 0 ? -10 : value > 0 ? Math.max(0.1, Number((value * 0.4).toFixed(2))) : Number((value * 1.5).toFixed(2));
    let max = value === 0 ? 10 : value > 0 ? Number((value * 1.8).toFixed(2)) : Number((value * 0.5).toFixed(2));
    let step = Math.abs(value) >= 20 ? 0.5 : Math.abs(value) >= 4 ? 0.1 : 0.05;
    let unit: string = defaultUnit;
    let label = humanizeParam(name);
    let rectifiable = false;
    let direction: "up" | "down" | "both" = "both";

    if (hasParamTag) {
      const minM = comment.match(/min=(-?\d+(?:\.\d+)?)/);
      const maxM = comment.match(/max=(-?\d+(?:\.\d+)?)/);
      const stepM = comment.match(/step=(-?\d+(?:\.\d+)?)/);
      const unitM = comment.match(/unit=([^\s"]+)/);
      const labelM = comment.match(/label="([^"]+)"/);
      const dirM = comment.match(/dir=(up|down|both)/);
      if (minM) min = Number(minM[1]);
      if (maxM) max = Number(maxM[1]);
      if (stepM) step = Number(stepM[1]);
      if (unitM) unit = unitM[1];
      if (labelM) label = labelM[1];
      if (dirM) direction = dirM[1] as "up" | "down" | "both";
      if (comment.includes("rectify")) rectifiable = true;
    }

    if (min > value) min = value;
    if (max < value) max = value;

    params.push({
      name,
      label,
      value,
      min,
      max,
      step,
      unit,
      lineIndex: i,
      rectifiable,
      direction,
    });
  }
  return params;
}

export function extractScalarMap(code: string): Record<string, number> {
  const unit = parseUnit(code);
  const map: Record<string, number> = {};
  for (const p of parseParams(code, unit)) {
    map[p.name] = p.value;
  }
  return map;
}

/**
 * Rewrite a single top-level scalar assignment inside Forma-Pipe code, preserving comments and formatting.
 */
export function updateParamInCode(code: string, name: string, nextValue: number): string {
  const lines = code.split("\n");
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(`^(\\s*${escaped}\\s*=\\s*)(-?\\d+(?:\\.\\d+)?)(\\s*(?:#.*)?)$`);
  const formatted = Number.isInteger(nextValue)
    ? String(nextValue)
    : Number(nextValue.toFixed(3)).toString();

  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(re);
    if (m) {
      lines[i] = `${m[1]}${formatted}${m[3]}`;
      return lines.join("\n");
    }
  }
  return code;
}

function evalSimpleNumber(expr: string, scalars: Record<string, number>): number | undefined {
  const trimmed = expr.trim();
  if (/^-?\d+(?:\.\d+)?$/.test(trimmed)) return Number(trimmed);
  if (trimmed in scalars) return scalars[trimmed];
  // Safe tiny arithmetic evaluator (+, -, *, /) over known scalars
  const replaced = trimmed.replace(/\b[a-zA-Z][a-zA-Z0-9_]*\b/g, (id) =>
    id in scalars ? String(scalars[id]) : "NaN"
  );
  if (!/^[\d.+\-*/()\s]+$/.test(replaced)) return undefined;
  try {
    const val = Function(`"use strict"; return (${replaced});`)() as unknown;
    return typeof val === "number" && Number.isFinite(val) ? val : undefined;
  } catch {
    return undefined;
  }
}

function parseTuple3(raw: string, scalars: Record<string, number>): Vec3 | undefined {
  const parts = raw.split(",").map((s) => evalSimpleNumber(s, scalars));
  if (parts.length !== 3 || parts.some((p) => p === undefined)) return undefined;
  return [parts[0]!, parts[1]!, parts[2]!];
}

function parseComparison(rhs: string, scalars: Record<string, number>): { op: CompareOp; expected: number } | null {
  const m = rhs.trim().match(/^(>=|<=|==|>|<)\s*(.+)$/);
  if (!m) return null;
  const val = evalSimpleNumber(m[2], scalars);
  if (val === undefined) return null;
  return { op: m[1] as CompareOp, expected: val };
}

/**
 * Strip `assert ...` lines (Milestone #2 syntax) before sending code to `forma.wasm`
 * and return both the clean executable Forma-Pipe source and the parsed spatial contracts.
 */
export function splitExecutableAndContracts(code: string): {
  executableCode: string;
  contracts: ParsedContract[];
} {
  const scalars = extractScalarMap(code);
  const lines = code.split("\n");
  const execLines: string[] = [];
  const contracts: ParsedContract[] = [];

  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i];
    const trimmed = rawLine.trim();
    const isAssert = /^assert\s+/i.test(trimmed) || /^#\s*@assert\s+/i.test(trimmed);
    if (!isAssert) {
      execLines.push(rawLine);
      continue;
    }

    // Comment out inside executable source so line numbers stay aligned
    execLines.push(`# [contract] ${trimmed}`);

    const body = trimmed
      .replace(/^#\s*@assert\s+/i, "")
      .replace(/^assert\s+/i, "")
      .replace(/\s+#.*$/, "")
      .trim();

    const id = `c_${i}`;

    if (/^watertight\(\s*\)$/.test(body)) {
      contracts.push({ id, raw: `assert ${body}`, lineIndex: i, kind: "watertight" });
      continue;
    }
    if (/^no_intersections\(\s*\)$/.test(body)) {
      contracts.push({ id, raw: `assert ${body}`, lineIndex: i, kind: "no_intersections" });
      continue;
    }

    const clrM = body.match(/^clearance\(\s*([a-zA-Z0-9_]+)\s*,\s*([a-zA-Z0-9_]+)\s*\)\s*(.+)$/);
    if (clrM) {
      const cmp = parseComparison(clrM[3], scalars);
      if (cmp) {
        contracts.push({
          id,
          raw: `assert ${body}`,
          lineIndex: i,
          kind: "clearance",
          partA: clrM[1],
          partB: clrM[2],
          ...cmp,
        });
      }
      continue;
    }

    const gndM = body.match(/^grounded\(\s*([a-zA-Z0-9_]+)(?:\s*,\s*z\s*=\s*([^)]+))?\s*\)$/);
    if (gndM) {
      const z = gndM[2] ? (evalSimpleNumber(gndM[2], scalars) ?? 0) : 0;
      contracts.push({
        id,
        raw: `assert ${body}`,
        lineIndex: i,
        kind: "grounded",
        partA: gndM[1],
        z,
      });
      continue;
    }

    const secM = body.match(/^section_loops\(\s*([a-zA-Z0-9_]+)\s*,\s*(?:z\s*=\s*)?([^)]+)\s*\)\s*(.+)$/);
    if (secM) {
      const z = evalSimpleNumber(secM[2], scalars);
      const cmp = parseComparison(secM[3], scalars);
      if (z !== undefined && cmp) {
        contracts.push({
          id,
          raw: `assert ${body}`,
          lineIndex: i,
          kind: "section_loops",
          partA: secM[1],
          z,
          ...cmp,
        });
      }
      continue;
    }

    const wallM = body.match(/^wall_min\(\s*([a-zA-Z0-9_]+)\s*\)\s*(.+)$/);
    if (wallM) {
      const cmp = parseComparison(wallM[2], scalars);
      if (cmp) {
        contracts.push({
          id,
          raw: `assert ${body}`,
          lineIndex: i,
          kind: "wall_min",
          partA: wallM[1],
          ...cmp,
        });
      }
      continue;
    }

    const swingM = body.match(/^swing_clear\(\s*([a-zA-Z0-9_]+)\s*,\s*([a-zA-Z0-9_]+)\s*,(.*)\)\s*(>=|<=|==|>|<)\s*(.+)$/);
    if (swingM) {
      const kw = swingM[3];
      const expected = evalSimpleNumber(swingM[5], scalars);
      const originM = kw.match(/origin\s*=\s*\(([^)]+)\)/);
      const axisM = kw.match(/axis\s*=\s*\(([^)]+)\)/);
      const minM = kw.match(/min\s*=\s*([^,)]+)/);
      const degM = kw.match(/(?:deg|max)\s*=\s*([^,)]+)/);
      const tolM = kw.match(/tol\s*=\s*([^,)]+)/);
      if (expected !== undefined) {
        contracts.push({
          id,
          raw: `assert ${body}`,
          lineIndex: i,
          kind: "swing_clear",
          partA: swingM[1],
          partB: swingM[2],
          origin: originM ? parseTuple3(originM[1], scalars) : undefined,
          axis: axisM ? parseTuple3(axisM[1], scalars) : undefined,
          min: minM ? (evalSimpleNumber(minM[1], scalars) ?? 0) : 0,
          max: degM ? (evalSimpleNumber(degM[1], scalars) ?? 90) : 90,
          tol: tolM ? (evalSimpleNumber(tolM[1], scalars) ?? 0) : 0,
          op: swingM[4] as CompareOp,
          expected,
        });
      }
      continue;
    }

    const slideM = body.match(/^slide_clear\(\s*([a-zA-Z0-9_]+)\s*,\s*([a-zA-Z0-9_]+)\s*,(.*)\)\s*(>=|<=|==|>|<)\s*(.+)$/);
    if (slideM) {
      const kw = slideM[3];
      const expected = evalSimpleNumber(slideM[5], scalars);
      const dirM = kw.match(/dir\s*=\s*\(([^)]+)\)/);
      const minM = kw.match(/min\s*=\s*([^,)]+)/);
      const distM = kw.match(/(?:dist|max)\s*=\s*([^,)]+)/);
      const tolM = kw.match(/tol\s*=\s*([^,)]+)/);
      if (expected !== undefined) {
        contracts.push({
          id,
          raw: `assert ${body}`,
          lineIndex: i,
          kind: "slide_clear",
          partA: slideM[1],
          partB: slideM[2],
          dir: dirM ? parseTuple3(dirM[1], scalars) : undefined,
          min: minM ? (evalSimpleNumber(minM[1], scalars) ?? 0) : 0,
          max: distM ? (evalSimpleNumber(distM[1], scalars) ?? 30) : 30,
          tol: tolM ? (evalSimpleNumber(tolM[1], scalars) ?? 0) : 0,
          op: slideM[4] as CompareOp,
          expected,
        });
      }
    }
  }

  return {
    executableCode: execLines.join("\n"),
    contracts,
  };
}

export function evalCompare(actual: number, op: CompareOp, expected: number): boolean {
  switch (op) {
    case ">=":
      return actual >= expected - 1e-6;
    case "<=":
      return actual <= expected + 1e-6;
    case ">":
      return actual > expected;
    case "<":
      return actual < expected;
    case "==":
      return Math.abs(actual - expected) < 1e-4;
  }
}

export function parseClearanceForPair(
  text: string,
  partA: string,
  partB: string
): {
  status: "clear" | "intersecting" | "unknown";
  minDist: number;
  closestA: Vec3 | null;
  closestB: Vec3 | null;
} {
  const needle = `clearance(${partA}, ${partB})`;
  const line =
    text.split("\n").find((l) => l.includes(needle)) ??
    text.split("\n").find((l) => l.includes("clearance("));
  if (!line) {
    return { status: "unknown", minDist: 0, closestA: null, closestB: null };
  }
  if (line.includes("INTERSECTING")) {
    return { status: "intersecting", minDist: 0, closestA: null, closestB: null };
  }
  const distM = line.match(/min_dist=(-?\d+(?:\.\d+)?)/);
  const aM = line.match(/closest_a=\[([^\]]+)\]/);
  const bM = line.match(/closest_b=\[([^\]]+)\]/);
  const parseArr = (s: string | undefined): Vec3 | null => {
    if (!s) return null;
    const nums = s.split(",").map((x) => Number(x.trim()));
    if (nums.length !== 3 || nums.some((n) => !Number.isFinite(n))) return null;
    return [nums[0], nums[1], nums[2]];
  };
  return {
    status: "clear",
    minDist: distM ? Number(distM[1]) : 0,
    closestA: parseArr(aM?.[1]),
    closestB: parseArr(bM?.[1]),
  };
}

export function parseSectionLine(
  text: string,
  part: string
): { loops: number; area: number; perimeter: number; size: [number, number] } | null {
  const line = text.split("\n").find((l) => l.includes(`section(${part},`));
  if (!line) return null;
  const loopsM = line.match(/loops=(\d+)/);
  const areaM = line.match(/area=(-?\d+(?:\.\d+)?)/);
  const perimM = line.match(/perim=(-?\d+(?:\.\d+)?)/);
  const sizeM = line.match(/size=\[([^\]]+)\]/);
  const sz = sizeM
    ? (sizeM[1].split(",").map((x) => Number(x.trim())) as [number, number])
    : ([0, 0] as [number, number]);
  return {
    loops: loopsM ? Number(loopsM[1]) : 0,
    area: areaM ? Number(areaM[1]) : 0,
    perimeter: perimM ? Number(perimM[1]) : 0,
    size: [sz[0] || 0, sz[1] || 0],
  };
}
