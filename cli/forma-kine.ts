#!/usr/bin/env node
/**
 * forma-kine CLI — Headless articulation clearance, spatial contract CI gate,
 * transactional auto-rectification, and Monte Carlo print-tolerance yield runner.
 * Powered by wrong-nebula/forma pure-Rust WebAssembly (zero GPU, zero Blender).
 */
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadForma } from "../src/engine/edge.mjs";
import {
  FormaKineKernel,
  buildVerificationReceipt,
} from "../src/engine/core-engine.ts";
import {
  extractScalarMap,
  parseParams,
  parseUnit,
  splitExecutableAndContracts,
} from "../src/engine/parser.ts";
import {
  PROCESS_PROFILES,
  type JointConfig,
  type ProcessProfileId,
  type SweepResult,
} from "../src/engine/types.ts";
import { MECHANISM_PRESETS } from "../src/presets/mechanisms.ts";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WASM_CANDIDATES = [
  path.resolve(__dirname, "../public/forma.wasm"),
  path.resolve(__dirname, "../dist/forma.wasm"),
];

const useColor = process.stdout.isTTY && !process.env.NO_COLOR;
const c = {
  green: (s: string) => (useColor ? `\x1b[32m${s}\x1b[0m` : s),
  red: (s: string) => (useColor ? `\x1b[31m${s}\x1b[0m` : s),
  yellow: (s: string) => (useColor ? `\x1b[33m${s}\x1b[0m` : s),
  cyan: (s: string) => (useColor ? `\x1b[36m${s}\x1b[0m` : s),
  bold: (s: string) => (useColor ? `\x1b[1m${s}\x1b[0m` : s),
  dim: (s: string) => (useColor ? `\x1b[2m${s}\x1b[0m` : s),
};

async function loadWasmBytes(): Promise<Uint8Array> {
  for (const p of WASM_CANDIDATES) {
    try {
      return await readFile(p);
    } catch {
      // try next
    }
  }
  throw new Error("Could not locate forma.wasm in public/ or dist/.");
}

function parseFlags(args: string[]): { positional: string[]; flags: Record<string, string | boolean> } {
  const positional: string[] = [];
  const flags: Record<string, string | boolean> = {};
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a.startsWith("--")) {
      const eq = a.indexOf("=");
      if (eq >= 0) {
        flags[a.slice(2, eq)] = a.slice(eq + 1);
      } else {
        const key = a.slice(2);
        const next = args[i + 1];
        if (next && !next.startsWith("--")) {
          flags[key] = next;
          i++;
        } else {
          flags[key] = true;
        }
      }
    } else {
      positional.push(a);
    }
  }
  return { positional, flags };
}

function inferJointFromCode(code: string, presetHint?: string): JointConfig | null {
  const scalars = extractScalarMap(code);
  if (presetHint) {
    const preset = MECHANISM_PRESETS.find((p) => p.id === presetHint);
    if (preset) return preset.defaultJoint(scalars);
  }
  const { contracts } = splitExecutableAndContracts(code);
  const motion = contracts.find(
    (k) => k.kind === "swing_clear" || k.kind === "slide_clear"
  );
  if (motion && motion.partA && motion.partB) {
    return {
      id: "inferred",
      label: `${motion.partA} vs ${motion.partB}`,
      kind: motion.kind === "swing_clear" ? "revolute" : "prismatic",
      movingPart: motion.partA,
      targetPart: motion.partB,
      origin: motion.origin ?? [0, 0, 0],
      axis: motion.axis ?? motion.dir ?? [0, 0, 1],
      min: motion.min ?? 0,
      max: motion.max ?? (motion.kind === "swing_clear" ? 90 : 30),
      tol: motion.tol ?? 0,
      minClearance: motion.expected ?? 0.5,
      steps: 24,
    };
  }
  return null;
}

