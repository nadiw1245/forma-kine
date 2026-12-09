<div align="center">
  <img src="assets/logo.svg" alt="Forma Kine logo" width="60" height="60" />
  <h1>Forma Kine</h1>
  <p>
    <strong>Self-verifying, self-rectifying parametric CAD in your browser, CI pipeline, or AI coding agent.</strong><br />
    Zero-GPU articulation clearance sweeps, auto-joint discovery, 2D feasibility heatmaps, Monte Carlo print-tolerance yield analysis, spatial contract CI gating, and MCP server — powered by pure-Rust <a href="https://github.com/wrong-nebula/forma"><code>forma.wasm</code></a>.
  </p>

  <p>
    <a href="https://forma-kine.vercel.app"><img src="https://img.shields.io/badge/Live_Studio-Launch_in_Browser-1456d8?style=flat-square" alt="Live Studio" /></a>
    <a href="#quickstart"><img src="https://img.shields.io/badge/Run_locally-npm_run_dev-394455?style=flat-square" alt="Run locally" /></a>
    <img src="https://img.shields.io/badge/Solids-31%2F31_Watertight-0b7a4b?style=flat-square" alt="31/31 Watertight" />
    <img src="https://img.shields.io/badge/Contracts-39%2F39_Verified-0b7a4b?style=flat-square" alt="39/39 Verified" />
    <img src="https://img.shields.io/badge/Kernel-Forma_WASM_1.3MB-131821?style=flat-square" alt="Forma WASM" />
    <img src="https://img.shields.io/badge/MCP-3_Tools_Stdio-6d28d9?style=flat-square" alt="MCP Server" />
    <a href="LICENSE"><img src="https://img.shields.io/badge/License-GPL--3.0--or--later-525e70?style=flat-square" alt="GPL-3.0-or-later" /></a>
  </p>

  <p>
    <a href="https://forma-kine.vercel.app"><strong>Live Studio</strong></a> ·
    <a href="#quickstart">Run locally</a> ·
    <a href="#before--after-auto-rectification">Auto-Rectify</a> ·
    <a href="#2d-feasibility-heatmap--monte-carlo-tolerance-yield">2D Map &amp; Yield</a> ·
    <a href="#6-verified-flagship-assemblies">Assemblies</a> ·
    <a href="#standalone-cli--ci-gate">CLI &amp; CI</a> ·
    <a href="#mcp-server-for-ai-agents">MCP Server</a>
  </p>
</div>

<p align="center">
  <a href="https://forma-kine.vercel.app">
    <img src="assets/demo_walkthrough.gif" alt="Forma Kine workflow — Clash detection at 9.84 deg, 1-click auto-rectify to 8/8 pass, 2D feasibility heatmap, and Monte Carlo FDM print-tolerance yield" width="100%" />
  </a>
  <br />
  <sub>Click to launch the interactive 3D studio at <a href="https://forma-kine.vercel.app"><strong>forma-kine.vercel.app</strong></a> — runs 100% client-side in WebAssembly (zero install, zero GPU).</sub>
</p>

---

## Why Forma Kine?

Nominal 3D models look fine at rest and fail in motion or off the printer:
- Hinged enclosure lids clip their rear wall at `93.9°`, dual-jaw robotic gripper pads crush payloads mid-close, involute spur gears bind on tooth engagement, and FDM radial bore shrinkage kills tight sliding fits.
- Traditional verification requires gigabyte desktop suites (Blender, FreeCAD, SolidWorks), manual rigging, or GPU runners that break in CI.
- Built on Milestone #2 of [`wrong-nebula/forma`](https://github.com/wrong-nebula/forma/blob/main/contribute/craftsmanship.md) (*Functionalization / GraFu*-inspired stateless sweeps and declarative spatial contracts), **Forma Kine** packs the entire verification and rectification loop into a **1.3 MB pure-Rust WebAssembly kernel** with **zero server, zero GPU, and zero ML weights**.

