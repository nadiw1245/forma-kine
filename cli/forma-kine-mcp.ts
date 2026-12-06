#!/usr/bin/env node
/**
 * forma-kine stdio JSON-RPC 2.0 MCP Server (zero external SDK dependencies).
 * Exposes 3 compact tools for AI coding agents (Claude Code, Cursor, Codex, Antigravity):
 *   1. kine_check     — strict manifold eval + auto-joint discovery + assert contracts + BVH sweep
 *   2. kine_rectify   — transactional bisection auto-rectification with unified Forma-Pipe diff
 *   3. kine_tolerance — Monte Carlo manufacturing yield & Cpk study (FDM/SLS/SLA/CNC)
 */
import { readFile } from "node:fs/promises";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";
import { loadForma } from "../src/engine/edge.mjs";
import { FormaKineKernel } from "../src/engine/core-engine.ts";
import {
  extractScalarMap,
  parseParams,
  parseUnit,
  splitExecutableAndContracts,
} from "../src/engine/parser.ts";
import { PROCESS_PROFILES, type JointConfig, type ProcessProfileId } from "../src/engine/types.ts";
import { MECHANISM_PRESETS } from "../src/presets/mechanisms.ts";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WASM_PATH = path.resolve(__dirname, "../public/forma.wasm");

const TOOLS = [
  {
    name: "kine_check",
    description:
      "Evaluate Forma-Pipe strictly, auto-discover coaxial pin joints, run BVH articulation clearance sweeps (swing_clear/slide_clear + tol overtravel), and verify assert contracts.",
    inputSchema: {
      type: "object",
      properties: {
        code: { type: "string", description: "Forma-Pipe script with optional assert lines." },
        preset: { type: "string", description: "Optional built-in preset id (e.g. robot-gripper, clevis-hinge)." },
      },
    },
  },
  {
    name: "kine_rectify",
    description:
      "Run transactional bisection search on a scalar @param inside Forma-Pipe to clear an articulation interference while enforcing watertightness (WT=ok NM=0). Returns unified diff and updated code.",
    inputSchema: {
      type: "object",
      properties: {
        code: { type: "string", description: "Forma-Pipe script source." },
        param: { type: "string", description: "Top-level scalar parameter name to optimize." },
        min: { type: "number" },
        max: { type: "number" },
        step: { type: "number" },
        extra_margin: { type: "number", description: "Optional extra manufacturing safety margin." },
      },
      required: ["code", "param"],
    },
  },
  {
    name: "kine_tolerance",
    description:
      "Run seeded Monte Carlo manufacturing tolerance stack-up (fdm_draft|fdm_precision|sls_pa12|sla_resin|cnc_mill) reporting Yield %, Cpk, P05, worst-case clearance, and parameter sensitivity ranking.",
    inputSchema: {
      type: "object",
      properties: {
        code: { type: "string", description: "Forma-Pipe script source." },
        profile: {
          type: "string",
          enum: ["fdm_draft", "fdm_precision", "sls_pa12", "sla_resin", "cnc_mill"],
        },
        samples: { type: "number", description: "Monte Carlo trials (8..60, default 24)." },
        seed: { type: "number" },
      },
      required: ["code"],
    },
  },
];

function inferJoint(code: string, presetId?: string): JointConfig | null {
  const scalars = extractScalarMap(code);
  if (presetId) {
    const p = MECHANISM_PRESETS.find((m) => m.id === presetId);
    if (p) return p.defaultJoint(scalars);
  }
  const { contracts } = splitExecutableAndContracts(code);
  const m = contracts.find((k) => k.kind === "swing_clear" || k.kind === "slide_clear");
  if (!m || !m.partA || !m.partB) return null;
  return {
    id: "mcp_joint",
    label: `${m.partA} vs ${m.partB}`,
    kind: m.kind === "swing_clear" ? "revolute" : "prismatic",
    movingPart: m.partA,
    targetPart: m.partB,
    origin: m.origin ?? [0, 0, 0],
    axis: m.axis ?? m.dir ?? [0, 0, 1],
    min: m.min ?? 0,
    max: m.max ?? (m.kind === "swing_clear" ? 90 : 30),
    tol: m.tol ?? 0,
    minClearance: m.expected ?? 0.5,
    steps: 22,
  };
}

function send(msg: Record<string, unknown>) {
  process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...msg }) + "\n");
}

