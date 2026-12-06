import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, "..");

await mkdir(path.join(root, "bin"), { recursive: true });
await mkdir(path.join(root, "examples"), { recursive: true });

await Promise.all([
  build({
    entryPoints: [path.join(root, "cli/forma-kine.ts")],
    outfile: path.join(root, "bin/forma-kine.mjs"),
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node18",
    minify: false,
    logLevel: "warning",
  }),
  build({
    entryPoints: [path.join(root, "cli/forma-kine-mcp.ts")],
    outfile: path.join(root, "bin/forma-kine-mcp.mjs"),
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node18",
    minify: false,
    logLevel: "warning",
  }),
]);

// Materialize all built-in mechanisms as standalone runnable .forma files in examples/
const presetBundle = await build({
  entryPoints: [path.join(root, "src/presets/mechanisms.ts")],
  write: false,
  bundle: true,
  format: "esm",
  platform: "node",
});
const dataUrl = `data:text/javascript;base64,${Buffer.from(presetBundle.outputFiles[0].text).toString("base64")}`;
const { MECHANISM_PRESETS } = await import(dataUrl);

for (const p of MECHANISM_PRESETS) {
  await writeFile(path.join(root, "examples", `${p.id}.forma`), p.code + "\n", "utf-8");
}

console.log(`Built bin/forma-kine.mjs, bin/forma-kine-mcp.mjs, and ${MECHANISM_PRESETS.length} examples/*.forma files.`);
