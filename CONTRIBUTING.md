# Contributing to Forma Kine

Contributions are welcome — especially new watertight mechanical presets, assertion operators, multi-axis coupled joint recipes, and manufacturing process profiles.

## Non-negotiable design principles

1. **Zero GPU / zero server / zero ML weights**: Every geometric fact, clearance sweep, 2D feasibility map, and Monte Carlo trial runs deterministically inside `public/forma.wasm` (`wrong-nebula/forma`).
2. **Strict manifoldness by default**: All shipped mechanisms must maintain `WT=ok NM=0 B=0` across every named solid, both initially and after rectification.
3. **Single shared engine**: Browser Web Worker (`src/engine/worker.ts`), CLI (`cli/forma-kine.ts`), and MCP server (`cli/forma-kine-mcp.ts`) all call `src/engine/core-engine.ts` — keep `src/engine/` completely free of DOM imports.
4. **Zero-dependency CLI & MCP bundles**: `bin/forma-kine.mjs` and `bin/forma-kine-mcp.mjs` must run directly on Node >= 18 without extra runtime dependencies.

## Local development

```bash
npm install
npm run dev                  # Live studio at http://localhost:5178
npm run build                # Type-check + Vite web bundle + CLI/MCP bundles + examples/*.forma
npm run verify:mechanisms    # Headless WASM verification suite across every preset
node bin/forma-kine.mjs list # Smoke-test standalone zero-GPU CLI
npx tsx scripts/generate-assets.ts   # Regenerate zero-GPU quad renders in assets/renders/
```

## Adding a new mechanism preset

1. Add a `MechanismPreset` entry in `src/presets/mechanisms.ts` using real physical units (`units("mm")`), `@param` slider annotations, and declarative `assert` spatial contracts.
2. Seed a **realistic, clean initial motion defect**:
   - All static contracts (`watertight()`, `grounded()`, `no_intersections()`, bearing `clearance()`) must pass at rest (`deg = 0` / `dist = 0`).
   - The `swing_clear` or `slide_clear` contract should fail cleanly mid-stroke and auto-rectify to 100% passing with a single `@param ... rectify` scalar.
3. Run `npm run verify:mechanisms` and `npm run build` (which automatically materializes `examples/<id>.forma`).
4. Optionally run `npx tsx scripts/generate-assets.ts` to add `assets/renders/<id>.png`.

## License

All contributions are licensed under `GPL-3.0-or-later`, matching upstream [`wrong-nebula/forma`](https://github.com/wrong-nebula/forma).
