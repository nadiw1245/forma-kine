import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadForma } from "../src/engine/edge.mjs";
import { FormaKineKernel } from "../src/engine/core-engine.ts";
import { extractScalarMap } from "../src/engine/parser.ts";
import { MECHANISM_PRESETS } from "../src/presets/mechanisms.ts";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, "..");

async function main() {
  const outDir = path.join(root, "assets", "renders");
  await mkdir(outDir, { recursive: true });

  const wasmBytes = await readFile(path.join(root, "public", "forma.wasm"));
  const engine = await loadForma(wasmBytes);
  const kernel = new FormaKineKernel(engine);

  for (const preset of MECHANISM_PRESETS) {
    const scalars = extractScalarMap(preset.code);
    const joint = preset.defaultJoint(scalars);
    const rect = kernel.autoRectify(
      preset.code,
      joint,
      preset.rectifyTarget,
      preset.defaultJoint,
      { includeBeforeGlb: false }
    );
    const rectScalars = extractScalarMap(rect.updatedCode);
    const rectJoint = preset.defaultJoint(rectScalars);
    kernel.analyze(rect.updatedCode, null, { includeGlb: false });

    const png = kernel.exportArtifact("png", {
      size: 640,
      view: "quad",
      pose: { joint: rectJoint, value: preset.initialScrub },
    });
    const outPng = path.join(outDir, `${preset.id}.png`);
    await writeFile(outPng, png.bytes);
    console.log(
      `Rendered assets/renders/${preset.id}.png (${(png.bytes.byteLength / 1024).toFixed(1)} KB, ${png.elapsedMs} ms)`
    );
  }

  kernel.dispose();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
