---
name: forma-kine
description: Verify, sweep, auto-rectify, and compute Monte Carlo manufacturing tolerance yields for parametric Forma-Pipe (.forma) mechanical assemblies using zero-GPU WebAssembly (CLI & MCP).
---

# Forma Kine — Kinematic & Tolerance Verification Skill

Use **Forma Kine** whenever an agent creates or modifies multi-part `.forma` mechanisms and needs deterministic proof that moving parts clear each other across their full stroke, overtravel tolerance, and 3D-printing / CNC manufacturing variance.

## MCP Server (3 tools, zero external deps)

```json
{
  "mcpServers": {
    "forma-kine": {
      "command": "node",
      "args": ["/path/to/forma-kine/bin/forma-kine-mcp.mjs"]
    }
  }
}
```

- `kine_check({ code?, preset? })` — Strict manifold eval (`WT=ok NM=0`), auto-discovered coaxial bore/boss joints, stateless BVH sweep (`swing_clear` / `slide_clear` + `tol` overtravel + 7-step hit bisection), and `assert` contract report.
- `kine_rectify({ code, param, min?, max?, step?, extra_margin? })` — Transactional bisection search tuning `param` to clear an articulation interference while enforcing watertightness. Returns unified diff and `updatedCode`.
- `kine_tolerance({ code, profile?, samples?, seed? })` — Seeded Monte Carlo stack-up (`fdm_draft | fdm_precision | sls_pa12 | sla_resin | cnc_mill`) reporting `yieldPct`, `cpk`, `p05Dist`, `worstDist`, and parameter variance `sensitivities`.

## CLI (CI gate exit codes: `0` pass, `1` fail, `2` rollback)

```bash
node bin/forma-kine.mjs check examples/robot-gripper.forma --receipt receipt.json
node bin/forma-kine.mjs sweep examples/clevis-hinge.forma
node bin/forma-kine.mjs rectify examples/robot-gripper.forma --param pad_t --diff --write
node bin/forma-kine.mjs tolerance examples/robot-gripper.forma --profile fdm_precision --samples 24
```

## Supported `assert` contract grammar

```forma
assert watertight()
assert grounded(base, z=0)
assert no_intersections()
assert clearance(arm, pin) >= 0.40
assert section_loops(base, z=6) == 5
assert wall_min(housing) >= 2.0
assert swing_clear(arm, stop, origin=(-30, 0, 34), axis=(0, -1, 0), deg=155, tol=4) >= 1.00
assert slide_clear(carriage, bumper, dir=(1, 0, 0), dist=42, tol=2.5) >= 0.80
```