function renderAsciiChart(sweep: SweepResult, unit: string): string {
  const W = 54;
  const H = 10;
  const samples = sweep.samples;
  if (samples.length === 0) return "";
  const maxD = Math.max(
    ...samples.map((s) => s.minDist),
    sweep.joint.minClearance * 1.4,
    1.0
  );
  const grid: string[][] = Array.from({ length: H }, () => Array(W).fill(" "));
  const reqRow = Math.max(
    0,
    Math.min(H - 1, H - 1 - Math.round((sweep.joint.minClearance / maxD) * (H - 1)))
  );
  for (let x = 0; x < W; x++) grid[reqRow][x] = "·";

  const xMin = samples[0].value;
  const xMax = samples[samples.length - 1].value;
  const span = Math.max(1e-6, xMax - xMin);

  for (let x = 0; x < W; x++) {
    const targetV = xMin + (span * x) / (W - 1);
    let nearest = samples[0];
    let best = Math.abs(nearest.value - targetV);
    for (const s of samples) {
      const d = Math.abs(s.value - targetV);
      if (d < best) {
        best = d;
        nearest = s;
      }
    }
    const row = Math.max(
      0,
      Math.min(H - 1, H - 1 - Math.round((nearest.minDist / maxD) * (H - 1)))
    );
    grid[row][x] =
      nearest.status === "intersecting"
        ? "X"
        : nearest.status === "warn"
          ? "!"
          : "█";
  }

  const lines: string[] = [];
  for (let r = 0; r < H; r++) {
    const val = maxD * (1 - r / (H - 1));
    const label = val.toFixed(1).padStart(5, " ");
    const colored = grid[r]
      .map((ch) =>
        ch === "X"
          ? c.red(ch)
          : ch === "!"
            ? c.yellow(ch)
            : ch === "█"
              ? c.green(ch)
              : c.dim(ch)
      )
      .join("");
    lines.push(`  ${c.dim(label)} ${unit} │${colored}`);
  }
  const sym = sweep.joint.kind === "revolute" ? "deg" : unit;
  lines.push(`  ${" ".repeat(6 + unit.length)} └${"─".repeat(W)}`);
  lines.push(
    `  ${" ".repeat(7 + unit.length)} ${xMin.toFixed(1).padEnd(18)}${sym.padEnd(18)}${xMax.toFixed(1).padStart(18)}`
  );
  return lines.join("\n");
}

function printHelp() {
  console.log(`
${c.bold("forma-kine")} — Articulation clearance, spatial contract CI gate & tolerance yield CLI

${c.bold("Usage:")}
  forma-kine check <file.forma | preset-id> [--json] [--receipt out.json]
  forma-kine sweep <file.forma | preset-id> [--json]
  forma-kine rectify <file.forma | preset-id> [--param name] [--margin 0.0] [--diff] [--write] [--json]
  forma-kine tolerance <file.forma | preset-id> [--profile fdm_precision] [--samples 28] [--seed 202612] [--json]
  forma-kine list

${c.bold("Process profiles:")}
  ${PROCESS_PROFILES.map((p) => `${p.id.padEnd(15)} +/-${p.linearTol.toFixed(2)} mm, bore shrink ${p.boreShrink.toFixed(2)} mm`).join("\n  ")}

${c.bold("Exit codes:")}
  0  All assertions / rectification passed (watertight)
  1  One or more spatial contracts failed or interference detected
  2  Input error or strict manifold rollback
`);
}

async function loadInput(target: string): Promise<{ code: string; name: string; filePath?: string; presetId?: string }> {
  const preset = MECHANISM_PRESETS.find((p) => p.id === target);
  if (preset) {
    return { code: preset.code, name: preset.name, presetId: preset.id };
  }
  const abs = path.resolve(process.cwd(), target);
  const code = await readFile(abs, "utf-8");
  const stem = path.basename(abs, path.extname(abs));
  const matchedPreset = MECHANISM_PRESETS.find((p) => p.id === stem);
  return { code, name: path.basename(abs), filePath: abs, presetId: matchedPreset?.id };
}