| Capability | Headless Blender (`bpy`) | OpenSCAD / FreeCAD CI | **Forma Kine (`forma.wasm`)** |
|---|---:|---:|---:|
| Runtime footprint | ~953 MB desktop stack | ~200–600 MB | **1.3 MB WASM** (browser + Node) |
| Strict manifold check (`WT=ok NM=0`) | Opt-in / silent holes | Partial | **Enforced with O(1) rollback** |
| Auto-joint discovery from raw mesh | Manual rig | Manual assembly | **Automatic (`features()` bore/boss)** |
| Coupled motion sweep + overtravel `tol` | Keyframe scripts | Plugin required | **Built-in + 7-step hit bisection** |
| Auto-rectify parameter + unified diff | — | — | **Built-in transactional solver** |
| 2D feasibility map & Monte Carlo `Cpk` | — | — | **Built-in (`FDM`/`SLS`/`SLA`/`CNC`)** |
| AI agent MCP server | Heavy wrapper | — | **3 tools, zero external deps** |

---

## Before & After Auto-Rectification

Every built-in mechanism ships with a clean rest pose (`0` static clashes, `WT=ok NM=0`) and a realistic mid-stroke interference. One click — or one CLI/MCP command — runs deterministic bracket + bisection search under strict manifold rollback, producing a **copyable unified diff**, **dashed before-rectify clearance curve**, **solver iteration trace**, and **translucent 3D diff ghost**.

<table>
  <tr>
    <td width="50%">
      <img src="assets/studio_gripper_clash.png" alt="Initial clash at 9.84 deg on Dual-jaw robotic gripper" width="100%" />
      <sub><strong>Before:</strong> Symmetrical coupled copper jaws crush the brass payload at <code>9.84°</code> (<code>pad_t = 11.5 mm</code>, <code>7/8 pass</code>).</sub>
    </td>
    <td width="50%">
      <img src="assets/hero_gripper_rectified.png" alt="Auto-rectified gripper passing 8/8 assertions" width="100%" />
      <sub><strong>After (6 strict evals, ~1.9 s):</strong> <code>pad_t: 11.5 -&gt; 3.0 mm</code>, envelope min <code>1.193 mm</code>, <strong><code>8/8 pass</code></strong> with unified patch.</sub>
    </td>
  </tr>
</table>

---

## 2D Feasibility Heatmap & Monte Carlo Tolerance Yield

Stop tuning one slider in the dark or guessing whether a nominal clearance survives 3D printing:

<table>
  <tr>
    <td width="50%">
      <img src="assets/studio_2d_map.png" alt="2D parametric feasibility and mass-Pareto heatmap" width="100%" />
      <sub><strong>2D Feasibility &amp; Pareto Map:</strong> Real <code>6×6</code> strict WASM grid (<code>pad_t</code> vs <code>payload_r</code>). Marks current design ring, nearest feasible cell, and lightest-volume solution. Click any cell to morph the 3D assembly live.</sub>
    </td>
    <td width="50%">
      <img src="assets/studio_yield_mc.png" alt="Monte Carlo FDM tolerance stack-up histogram and Pearson sensitivity tornado" width="100%" />
      <sub><strong>Monte Carlo Tolerance Lab:</strong> Perturbs every scalar dimension with real process variance + bore shrinkage (<code>FDM</code>, <code>SLS</code>, <code>SLA</code>, <code>CNC</code>). Reports <strong>Yield %</strong>, <strong>Cpk</strong>, histogram, Pearson variance-share tornado, worst-case 3D preview, and 1-click process-margin rectification.</sub>
    </td>
  </tr>
</table>

### Syntax-Highlighted `Forma-Pipe` Editor & Inline `assert` Gutters

<p align="center">
  <img src="assets/studio_clevis_editor.png" alt="Syntax-highlighted Forma-Pipe editor with inline green and red assert line-gutter ticks beside the Clevis knuckle hinge" width="100%" />
</p>

- Live line-gutter ticks turn **green** on passing `assert` contracts and **red** on failing ones.
- Drag & drop local **`.forma`**, **`.stl`**, **`.obj`**, or **`.glb`** files directly onto the 3D canvas (`session.insertAsset`).
- Share any edited mechanism via a single click (**URL hash encoding** — zero backend database required).
- Switch viewport surfaces anytime: **3D PBR** (with CAD crease edges, stroboscopic trails, X/Y/Z section cutaway + live `section(z)` loops, X-ray, wireframe, exploded view) · **Zero-GPU Quad PNG** · **1200×900 Blueprint SVG** · **Assembly Contact Graph**.

---

## Architecture

