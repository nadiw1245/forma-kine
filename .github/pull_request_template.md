## What changed
-

## Verification checklist
- [ ] `npm run build` completes with zero TypeScript or bundle errors (`dist/`, `bin/`, `examples/`).
- [ ] `npm run verify:mechanisms` passes (`WT=ok NM=0` on every solid, all assertions pass after rectification).
- [ ] If touching UI layout, checked both desktop (`1440x900` / `1024x768`) and mobile (`390x844`).
- [ ] No external server calls, ML weights, or unnecessary runtime dependencies added.
