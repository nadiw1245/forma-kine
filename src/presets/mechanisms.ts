import type { MechanismPreset } from "../engine/types.ts";

export const MECHANISM_PRESETS: MechanismPreset[] = [
  {
    id: "robot-gripper",
    name: "Dual-jaw robotic gripper",
    shortName: "Robotic gripper",
    category: "Robotics",
    summary:
      "Coupled symmetrical two-jaw servo end-effector on an ISO-style mounting collar with twin titanium pivot shafts and a brass target cylinder. Default grip pad thickness crushes the payload before full 16 deg stroke.",
    jointLabel: "Coupled revolute (+Z / -Z)",
    defaultSpaceAxes: ["pad_t", "payload_r"],
    initialScrub: 13.5,
    cameraHint: { position: [1.5, 1.32, 1.6] },
    rectifyTarget: {
      param: "pad_t",
      min: 2.0,
      max: 14.0,
      step: 0.5,
      direction: "down",
      description:
        "Thin the opposing grip pads until both coupled jaws close 16 deg (+1.5 deg overtravel) around the brass payload with >= 0.80 mm clearance.",
    },
    defaultJoint: (s) => {
      const sep = s.pivot_sep ?? 34.0;
      return {
        id: "gripper_close",
        label: "Jaw closure",
        kind: "revolute",
        movingPart: "jaw_left",
        targetPart: "payload",
        secondaryTargets: ["jaw_right"],
        origin: [16, sep, 20],
        axis: [0, 0, -1],
        min: 0,
        max: 16,
        tol: 1.5,
        minClearance: 0.8,
        steps: 22,
        coupled: [
          {
            part: "jaw_right",
            kind: "revolute",
            origin: [16, -sep, 20],
            axis: [0, 0, -1],
            ratio: -1.0,
          },
        ],
      };
    },
    code: `units("mm")
# Coupled Symmetrical Dual-Jaw Robotic End-Effector
pivot_sep = 34.0 # @param min=29 max=40 step=1 unit=mm label="Pivot half-spacing Y"
jaw_len = 62.0   # @param min=52 max=74 step=2 unit=mm label="Finger reach"
pad_t = 11.5     # @param min=2.0 max=14.0 step=0.5 unit=mm label="Grip pad thickness" rectify dir=down
payload_r = 10.0 # @param min=6.0 max=13.5 step=0.5 unit=mm label="Payload radius"

body = box(50, 76, 24, at=(-25, 0, 12))
  | bevel(vertical, 8, segs=3)
  | add(box(38, pivot_sep * 2.0 + 22.0, 10, at=(10, 0, 5)))
  | bevel(vertical, 5, segs=2)
  | add(cyl(11.0, 12, segs=36, axis=x, at=(-55, 0, 12)))
  | cut(cyl(5.5, 22, segs=28, axis=x, at=(-56, 0, 12)))
  | cut(cyl(5.2, 30, segs=28), at=[(16, pivot_sep, 5), (16, -pivot_sep, 5)])
  | cut(cyl(3.2, 30, segs=18), at=[(-38, -24, 12), (-38, 24, 12), (-12, -24, 12), (-12, 24, 12)])
  | mat("anodized_slate", color=(0.20, 0.25, 0.33), metallic=0.82, roughness=0.28)

cap = box(34, 48, 4.0, z0=24.0, at=(-25, 0, 24.0))
  | bevel(vertical, 5, segs=2)
  | add(cyl(4.5, 2.2, segs=20, z0=27.8, at=(-32, 0, 27.8)))
  | mat("cobalt_trim", color=(0.12, 0.38, 0.78), metallic=0.72, roughness=0.26)

pin_left = cyl(4.8, 30, segs=32, z0=0, at=(16, pivot_sep, 0))
  | add(cyl(7.0, 3.2, segs=24, z0=29.0, at=(16, pivot_sep, 29.0)))
  | mat("titanium_l", color=(0.78, 0.81, 0.85), metallic=0.93, roughness=0.18)

pin_right = cyl(4.8, 30, segs=32, z0=0, at=(16, -pivot_sep, 0))
  | add(cyl(7.0, 3.2, segs=24, z0=29.0, at=(16, -pivot_sep, 29.0)))
  | mat("titanium_r", color=(0.78, 0.81, 0.85), metallic=0.93, roughness=0.18)

jaw_left = cyl(10.5, 16, segs=32, z0=11.2, at=(16, pivot_sep, 11.2))
  | add(box(jaw_len, 10.5, 14, at=(16 + jaw_len / 2.0, pivot_sep + 1.0, 19.2)))
  | bevel(vertical, 3.0, segs=2)
  | add(box(20, pad_t, 16, at=(16 + jaw_len - 10.0, pivot_sep - 3.8 - pad_t / 2.0, 19.2)))
  | cut(cyl(5.25, 28, segs=32, at=(16, pivot_sep, 19.2)))
  | cut(cyl(3.2, 24, segs=18), at=[(36, pivot_sep + 1.0, 19.2), (50, pivot_sep + 1.0, 19.2)])
  | mat("machined_copper", color=(0.82, 0.44, 0.22), metallic=0.86, roughness=0.24)

jaw_right = cyl(10.5, 16, segs=32, z0=11.2, at=(16, -pivot_sep, 11.2))
  | add(box(jaw_len, 10.5, 14, at=(16 + jaw_len / 2.0, -pivot_sep - 1.0, 19.2)))
  | bevel(vertical, 3.0, segs=2)
  | add(box(20, pad_t, 16, at=(16 + jaw_len - 10.0, -pivot_sep + 3.8 + pad_t / 2.0, 19.2)))
  | cut(cyl(5.25, 28, segs=32, at=(16, -pivot_sep, 19.2)))
  | cut(cyl(3.2, 24, segs=18), at=[(36, -pivot_sep - 1.0, 19.2), (50, -pivot_sep - 1.0, 19.2)])
  | mat("machined_copper_r", color=(0.82, 0.44, 0.22), metallic=0.86, roughness=0.24)

payload = cyl(payload_r, 34, segs=40, z0=0, at=(64, 0, 0))
  | bevel(top_rim, 1.8, segs=2)
  | cut(cyl(payload_r * 0.42, 42, segs=28, at=(64, 0, 17)))
  | mat("brass_payload", color=(0.83, 0.66, 0.27), metallic=0.89, roughness=0.22)

assert watertight()
assert grounded(body, z=0)
assert grounded(payload, z=0)
assert no_intersections()
assert clearance(jaw_left, pin_left) >= 0.35
assert clearance(jaw_right, pin_right) >= 0.35
assert section_loops(payload, z=16) == 2
assert swing_clear(jaw_left, payload, origin=(16, pivot_sep, 20), axis=(0, 0, -1), deg=16, tol=1.5) >= 0.80`,
  },

  {
    id: "clevis-hinge",
    name: "Clevis knuckle hinge",
    shortName: "Clevis hinge",
    category: "Linkage",
    summary:
      "Multi-part steel clevis base with socket-head mounting bolts, ground titanium dowel pin, copper lever arm, and brass rear stop block. The initial stop height fouls the arm before full 155 deg opening.",
    jointLabel: "Revolute (-Y axis)",
    defaultSpaceAxes: ["stop_h", "stop_x"],
    initialScrub: 136,
    cameraHint: { position: [1.55, 1.08, 1.62] },
    rectifyTarget: {
      param: "stop_h",
      min: 8,
      max: 48,
      step: 0.5,
      direction: "down",
      description:
        "Lower the brass rear stop block until the copper arm clears 155 deg with 4 deg overtravel.",
    },
    defaultJoint: (s) => ({
      id: "hinge_arm",
      label: "Arm swing",
      kind: "revolute",
      movingPart: "arm",
      targetPart: "stop",
      origin: [-30, 0, s.pivot_z ?? 34],
      axis: [0, -1, 0],
      min: 0,
      max: 155,
      tol: 4,
      minClearance: 1.0,
      steps: 26,
    }),
    code: `units("mm")
# Parametric Clevis Knuckle Hinge with socket mounting hardware
pivot_z = 34.0   # @param min=28 max=44 step=1 unit=mm label="Pivot height"
bore_clr = 0.55  # @param min=0.2 max=1.5 step=0.05 unit=mm label="Pin radial clearance"
arm_len = 86.0   # @param min=68 max=108 step=2 unit=mm label="Lever arm length"
stop_h = 44.0    # @param min=8 max=48 step=0.5 unit=mm label="Rear stop height" rectify dir=down
stop_x = -62.0   # @param min=-74 max=-52 step=1 unit=mm label="Rear stop X position"

_ear_h = pivot_z - 2.0
_ear_z = 10.0 + _ear_h / 2.0

base = box(164, 94, 12, z0=0)
  | bevel(vertical, 9, segs=3)
  | cut(cyl(5.0, 26), at=[(-66, -33, 6), (-66, 33, 6), (66, -33, 6), (66, 33, 6)])
  | add(box(32, 12, _ear_h), at=[(-30, -27, _ear_z), (-30, 27, _ear_z)])
  | add(box(46, 8, 10), at=[(-24, -27, 16), (-24, 27, 16)])
  | add(cyl(13.5, 12, segs=32, axis=y, at=(-30, -27, pivot_z)))
  | add(cyl(13.5, 12, segs=32, axis=y, at=(-30, 27, pivot_z)))
  | cut(cyl(6.25, 84, segs=32, axis=y, at=(-30, 0, pivot_z)))
  | mat("slate_steel", color=(0.23, 0.29, 0.37), metallic=0.84, roughness=0.28)

bolts = cyl(7.2, 4.5, segs=6, z0=12.0, at=(66, -33, 12.0))
  | add(cyl(7.2, 4.5, segs=6, z0=12.0, at=(66, 33, 12.0)))
  | add(cyl(7.2, 4.5, segs=6, z0=12.0, at=(-66, -33, 12.0)))
  | add(cyl(7.2, 4.5, segs=6, z0=12.0, at=(-66, 33, 12.0)))
  | mat("fastener_steel", color=(0.68, 0.72, 0.78), metallic=0.92, roughness=0.22)

pin = cyl(6.0, 76, segs=36, axis=y, at=(-30, 0, pivot_z))
  | add(cyl(8.6, 4.2, segs=24, axis=y, at=(-30, -38, pivot_z)))
  | add(cyl(8.6, 4.2, segs=24, axis=y, at=(-30, 38, pivot_z)))
  | mat("titanium", color=(0.78, 0.81, 0.85), metallic=0.93, roughness=0.18)

stop = box(14, 48, stop_h, z0=12.0)
  | bevel(vertical, 3.0, segs=2)
  | move(stop_x, 0, 0)
  | cut(cyl(2.6, stop_h + 10), at=[(stop_x, -15, 12 + stop_h / 2), (stop_x, 15, 12 + stop_h / 2)])
  | mat("brass_stop", color=(0.82, 0.65, 0.27), metallic=0.88, roughness=0.25)

arm = box(arm_len, 36, 12, at=(-30 + arm_len / 2.0, 0, pivot_z))
  | bevel(vertical, 6.0, segs=3)
  | add(box(arm_len - 22, 10, 4.5, at=(-16 + arm_len / 2.0, 0, pivot_z + 7.0)))
  | add(cyl(12.5, 38, segs=36, axis=y, at=(-30, 0, pivot_z)))
  | cut(cyl(6.0 + bore_clr, 56, segs=36, axis=y, at=(-30, 0, pivot_z)))
  | cut(cyl(6.0, 30), at=[(4, 0, pivot_z), (28, 0, pivot_z)])
  | mat("machined_copper", color=(0.82, 0.44, 0.22), metallic=0.86, roughness=0.24)

assert watertight()
assert grounded(base, z=0)
assert no_intersections()
assert clearance(arm, pin) >= 0.40
assert clearance(arm, base) >= 1.50
assert section_loops(base, z=6) == 5
assert swing_clear(arm, stop, origin=(-30, 0, pivot_z), axis=(0, -1, 0), deg=155, tol=4) >= 1.00`,
  },

  {
    id: "clamshell-box",
    name: "Clamshell IoT enclosure",
    shortName: "Flip enclosure",
    category: "Enclosure",
    summary:
      "Anodized teal hollow shell housing with side ventilation louvers, USB-C front cutout, finned PCB heatsink inside, stainless hinge rod, and brushed aluminum flip lid.",
    jointLabel: "Revolute (-X axis)",
    defaultSpaceAxes: ["hinge_off", "lip_drop"],
    initialScrub: 76,
    cameraHint: { position: [1.65, 1.18, 1.52] },
    rectifyTarget: {
      param: "hinge_off",
      min: 6.0,
      max: 16.0,
      step: 0.5,
      direction: "up",
      description:
        "Move the hinge pivot outward in +Y so the rear overhang tab clears the teal housing across 115 deg opening.",
    },
    defaultJoint: (s) => ({
      id: "lid_swing",
      label: "Lid opening",
      kind: "revolute",
      movingPart: "lid",
      targetPart: "housing",
      origin: [0, 38 + (s.hinge_off ?? 6.5), 33],
      axis: [-1, 0, 0],
      min: 0,
      max: 115,
      tol: 2,
      minClearance: 0.6,
      steps: 24,
    }),
    code: `units("mm")
# Hollow Beveled Clamshell IoT Electronics Enclosure
wall_t = 3.2     # @param min=2.4 max=5.0 step=0.2 unit=mm label="Shell wall thickness"
hinge_off = 6.5  # @param min=6.0 max=16.0 step=0.5 unit=mm label="Hinge offset Y" rectify dir=up
lid_h = 7.5      # @param min=5.0 max=12.0 step=0.5 unit=mm label="Lid thickness"
lip_drop = 9.0   # @param min=2.0 max=12.0 step=0.5 unit=mm label="Rear overhang latch tab"

_hy = 38.0 + hinge_off
_hz = 33.0

housing = box(108, 76, 31, z0=0)
  | bevel(vertical, 8, segs=3)
  | shell(wall_t, open_top=true)
  | cut(box(24, 14, 10, at=(0, -38, 15)))
  | cut(box(14, 4.0, 12), at=[(54, -14, 17), (54, 0, 17), (54, 14, 17)])
  | add(cyl(3.8, 10), at=[(-38, -24, wall_t + 4.5), (38, -24, wall_t + 4.5), (-38, 24, wall_t + 4.5), (38, 24, wall_t + 4.5)])
  | add(box(12, hinge_off + 6.0, 12, at=(-34, 36.0 + hinge_off / 2.0, 26.0)))
  | add(box(12, hinge_off + 6.0, 12, at=(34, 36.0 + hinge_off / 2.0, 26.0)))
  | add(cyl(6.2, 12, axis=x, at=(-34, _hy, _hz)))
  | add(cyl(6.2, 12, axis=x, at=(34, _hy, _hz)))
  | cut(cyl(3.15, 92, axis=x, at=(0, _hy, _hz)))
  | mat("anodized_teal", color=(0.13, 0.48, 0.54), metallic=0.70, roughness=0.30)

pcb = box(88, 56, 2.0, z0=wall_t + 10.1)
  | bevel(vertical, 3.0, segs=2)
  | cut(cyl(1.8, 8), at=[(-38, -24, wall_t + 11.1), (38, -24, wall_t + 11.1), (-38, 24, wall_t + 11.1), (38, 24, wall_t + 11.1)])
  | add(box(15, 11, 5.2, at=(0, -21, wall_t + 14.3)))
  | add(box(22, 22, 2.4, at=(-16, 4, wall_t + 13.0)))
  | add(cyl(4.2, 7.0), at=[(24, 12, wall_t + 15.3), (24, -4, wall_t + 15.3)])
  | mat("pcb_emerald", color=(0.13, 0.43, 0.27), metallic=0.18, roughness=0.56)

heatsink = box(18, 18, 2.0, z0=wall_t + 14.3, at=(-16, 4, wall_t + 14.3))
  | add(box(18, 2.2, 5.5), at=[(-16, -2.5, wall_t + 18.2), (-16, 4.0, wall_t + 18.2), (-16, 10.5, wall_t + 18.2)])
  | mat("heatsink_copper", color=(0.82, 0.46, 0.24), metallic=0.88, roughness=0.22)

hinge_pin = cyl(2.8, 86, segs=28, axis=x, at=(0, _hy, _hz))
  | mat("stainless", color=(0.79, 0.82, 0.85), metallic=0.92, roughness=0.18)

lid = box(108, 76, lid_h, z0=35.0)
  | bevel(vertical, 8, segs=3)
  | add(box(34, 6.0, 3.8, at=(0, -40.0, 37.2)))
  | add(box(24, hinge_off + 11.5, 6.0, at=(0, 36.0 + (hinge_off + 11.5) / 2.0, 38.2)))
  | add(box(24, 4.0, lip_drop, at=(0, _hy + 5.6, 36.0 - lip_drop / 2.0)))
  | add(cyl(5.8, 24, axis=x, at=(0, _hy, _hz)))
  | cut(cyl(3.25, 40, axis=x, at=(0, _hy, _hz)))
  | mat("silver_alu", color=(0.76, 0.80, 0.85), metallic=0.84, roughness=0.24)

assert watertight()
assert grounded(housing, z=0)
assert no_intersections()
assert clearance(lid, hinge_pin) >= 0.30
assert wall_min(housing) >= 2.0
assert swing_clear(lid, housing, origin=(0, _hy, _hz), axis=(-1, 0, 0), deg=115, tol=2) >= 0.60`,
  },

  {
    id: "gear-train",
    name: "Involute spur gear train",
    shortName: "Spur gear train",
    category: "Transmission",
    summary:
      "Coupled 12-tooth tool-steel pinion and 20-tooth spoked brass wheel with twin titanium axles and bronze thrust collars. Tight center distance (-0.25 mm) creates tooth flank interference.",
    jointLabel: "Coupled revolute (+Z / -0.6Z)",
    defaultSpaceAxes: ["cd_offset", "mod"],
    initialScrub: 24,
    cameraHint: { position: [1.38, 1.48, 1.42] },
    rectifyTarget: {
      param: "cd_offset",
      min: -0.4,
      max: 1.6,
      step: 0.05,
      direction: "up",
      description:
        "Widen the center-distance offset until meshing involute flanks maintain >= 0.25 mm backlash across one full tooth pitch.",
    },
    defaultJoint: (s) => {
      const m = s.mod ?? 2.5;
      const cd = (m * (12 + 20)) / 2 + (s.cd_offset ?? -0.25);
      return {
        id: "gear_mesh",
        label: "Pinion pitch sweep",
        kind: "revolute",
        movingPart: "pinion",
        targetPart: "wheel",
        origin: [0, 0, 14],
        axis: [0, 0, 1],
        min: 0,
        max: 30,
        tol: 3,
        minClearance: 0.25,
        steps: 18,
        coupled: [
          {
            part: "wheel",
            kind: "revolute",
            origin: [cd, 0, 14],
            axis: [0, 0, 1],
            ratio: -12 / 20,
          },
        ],
      };
    },
    code: `units("mm")
# Coupled Involute Spur Gear Train (12T steel pinion + 20T brass wheel)
mod = 2.5         # @param min=2.1 max=3.0 step=0.1 unit=mm label="Gear module"
gear_h = 10.0     # @param min=6.0 max=16.0 step=1.0 unit=mm label="Face width"
cd_offset = -0.25 # @param min=-0.4 max=1.6 step=0.05 unit=mm label="Center offset (backlash)" rectify dir=up
spoke_r = 4.2     # @param min=2.5 max=5.4 step=0.2 unit=mm label="Wheel lightening hole R"

_cd = mod * (12 + 20) / 2.0 + cd_offset

def ring(n, r, z=0) = [(r * cos(2 * pi * i / n), r * sin(2 * pi * i / n), z) for i in range(n)]

carrier = box(_cd + 54, 58, 8, z0=0)
  | move(_cd / 2.0, 0, 0)
  | bevel(vertical, 18, segs=4)
  | cut(cyl(5.2, 20), at=[(0, 0, 4), (_cd, 0, 4)])
  | cut(cyl(3.2, 20), at=[(-16, -18, 4), (-16, 18, 4), (_cd + 16, -18, 4), (_cd + 16, 18, 4)])
  | mat("dark_alu", color=(0.20, 0.24, 0.30), metallic=0.80, roughness=0.32)

shaft_a = cyl(5.0, gear_h + 15, segs=32, z0=0)
  | add(cyl(7.6, 2.0, segs=24, z0=gear_h + 10.5))
  | mat("titanium_a", color=(0.78, 0.81, 0.85), metallic=0.93, roughness=0.18)

shaft_b = cyl(5.0, gear_h + 15, segs=32, z0=0)
  | add(cyl(7.6, 2.0, segs=24, z0=gear_h + 10.5))
  | move(_cd, 0, 0)
  | mat("titanium_b", color=(0.78, 0.81, 0.85), metallic=0.93, roughness=0.18)

pinion = gear(12, module=mod, h=gear_h, bore=5.4, z0=9.0)
  | mat("tool_steel", color=(0.48, 0.56, 0.67), metallic=0.90, roughness=0.21)

wheel = gear(20, module=mod, h=gear_h, bore=5.4, z0=9.0)
  | cut(cyl(spoke_r, gear_h + 6), at=ring(6, mod * 5.6, 9.0 + gear_h / 2.0))
  | rot(0, 0, 180 / 20)
  | move(_cd, 0, 0)
  | mat("machined_brass", color=(0.83, 0.66, 0.27), metallic=0.88, roughness=0.23)

assert watertight()
assert grounded(carrier, z=0)
assert clearance(pinion, shaft_a) >= 0.25
assert clearance(wheel, shaft_b) >= 0.25
assert section_loops(wheel, z=14) == 8
assert swing_clear(pinion, wheel, origin=(0, 0, 14), axis=(0, 0, 1), deg=30, tol=3) >= 0.25`,
  },

  {
    id: "sliding-latch",
    name: "Prismatic linear latch",
    shortName: "Linear latch",
    category: "Linear",
    summary:
      "Machined aluminum guide chassis with brass cylindrical guide bridge, copper sliding bolt carriage with twin guide bores, and bolted carbon-steel end bumper. Tests slide_clear across 42 mm + 2.5 mm overtravel.",
    jointLabel: "Prismatic (+X travel)",
    defaultSpaceAxes: ["stop_x", "nose_len"],
    initialScrub: 36,
    cameraHint: { position: [1.52, 1.18, 1.58] },
    rectifyTarget: {
      param: "stop_x",
      min: 44,
      max: 86,
      step: 0.5,
      direction: "up",
      description:
        "Shift the carbon-steel end-stop bumper along +X until the sliding bolt clears 42 mm + 2.5 mm overtravel.",
    },
    defaultJoint: () => ({
      id: "latch_slide",
      label: "Bolt travel",
      kind: "prismatic",
      movingPart: "carriage",
      targetPart: "bumper",
      secondaryTargets: ["retainer"],
      origin: [-24, 0, 18.8],
      axis: [1, 0, 0],
      min: 0,
      max: 42,
      tol: 2.5,
      minClearance: 0.8,
      steps: 24,
    }),
    code: `units("mm")
# Prismatic Linear Sliding Bolt Latch
rail_clr = 0.8   # @param min=0.25 max=1.8 step=0.05 unit=mm label="Rail side clearance"
nose_len = 28.0  # @param min=18 max=38 step=1 unit=mm label="Latch nose length"
stop_x = 50.0    # @param min=44 max=86 step=0.5 unit=mm label="End-stop X position" rectify dir=up
knob_h = 15.0    # @param min=8 max=24 step=1 unit=mm label="Thumb grip height"

rail = box(202, 70, 10, z0=0)
  | bevel(vertical, 7, segs=3)
  | cut(cyl(4.2, 20), at=[(-85, -23, 5), (-85, 23, 5), (85, -23, 5), (85, 23, 5)])
  | add(box(166, 12, 16), at=[(0, -24, 17), (0, 24, 17)])
  | mat("silver_rail", color=(0.67, 0.72, 0.78), metallic=0.84, roughness=0.27)

retainer = box(16, 35.2, 25, z0=10.0)
  | move(35, 0, 0)
  | cut(cyl(8.8, 28, segs=32, axis=x, at=(35, 0, 18.8)))
  | bevel(vertical, 2.2, segs=2)
  | mat("brass_bridge", color=(0.81, 0.65, 0.28), metallic=0.87, roughness=0.25)

bumper = box(14, 34, 24, z0=10.0)
  | bevel(vertical, 3.0, segs=2)
  | move(stop_x, 0, 0)
  | cut(cyl(2.6, 30), at=[(stop_x, -10, 22), (stop_x, 10, 22)])
  | mat("carbon_steel", color=(0.21, 0.26, 0.33), metallic=0.82, roughness=0.31)

_car_w = 36.0 - rail_clr * 2.0
carriage = box(46, _car_w, 15, z0=10.8)
  | move(-42, 0, 0)
  | bevel(vertical, 3.2, segs=2)
  | add(cyl(7.2, nose_len + 2.0, segs=32, axis=x, at=(-20 + nose_len / 2.0, 0, 18.8)))
  | add(cyl(7.8, knob_h, segs=28, z0=25.0, at=(-48, 0, 25.0)))
  | add(cyl(11.0, 4.2, segs=12, z0=25.0 + knob_h - 1.0, at=(-48, 0, 25.0 + knob_h - 1.0)))
  | cut(cyl(3.8, 24), at=[(-30, -8, 18), (-30, 8, 18)])
  | mat("machined_copper", color=(0.82, 0.45, 0.23), metallic=0.86, roughness=0.24)

assert watertight()
assert grounded(rail, z=0)
assert no_intersections()
assert clearance(carriage, rail) >= 0.50
assert slide_clear(carriage, bumper, dir=(1, 0, 0), dist=42, tol=2.5) >= 0.80`,
  },

  {
    id: "valve-flange",
    name: "Quarter-turn valve manifold",
    shortName: "Valve manifold",
    category: "Fluid",
    summary:
      "Four-bolt brushed-steel ANSI-style pipe flange with raised seating collar, titanium hex stem, rotating brass quarter-turn handle, and crimson stop post. Stop post at 80 deg blocks full 90 deg open.",
    jointLabel: "Revolute (+Z axis)",
    defaultSpaceAxes: ["stop_deg", "lever_w"],
    initialScrub: 70,
    cameraHint: { position: [1.52, 1.28, 1.54] },
    rectifyTarget: {
      param: "stop_deg",
      min: 72,
      max: 145,
      step: 1,
      direction: "up",
      description:
        "Rotate the anodized stop post until the brass lever reaches full 90 deg open with 4 deg overtravel.",
    },
    defaultJoint: () => ({
      id: "valve_turn",
      label: "Valve rotation",
      kind: "revolute",
      movingPart: "handle",
      targetPart: "stop_lug",
      origin: [0, 0, 32],
      axis: [0, 0, 1],
      min: 0,
      max: 90,
      tol: 4,
      minClearance: 1.0,
      steps: 26,
    }),
    code: `units("mm")
# Quarter-Turn Pipe Flange Valve Assembly
stop_deg = 80.0  # @param min=72 max=145 step=1 unit=deg label="Stop post angle" rectify dir=up
stop_r = 34.0    # @param min=26 max=42 step=1 unit=mm label="Stop orbit radius"
lever_w = 14.0   # @param min=10 max=20 step=0.5 unit=mm label="Lever bar width"
lever_len = 74.0 # @param min=56 max=92 step=2 unit=mm label="Lever reach"

def ring(n, r, z=0) = [(r * cos(2 * pi * i / n + pi / 4), r * sin(2 * pi * i / n + pi / 4), z) for i in range(n)]

_rad = stop_deg * pi / 180.0
_sx = stop_r * cos(_rad)
_sy = stop_r * sin(_rad)

flange = cyl(60, 12, segs=48, z0=0)
  | add(cyl(25, 12, segs=36, z0=11.0))
  | cut(cyl(11.0, 40, segs=36, z0=-4))
  | cut(cyl(5.2, 24), at=ring(4, 48, 6))
  | mat("brushed_steel", color=(0.50, 0.58, 0.69), metallic=0.88, roughness=0.24)

flange_bolts = cyl(7.2, 4.8, segs=6, z0=12.0, at=(48 * cos(pi / 4), 48 * sin(pi / 4), 12.0))
  | add(cyl(7.2, 4.8, segs=6, z0=12.0, at=(48 * cos(3 * pi / 4), 48 * sin(3 * pi / 4), 12.0)))
  | add(cyl(7.2, 4.8, segs=6, z0=12.0, at=(48 * cos(5 * pi / 4), 48 * sin(5 * pi / 4), 12.0)))
  | add(cyl(7.2, 4.8, segs=6, z0=12.0, at=(48 * cos(7 * pi / 4), 48 * sin(7 * pi / 4), 12.0)))
  | mat("bolt_dark", color=(0.24, 0.28, 0.34), metallic=0.88, roughness=0.26)

stem = cyl(10.4, 42, segs=36, z0=2.0)
  | add(cyl(13.8, 4.5, segs=6, z0=40.0))
  | mat("titanium", color=(0.78, 0.81, 0.85), metallic=0.93, roughness=0.19)

stop_lug = cyl(5.5, 24, segs=24, z0=12.0, at=(_sx, _sy, 12.0))
  | add(cyl(7.4, 4.5, segs=6, z0=34.0, at=(_sx, _sy, 34.0)))
  | mat("crimson_stop", color=(0.75, 0.21, 0.19), metallic=0.66, roughness=0.28)

handle = cyl(17.2, 12.0, segs=36, z0=25.0)
  | add(box(lever_len, lever_w, 10.0, at=(lever_len / 2.0, 0, 31.0)))
  | bevel(vertical, 3.0, segs=2)
  | add(cyl(lever_w * 0.64, 14.0, segs=24, z0=25.0, at=(lever_len, 0, 25.0)))
  | cut(cyl(11.0, 24.0, segs=36, z0=20.0))
  | mat("valve_brass", color=(0.82, 0.66, 0.28), metallic=0.88, roughness=0.23)

assert watertight()
assert grounded(flange, z=0)
assert no_intersections()
assert clearance(stem, flange) >= 0.50
assert clearance(handle, stem) >= 0.45
assert section_loops(flange, z=6) == 6
assert swing_clear(handle, stop_lug, origin=(0, 0, 32), axis=(0, 0, 1), deg=90, tol=4) >= 1.00`,
  },
];

export function getPresetById(id: string): MechanismPreset {
  return MECHANISM_PRESETS.find((p) => p.id === id) ?? MECHANISM_PRESETS[0];
}