One pure-TypeScript engine (`src/engine/core-engine.ts`, zero DOM imports) powers the browser Web Worker, the standalone CLI, and the stdio MCP server identically:

```mermaid
flowchart LR
  SRC["Forma-Pipe + assert contracts"] --> PARSE["parser.ts (@param & assert)"]
  PARSE --> KERNEL["FormaKineKernel (core-engine.ts)"]
  KERNEL --> WASM["forma.wasm (pure Rust, 1.3 MB, 0 imports)"]
  WASM --> SWEEP["Stateless BVH sweep + 7-step hit bisection"]
  WASM --> JOINTS["Auto-joint discovery (features bore/boss)"]
  WASM --> RECT["Transactional auto-rectify + unified diff"]
  WASM --> MAP["2D parametric feasibility & mass-Pareto map"]
  WASM --> MC["Monte Carlo yield & Cpk (FDM/SLS/SLA/CNC)"]
  KERNEL --> UI["Browser Web Worker + Three.js PBR Studio"]
  KERNEL --> CLI["bin/forma-kine.mjs (CLI / CI Gate)"]
  KERNEL --> MCP["bin/forma-kine-mcp.mjs (MCP Server)"]
```

---

## 6 Verified Flagship Assemblies

All **31/31 closed solids (`WT=ok NM=0 B=0`)** live as standalone scripts in [`examples/`](examples/) and are verified end-to-end by `npm run verify:mechanisms` (**39/39 spatial contracts pass after auto-rectification**):

| Preset | Category | Parts | Auto-Joints | Joint Type | Initial Hit | Auto-Rectify Diff | Min Env After | Contracts |
|---|---|---:|---:|---|---:|---|---:|---:|
| [`robot-gripper`](examples/robot-gripper.forma) | Robotics | 7 | 6 | Coupled (`+Z` / `-Z`) | `9.84°` | `pad_t: 11.5 -> 3.0 mm` (6 evals) | `1.193 mm` | `8/8` |
| [`clevis-hinge`](examples/clevis-hinge.forma) | Linkage | 5 | 5 | Revolute (`-Y`) | `124.49°` | `stop_h: 44.0 -> 21.0 mm` (8 evals) | `1.324 mm` | `7/7` |
| [`clamshell-box`](examples/clamshell-box.forma) | Enclosure | 5 | 5 | Revolute (`-X`) | `93.89°` | `hinge_off: 6.5 -> 9.5 mm` (6 evals) | `0.704 mm` | `6/6` |
| [`gear-train`](examples/gear-train.forma) | Transmission | 5 | 6 | Coupled (`+Z` / `-0.6Z`) | `28.48°` | `cd_offset: -0.25 -> 0.55 mm` (7 evals) | `0.295 mm` | `6/6` |
| [`sliding-latch`](examples/sliding-latch.forma) | Linear | 4 | — | Prismatic (`+X`) | `34.00 mm` | `stop_x: 50.0 -> 62.0 mm` (8 evals) | `1.500 mm` | `5/5` |
| [`valve-flange`](examples/valve-flange.forma) | Fluid | 5 | 3 | Revolute (`+Z`) | `56.39°` | `stop_deg: 80 -> 122°` (8 evals) | `1.580 mm` | `7/7` |

### Zero-GPU Pure-Rust 4-View Studio Renders (`forma.wasm`, 40–95 ms each)

<table>
  <tr>
    <td width="33%" align="center">
      <img src="assets/renders/robot-gripper.png" alt="Dual-jaw robotic gripper 4-view render" width="100%" /><br />
      <sub><strong>Dual-jaw robotic gripper</strong> · 7 solids · 84 ms</sub>
    </td>
    <td width="33%" align="center">
      <img src="assets/renders/clevis-hinge.png" alt="Clevis knuckle hinge 4-view render" width="100%" /><br />
      <sub><strong>Clevis knuckle hinge</strong> · 5 solids · 72 ms</sub>
    </td>
    <td width="33%" align="center">
      <img src="assets/renders/clamshell-box.png" alt="Clamshell IoT enclosure 4-view render" width="100%" /><br />
      <sub><strong>Clamshell IoT enclosure</strong> · 5 solids · 66 ms</sub>
    </td>
  </tr>
  <tr>
    <td width="33%" align="center">
      <img src="assets/renders/gear-train.png" alt="Involute spur gear train 4-view render" width="100%" /><br />
      <sub><strong>Involute spur gear train</strong> · 5 solids · 95 ms</sub>
    </td>
    <td width="33%" align="center">
      <img src="assets/renders/sliding-latch.png" alt="Prismatic linear latch 4-view render" width="100%" /><br />
      <sub><strong>Prismatic linear latch</strong> · 4 solids · 40 ms</sub>
    </td>
    <td width="33%" align="center">
      <img src="assets/renders/valve-flange.png" alt="Quarter-turn valve manifold 4-view render" width="100%" /><br />
      <sub><strong>Quarter-turn valve manifold</strong> · 5 solids · 61 ms</sub>
    </td>
  </tr>
