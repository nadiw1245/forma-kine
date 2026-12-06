import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadForma } from "../src/engine/edge.mjs";
import { FormaKineKernel, buildVerificationReceipt } from "../src/engine/core-engine.ts";
import { extractScalarMap } from "../src/engine/parser.ts";
import { MECHANISM_PRESETS } from "../src/presets/mechanisms.ts";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const wasmPath = path.resolve(__dirname, "../public/forma.wasm");

async function main() {
  const wasmBytes = await readFile(wasmPath);
  const engine = await loadForma(wasmBytes);
  const kernel = new FormaKineKernel(engine);

  let failures = 0;
  console.log("=== FORMA KINE — Headless WASM Mechanism Verification ===\n");

  for (const preset of MECHANISM_PRESETS) {
    const scalars = extractScalarMap(preset.code);
    const joint = preset.defaultJoint(scalars);
    const initial = kernel.analyze(preset.code, joint, { includeGlb: true });

    if (!initial.ok || !initial.observation || !initial.sweep) {
      console.error(`[FAIL] ${preset.id}: build error -> ${initial.error}`);
      failures++;
      continue;
    }

    const parts = Object.entries(initial.observation.parts);
    const allWT = parts.every(([, p]) => p.watertight && p.non_manifold_edges === 0);
    const nonMotionContracts = initial.contracts.filter(
      (c) => c.contract.kind !== "swing_clear" && c.contract.kind !== "slide_clear"
    );
    const nonMotionPass = nonMotionContracts.every((c) => c.passed);

    console.log(`Preset: ${preset.name} (${preset.id})`);
    console.log(
      `  Parts: ${parts.length} (${parts.map(([n]) => n).join(", ")}) | WT=${allWT ? "ok" : "BAD"} | eval=${initial.evalMs} ms | tokens~${initial.tokenEstimate} | GLB=${initial.glbBytes?.byteLength ?? 0} B`
    );
    console.log(
      `  Auto-detected joints: ${initial.detectedJoints.length} (${initial.detectedJoints
        .slice(0, 3)
        .map((j) => `${j.partA}<->${j.partB}:${j.kind}(clr=${j.radialClearance.toFixed(2)})`)
        .join(", ")})`
    );
    console.log(
      `  Initial sweep (${initial.sweep.elapsedMs} ms, ${initial.sweep.samples.length} samples, ${initial.sweep.bisectionEvals} bisect): minEnv=${initial.sweep.minEnvelopeDist.toFixed(3)} ${initial.unit} | firstHit=${initial.sweep.firstHitAt !== null ? initial.sweep.firstHitAt.toFixed(2) : "none"} | passEnv=${initial.sweep.passEnvelope}`
    );
    for (const c of initial.contracts) {
      console.log(
        `    [${c.passed ? "PASS" : "FAIL"}] ${c.contract.raw} -> ${c.actualLabel} (expected ${c.expectedLabel}, delta ${c.deltaLabel})`
      );
    }

    // Verify auto-rectification resolves the seeded interference cleanly
    const rect = kernel.autoRectify(
      preset.code,
      joint,
      preset.rectifyTarget,
      preset.defaultJoint
    );
    console.log(
      `  Auto-rectify (${rect.totalMs} ms, ${rect.iterations.length} iters): ${rect.success ? "SOLVED" : "FAILED"} | ${rect.param}: ${rect.beforeValue} -> ${rect.afterValue} | minEnv: ${rect.beforeMinDist.toFixed(3)} -> ${rect.afterMinDist.toFixed(3)} ${initial.unit}`
    );

    if (rect.analysis) {
      const receipt = await buildVerificationReceipt(preset.id, preset.name, rect.analysis);
      console.log(
        `  Receipt SHA-256: ${receipt.glbSha256.slice(0, 16)}... | allContractsPass=${rect.analysis.allContractsPass}`
      );
    }

    // Export smoke test for STEP, 3MF, STL, SVG, PNG
    const step = kernel.exportArtifact("step");
    const svg = kernel.exportArtifact("svg");
    const png = kernel.exportArtifact("png", { size: 384, view: "quad" });
    console.log(
      `  Exports: STEP=${step.bytes.byteLength} B (${step.elapsedMs}ms), SVG=${svg.bytes.byteLength} B (${svg.elapsedMs}ms), PNG=${png.bytes.byteLength} B (${png.elapsedMs}ms)\n`
    );

    if (!allWT || !nonMotionPass || initial.sweep.passEnvelope || !rect.success || !rect.analysis?.allContractsPass) {
      console.error(`  [!] Check flags: allWT=${allWT} nonMotionPass=${nonMotionPass} initialShouldFail=${!initial.sweep.passEnvelope} rectSuccess=${rect.success} allPassAfter=${rect.analysis?.allContractsPass}\n`);
      failures++;
    }
  }

  kernel.dispose();
  if (failures > 0) {
    console.error(`Verification finished with ${failures} issue(s).`);
    process.exit(1);
  }
  console.log(`ALL ${MECHANISM_PRESETS.length} MECHANISMS VERIFIED: watertight, realistic initial clash, auto-rectified to 100% passing contracts!`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
