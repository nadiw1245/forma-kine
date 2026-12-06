# Changelog

All notable changes to **Forma Kine** are documented here.

## [0.2.0] - 2026-12-06

### Added
- **Monte Carlo print-tolerance yield engine & UI (`Yield` tab)**: Seeded Gaussian stack-up across 5 real manufacturing process profiles (`fdm_draft`, `fdm_precision`, `sls_pa12`, `sla_resin`, `cnc_mill`) with systematic radial bore shrinkage, reporting First-Pass Yield %, Cpk, P05/Mean/Worst clearance, SVG histogram, Pearson variance-share sensitivity tornado, worst-case 3D preview, and 1-click process-margin rectification.
- **2D parametric feasibility & mass-Pareto heatmap (`2D map` tab)**: Live-streaming `5x5` / `6x6` / `7x7` WASM grid mapper highlighting feasible regions, nearest-clear optimum, and lightest-volume solution. Click any cell to morph the 3D assembly.
- **Standalone zero-GPU CLI (`bin/forma-kine.mjs`)**: `list`, `check`, ASCII-charted `sweep`, `rectify --diff --write`, and `tolerance` with CI-ready exit codes (`0` / `1` / `2`) and SHA-256 JSON receipts.
- **Stdio JSON-RPC 2.0 MCP server (`bin/forma-kine-mcp.mjs`)**: Zero-dependency MCP server exposing `kine_check`, `kine_rectify`, and `kine_tolerance`.
- **Dual-jaw robotic gripper (`robot-gripper`)**: New 7-part flagship assembly with symmetrical coupled jaws (`+Z` / `-Z`, `-1.00x`) and 6 auto-detected coaxial pin joints.
- **Industrial-CAD 3D viewport upgrades**: Hard-edge crease lines (`EdgesGeometry` @ 28 deg), translucent stroboscopic swept-volume motion trails (`Trail`), 3D before/after diff ghost wireframe (`Diff`), syntax-colored unified diff output, quick camera snap bar (`Iso | F | T | R`), drag-and-drop `.forma`/`.stl`/`.obj`/`.glb` import, and shareable URL hashes.
- **Syntax-highlighted `Forma-Pipe` editor**: Line-number gutter with green/red contract status ticks alongside `assert` lines.
- **Upgraded assemblies**: Hex mounting bolts, gusset ribs, and stiffening rib on `clevis-hinge`; side ventilation louvers and finned copper PCB heatsink on `clamshell-box`; thrust collars on `gear-train`; cylindrical guide bridge on `sliding-latch`; raised collar and 4 hex bolts on `valve-flange`.
- **GitHub Actions CI & GitHub Pages deployment**: Automated CAD contract verification, receipt upload, and static studio deploy to GitHub Pages.

## [0.1.0] - 2026-12-06

### Added
- Initial browser-native articulation clearance studio powered by `wrong-nebula/forma` WebAssembly (`forma.wasm`) inside a Web Worker.
- Auto-joint discovery from `session.features(part)` cylindrical `bore`/`boss` pairs.
- Stateless BVH articulation sweeps (`swing_clear` / `slide_clear`) with overtravel tolerance bands and 7-step bisection hit localization.
- Declarative `assert` contract evaluator and transactional 1D bisection auto-rectifier.
- Multi-surface views: interactive Three.js PBR viewport, pure-Rust Quad PNG rasterizer, 1200x900 SVG orthographic blueprints, and interactive assembly contact graph.