async function main() {
  const [, , cmd, ...rest] = process.argv;
  if (!cmd || cmd === "-h" || cmd === "--help" || cmd === "help") {
    printHelp();
    process.exit(0);
  }

  if (cmd === "list") {
    console.log(c.bold("Built-in parametric mechanisms:"));
    for (const p of MECHANISM_PRESETS) {
      console.log(`  ${c.cyan(p.id.padEnd(16))} ${p.name.padEnd(28)} ${c.dim(p.jointLabel)}`);
    }
    process.exit(0);
  }

  const { positional, flags } = parseFlags(rest);
  const target = positional[0];
  if (!target) {
    console.error("Error: missing <file.forma | preset-id> argument.");
    process.exit(2);
  }

  const input = await loadInput(target);
  const wasmBytes = await loadWasmBytes();
  const engine = await loadForma(wasmBytes);
  const kernel = new FormaKineKernel(engine);
  const jsonOut = Boolean(flags.json);
  const preset = input.presetId
    ? MECHANISM_PRESETS.find((p) => p.id === input.presetId)
    : undefined;
  const joint = inferJointFromCode(input.code, input.presetId);

  try {
    if (cmd === "check" || cmd === "sweep") {
      const analysis = kernel.analyze(input.code, joint, {
        includeGlb: Boolean(flags.receipt) || cmd === "check",
      });
      if (!analysis.ok || !analysis.observation) {
        if (jsonOut) {
          console.log(JSON.stringify({ ok: false, error: analysis.error }, null, 2));
        } else {
          console.error(c.red(`ROLLBACK: ${analysis.error}`));
        }
        process.exit(2);
      }

      if (typeof flags.receipt === "string") {
        const receipt = await buildVerificationReceipt(
          input.presetId ?? input.name,
          input.name,
          analysis
        );
        await writeFile(path.resolve(process.cwd(), flags.receipt), JSON.stringify(receipt, null, 2));
      }

      if (jsonOut) {
        console.log(
          JSON.stringify(
            {
              ok: analysis.ok,
              allContractsPass: analysis.allContractsPass,
              unit: analysis.unit,
              evalMs: analysis.evalMs,
              tokenEstimate: analysis.tokenEstimate,
              parts: Object.keys(analysis.observation.parts),
              detectedJoints: analysis.detectedJoints,
              sweep: analysis.sweep,
              contracts: analysis.contracts.map((r) => ({
                expression: r.contract.raw,
                passed: r.passed,
                actual: r.actualLabel,
                expected: r.expectedLabel,
                delta: r.deltaLabel,
              })),
            },
            null,
            2
          )
        );
      } else {
        const pCount = Object.keys(analysis.observation.parts).length;
        console.log(
          `${c.bold(input.name)} · ${pCount} watertight solids · ${analysis.evalMs} ms · ~${analysis.tokenEstimate} tokens`
        );
        if (analysis.detectedJoints.length > 0) {
          console.log(
            c.dim(
              `Auto-joints: ${analysis.detectedJoints
                .slice(0, 4)
                .map((j) => `${j.partA}/${j.partB} (clr=${j.radialClearance.toFixed(2)} ${analysis.unit})`)
                .join(", ")}`
            )
          );
        }
        if (analysis.sweep) {
          const sw = analysis.sweep;
          const sym = sw.joint.kind === "revolute" ? "deg" : analysis.unit;
          console.log(
            `\nSweep ${sw.joint.movingPart} -> ${sw.joint.targetPart} (${sw.elapsedMs} ms, ${sw.samples.length} poses, ${sw.bisectionEvals} bisect):`
          );
          console.log(
            `  minEnv=${sw.minEnvelopeDist.toFixed(3)} ${analysis.unit} | firstHit=${
              sw.firstHitAt !== null ? `${sw.firstHitAt.toFixed(2)} ${sym}` : "none"
            } | safeMax=${sw.safeMaxStroke.toFixed(1)} ${sym} | ${
              sw.passEnvelope ? c.green("PASS") : c.red("FAIL")
            }`
          );
          if (cmd === "sweep") {
            console.log("\n" + renderAsciiChart(sw, analysis.unit));
          }
        }
        if (cmd === "check" && analysis.contracts.length > 0) {
          console.log("\nSpatial contracts:");
          for (const r of analysis.contracts) {
            const tag = r.passed ? c.green("PASS") : c.red("FAIL");
            console.log(
              `  [${tag}] ${r.contract.raw}  ${c.dim(`(${r.actualLabel}, delta ${r.deltaLabel})`)}`
            );
          }
        }
        if (typeof flags.receipt === "string") {
          console.log(c.dim(`\nReceipt written to ${flags.receipt}`));
        }
      }

      const pass = cmd === "sweep" ? Boolean(analysis.sweep?.passEnvelope) : analysis.allContractsPass;
      process.exit(pass ? 0 : 1);
    }

    if (cmd === "rectify") {
      if (!joint) {
        console.error("Error: no swing_clear or slide_clear assertion found to rectify.");
        process.exit(2);
      }
      const unit = parseUnit(input.code);
      const params = parseParams(input.code, unit);
      const chosenName =
        typeof flags.param === "string"
          ? flags.param
          : preset?.rectifyTarget.param ?? params.find((p) => p.rectifiable)?.name ?? params[0]?.name;
      const spec = params.find((p) => p.name === chosenName);
      if (!chosenName || !spec) {
        console.error(`Error: scalar parameter "${chosenName ?? ""}" not found.`);
        process.exit(2);
      }
      const rectTarget =
        preset && preset.rectifyTarget.param === chosenName
          ? preset.rectifyTarget
          : {
              param: chosenName,
              min: flags.min !== undefined ? Number(flags.min) : spec.min,
              max: flags.max !== undefined ? Number(flags.max) : spec.max,
              step: flags.step !== undefined ? Number(flags.step) : spec.step,
              direction: spec.direction ?? ("both" as const),
              description: `Rectify ${chosenName}`,
            };
      const extraMargin = flags.margin !== undefined ? Number(flags.margin) : 0;
      const res = kernel.autoRectify(
        input.code,
        joint,
        rectTarget,
        preset?.defaultJoint,
        { includeBeforeGlb: false, extraMargin }
      );

      if (flags.write && res.success && input.filePath && res.updatedCode !== input.code) {
        await writeFile(input.filePath, res.updatedCode, "utf-8");
      }

      if (jsonOut) {
        console.log(
          JSON.stringify(
            {
              success: res.success,
              param: res.param,
              beforeValue: res.beforeValue,
              afterValue: res.afterValue,
              beforeMinDist: res.beforeMinDist,
              afterMinDist: res.afterMinDist,
              iterations: res.iterations,
              totalMs: res.totalMs,
              unifiedDiff: res.unifiedDiff,
              message: res.message,
            },
            null,
            2
          )
        );
      } else {
        console.log(res.success ? c.green(`SOLVED (${res.totalMs} ms)`) : c.red(`FAILED (${res.totalMs} ms)`));
        console.log(`  ${res.message}`);
        if ((flags.diff || !flags.write) && res.unifiedDiff) {
          console.log("\n" + res.unifiedDiff);
        }
        if (flags.write && res.success && input.filePath) {
          console.log(c.dim(`\nUpdated ${input.filePath}`));
        }
      }
      process.exit(res.success ? 0 : 1);
    }

    if (cmd === "tolerance") {
      if (!joint) {
        console.error("Error: no articulation joint found for tolerance study.");
        process.exit(2);
      }
      const profileId = (typeof flags.profile === "string" ? flags.profile : "fdm_precision") as ProcessProfileId;
      const profile = PROCESS_PROFILES.find((p) => p.id === profileId) ?? PROCESS_PROFILES[1];
      const samples = flags.samples !== undefined ? Number(flags.samples) : 24;
      const seed = flags.seed !== undefined ? Number(flags.seed) : 202612;
      const study = kernel.runToleranceStudy(input.code, joint, profile, {
        samples,
        seed,
        resolveJoint: preset?.defaultJoint,
      });

      if (jsonOut) {
        console.log(JSON.stringify(study, null, 2));
      } else {
        const unit = parseUnit(input.code);
        console.log(
          `${c.bold("Tolerance stack-up")} · ${input.name} · ${profile.name} (${study.sampleCount} trials, ${study.elapsedMs} ms)`
        );
        const yColor = study.yieldPct >= 95 ? c.green : study.yieldPct >= 70 ? c.yellow : c.red;
        console.log(
          `  Yield: ${yColor(`${study.yieldPct.toFixed(1)}%`)} (${study.passCount} pass / ${study.warnCount} warn / ${study.clashCount} clash) | Cpk: ${study.cpk.toFixed(2)}`
        );
        console.log(
          `  Clearance (${unit}): mean=${study.meanDist.toFixed(3)} std=${study.stdDev.toFixed(3)} p05=${study.p05Dist.toFixed(3)} worst=${study.worstDist.toFixed(3)} req>=${study.requiredClearance.toFixed(2)}`
        );
        console.log("\n  Top variance drivers:");
        for (const s of study.sensitivities.slice(0, 5)) {
          const bar = "█".repeat(Math.max(1, Math.round(s.sharePct / 4)));
          console.log(`    ${s.param.padEnd(14)} ${String(s.sharePct).padStart(3)}%  ${c.cyan(bar)}  r=${s.correlation.toFixed(2)}`);
        }
      }
      process.exit(study.yieldPct >= 95 ? 0 : 1);
    }

    console.error(`Unknown command: ${cmd}`);
    printHelp();
    process.exit(2);
  } finally {
    kernel.dispose();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(2);
});
