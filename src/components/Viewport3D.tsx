import { useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import {
  Compass,
  Crosshair,
  Eye,
  Ghost,
  Grid,
  Layers,
  Maximize2,
  PenTool,
  Scissors,
  Sparkles,
  Upload,
} from "lucide-react";
import type {
  BuildAnalysis,
  JointConfig,
  SectionQueryResult,
  SweepResult,
  SweepSample,
  Vec3,
} from "../engine/types.ts";
import { fmtNum, zUpToYUpDir, zUpToYUpPoint } from "../engine/math.ts";

interface Viewport3DProps {
  analysis: BuildAnalysis | null;
  beforeGlbBytes: Uint8Array | null;
  showBeforeGhost: boolean;
  onToggleBeforeGhost: () => void;
  joint: JointConfig | null;
  sweep: SweepResult | null;
  scrubValue: number;
  liveSample: SweepSample | null;
  cameraHint: Vec3;
  presetKey: string;
  sectionRows: SectionQueryResult[];
  onRequestSectionZ: (z: number | null) => void;
  onDropFile: (file: File) => void;
}

interface StoredNodeRest {
  object: THREE.Object3D;
  position: THREE.Vector3;
  quaternion: THREE.Quaternion;
  centerWorld: THREE.Vector3;
}

function interpolateSample(sweep: SweepResult | null, value: number): SweepSample | null {
  if (!sweep || sweep.samples.length === 0) return null;
  let nearest = sweep.samples[0];
  let bestDiff = Math.abs(nearest.value - value);
  for (const s of sweep.samples) {
    const d = Math.abs(s.value - value);
    if (d < bestDiff) {
      bestDiff = d;
      nearest = s;
    }
  }
  return nearest;
}

function disposeGroup(group: THREE.Group) {
  while (group.children.length > 0) {
    const ch = group.children[0];
    group.remove(ch);
    ch.traverse((o) => {
      if (o instanceof THREE.Mesh || o instanceof THREE.Line || o instanceof THREE.LineSegments) {
        o.geometry?.dispose();
        const ms = Array.isArray(o.material) ? o.material : [o.material];
        ms.forEach((m) => m?.dispose());
      }
    });
  }
}

export function Viewport3D({
  analysis,
  beforeGlbBytes,
  showBeforeGhost,
  onToggleBeforeGhost,
  joint,
  sweep,
  scrubValue,
  liveSample,
  cameraHint,
  presetKey,
  sectionRows,
  onRequestSectionZ,
  onDropFile,
}: Viewport3DProps) {
  const mountRef = useRef<HTMLDivElement>(null);

  const [showOverlay, setShowOverlay] = useState(true);
  const [showEdges, setShowEdges] = useState(true);
  const [showTrail, setShowTrail] = useState(true);
  const [showFeatures, setShowFeatures] = useState(false);
  const [wireMode, setWireMode] = useState<"solid" | "xray" | "wire">("solid");
  const [exploded, setExploded] = useState(false);
  const [sectionOpen, setSectionOpen] = useState(false);
  const [sectionAxis, setSectionAxis] = useState<"z" | "y" | "x">("z");
  const [sectionFrac, setSectionFrac] = useState(0.55);
  const [modelSeq, setModelSeq] = useState(0);
  const [dragOver, setDragOver] = useState(false);

  const sceneRef = useRef<THREE.Scene | null>(null);
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const controlsRef = useRef<OrbitControls | null>(null);
  const modelRootRef = useRef<THREE.Group | null>(null);
  const trailRootRef = useRef<THREE.Group | null>(null);
  const ghostRootRef = useRef<THREE.Group | null>(null);
  const gizmoRootRef = useRef<THREE.Group | null>(null);
  const witnessRootRef = useRef<THREE.Group | null>(null);
  const featureRootRef = useRef<THREE.Group | null>(null);
  const floorGroupRef = useRef<THREE.Group | null>(null);
  const clipPlaneRef = useRef<THREE.Plane>(new THREE.Plane(new THREE.Vector3(0, -1, 0), 10));
  const sectionRingRef = useRef<THREE.LineLoop | null>(null);
  const partNodesRef = useRef<Map<string, StoredNodeRest>>(new Map());
  const assemblyBoundsRef = useRef<{
    min: THREE.Vector3;
    max: THREE.Vector3;
    center: THREE.Vector3;
    radius: number;
  } | null>(null);
  const lastFittedPresetRef = useRef<string>("");

  const activeSample = liveSample ?? interpolateSample(sweep, scrubValue);

  // Initialize Three.js WebGL studio scene once
  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const scene = new THREE.Scene();
    sceneRef.current = scene;

    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
      powerPreference: "high-performance",
      preserveDrawingBuffer: true,
    });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(container.clientWidth || 800, container.clientHeight || 600);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.1;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.localClippingEnabled = true;
    container.appendChild(renderer.domElement);
    rendererRef.current = renderer;

    const pmrem = new THREE.PMREMGenerator(renderer);
    const envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environment = envTex;
    scene.environmentIntensity = 0.78;

    const camera = new THREE.PerspectiveCamera(
      32,
      (container.clientWidth || 800) / Math.max(1, container.clientHeight || 600),
      0.001,
      50
    );
    camera.position.set(0.28, 0.2, 0.28);
    cameraRef.current = camera;

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.maxPolarAngle = Math.PI * 0.495;
    controls.minDistance = 0.015;
    controls.maxDistance = 6;
    controlsRef.current = controls;

    // 3-point softbox lighting calibrated for machined metals
    const hemi = new THREE.HemisphereLight(0xf8fbff, 0xc3ccd8, 0.9);
    scene.add(hemi);

    const key = new THREE.DirectionalLight(0xfffdf8, 1.6);
    key.position.set(0.55, 0.9, 0.5);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    key.shadow.bias = -0.00025;
    key.shadow.normalBias = 0.0025;
    key.shadow.camera.near = 0.05;
    key.shadow.camera.far = 4;
    const d = 0.35;
    key.shadow.camera.left = -d;
    key.shadow.camera.right = d;
    key.shadow.camera.top = d;
    key.shadow.camera.bottom = -d;
    scene.add(key);

    const fill = new THREE.DirectionalLight(0xd7e6ff, 0.62);
    fill.position.set(-0.62, 0.4, -0.35);
    scene.add(fill);

    const rim = new THREE.DirectionalLight(0xffffff, 0.5);
    rim.position.set(0.0, 0.42, -0.78);
    scene.add(rim);

    // Subtle shadow-catching drafting floor & fine dual-scale metric grid
    const floorGroup = new THREE.Group();
    const shadowPlane = new THREE.Mesh(
      new THREE.PlaneGeometry(4, 4),
      new THREE.ShadowMaterial({ opacity: 0.16, color: 0x161f2e })
    );
    shadowPlane.rotation.x = -Math.PI / 2;
    shadowPlane.receiveShadow = true;
    floorGroup.add(shadowPlane);

    const grid = new THREE.GridHelper(0.6, 30, 0xadb8c7, 0xc9d1dc);
    grid.position.y = 0.0001;
    const gridMats = Array.isArray(grid.material) ? grid.material : [grid.material];
    for (const gm of gridMats) {
      gm.transparent = true;
      gm.opacity = 0.48;
      gm.depthWrite = false;
    }
    floorGroup.add(grid);
    scene.add(floorGroup);
    floorGroupRef.current = floorGroup;

    const modelRoot = new THREE.Group();
    const trailRoot = new THREE.Group();
    const ghostRoot = new THREE.Group();
    const gizmoRoot = new THREE.Group();
    const witnessRoot = new THREE.Group();
    const featureRoot = new THREE.Group();
    scene.add(modelRoot, trailRoot, ghostRoot, gizmoRoot, witnessRoot, featureRoot);
    modelRootRef.current = modelRoot;
    trailRootRef.current = trailRoot;
    ghostRootRef.current = ghostRoot;
    gizmoRootRef.current = gizmoRoot;
    witnessRootRef.current = witnessRoot;
    featureRootRef.current = featureRoot;

    const ro = new ResizeObserver(() => {
      if (!container || !rendererRef.current || !cameraRef.current) return;
      const w = Math.max(1, container.clientWidth);
      const h = Math.max(1, container.clientHeight);
      cameraRef.current.aspect = w / h;
      cameraRef.current.updateProjectionMatrix();
      rendererRef.current.setSize(w, h);
    });
    ro.observe(container);

    let rafId = 0;
    const renderLoop = () => {
      rafId = requestAnimationFrame(renderLoop);
      controls.update();
      renderer.render(scene, camera);
    };
    renderLoop();

    return () => {
      cancelAnimationFrame(rafId);
      ro.disconnect();
      controls.dispose();
      pmrem.dispose();
      envTex.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, []);

  const fitCamera = (hint: Vec3, mult = 1.98) => {
    const bounds = assemblyBoundsRef.current;
    const cam = cameraRef.current;
    const ctrl = controlsRef.current;
    if (!bounds || !cam || !ctrl) return;
    const r = Math.max(bounds.radius, 0.02);
    ctrl.target.set(bounds.center.x, bounds.center.y - r * 0.06, bounds.center.z);
    cam.position.set(
      bounds.center.x + hint[0] * r * mult,
      bounds.center.y + hint[1] * r * mult,
      bounds.center.z + hint[2] * r * mult
    );
    cam.near = Math.max(0.0005, r * 0.01);
    cam.far = Math.max(4, r * 60);
    cam.updateProjectionMatrix();
    ctrl.minDistance = r * 0.35;
    ctrl.maxDistance = r * 12;
    ctrl.update();
  };

  // Load real binary .glb emitted by forma.wasm + attach crisp CAD crease EdgesGeometry
  useEffect(() => {
    const modelRoot = modelRootRef.current;
    if (!modelRoot || !analysis?.ok || !analysis.glbBytes) return;

    let cancelled = false;
    const loader = new GLTFLoader();
    const copy = analysis.glbBytes.slice().buffer;

    loader.parse(
      copy,
      "",
      (gltf) => {
        if (cancelled) return;
        disposeGroup(modelRoot);

        const root = gltf.scene;
        const map = new Map<string, StoredNodeRest>();
        const partNames = Object.keys(analysis.observation?.parts ?? {});

        root.updateMatrixWorld(true);
        const fullBox = new THREE.Box3().setFromObject(root);
        const center = fullBox.getCenter(new THREE.Vector3());
        const sphere = fullBox.getBoundingSphere(new THREE.Sphere());

        const meshesToEdge: THREE.Mesh[] = [];
        root.traverse((obj) => {
          if (obj instanceof THREE.Mesh) {
            obj.castShadow = true;
            obj.receiveShadow = true;
            meshesToEdge.push(obj);
            const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
            for (const m of mats) {
              if (m instanceof THREE.MeshStandardMaterial) {
                m.envMapIntensity = 1.05;
                m.side = THREE.DoubleSide;
                m.polygonOffset = true;
                m.polygonOffsetFactor = 1;
                m.polygonOffsetUnits = 1;
                m.userData.origOpacity = m.opacity;
                m.userData.origTransparent = m.transparent;
              }
            }
          }
          if (obj.name && partNames.includes(obj.name) && !map.has(obj.name)) {
            const box = new THREE.Box3().setFromObject(obj);
            map.set(obj.name, {
              object: obj,
              position: obj.position.clone(),
              quaternion: obj.quaternion.clone(),
              centerWorld: box.getCenter(new THREE.Vector3()),
            });
          }
        });

        // Attach subtle CAD hard-edge crease lines directly to each mesh so they move with articulated parts
        for (const mesh of meshesToEdge) {
          const edgeGeo = new THREE.EdgesGeometry(mesh.geometry, 28);
          const edgeMat = new THREE.LineBasicMaterial({
            color: 0x0f1624,
            transparent: true,
            opacity: 0.22,
            depthWrite: false,
          });
          const lines = new THREE.LineSegments(edgeGeo, edgeMat);
          lines.userData.isCadEdge = true;
          lines.renderOrder = 2;
          mesh.add(lines);
        }

        modelRoot.add(root);
        partNodesRef.current = map;
        assemblyBoundsRef.current = {
          min: fullBox.min.clone(),
          max: fullBox.max.clone(),
          center,
          radius: sphere.radius,
        };

        if (floorGroupRef.current) {
          floorGroupRef.current.position.y = Math.min(0, fullBox.min.y) - 0.0002;
          const gridScale = Math.max(0.4, sphere.radius * 6.5);
          floorGroupRef.current.scale.set(gridScale, 1, gridScale);
        }

        if (lastFittedPresetRef.current !== presetKey) {
          lastFittedPresetRef.current = presetKey;
          fitCamera(cameraHint);
        }
        setModelSeq((s) => s + 1);
      },
      (err) => {
        console.error("GLTFLoader parse error:", err);
      }
    );

    return () => {
      cancelled = true;
    };
  }, [analysis?.glbBytes, analysis?.revision, presetKey]);

  // Render translucent Before-Rectify 3D Ghost Shell when comparing after Auto-rectify
  useEffect(() => {
    const ghostRoot = ghostRootRef.current;
    if (!ghostRoot) return;
    disposeGroup(ghostRoot);

    if (!showBeforeGhost || !beforeGlbBytes || exploded) return;

    let cancelled = false;
    const loader = new GLTFLoader();
    loader.parse(
      beforeGlbBytes.slice().buffer,
      "",
      (gltf) => {
        if (cancelled) return;
        const sceneG = gltf.scene;
        const movingSet = new Set<string>([
          ...(joint ? [joint.movingPart] : []),
          ...(joint?.coupled ? joint.coupled.map((c) => c.part) : []),
        ]);

        const edgeAdditions: Array<{ parent: THREE.Mesh; geo: THREE.EdgesGeometry }> = [];
        sceneG.traverse((obj) => {
          if (obj instanceof THREE.Mesh) {
            let isMoving = false;
            let cur: THREE.Object3D | null = obj;
            while (cur) {
              if (cur.name && movingSet.has(cur.name)) {
                isMoving = true;
                break;
              }
              cur = cur.parent;
            }
            const gMat = new THREE.MeshBasicMaterial({
              color: isMoving ? 0x94a3b8 : 0x1456d8,
              transparent: true,
              opacity: isMoving ? 0.0 : 0.11,
              depthWrite: false,
              side: THREE.DoubleSide,
            });
            obj.material = gMat;
            obj.visible = !isMoving;
            if (!isMoving) {
              edgeAdditions.push({ parent: obj, geo: new THREE.EdgesGeometry(obj.geometry, 26) });
            }
          }
        });
        for (const { parent, geo } of edgeAdditions) {
          const line = new THREE.LineSegments(
            geo,
            new THREE.LineBasicMaterial({
              color: 0x1456d8,
              transparent: true,
              opacity: 0.42,
              depthWrite: false,
            })
          );
          parent.add(line);
        }
        ghostRoot.add(sceneG);
      },
      () => {}
    );
    return () => {
      cancelled = true;
    };
  }, [beforeGlbBytes, showBeforeGhost, exploded, joint?.movingPart]);

  // Apply wireframe / x-ray / CAD crease edges / clipping plane & clash tint
  useEffect(() => {
    const modelRoot = modelRootRef.current;
    const bounds = assemblyBoundsRef.current;
    if (!modelRoot) return;

    const activeClip = sectionOpen ? [clipPlaneRef.current] : [];
    if (bounds && sectionOpen) {
      const plane = clipPlaneRef.current;
      if (sectionAxis === "z") {
        const y = THREE.MathUtils.lerp(bounds.min.y, bounds.max.y, sectionFrac);
        plane.set(new THREE.Vector3(0, -1, 0), y);
      } else if (sectionAxis === "x") {
        const x = THREE.MathUtils.lerp(bounds.min.x, bounds.max.x, sectionFrac);
        plane.set(new THREE.Vector3(-1, 0, 0), x);
      } else {
        const z = THREE.MathUtils.lerp(bounds.min.z, bounds.max.z, sectionFrac);
        plane.set(new THREE.Vector3(0, 0, -1), z);
      }
    }

    const isClashing = activeSample?.status === "intersecting";
    const movingSet = new Set<string>([
      ...(joint ? [joint.movingPart] : []),
      ...(joint?.coupled ? joint.coupled.map((c) => c.part) : []),
    ]);

    modelRoot.traverse((obj) => {
      if (obj instanceof THREE.LineSegments && obj.userData.isCadEdge) {
        obj.visible = showEdges && wireMode !== "wire";
        const lm = obj.material as THREE.LineBasicMaterial;
        lm.clippingPlanes = activeClip;
        lm.opacity = wireMode === "xray" ? 0.3 : 0.22;
        lm.needsUpdate = true;
        return;
      }
      if (!(obj instanceof THREE.Mesh)) return;
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      let belongsToMoving = false;
      let cur: THREE.Object3D | null = obj;
      while (cur) {
        if (cur.name && movingSet.has(cur.name)) {
          belongsToMoving = true;
          break;
        }
        cur = cur.parent;
      }

      for (const m of mats) {
        if (!(m instanceof THREE.MeshStandardMaterial)) continue;
        m.wireframe = wireMode === "wire";
        if (wireMode === "xray") {
          m.transparent = true;
          m.opacity = belongsToMoving ? 0.62 : 0.34;
          m.depthWrite = false;
        } else {
          m.transparent = Boolean(m.userData.origTransparent);
          m.opacity = typeof m.userData.origOpacity === "number" ? m.userData.origOpacity : 1;
          m.depthWrite = !m.transparent;
        }
        if (isClashing && belongsToMoving) {
          m.emissive.setHex(0x8e1919);
          m.emissiveIntensity = 0.26;
        } else {
          m.emissive.setHex(0x000000);
          m.emissiveIntensity = 0;
        }
        m.clippingPlanes = activeClip;
        m.needsUpdate = true;
      }
    });

    const scene = sceneRef.current;
    if (sectionRingRef.current && scene) {
      scene.remove(sectionRingRef.current);
      sectionRingRef.current.geometry.dispose();
      (sectionRingRef.current.material as THREE.Material).dispose();
      sectionRingRef.current = null;
    }
    if (sectionOpen && bounds && scene) {
      const pad = bounds.radius * 0.25;
      const pts: THREE.Vector3[] = [];
      if (sectionAxis === "z") {
        const y = THREE.MathUtils.lerp(bounds.min.y, bounds.max.y, sectionFrac);
        pts.push(
          new THREE.Vector3(bounds.min.x - pad, y, bounds.min.z - pad),
          new THREE.Vector3(bounds.max.x + pad, y, bounds.min.z - pad),
          new THREE.Vector3(bounds.max.x + pad, y, bounds.max.z + pad),
          new THREE.Vector3(bounds.min.x - pad, y, bounds.max.z + pad)
        );
      } else if (sectionAxis === "x") {
        const x = THREE.MathUtils.lerp(bounds.min.x, bounds.max.x, sectionFrac);
        pts.push(
          new THREE.Vector3(x, bounds.min.y - pad * 0.2, bounds.min.z - pad),
          new THREE.Vector3(x, bounds.max.y + pad, bounds.min.z - pad),
          new THREE.Vector3(x, bounds.max.y + pad, bounds.max.z + pad),
          new THREE.Vector3(x, bounds.min.y - pad * 0.2, bounds.max.z + pad)
        );
      } else {
        const z = THREE.MathUtils.lerp(bounds.min.z, bounds.max.z, sectionFrac);
        pts.push(
          new THREE.Vector3(bounds.min.x - pad, bounds.min.y - pad * 0.2, z),
          new THREE.Vector3(bounds.max.x + pad, bounds.min.y - pad * 0.2, z),
          new THREE.Vector3(bounds.max.x + pad, bounds.max.y + pad, z),
          new THREE.Vector3(bounds.min.x - pad, bounds.max.y + pad, z)
        );
      }
      const geo = new THREE.BufferGeometry().setFromPoints(pts);
      const mat = new THREE.LineBasicMaterial({ color: 0x1456d8, transparent: true, opacity: 0.72 });
      const loop = new THREE.LineLoop(geo, mat);
      scene.add(loop);
      sectionRingRef.current = loop;
    }
  }, [wireMode, showEdges, sectionOpen, sectionAxis, sectionFrac, activeSample?.status, joint?.movingPart, joint?.coupled, analysis?.revision, modelSeq]);

  // Query real Forma WASM 2D cross-section when Z-axis cutaway is open
  const sectionZModel = useMemo(() => {
    if (!sectionOpen || sectionAxis !== "z" || !analysis?.observation) return null;
    const parts = Object.values(analysis.observation.parts);
    if (parts.length === 0) return null;
    const zMin = Math.min(...parts.map((p) => p.bbox_min[2]));
    const zMax = Math.max(...parts.map((p) => p.bbox_max[2]));
    return zMin + (zMax - zMin) * sectionFrac;
  }, [sectionOpen, sectionAxis, sectionFrac, analysis?.observation]);

  useEffect(() => {
    const t = window.setTimeout(() => {
      onRequestSectionZ(sectionZModel);
    }, 90);
    return () => window.clearTimeout(t);
  }, [sectionZModel, onRequestSectionZ]);

  // Build stroboscopic onion-skin swept-volume motion trail clones!
  useEffect(() => {
    const trailRoot = trailRootRef.current;
    if (!trailRoot) return;
    disposeGroup(trailRoot);

    const map = partNodesRef.current;
    if (!showTrail || exploded || sectionOpen || !joint || !sweep || !analysis?.ok || map.size === 0) {
      return;
    }
    const mpu = analysis.metersPerUnit;
    const lo = Math.min(joint.min, joint.max);
    const hi = Math.max(joint.min, joint.max);
    const count = 5;
    const poseVals: number[] = [];
    for (let i = 0; i <= count; i++) {
      poseVals.push(lo + ((hi - lo) * i) / count);
    }

    const addGhostClone = (
      partName: string,
      kind: "revolute" | "prismatic",
      originModel: Vec3,
      axisModel: Vec3,
      val: number,
      colorHex: number,
      opacity: number
    ) => {
      const rest = map.get(partName);
      if (!rest) return;
      const clone = rest.object.clone(true);
      // Strip nested CAD edge lines from ghost clones & assign ultra-light translucent material
      const toRemove: THREE.Object3D[] = [];
      clone.traverse((o) => {
        if (o instanceof THREE.LineSegments && o.userData.isCadEdge) {
          toRemove.push(o);
          return;
        }
        if (o instanceof THREE.Mesh) {
          o.geometry = o.geometry.clone();
          o.material = new THREE.MeshBasicMaterial({
            color: colorHex,
            transparent: true,
            opacity,
            depthWrite: false,
            side: THREE.FrontSide,
          });
          o.castShadow = false;
          o.receiveShadow = false;
        }
      });
      toRemove.forEach((r) => r.parent?.remove(r));

      const axisY = new THREE.Vector3(...zUpToYUpDir(axisModel)).normalize();
      if (kind === "prismatic") {
        clone.quaternion.copy(rest.quaternion);
        clone.position.copy(rest.position).addScaledVector(axisY, val * mpu);
      } else {
        const pivot = new THREE.Vector3(...zUpToYUpPoint(originModel, mpu));
        const q = new THREE.Quaternion().setFromAxisAngle(axisY, (val * Math.PI) / 180);
        const offset = rest.position.clone().sub(pivot).applyQuaternion(q);
        clone.position.copy(pivot).add(offset);
        clone.quaternion.copy(q).multiply(rest.quaternion);
      }
      trailRoot.add(clone);
    };

    for (const v of poseVals) {
      const sample = interpolateSample(sweep, v);
      const isHit = sample?.status === "intersecting";
      const isWarn = sample?.status === "warn";
      const col = isHit ? 0xc42727 : isWarn ? 0xc97a16 : 0x0b7a4b;
      const alpha = isHit ? 0.12 : 0.065;
      addGhostClone(joint.movingPart, joint.kind, joint.origin, joint.axis, v, col, alpha);
      if (joint.coupled) {
        for (const f of joint.coupled) {
          addGhostClone(f.part, f.kind, f.origin, f.axis, v * f.ratio, col, alpha);
        }
      }
    }
  }, [showTrail, exploded, sectionOpen, joint, sweep, analysis?.ok, analysis?.metersPerUnit, modelSeq]);

  // Apply live 60 FPS articulation transforms (and optional exploded offset)
  useEffect(() => {
    const map = partNodesRef.current;
    const bounds = assemblyBoundsRef.current;
    if (map.size === 0 || !analysis) return;

    const mpu = analysis.metersPerUnit;

    const applyTransform = (
      partName: string,
      kind: "revolute" | "prismatic",
      originModel: Vec3,
      axisModel: Vec3,
      val: number
    ) => {
      const rest = map.get(partName);
      if (!rest) return;
      const axisY = new THREE.Vector3(...zUpToYUpDir(axisModel)).normalize();
      if (kind === "prismatic") {
        rest.object.quaternion.copy(rest.quaternion);
        rest.object.position
          .copy(rest.position)
          .addScaledVector(axisY, val * mpu);
      } else {
        const pivot = new THREE.Vector3(...zUpToYUpPoint(originModel, mpu));
        const q = new THREE.Quaternion().setFromAxisAngle(axisY, (val * Math.PI) / 180);
        const offset = rest.position.clone().sub(pivot).applyQuaternion(q);
        rest.object.position.copy(pivot).add(offset);
        rest.object.quaternion.copy(q).multiply(rest.quaternion);
      }
    };

    for (const [, rest] of map) {
      rest.object.position.copy(rest.position);
      rest.object.quaternion.copy(rest.quaternion);
    }

    if (joint && !exploded) {
      applyTransform(joint.movingPart, joint.kind, joint.origin, joint.axis, scrubValue);
      if (joint.coupled) {
        for (const f of joint.coupled) {
          applyTransform(f.part, f.kind, f.origin, f.axis, scrubValue * f.ratio);
        }
      }
    }

    if (exploded && bounds) {
      const dist = bounds.radius * 0.42;
      let idx = 0;
      for (const [, rest] of map) {
        const dir = rest.centerWorld.clone().sub(bounds.center);
        if (dir.lengthSq() < 1e-8) {
          dir.set(0, 1 + idx * 0.4, 0);
        } else {
          dir.y += bounds.radius * 0.18 * (idx % 2 === 0 ? 1 : -0.3);
        }
        dir.normalize();
        rest.object.position.copy(rest.position).addScaledVector(dir, dist);
        idx++;
      }
    }
  }, [scrubValue, joint, exploded, analysis?.revision, analysis?.metersPerUnit, modelSeq]);

  // Draw joint axis, swept protractor arc / linear travel rail, and bisected hit pin
  useEffect(() => {
    const gizmoRoot = gizmoRootRef.current;
    if (!gizmoRoot) return;
    disposeGroup(gizmoRoot);

    if (!showOverlay || !joint || !analysis?.ok || exploded) return;
    const mpu = analysis.metersPerUnit;
    const origin = new THREE.Vector3(...zUpToYUpPoint(joint.origin, mpu));
    const axis = new THREE.Vector3(...zUpToYUpDir(joint.axis)).normalize();
    const movInv = analysis.observation?.parts[joint.movingPart];
    const movSize = movInv ? Math.hypot(...movInv.size) * mpu : 0.08;

    const halfLen = Math.max(0.025, movSize * 0.48);
    const axisGeo = new THREE.BufferGeometry().setFromPoints([
      origin.clone().addScaledVector(axis, -halfLen),
      origin.clone().addScaledVector(axis, halfLen),
    ]);
    const axisMat = new THREE.LineDashedMaterial({
      color: 0x1456d8,
      dashSize: halfLen * 0.12,
      gapSize: halfLen * 0.08,
      transparent: true,
      opacity: 0.78,
    });
    const axisLine = new THREE.Line(axisGeo, axisMat);
    axisLine.computeLineDistances();
    gizmoRoot.add(axisLine);

    const pivotDot = new THREE.Mesh(
      new THREE.SphereGeometry(Math.max(0.0018, movSize * 0.024), 14, 14),
      new THREE.MeshBasicMaterial({ color: 0x1456d8 })
    );
    pivotDot.position.copy(origin);
    gizmoRoot.add(pivotDot);

    if (joint.kind === "revolute" && sweep && sweep.samples.length >= 2) {
      let radial = new THREE.Vector3(1, 0, 0);
      if (movInv) {
        const mc: Vec3 = [
          (movInv.bbox_min[0] + movInv.bbox_max[0]) * 0.5,
          (movInv.bbox_min[1] + movInv.bbox_max[1]) * 0.5,
          (movInv.bbox_min[2] + movInv.bbox_max[2]) * 0.5,
        ];
        const mcY = new THREE.Vector3(...zUpToYUpPoint(mc, mpu));
        const diff = mcY.sub(origin);
        diff.addScaledVector(axis, -diff.dot(axis));
        if (diff.length() > 0.005) {
          radial = diff.normalize();
        } else {
          radial = Math.abs(axis.x) < 0.8 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 0, 1);
          radial.addScaledVector(axis, -radial.dot(axis)).normalize();
        }
      }
      const arcR = Math.max(0.024, movSize * 0.58);

      for (let i = 0; i < sweep.samples.length - 1; i++) {
        const a = sweep.samples[i];
        const b = sweep.samples[i + 1];
        const color =
          a.status === "intersecting" || b.status === "intersecting"
            ? 0xbf2626
            : a.status === "warn" || b.status === "warn"
              ? 0xc97a16
              : 0x0b7a4b;
        const pts: THREE.Vector3[] = [];
        const subSteps = 4;
        for (let k = 0; k <= subSteps; k++) {
          const deg = a.value + ((b.value - a.value) * k) / subSteps;
          const q = new THREE.Quaternion().setFromAxisAngle(axis, (deg * Math.PI) / 180);
          pts.push(origin.clone().add(radial.clone().applyQuaternion(q).multiplyScalar(arcR)));
        }
        const curve = new THREE.CatmullRomCurve3(pts);
        const tube = new THREE.Mesh(
          new THREE.TubeGeometry(curve, 6, Math.max(0.0007, arcR * 0.015), 6, false),
          new THREE.MeshBasicMaterial({
            color,
            transparent: true,
            opacity: a.zone === "nominal" && b.zone === "nominal" ? 0.9 : 0.45,
          })
        );
        gizmoRoot.add(tube);
      }

      const qCur = new THREE.Quaternion().setFromAxisAngle(axis, (scrubValue * Math.PI) / 180);
      const tip = origin.clone().add(radial.clone().applyQuaternion(qCur).multiplyScalar(arcR));
      gizmoRoot.add(
        new THREE.Line(
          new THREE.BufferGeometry().setFromPoints([origin, tip]),
          new THREE.LineBasicMaterial({ color: 0x131821, transparent: true, opacity: 0.45 })
        )
      );
      const bead = new THREE.Mesh(
        new THREE.SphereGeometry(Math.max(0.0018, arcR * 0.044), 14, 14),
        new THREE.MeshBasicMaterial({ color: 0x131821 })
      );
      bead.position.copy(tip);
      gizmoRoot.add(bead);
    }

    if (joint.kind === "prismatic" && sweep && sweep.samples.length >= 2) {
      const lift = new THREE.Vector3(0, movSize * 0.34, 0);
      for (let i = 0; i < sweep.samples.length - 1; i++) {
        const a = sweep.samples[i];
        const b = sweep.samples[i + 1];
        const color =
          a.status === "intersecting" || b.status === "intersecting"
            ? 0xbf2626
            : a.status === "warn" || b.status === "warn"
              ? 0xc97a16
              : 0x0b7a4b;
        const pA = origin.clone().add(lift).addScaledVector(axis, a.value * mpu);
        const pB = origin.clone().add(lift).addScaledVector(axis, b.value * mpu);
        const tube = new THREE.Mesh(
          new THREE.TubeGeometry(new THREE.LineCurve3(pA, pB), 2, Math.max(0.0009, movSize * 0.012), 6, false),
          new THREE.MeshBasicMaterial({
            color,
            transparent: true,
            opacity: a.zone === "nominal" ? 0.92 : 0.45,
          })
        );
        gizmoRoot.add(tube);
      }
      const bead = new THREE.Mesh(
        new THREE.SphereGeometry(Math.max(0.0022, movSize * 0.03), 14, 14),
        new THREE.MeshBasicMaterial({ color: 0x131821 })
      );
      bead.position.copy(origin).add(lift).addScaledVector(axis, scrubValue * mpu);
      gizmoRoot.add(bead);
    }

    if (sweep?.firstHitPoint) {
      const hp = new THREE.Vector3(...zUpToYUpPoint(sweep.firstHitPoint, mpu));
      const hitMesh = new THREE.Mesh(
        new THREE.OctahedronGeometry(Math.max(0.0026, movSize * 0.034)),
        new THREE.MeshBasicMaterial({ color: 0xbf2626, depthTest: false, transparent: true, opacity: 0.94 })
      );
      hitMesh.renderOrder = 10;
      hitMesh.position.copy(hp);
      gizmoRoot.add(hitMesh);
    }
  }, [showOverlay, joint, sweep, scrubValue, exploded, analysis?.ok, analysis?.metersPerUnit, analysis?.observation]);

  // Draw live exact closest_a <-> closest_b caliper witness vector
  useEffect(() => {
    const wRoot = witnessRootRef.current;
    if (!wRoot) return;
    disposeGroup(wRoot);

    if (!showOverlay || exploded || !analysis?.ok || !activeSample?.closestA || !activeSample?.closestB) {
      return;
    }
    const mpu = analysis.metersPerUnit;
    const pA = new THREE.Vector3(...zUpToYUpPoint(activeSample.closestA, mpu));
    const pB = new THREE.Vector3(...zUpToYUpPoint(activeSample.closestB, mpu));
    const color =
      activeSample.status === "intersecting"
        ? 0xbf2626
        : activeSample.status === "warn"
          ? 0xc97a16
          : 0x0b7a4b;

    const r = Math.max(0.0014, (assemblyBoundsRef.current?.radius ?? 0.08) * 0.017);
    const sA = new THREE.Mesh(
      new THREE.SphereGeometry(r, 12, 12),
      new THREE.MeshBasicMaterial({ color, depthTest: false })
    );
    sA.position.copy(pA);
    sA.renderOrder = 12;
    const sB = new THREE.Mesh(
      new THREE.SphereGeometry(r, 12, 12),
      new THREE.MeshBasicMaterial({ color, depthTest: false })
    );
    sB.position.copy(pB);
    sB.renderOrder = 12;
    wRoot.add(sA, sB);

    if (pA.distanceTo(pB) > 1e-6) {
      const tube = new THREE.Mesh(
        new THREE.TubeGeometry(new THREE.LineCurve3(pA, pB), 2, r * 0.45, 6, false),
        new THREE.MeshBasicMaterial({ color, depthTest: false })
      );
      tube.renderOrder = 11;
      wRoot.add(tube);
    }
  }, [showOverlay, exploded, activeSample, analysis?.ok, analysis?.metersPerUnit]);

  // Draw auto-detected cylindrical bore/boss rings
  useEffect(() => {
    const fRoot = featureRootRef.current;
    if (!fRoot) return;
    disposeGroup(fRoot);

    if (!showFeatures || !analysis?.ok) return;
    const mpu = analysis.metersPerUnit;
    const zUnit = new THREE.Vector3(0, 0, 1);

    for (const j of analysis.detectedJoints) {
      const origin = new THREE.Vector3(...zUpToYUpPoint(j.origin, mpu));
      const axis = new THREE.Vector3(...zUpToYUpDir(j.axis)).normalize();
      const q = new THREE.Quaternion().setFromUnitVectors(zUnit, axis);
      const rOuter = Math.max(j.radiusA, j.radiusB) * mpu;
      const ring = new THREE.Mesh(
        new THREE.TorusGeometry(rOuter, Math.max(0.0005, rOuter * 0.08), 8, 32),
        new THREE.MeshBasicMaterial({
          color: j.kind === "revolute_pin" ? 0x1456d8 : 0x0b7a4b,
          depthTest: false,
          transparent: true,
          opacity: 0.85,
        })
      );
      ring.position.copy(origin);
      ring.quaternion.copy(q);
      ring.renderOrder = 9;
      fRoot.add(ring);
    }
  }, [showFeatures, analysis?.ok, analysis?.detectedJoints, analysis?.metersPerUnit]);

  const statusTone =
    activeSample?.status === "intersecting"
      ? "var(--clash)"
      : activeSample?.status === "warn"
        ? "var(--warn)"
        : "var(--clear)";

  return (
    <div
      className="viewport-canvas-wrap"
      onDragOver={(e) => {
        e.preventDefault();
        if (!dragOver) setDragOver(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setDragOver(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setDragOver(false);
        const file = e.dataTransfer.files?.[0];
        if (file) onDropFile(file);
      }}
    >
      <div
        ref={mountRef}
        style={{ width: "100%", height: "100%" }}
        onDoubleClick={() => fitCamera(cameraHint)}
      />

      {/* Non-overlapping top flex HUD */}
      <div className="viewport-hud-top">
        <div className="viewport-hud-left">
          <div className="viewport-tools">
            <div className="viewport-toggle-group" role="group" aria-label="3D shading mode">
              <button
                type="button"
                className="viewport-toggle"
                aria-pressed={wireMode === "solid"}
                onClick={() => setWireMode("solid")}
              >
                Solid
              </button>
              <button
                type="button"
                className="viewport-toggle"
                aria-pressed={wireMode === "xray"}
                onClick={() => setWireMode("xray")}
                title="Translucent X-ray inspection"
              >
                <Eye size={13} />
                X-ray
              </button>
              <button
                type="button"
                className="viewport-toggle"
                aria-pressed={wireMode === "wire"}
                onClick={() => setWireMode("wire")}
                title="Polyhedral triangle wireframe"
              >
                <Grid size={13} />
                Wire
              </button>
              <button
                type="button"
                className="viewport-toggle"
                aria-pressed={showEdges}
                onClick={() => setShowEdges((v) => !v)}
                title="Toggle CAD crease edge highlights"
              >
                <PenTool size={12} />
                Edges
              </button>
            </div>

            <div className="viewport-toggle-group" role="group" aria-label="Diagnostic overlays">
              <button
                type="button"
                className="viewport-toggle"
                aria-pressed={showOverlay}
                onClick={() => setShowOverlay((v) => !v)}
                title="Show swept arc, axis, and clearance caliper"
              >
                <Compass size={13} />
                Arc
              </button>
              <button
                type="button"
                className="viewport-toggle"
                aria-pressed={showTrail}
                onClick={() => setShowTrail((v) => !v)}
                title="Stroboscopic swept-volume motion trail"
              >
                <Sparkles size={12} />
                Trail
              </button>
              <button
                type="button"
                className="viewport-toggle"
                aria-pressed={showFeatures}
                onClick={() => setShowFeatures((v) => !v)}
                title="Highlight auto-detected coaxial bore/boss joints"
              >
                <Crosshair size={13} />
                Joints
              </button>
              <button
                type="button"
                className="viewport-toggle"
                aria-pressed={sectionOpen}
                onClick={() => setSectionOpen((v) => !v)}
                title="Mid-plane section cutaway"
              >
                <Scissors size={13} />
                Section
              </button>
              <button
                type="button"
                className="viewport-toggle"
                aria-pressed={exploded}
                onClick={() => setExploded((v) => !v)}
                title="Explode assembly parts"
              >
                <Layers size={13} />
                Explode
              </button>
              {beforeGlbBytes && (
                <button
                  type="button"
                  className="viewport-toggle"
                  aria-pressed={showBeforeGhost}
                  onClick={onToggleBeforeGhost}
                  title="Toggle 3D before-rectify ghost wireframe"
                >
                  <Ghost size={13} />
                  Diff
                </button>
              )}
            </div>
          </div>

          {sectionOpen && (
            <div className="section-hud" role="region" aria-label="Section cutaway controls">
              <div className="row-between" style={{ marginBottom: 6 }}>
                <span style={{ fontWeight: 600 }}>Section plane</span>
                <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                  <div className="segmented" role="radiogroup" aria-label="Section axis">
                    {(["z", "y", "x"] as const).map((ax) => (
                      <button
                        key={ax}
                        type="button"
                        aria-selected={sectionAxis === ax}
                        onClick={() => setSectionAxis(ax)}
                        style={{ padding: "2px 7px" }}
                      >
                        {ax.toUpperCase()}
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    className="btn-text-link"
                    style={{ padding: "0 4px", color: "var(--ink-muted)" }}
                    onClick={() => setSectionOpen(false)}
                    aria-label="Close section plane"
                  >
                    Close
                  </button>
                </div>
              </div>
              <input
                type="range"
                className="studio-slider"
                min={0.05}
                max={0.95}
                step={0.01}
                value={sectionFrac}
                onChange={(e) => setSectionFrac(Number(e.target.value))}
                aria-label="Section plane position"
              />
              {sectionAxis === "z" && sectionZModel !== null && (
                <div style={{ marginTop: 6, borderTop: "1px solid var(--border)", paddingTop: 6 }}>
                  <div className="row-between mono" style={{ color: "var(--ink-muted)", marginBottom: 3 }}>
                    <span>WASM section(z)</span>
                    <span>
                      {fmtNum(sectionZModel, 1)} {analysis?.unit ?? "mm"}
                    </span>
                  </div>
                  {sectionRows.length === 0 ? (
                    <div style={{ color: "var(--ink-muted)" }}>No loops intersected.</div>
                  ) : (
                    sectionRows.map((row) => (
                      <div key={row.part} className="row-between mono" style={{ lineHeight: 1.5 }}>
                        <span>{row.part}</span>
                        <span>
                          {row.loops}L · {fmtNum(row.area, 0)} {analysis?.unit}2
                        </span>
                      </div>
                    ))
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Guaranteed-separation top-right clearance readout */}
        {activeSample && analysis?.ok && (
          <div className="viewport-readout" aria-live="polite">
            <div className="viewport-readout-num" style={{ color: statusTone }}>
              {activeSample.status === "intersecting"
                ? "CLASH 0.00"
                : `${fmtNum(activeSample.minDist, 3)} ${analysis.unit}`}
            </div>
            <div className="viewport-readout-sub">
              {activeSample.status === "intersecting"
                ? `Intersects ${activeSample.hitPart}`
                : activeSample.status === "warn"
                  ? `Below ${fmtNum(joint?.minClearance ?? 0, 2)} ${analysis.unit}`
                  : `Clear of ${activeSample.hitPart}`}
            </div>
          </div>
        )}
      </div>

      {/* Subtle quick camera orientation pill (tucked cleanly above right edge of scrubber) */}
      <div className="camera-snap-bar" role="group" aria-label="Camera angle presets">
        <button type="button" onClick={() => fitCamera(cameraHint)} title="Isometric view">
          Iso
        </button>
        <button type="button" onClick={() => fitCamera([0, 0.08, 2.3], 1.1)} title="Front view">
          F
        </button>
        <button type="button" onClick={() => fitCamera([0.01, 2.5, 0.01], 1.1)} title="Top view">
          T
        </button>
        <button type="button" onClick={() => fitCamera([2.3, 0.08, 0], 1.1)} title="Right view">
          R
        </button>
        <button type="button" onClick={() => fitCamera(cameraHint)} title="Reset framing" aria-label="Reframe camera">
          <Maximize2 size={11} />
        </button>
      </div>

      {/* Drag-and-drop .forma / .stl / .obj / .glb overlay */}
      {dragOver && (
        <div className="dropzone-overlay">
          <Upload size={26} />
          <strong>Drop .forma script or .stl / .glb / .obj mesh</strong>
          <span>Loads directly into the local forma.wasm Web Worker</span>
        </div>
      )}
    </div>
  );
}