</table>

---

## Quickstart

Try it instantly in your browser at **[forma-kine.vercel.app](https://forma-kine.vercel.app)** (zero install, zero GPU), or run 100% locally via `forma.wasm` (Node >= 18, zero backend required):

```bash
git clone https://github.com/nadiw1245/forma-kine.git
cd forma-kine
npm install
npm run dev                  # Interactive studio at http://localhost:5178
npm run build                # Builds dist/ web app, bin/ CLI & MCP, and examples/*.forma
npm run verify:mechanisms    # Headless verification across all 6 mechanisms + exports

node bin/forma-kine.mjs list # List built-in mechanisms from the standalone CLI
```

---

## Standalone CLI & CI Gate

`bin/forma-kine.mjs` runs natively on **Node >= 18** with **zero extra runtime dependencies** and zero GPU. Exit codes: `0` pass, `1` contract failure / clash, `2` syntax error or strict manifold rollback.

```bash
node bin/forma-kine.mjs list
node bin/forma-kine.mjs check examples/robot-gripper.forma --receipt receipt.json
node bin/forma-kine.mjs sweep examples/robot-gripper.forma
node bin/forma-kine.mjs rectify examples/robot-gripper.forma --param pad_t --diff --write
node bin/forma-kine.mjs tolerance examples/robot-gripper.forma --profile fdm_draft --samples 24
```

<details open>
<summary><strong>Sample terminal output (<code>sweep</code>, <code>rectify --diff</code>, and <code>tolerance</code>)</strong></summary>

```text
$ node bin/forma-kine.mjs sweep examples/robot-gripper.forma
robot-gripper.forma · 7 watertight solids · 143.85 ms · ~837 tokens
Auto-joints: body/pin_left (clr=0.40 mm), body/pin_right (clr=0.40 mm), jaw_left/pin_left (clr=0.45 mm), jaw_right/pin_right (clr=0.45 mm)

Sweep jaw_left -> payload (257.47 ms, 27 poses, 7 bisect):
  minEnv=0.000 mm | firstHit=9.84 deg | safeMax=8.7 deg | FAIL

    9.9 mm │██
    8.8 mm │  ████
    7.7 mm │      ████
    6.6 mm │          ████
    5.5 mm │              ████
    4.4 mm │                  ██
    3.3 mm │                    ████
    2.2 mm │                        ████
    1.1 mm │····························██························
    0.0 mm │                              !!XXXXXXXXXXXXXXXXXXXXXX
           └──────────────────────────────────────────────────────
            -1.5              deg                             17.5
```

```diff
$ node bin/forma-kine.mjs rectify examples/robot-gripper.forma --param pad_t --diff
SOLVED (1976.51 ms)
  Adjusted pad_t: 11.50 -> 3.00 mm (6 evals). Envelope min clearance is now 1.193 mm.

--- a/mechanism.forma
+++ b/mechanism.forma
@@ -5,1 +5,1 @@
 jaw_len = 62.0   # @param min=52 max=74 step=2 unit=mm label="Finger reach"
-pad_t = 11.5     # @param min=2.0 max=14.0 step=0.5 unit=mm label="Grip pad thickness" rectify dir=down
+pad_t = 3        # @param min=2.0 max=14.0 step=0.5 unit=mm label="Grip pad thickness" rectify dir=down
 payload_r = 10.0 # @param min=6.0 max=13.5 step=0.5 unit=mm label="Payload radius"
```

```text
$ node bin/forma-kine.mjs tolerance gripper-rectified.forma --profile fdm_draft --samples 24
Tolerance stack-up · gripper-rectified.forma · FDM draft (0.28 mm layer) (24 trials, 2696.2 ms)
  Yield: 100.0% (24 pass / 0 warn / 0 clash) | Cpk: 0.86
  Clearance (mm): mean=1.175 std=0.145 p05=0.964 worst=0.838 req>=0.80

  Top variance drivers:
    pad_t           53%  █████████████  r=-0.66
    payload_r       27%  ███████  r=-0.47
    pivot_sep       17%  ████  r=0.37
    jaw_len          3%  █  r=-0.16
```

</details>

### Manufacturing process profiles

| Profile ID | Process | 3σ Linear Tol | 3σ Angular Tol | Radial Bore Shrink | Rec. Min Wall |
|---|---|---:|---:|---:|---:|
| `fdm_draft` | FDM draft (0.28 mm layer) | `±0.30 mm` | `±0.90°` | `0.18 mm` | `1.6 mm` |
| `fdm_precision` | FDM precision (0.16 mm layer) | `±0.18 mm` | `±0.50°` | `0.10 mm` | `1.2 mm` |
| `sls_pa12` | SLS nylon PA12 | `±0.15 mm` | `±0.40°` | `0.06 mm` | `0.9 mm` |
| `sla_resin` | SLA engineering resin | `±0.06 mm` | `±0.20°` | `0.03 mm` | `0.6 mm` |
| `cnc_mill` | CNC 3-axis aluminum | `±0.03 mm` | `±0.08°` | `0.00 mm` | `0.8 mm` |

---

## MCP Server for AI Agents

Add `forma-kine` to Claude Code, Cursor, Codex, or Antigravity (zero SDK dependencies, pure stdio JSON-RPC 2.0):

```json
{
  "mcpServers": {
    "forma-kine": {
      "command": "node",
      "args": ["/absolute/path/to/forma-kine/bin/forma-kine-mcp.mjs"]
    }
  }
}
```

| Tool | Purpose |
|---|---|
| `kine_check` | Strict manifold evaluation, auto-discovered coaxial pin joints, BVH sweep + hit bisection, and `assert` contract verification. |
| `kine_rectify` | Transactional bisection optimization on any scalar `@param` (with optional `extra_margin`). Returns unified diff & updated code. |
| `kine_tolerance` | Seeded Monte Carlo tolerance stack-up returning `yieldPct`, `cpk`, `p05Dist`, `worstDist`, and variance `sensitivities`. |

Agent integration docs: [`SKILL.md`](SKILL.md) · [`llms.txt`](llms.txt) · [`.github/workflows/cad-ci.yml`](.github/workflows/cad-ci.yml)

---

## Declarative `assert` Contract Reference

```forma
assert watertight()                                                               # every named solid closed & NM=0
assert grounded(base, z=0)                                                        # bbox min Z == datum (tol 0.05)
assert no_intersections()                                                         # zero volumetric rest-pose clashes
assert clearance(jaw_left, pin_left) >= 0.35                                      # exact BVH minimum distance
assert section_loops(payload, z=16) == 2                                          # 2D Z-slice contour loop count
assert wall_min(housing) >= 2.0                                                   # inward-ray p01 wall thickness
assert swing_clear(arm, stop, origin=(-30, 0, 34), axis=(0, -1, 0), deg=155, tol=4) >= 1.00
assert slide_clear(carriage, bumper, dir=(1, 0, 0), dist=42, tol=2.5) >= 0.80
```

Supports live slider annotations on any top-level scalar assignment:

```forma
pad_t = 11.5  # @param min=2.0 max=14.0 step=0.5 unit=mm label="Grip pad thickness" rectify dir=down
```

---

## Contributing, Changelog & License

- **Contributing:** See [`CONTRIBUTING.md`](CONTRIBUTING.md) for adding new verified `.forma` assemblies and design principles.
- **Changelog:** See [`CHANGELOG.md`](CHANGELOG.md).
- **Security:** See [`SECURITY.md`](SECURITY.md).
- **License & Attribution:** Powered by the pure-Rust WebAssembly engine (`wasm/forma.wasm`) and Web-standard loader (`lib/edge.mjs`) from [`wrong-nebula/forma`](https://github.com/wrong-nebula/forma), licensed under **GNU General Public License v3.0 or later (`GPL-3.0-or-later`)**. See [`LICENSE`](LICENSE).