async function main() {
  const wasmBytes = await readFile(WASM_PATH);
  const engine = await loadForma(wasmBytes);
  const kernel = new FormaKineKernel(engine);

  const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
  rl.on("line", (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    let req: { id?: string | number; method: string; params?: Record<string, unknown> };
    try {
      req = JSON.parse(trimmed);
    } catch {
      return;
    }

    if (req.method === "initialize") {
      send({
        id: req.id,
        result: {
          protocolVersion: "2024-11-05",
          serverInfo: { name: "forma-kine-mcp", version: "0.2.0" },
          capabilities: { tools: {} },
        },
      });
      return;
    }

    if (req.method === "notifications/initialized") return;

    if (req.method === "tools/list") {
      send({ id: req.id, result: { tools: TOOLS } });
      return;
    }

    if (req.method === "tools/call") {
      const name = String(req.params?.name ?? "");
      const args = (req.params?.arguments ?? {}) as Record<string, unknown>;
      try {
        if (name === "kine_check") {
          const presetId = typeof args.preset === "string" ? args.preset : undefined;
          const preset = presetId ? MECHANISM_PRESETS.find((p) => p.id === presetId) : undefined;
          const code = typeof args.code === "string" ? args.code : preset?.code ?? "";
          if (!code) throw new Error("Provide 'code' or valid 'preset'.");
          const joint = inferJoint(code, presetId);
          const a = kernel.analyze(code, joint, { includeGlb: false });
          const summary = a.ok
            ? {
                ok: true,
                allContractsPass: a.allContractsPass,
                unit: a.unit,
                evalMs: a.evalMs,
                tokens: a.tokenEstimate,
                parts: Object.keys(a.observation?.parts ?? {}),
                detectedJoints: a.detectedJoints.slice(0, 6),
                sweep: a.sweep
                  ? {
                      minNominalDist: a.sweep.minNominalDist,
                      minEnvelopeDist: a.sweep.minEnvelopeDist,
                      firstHitAt: a.sweep.firstHitAt,
                      safeMaxStroke: a.sweep.safeMaxStroke,
                      passEnvelope: a.sweep.passEnvelope,
                    }
                  : null,
                contracts: a.contracts.map((r) => ({
                  assert: r.contract.raw,
                  pass: r.passed,
                  actual: r.actualLabel,
                  delta: r.deltaLabel,
                })),
              }
            : { ok: false, error: a.error };
          send({
            id: req.id,
            result: { content: [{ type: "text", text: JSON.stringify(summary, null, 2) }] },
          });
          return;
        }

        if (name === "kine_rectify") {
          const code = String(args.code ?? "");
          const param = String(args.param ?? "");
          const joint = inferJoint(code);
          if (!joint) throw new Error("Script needs a swing_clear or slide_clear assert.");
          const spec = parseParams(code, parseUnit(code)).find((p) => p.name === param);
          if (!spec) throw new Error(`Scalar parameter '${param}' not found.`);
          const r = kernel.autoRectify(
            code,
            joint,
            {
              param,
              min: typeof args.min === "number" ? args.min : spec.min,
              max: typeof args.max === "number" ? args.max : spec.max,
              step: typeof args.step === "number" ? args.step : spec.step,
              direction: spec.direction ?? "both",
              description: `Rectify ${param}`,
            },
            undefined,
            {
              includeBeforeGlb: false,
              extraMargin: typeof args.extra_margin === "number" ? args.extra_margin : 0,
            }
          );
          send({
            id: req.id,
            result: {
              content: [
                {
                  type: "text",
                  text: JSON.stringify(
                    {
                      success: r.success,
                      param: r.param,
                      beforeValue: r.beforeValue,
                      afterValue: r.afterValue,
                      beforeMinDist: r.beforeMinDist,
                      afterMinDist: r.afterMinDist,
                      evals: r.iterations.length,
                      totalMs: r.totalMs,
                      diff: r.unifiedDiff,
                      message: r.message,
                      updatedCode: r.updatedCode,
                    },
                    null,
                    2
                  ),
                },
              ],
            },
          });
          return;
        }

        if (name === "kine_tolerance") {
          const code = String(args.code ?? "");
          const joint = inferJoint(code);
          if (!joint) throw new Error("Script needs a swing_clear or slide_clear assert.");
          const pid = String(args.profile ?? "fdm_precision") as ProcessProfileId;
          const profile = PROCESS_PROFILES.find((p) => p.id === pid) ?? PROCESS_PROFILES[1];
          const samples = typeof args.samples === "number" ? args.samples : 24;
          const seed = typeof args.seed === "number" ? args.seed : 202612;
          const s = kernel.runToleranceStudy(code, joint, profile, { samples, seed });
          send({
            id: req.id,
            result: {
              content: [
                {
                  type: "text",
                  text: JSON.stringify(
                    {
                      profile: s.profile.id,
                      samples: s.sampleCount,
                      yieldPct: s.yieldPct,
                      clashRatePct: s.clashRatePct,
                      cpk: s.cpk,
                      meanDist: s.meanDist,
                      p05Dist: s.p05Dist,
                      worstDist: s.worstDist,
                      requiredClearance: s.requiredClearance,
                      sensitivities: s.sensitivities,
                      elapsedMs: s.elapsedMs,
                    },
                    null,
                    2
                  ),
                },
              ],
            },
          });
          return;
        }

        throw new Error(`Unknown tool '${name}'.`);
      } catch (err) {
        send({
          id: req.id,
          result: {
            isError: true,
            content: [{ type: "text", text: err instanceof Error ? err.message : String(err) }],
          },
        });
      }
      return;
    }

    if (req.id !== undefined) {
      send({ id: req.id, error: { code: -32601, message: `Method not found: ${req.method}` } });
    }
  });
}

main().catch((err) => {
  process.stderr.write(String(err) + "\n");
  process.exit(1);
});
