#!/usr/bin/env node

// cli/forma-kine.ts
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

// src/engine/edge.mjs
var encoder = new TextEncoder();
var decoder = new TextDecoder("utf-8");
var defaultEnginePromise = null;
var defaultFileLoader = null;
var defaultWasmModule = null;
var moduleEngineCache = /* @__PURE__ */ new WeakMap();
function evictEngine(engine) {
  if (engine._evict) {
    engine._evict();
  }
}
function parseDialectCode(dialect) {
  const norm = String(dialect ?? "pipe").trim().toLowerCase();
  if (norm === "pipe" || norm === "forma-pipe" || norm === "a" || norm === "default") {
    return 0;
  }
  if (norm === "compact" || norm === "dsl" || norm === "forma-dsl" || norm === "b") {
    return 1;
  }
  throw new Error(`unknown dialect '${dialect}' (use 'pipe' or 'compact')`);
}
function nowMs() {
  return typeof performance !== "undefined" && typeof performance.now === "function" ? performance.now() : Date.now();
}
var FormaEngine = class {
  constructor(instance, onTrap = null) {
    this.exports = instance.exports;
    this.memory = instance.exports.memory;
    this._evict = onTrap;
    this._trapped = false;
  }
  _run(fn) {
    try {
      return fn();
    } catch (err) {
      if (typeof WebAssembly !== "undefined" && err instanceof WebAssembly.RuntimeError) {
        this._trapped = true;
        evictEngine(this);
      }
      throw err;
    }
  }
  _withUtf8(str, fn) {
    return this._withBytes(encoder.encode(str ?? ""), fn);
  }
  _withBytes(bytes, fn) {
    return this._run(() => {
      const buf = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes ?? 0);
      const ptr = this.exports.forma_alloc(buf.length);
      try {
        if (buf.length > 0) {
          new Uint8Array(this.memory.buffer, ptr, buf.length).set(buf);
        }
        return fn(ptr, buf.length);
      } catch (err) {
        if (typeof WebAssembly !== "undefined" && err instanceof WebAssembly.RuntimeError) {
          this._trapped = true;
        }
        throw err;
      } finally {
        if (!this._trapped) {
          this.exports.forma_dealloc(ptr, buf.length);
        }
      }
    });
  }
  _readResultBytes() {
    return this._run(() => {
      const ptr = this.exports.forma_result_ptr();
      const len = this.exports.forma_result_len();
      const isErr = this.exports.forma_result_is_err() !== 0;
      const copy = new Uint8Array(this.memory.buffer, ptr, len).slice();
      if (isErr) {
        throw new Error(decoder.decode(copy));
      }
      return copy;
    });
  }
  _readResultString() {
    return decoder.decode(this._readResultBytes());
  }
  /** Return the compact language reference or formal GBNF grammar. */
  spec({ dialect = "pipe", gbnf = false } = {}) {
    return this._run(() => {
      const d = parseDialectCode(dialect);
      this.exports.forma_spec(d, gbnf ? 1 : 0);
      return this._readResultString();
    });
  }
  /** Return progressive on-demand domain spec (`deform|curves|uv|remesh|scene`). */
  specTopic(topic) {
    return this._withUtf8(topic, (ptr, len) => {
      this.exports.forma_spec_topic(ptr, len);
      return this._readResultString();
    });
  }
  /** Create a stateful transactional 3D modeling session. */
  createSession() {
    const id = this._run(() => this.exports.forma_session_new());
    return new FormaSession(this, id);
  }
};
var FormaSession = class {
  constructor(engine, id) {
    this._engine = engine;
    this._id = id;
    this._freed = false;
  }
  _checkOpen() {
    if (this._freed) {
      throw new Error("FormaSession has been freed");
    }
  }
  /** Set the session model unit (`m`, `cm`, `mm`, `um`, `in`, `ft`). */
  setUnit(unit) {
    this._checkOpen();
    return this._engine._withUtf8(String(unit), (up, ul) => {
      this._engine.exports.forma_session_set_unit(this._id, up, ul);
      return this._engine._readResultString();
    });
  }
  /** Attach an in-memory binary asset (`.glb`, `.obj`, `.stl`) for `load("name")` calls in WASM. */
  insertAsset(name, bytes) {
    this._checkOpen();
    return this._engine._withUtf8(
      String(name),
      (np, nl) => this._engine._withBytes(bytes, (dp, dl) => {
        this._engine.exports.forma_session_insert_asset(this._id, np, nl, dp, dl);
        return this._engine._readResultString();
      })
    );
  }
  /** Evaluate Forma-Pipe (or compact) code transactionally; returns parsed Observation. */
  eval(code, { dialect = "pipe", strict = true, unit } = {}) {
    this._checkOpen();
    const d = parseDialectCode(dialect);
    const t0 = nowMs();
    this._engine._withUtf8(code, (ptr, len) => {
      if (unit == null) {
        this._engine.exports.forma_session_eval(this._id, ptr, len, d, strict ? 1 : 0);
      } else {
        this._engine._withUtf8(
          String(unit),
          (up, ul) => this._engine.exports.forma_session_eval_with_unit(this._id, ptr, len, d, strict ? 1 : 0, up, ul)
        );
      }
    });
    const obs = JSON.parse(this._engine._readResultString());
    const ms = nowMs() - t0;
    obs.elapsed_ms = Number(ms.toFixed(2));
    if (typeof obs.text === "string") {
      obs.text = obs.text.replace("[0.00ms]", `[${ms.toFixed(2)}ms]`);
    }
    return obs;
  }
  /** Inspect current scene state without mutating it. */
  inspect() {
    this._checkOpen();
    this._engine._run(() => this._engine.exports.forma_session_inspect(this._id));
    return JSON.parse(this._engine._readResultString());
  }
  /** Inspect a single named part's invariants, tags, and sync status. */
  inspectPart(part) {
    this._checkOpen();
    return this._engine._withUtf8(String(part || ""), (pp, pl) => {
      this._engine.exports.forma_session_inspect_part(this._id, pp, pl);
      return this._engine._readResultString();
    });
  }
  /** Return `{ rev, stale_render, stale_export, text }` sync freshness status. */
  syncStatus() {
    this._checkOpen();
    this._engine._run(() => this._engine.exports.forma_session_sync_status(this._id));
    return JSON.parse(this._engine._readResultString());
  }
  /** Run deterministic Layer A craftsmanship lint & pairwise assembly contact graph. */
  lint({ includeRawBox = false } = {}) {
    this._checkOpen();
    this._engine._run(
      () => this._engine.exports.forma_session_lint(this._id, includeRawBox ? 1 : 0)
    );
    return JSON.parse(this._engine._readResultString());
  }
  /** Copy-on-write state control: checkpoint | rollback | undo | reset. */
  tx(action, tag = "default") {
    this._checkOpen();
    return this._engine._withUtf8(
      action,
      (ap, al) => this._engine._withUtf8(tag, (tp, tl) => {
        this._engine.exports.forma_session_tx(this._id, ap, al, tp, tl);
        return this._engine._readResultString();
      })
    );
  }
  /** Export bytes for .glb, .step, .3mf, .stl, .obj, .svg, or .png (quad|front|back|right|left|top|iso). */
  exportBytes(format, { part = "", size = 512, view = "quad" } = {}) {
    this._checkOpen();
    const normFmt = String(format ?? "").replace(/^\./, "").toLowerCase();
    const normView = String(view ?? "quad").trim();
    if (normFmt === "png" && normView.toLowerCase() !== "quad" && typeof this._engine.exports.forma_session_export_png_view === "function") {
      return this._engine._withUtf8(
        part || "",
        (pp, pl) => this._engine._withUtf8(normView, (vp, vl) => {
          this._engine.exports.forma_session_export_png_view(this._id, pp, pl, vp, vl, size >>> 0);
          return this._engine._readResultBytes();
        })
      );
    }
    return this._engine._withUtf8(
      format,
      (ep, el) => this._engine._withUtf8(part || "", (pp, pl) => {
        this._engine.exports.forma_session_export(this._id, ep, el, pp, pl, size >>> 0);
        return this._engine._readResultBytes();
      })
    );
  }
  /** Export all named scene parts as bytes (`.glb` default; also `.obj`, `.3mf`, `.stl`, `.step`, `.svg`, `.png`). */
  exportSceneBytes(format = "glb") {
    this._checkOpen();
    const ext = String(format ?? "glb").replace(/^\./, "").toLowerCase();
    if (ext === "glb" || !this._engine.exports.forma_session_export_scene_format) {
      if (ext !== "glb") {
        throw new Error(`multi-part scene export for '.${ext}' requires updated WASM binary`);
      }
      this._engine._run(() => this._engine.exports.forma_session_export_scene(this._id));
      return this._engine._readResultBytes();
    }
    return this._engine._withUtf8(ext, (ep, el) => {
      this._engine.exports.forma_session_export_scene_format(this._id, ep, el);
      return this._engine._readResultBytes();
    });
  }
  /** Render a studio PNG preview (`quad|front|back|right|left|top|iso`) of all named scene parts combined. */
  exportScenePngBytes(size = 512, view = "quad") {
    this._checkOpen();
    const normView = String(view ?? "quad").trim();
    if (normView.toLowerCase() !== "quad" && typeof this._engine.exports.forma_session_export_scene_png_view === "function") {
      return this._engine._withUtf8(normView, (vp, vl) => {
        this._engine.exports.forma_session_export_scene_png_view(this._id, vp, vl, size >>> 0);
        return this._engine._readResultBytes();
      });
    }
    this._engine._run(
      () => this._engine.exports.forma_session_export_scene_png(this._id, size >>> 0)
    );
    return this._engine._readResultBytes();
  }
  /** Render a named view (`quad|front|back|right|left|top|iso`) PNG for a part or the full scene. */
  exportViewPngBytes({ part = "", size = 512, view = "quad", scene = false } = {}) {
    this._checkOpen();
    return this._engine._withUtf8(
      part || "",
      (pp, pl) => this._engine._withUtf8(view || "quad", (vp, vl) => {
        this._engine.exports.forma_session_export_view_png(
          this._id,
          pp,
          pl,
          size >>> 0,
          vp,
          vl,
          scene ? 1 : 0
        );
        return this._engine._readResultBytes();
      })
    );
  }
  /** Render a 1200x900 engineering SVG blueprint of all named scene parts combined. */
  exportSceneSvg() {
    this._checkOpen();
    this._engine._run(() => this._engine.exports.forma_session_export_scene_svg(this._id));
    return this._engine._readResultString();
  }
  /** Compute MeshInvariants JSON for the current or named part. */
  invariants(part = "") {
    this._checkOpen();
    this._engine._withUtf8(part || "", (pp, pl) => {
      this._engine.exports.forma_session_invariants(this._id, pp, pl);
    });
    return JSON.parse(this._engine._readResultString());
  }
  /** Compile (lazily cached) geometric facts (planes, bores/bosses, symmetry, wall thickness) for a part. */
  features(part = "") {
    this._checkOpen();
    this._engine._withUtf8(part || "", (pp, pl) => {
      this._engine.exports.forma_session_features(this._id, pp, pl);
    });
    return JSON.parse(this._engine._readResultString());
  }
  /** Free session memory in the WASM heap. */
  free() {
    if (!this._freed) {
      this._freed = true;
      if (!this._engine._trapped) {
        this._engine._run(() => this._engine.exports.forma_session_free(this._id));
      }
    }
  }
};
function isWebUrl(source) {
  if (source instanceof URL) {
    return source.protocol !== "file:";
  }
  if (typeof source === "string") {
    return /^(?:https?|blob|data):/i.test(source);
  }
  return false;
}
async function instantiateFromResponse(res) {
  if (!res.ok) {
    throw new Error(`Failed to fetch Forma WASM (${res.status} ${res.statusText})`);
  }
  const contentType = (res.headers?.get("content-type") || "").toLowerCase();
  if (typeof WebAssembly.instantiateStreaming === "function" && contentType.includes("application/wasm")) {
    const { instance: instance2 } = await WebAssembly.instantiateStreaming(res, {});
    return new FormaEngine(instance2);
  }
  const bytes = await res.arrayBuffer();
  const { instance } = await WebAssembly.instantiate(bytes, {});
  return new FormaEngine(instance);
}
async function instantiateSource(rawSource) {
  const source = await rawSource;
  if (source instanceof FormaEngine) {
    return source;
  }
  if (source instanceof WebAssembly.Instance) {
    return new FormaEngine(source);
  }
  if (source instanceof WebAssembly.Module) {
    const instance = await WebAssembly.instantiate(source, {});
    return new FormaEngine(instance);
  }
  if (source instanceof ArrayBuffer || ArrayBuffer.isView(source)) {
    const { instance } = await WebAssembly.instantiate(source, {});
    return new FormaEngine(instance);
  }
  if (typeof Response !== "undefined" && source instanceof Response) {
    return instantiateFromResponse(source);
  }
  if (source != null) {
    if (!isWebUrl(source) && defaultFileLoader) {
      const bytes = await defaultFileLoader(source);
      if (bytes) {
        const { instance } = await WebAssembly.instantiate(bytes, {});
        return new FormaEngine(instance);
      }
    }
    if (typeof fetch === "function") {
      return instantiateFromResponse(await fetch(source));
    }
    throw new Error(
      `Cannot load Forma WASM from "${source}" in this runtime. Pass a WebAssembly.Module, Uint8Array, ArrayBuffer, or Response.`
    );
  }
  if (defaultFileLoader) {
    const bytes = await defaultFileLoader(void 0);
    if (bytes) {
      const { instance } = await WebAssembly.instantiate(bytes, {});
      return new FormaEngine(instance);
    }
  }
  if (typeof fetch === "function") {
    try {
      const defaultUrl = new URL("../wasm/forma.wasm", import.meta.url);
      return await instantiateFromResponse(await fetch(defaultUrl));
    } catch (err) {
      throw new Error(
        `Forma WASM could not be auto-loaded in this runtime (${err instanceof Error ? err.message : String(err)}). Pass a pre-compiled WebAssembly.Module (e.g. \`import wasm from "forma-3d/wasm"; await loadForma(wasm)\`), Uint8Array, Response, or URL.`
      );
    }
  }
  throw new Error(
    `Forma WASM could not be auto-loaded in this runtime. Pass a WebAssembly.Module (e.g. \`import wasm from "forma-3d/wasm"; await loadForma(wasm)\`), Uint8Array, ArrayBuffer, or Response.`
  );
}
async function loadForma(wasmSource, { fresh = false } = {}) {
  if (!fresh && wasmSource == null && defaultEnginePromise) {
    return defaultEnginePromise;
  }
  let effectiveSource = wasmSource ?? defaultWasmModule;
  if (effectiveSource != null && typeof effectiveSource.then === "function") {
    effectiveSource = await effectiveSource;
  }
  if (!fresh) {
    if (wasmSource == null && defaultEnginePromise) {
      return defaultEnginePromise;
    }
    if (effectiveSource instanceof WebAssembly.Module) {
      const cached = moduleEngineCache.get(effectiveSource);
      if (cached) return cached;
    }
  }
  let loader;
  const evict = () => {
    if (defaultEnginePromise === loader) defaultEnginePromise = null;
    if (effectiveSource instanceof WebAssembly.Module && moduleEngineCache.get(effectiveSource) === loader) {
      moduleEngineCache.delete(effectiveSource);
    }
  };
  loader = instantiateSource(effectiveSource).then((engine) => {
    if (!fresh && !(effectiveSource instanceof FormaEngine)) {
      engine._evict = evict;
    }
    return engine;
  });
  if (!fresh) {
    if (effectiveSource instanceof WebAssembly.Module) {
      moduleEngineCache.set(effectiveSource, loader);
      if (wasmSource == null && !defaultEnginePromise) {
        defaultEnginePromise = loader;
      }
    } else if (wasmSource == null) {
      defaultEnginePromise = loader;
    }
    loader.catch(evict);
  }
  return loader;
}

// src/engine/math.ts
var UNIT_TO_METERS = {
  um: 1e-6,
  mm: 1e-3,
  cm: 0.01,
  m: 1,
  in: 0.0254,
  ft: 0.3048
};
function metersPerUnit(unit) {
  return UNIT_TO_METERS[unit] ?? 1;
}
function normalizeVec3(v) {
  const len = Math.hypot(v[0], v[1], v[2]);
  if (len < 1e-12) return [0, 0, 1];
  return [v[0] / len, v[1] / len, v[2] / len];
}
function dotVec3(a, b) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}
function subVec3(a, b) {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}
function addVec3(a, b) {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}
function scaleVec3(a, s) {
  return [a[0] * s, a[1] * s, a[2] * s];
}
function axisAngleToFormaEulerDeg(axis, angleDeg) {
  const [ux, uy, uz] = normalizeVec3(axis);
  if (Math.abs(Math.abs(ux) - 1) < 1e-10) return [angleDeg * Math.sign(ux), 0, 0];
  if (Math.abs(Math.abs(uy) - 1) < 1e-10) return [0, angleDeg * Math.sign(uy), 0];
  if (Math.abs(Math.abs(uz) - 1) < 1e-10) return [0, 0, angleDeg * Math.sign(uz)];
  const rad = angleDeg * Math.PI / 180;
  const c2 = Math.cos(rad);
  const s = Math.sin(rad);
  const t = 1 - c2;
  const r00 = t * ux * ux + c2;
  const r10 = t * ux * uy + s * uz;
  const r11 = t * uy * uy + c2;
  const r12 = t * uy * uz - s * ux;
  const r20 = t * ux * uz - s * uy;
  const r21 = t * uy * uz + s * ux;
  const r22 = t * uz * uz + c2;
  const clampR20 = Math.max(-1, Math.min(1, r20));
  const ry = Math.asin(-clampR20);
  const cy = Math.cos(ry);
  let rx = 0;
  let rz = 0;
  if (Math.abs(cy) > 1e-8) {
    rx = Math.atan2(r21, r22);
    rz = Math.atan2(r10, r00);
  } else {
    rx = Math.atan2(-r12, r11);
    rz = 0;
  }
  const toDeg = 180 / Math.PI;
  return [rx * toDeg, ry * toDeg, rz * toDeg];
}
function fmtNum(n, digits = 2) {
  if (!Number.isFinite(n)) return "0";
  const rounded = Math.abs(n) < Math.pow(10, -(digits + 2)) ? 0 : n;
  return rounded.toFixed(digits);
}
function buildPartTransformPipe(part, kind, origin, axis, value) {
  const n = normalizeVec3(axis);
  if (Math.abs(value) < 1e-9) return "";
  if (kind === "prismatic") {
    const dx = n[0] * value;
    const dy = n[1] * value;
    const dz = n[2] * value;
    return `${part} = ${part} | move(${dx.toFixed(6)}, ${dy.toFixed(6)}, ${dz.toFixed(6)})`;
  }
  const [rx, ry, rz] = axisAngleToFormaEulerDeg(n, value);
  const [ox, oy, oz] = origin;
  if (Math.abs(ox) < 1e-9 && Math.abs(oy) < 1e-9 && Math.abs(oz) < 1e-9) {
    return `${part} = ${part} | rot(${rx.toFixed(6)}, ${ry.toFixed(6)}, ${rz.toFixed(6)})`;
  }
  return `${part} = ${part} | move(${(-ox).toFixed(6)}, ${(-oy).toFixed(6)}, ${(-oz).toFixed(6)}) | rot(${rx.toFixed(6)}, ${ry.toFixed(6)}, ${rz.toFixed(6)}) | move(${ox.toFixed(6)}, ${oy.toFixed(6)}, ${oz.toFixed(6)})`;
}
function pointLineDistance(pA, dir, pB) {
  const diff = subVec3(pB, pA);
  const proj = dotVec3(diff, dir);
  const perp = subVec3(diff, scaleVec3(dir, proj));
  return Math.hypot(perp[0], perp[1], perp[2]);
}
function estimateTokens(code) {
  const stripped = code.split("\n").filter((line) => {
    const t = line.trim();
    return t.length > 0 && !t.startsWith("#");
  }).join("\n");
  if (!stripped) return 0;
  const pieces = stripped.match(/[A-Za-z_][A-Za-z0-9_]*|\d+\.\d+|\d+|[^\s\w]/g);
  return pieces ? Math.max(1, Math.round(pieces.length * 0.72)) : 0;
}

// src/engine/parser.ts
var UNIT_ALIASES = {
  um: "um",
  micron: "um",
  microns: "um",
  mm: "mm",
  millimeter: "mm",
  millimeters: "mm",
  cm: "cm",
  centimeter: "cm",
  centimeters: "cm",
  m: "m",
  meter: "m",
  meters: "m",
  in: "in",
  inch: "in",
  inches: "in",
  ft: "ft",
  foot: "ft",
  feet: "ft"
};
function parseUnit(code) {
  const match = code.match(/^\s*units\(\s*["']([^"']+)["']\s*\)/m);
  if (!match) return "m";
  return UNIT_ALIASES[match[1].trim().toLowerCase()] ?? "m";
}
function humanizeParam(name) {
  return name.replace(/_/g, " ").replace(/\b\w/, (c2) => c2.toUpperCase());
}
function parseParams(code, defaultUnit) {
  const lines = code.split("\n");
  const params = [];
  const lineRe = /^\s*([a-zA-Z][a-zA-Z0-9_]*)\s*=\s*(-?\d+(?:\.\d+)?)\s*(?:#\s*(.*))?$/;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const m = line.match(lineRe);
    if (!m) continue;
    const name = m[1];
    if (name === "units" || name.startsWith("_")) continue;
    const value = Number(m[2]);
    if (!Number.isFinite(value)) continue;
    const comment = m[3] ?? "";
    const hasParamTag = comment.includes("@param");
    let min = value === 0 ? -10 : value > 0 ? Math.max(0.1, Number((value * 0.4).toFixed(2))) : Number((value * 1.5).toFixed(2));
    let max = value === 0 ? 10 : value > 0 ? Number((value * 1.8).toFixed(2)) : Number((value * 0.5).toFixed(2));
    let step = Math.abs(value) >= 20 ? 0.5 : Math.abs(value) >= 4 ? 0.1 : 0.05;
    let unit = defaultUnit;
    let label = humanizeParam(name);
    let rectifiable = false;
    let direction = "both";
    if (hasParamTag) {
      const minM = comment.match(/min=(-?\d+(?:\.\d+)?)/);
      const maxM = comment.match(/max=(-?\d+(?:\.\d+)?)/);
      const stepM = comment.match(/step=(-?\d+(?:\.\d+)?)/);
      const unitM = comment.match(/unit=([^\s"]+)/);
      const labelM = comment.match(/label="([^"]+)"/);
      const dirM = comment.match(/dir=(up|down|both)/);
      if (minM) min = Number(minM[1]);
      if (maxM) max = Number(maxM[1]);
      if (stepM) step = Number(stepM[1]);
      if (unitM) unit = unitM[1];
      if (labelM) label = labelM[1];
      if (dirM) direction = dirM[1];
      if (comment.includes("rectify")) rectifiable = true;
    }
    if (min > value) min = value;
    if (max < value) max = value;
    params.push({
      name,
      label,
      value,
      min,
      max,
      step,
      unit,
      lineIndex: i,
      rectifiable,
      direction
    });
  }
  return params;
}
function extractScalarMap(code) {
  const unit = parseUnit(code);
  const map = {};
  for (const p of parseParams(code, unit)) {
    map[p.name] = p.value;
  }
  return map;
}
function updateParamInCode(code, name, nextValue) {
  const lines = code.split("\n");
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(`^(\\s*${escaped}\\s*=\\s*)(-?\\d+(?:\\.\\d+)?)(\\s*(?:#.*)?)$`);
  const formatted = Number.isInteger(nextValue) ? String(nextValue) : Number(nextValue.toFixed(3)).toString();
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(re);
    if (m) {
      lines[i] = `${m[1]}${formatted}${m[3]}`;
      return lines.join("\n");
    }
  }
  return code;
}
function evalSimpleNumber(expr, scalars) {
  const trimmed = expr.trim();
  if (/^-?\d+(?:\.\d+)?$/.test(trimmed)) return Number(trimmed);
  if (trimmed in scalars) return scalars[trimmed];
  const replaced = trimmed.replace(
    /\b[a-zA-Z][a-zA-Z0-9_]*\b/g,
    (id) => id in scalars ? String(scalars[id]) : "NaN"
  );
  if (!/^[\d.+\-*/()\s]+$/.test(replaced)) return void 0;
  try {
    const val = Function(`"use strict"; return (${replaced});`)();
    return typeof val === "number" && Number.isFinite(val) ? val : void 0;
  } catch {
    return void 0;
  }
}
function parseTuple3(raw, scalars) {
  const parts = raw.split(",").map((s) => evalSimpleNumber(s, scalars));
  if (parts.length !== 3 || parts.some((p) => p === void 0)) return void 0;
  return [parts[0], parts[1], parts[2]];
}
function parseComparison(rhs, scalars) {
  const m = rhs.trim().match(/^(>=|<=|==|>|<)\s*(.+)$/);
  if (!m) return null;
  const val = evalSimpleNumber(m[2], scalars);
  if (val === void 0) return null;
  return { op: m[1], expected: val };
}
function splitExecutableAndContracts(code) {
  const scalars = extractScalarMap(code);
  const lines = code.split("\n");
  const execLines = [];
  const contracts = [];
  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i];
    const trimmed = rawLine.trim();
    const isAssert = /^assert\s+/i.test(trimmed) || /^#\s*@assert\s+/i.test(trimmed);
    if (!isAssert) {
      execLines.push(rawLine);
      continue;
    }
    execLines.push(`# [contract] ${trimmed}`);
    const body = trimmed.replace(/^#\s*@assert\s+/i, "").replace(/^assert\s+/i, "").replace(/\s+#.*$/, "").trim();
    const id = `c_${i}`;
    if (/^watertight\(\s*\)$/.test(body)) {
      contracts.push({ id, raw: `assert ${body}`, lineIndex: i, kind: "watertight" });
      continue;
    }
    if (/^no_intersections\(\s*\)$/.test(body)) {
      contracts.push({ id, raw: `assert ${body}`, lineIndex: i, kind: "no_intersections" });
      continue;
    }
    const clrM = body.match(/^clearance\(\s*([a-zA-Z0-9_]+)\s*,\s*([a-zA-Z0-9_]+)\s*\)\s*(.+)$/);
    if (clrM) {
      const cmp = parseComparison(clrM[3], scalars);
      if (cmp) {
        contracts.push({
          id,
          raw: `assert ${body}`,
          lineIndex: i,
          kind: "clearance",
          partA: clrM[1],
          partB: clrM[2],
          ...cmp
        });
      }
      continue;
    }
    const gndM = body.match(/^grounded\(\s*([a-zA-Z0-9_]+)(?:\s*,\s*z\s*=\s*([^)]+))?\s*\)$/);
    if (gndM) {
      const z = gndM[2] ? evalSimpleNumber(gndM[2], scalars) ?? 0 : 0;
      contracts.push({
        id,
        raw: `assert ${body}`,
        lineIndex: i,
        kind: "grounded",
        partA: gndM[1],
        z
      });
      continue;
    }
    const secM = body.match(/^section_loops\(\s*([a-zA-Z0-9_]+)\s*,\s*(?:z\s*=\s*)?([^)]+)\s*\)\s*(.+)$/);
    if (secM) {
      const z = evalSimpleNumber(secM[2], scalars);
      const cmp = parseComparison(secM[3], scalars);
      if (z !== void 0 && cmp) {
        contracts.push({
          id,
          raw: `assert ${body}`,
          lineIndex: i,
          kind: "section_loops",
          partA: secM[1],
          z,
          ...cmp
        });
      }
      continue;
    }
    const wallM = body.match(/^wall_min\(\s*([a-zA-Z0-9_]+)\s*\)\s*(.+)$/);
    if (wallM) {
      const cmp = parseComparison(wallM[2], scalars);
      if (cmp) {
        contracts.push({
          id,
          raw: `assert ${body}`,
          lineIndex: i,
          kind: "wall_min",
          partA: wallM[1],
          ...cmp
        });
      }
      continue;
    }
    const swingM = body.match(/^swing_clear\(\s*([a-zA-Z0-9_]+)\s*,\s*([a-zA-Z0-9_]+)\s*,(.*)\)\s*(>=|<=|==|>|<)\s*(.+)$/);
    if (swingM) {
      const kw = swingM[3];
      const expected = evalSimpleNumber(swingM[5], scalars);
      const originM = kw.match(/origin\s*=\s*\(([^)]+)\)/);
      const axisM = kw.match(/axis\s*=\s*\(([^)]+)\)/);
      const minM = kw.match(/min\s*=\s*([^,)]+)/);
      const degM = kw.match(/(?:deg|max)\s*=\s*([^,)]+)/);
      const tolM = kw.match(/tol\s*=\s*([^,)]+)/);
      if (expected !== void 0) {
        contracts.push({
          id,
          raw: `assert ${body}`,
          lineIndex: i,
          kind: "swing_clear",
          partA: swingM[1],
          partB: swingM[2],
          origin: originM ? parseTuple3(originM[1], scalars) : void 0,
          axis: axisM ? parseTuple3(axisM[1], scalars) : void 0,
          min: minM ? evalSimpleNumber(minM[1], scalars) ?? 0 : 0,
          max: degM ? evalSimpleNumber(degM[1], scalars) ?? 90 : 90,
          tol: tolM ? evalSimpleNumber(tolM[1], scalars) ?? 0 : 0,
          op: swingM[4],
          expected
        });
      }
      continue;
    }
    const slideM = body.match(/^slide_clear\(\s*([a-zA-Z0-9_]+)\s*,\s*([a-zA-Z0-9_]+)\s*,(.*)\)\s*(>=|<=|==|>|<)\s*(.+)$/);
    if (slideM) {
      const kw = slideM[3];
      const expected = evalSimpleNumber(slideM[5], scalars);
      const dirM = kw.match(/dir\s*=\s*\(([^)]+)\)/);
      const minM = kw.match(/min\s*=\s*([^,)]+)/);
      const distM = kw.match(/(?:dist|max)\s*=\s*([^,)]+)/);
      const tolM = kw.match(/tol\s*=\s*([^,)]+)/);
      if (expected !== void 0) {
        contracts.push({
          id,
          raw: `assert ${body}`,
          lineIndex: i,
          kind: "slide_clear",
          partA: slideM[1],
          partB: slideM[2],
          dir: dirM ? parseTuple3(dirM[1], scalars) : void 0,
          min: minM ? evalSimpleNumber(minM[1], scalars) ?? 0 : 0,
          max: distM ? evalSimpleNumber(distM[1], scalars) ?? 30 : 30,
          tol: tolM ? evalSimpleNumber(tolM[1], scalars) ?? 0 : 0,
          op: slideM[4],
          expected
        });
      }
    }
  }
  return {
    executableCode: execLines.join("\n"),
    contracts
  };
}
function evalCompare(actual, op, expected) {
  switch (op) {
    case ">=":
      return actual >= expected - 1e-6;
    case "<=":
      return actual <= expected + 1e-6;
    case ">":
      return actual > expected;
    case "<":
      return actual < expected;
    case "==":
      return Math.abs(actual - expected) < 1e-4;
  }
}
function parseClearanceForPair(text, partA, partB) {
  const needle = `clearance(${partA}, ${partB})`;
  const line = text.split("\n").find((l) => l.includes(needle)) ?? text.split("\n").find((l) => l.includes("clearance("));
  if (!line) {
    return { status: "unknown", minDist: 0, closestA: null, closestB: null };
  }
  if (line.includes("INTERSECTING")) {
    return { status: "intersecting", minDist: 0, closestA: null, closestB: null };
  }
  const distM = line.match(/min_dist=(-?\d+(?:\.\d+)?)/);
  const aM = line.match(/closest_a=\[([^\]]+)\]/);
  const bM = line.match(/closest_b=\[([^\]]+)\]/);
  const parseArr = (s) => {
    if (!s) return null;
    const nums = s.split(",").map((x) => Number(x.trim()));
    if (nums.length !== 3 || nums.some((n) => !Number.isFinite(n))) return null;
    return [nums[0], nums[1], nums[2]];
  };
  return {
    status: "clear",
    minDist: distM ? Number(distM[1]) : 0,
    closestA: parseArr(aM?.[1]),
    closestB: parseArr(bM?.[1])
  };
}
function parseSectionLine(text, part) {
  const line = text.split("\n").find((l) => l.includes(`section(${part},`));
  if (!line) return null;
  const loopsM = line.match(/loops=(\d+)/);
  const areaM = line.match(/area=(-?\d+(?:\.\d+)?)/);
  const perimM = line.match(/perim=(-?\d+(?:\.\d+)?)/);
  const sizeM = line.match(/size=\[([^\]]+)\]/);
  const sz = sizeM ? sizeM[1].split(",").map((x) => Number(x.trim())) : [0, 0];
  return {
    loops: loopsM ? Number(loopsM[1]) : 0,
    area: areaM ? Number(areaM[1]) : 0,
    perimeter: perimM ? Number(perimM[1]) : 0,
    size: [sz[0] || 0, sz[1] || 0]
  };
}

// src/engine/core-engine.ts
function nowMs2() {
  return typeof performance !== "undefined" && typeof performance.now === "function" ? performance.now() : Date.now();
}
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = a + 1831565813 | 0;
    let t = Math.imul(a ^ a >>> 15, 1 | a);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}
function randNormal3(rng) {
  const u1 = Math.max(1e-7, rng());
  const u2 = rng();
  const z = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
  return Math.max(-3, Math.min(3, z));
}
function buildUnifiedDiff(beforeCode, afterCode, filename = "mechanism.forma") {
  const a = beforeCode.split("\n");
  const b = afterCode.split("\n");
  const lines = [`--- a/${filename}`, `+++ b/${filename}`];
  const max = Math.max(a.length, b.length);
  let changed = false;
  for (let i = 0; i < max; i++) {
    const la = a[i];
    const lb = b[i];
    if (la !== lb) {
      changed = true;
      const ctxStart = Math.max(0, i - 1);
      lines.push(`@@ -${i + 1},1 +${i + 1},1 @@`);
      if (ctxStart < i && a[ctxStart] !== void 0 && a[ctxStart] === b[ctxStart]) {
        lines.push(` ${a[ctxStart]}`);
      }
      if (la !== void 0) lines.push(`-${la}`);
      if (lb !== void 0) lines.push(`+${lb}`);
      if (i + 1 < max && a[i + 1] !== void 0 && a[i + 1] === b[i + 1]) {
        lines.push(` ${a[i + 1]}`);
      }
    }
  }
  return changed ? lines.join("\n") : "";
}
function discoverJoints(featuresByPart) {
  const partNames = Object.keys(featuresByPart);
  const candidates = [];
  for (let i = 0; i < partNames.length; i++) {
    const partA = partNames[i];
    const fA = featuresByPart[partA];
    const diagA = Math.hypot(fA.size[0], fA.size[1], fA.size[2]);
    for (let j = i + 1; j < partNames.length; j++) {
      const partB = partNames[j];
      const fB = featuresByPart[partB];
      const diagB = Math.hypot(fB.size[0], fB.size[1], fB.size[2]);
      for (const cA of fA.cylinders) {
        if (cA.arc_deg < 170 || cA.radius <= 0) continue;
        if (cA.kind === "boss" && cA.radius > diagA * 0.44) continue;
        const axisA = normalizeVec3(cA.axis);
        for (const cB of fB.cylinders) {
          if (cB.arc_deg < 170 || cB.radius <= 0) continue;
          if (cB.kind === "boss" && cB.radius > diagB * 0.44) continue;
          const axisB = normalizeVec3(cB.axis);
          const alignment = Math.abs(dotVec3(axisA, axisB));
          if (alignment < 0.992) continue;
          const minR = Math.min(cA.radius, cB.radius);
          const maxR = Math.max(cA.radius, cB.radius);
          const axisOffset = pointLineDistance(cA.center, axisA, cB.center);
          const offsetTol = Math.max(0.35, minR * 0.14);
          if (axisOffset > offsetTol) continue;
          const projA = dotVec3(cA.center, axisA);
          const projB = dotVec3(cB.center, axisA);
          const a0 = projA - cA.height * 0.5;
          const a1 = projA + cA.height * 0.5;
          const b0 = projB - cB.height * 0.5;
          const b1 = projB + cB.height * 0.5;
          const overlap = Math.min(a1, b1) - Math.max(a0, b0);
          const axialGap = Math.max(0, -overlap);
          const isBoreBoss = cA.kind === "bore" && cB.kind === "boss" || cA.kind === "boss" && cB.kind === "bore";
          const isBoreBore = cA.kind === "bore" && cB.kind === "bore";
          if (!isBoreBoss && !isBoreBore) continue;
          if (isBoreBoss) {
            const rBore = cA.kind === "bore" ? cA.radius : cB.radius;
            const rBoss = cA.kind === "boss" ? cA.radius : cB.radius;
            const clr = rBore - rBoss;
            if (clr < -0.5 || clr > Math.max(3.5, rBore * 0.45)) continue;
            if (overlap <= -2) continue;
            const midCenter = scaleVec3(addVec3(cA.center, cB.center), 0.5);
            const confidence = Math.max(
              0.5,
              Math.min(
                0.99,
                alignment * 0.6 + (overlap > 0 ? 0.25 : 0.08) + Math.max(0, 1 - axisOffset / offsetTol) * 0.15
              )
            );
            candidates.push({
              id: `${partA}__${partB}__${cA.radius.toFixed(1)}_${cB.radius.toFixed(1)}`,
              kind: "revolute_pin",
              partA,
              partB,
              roleA: cA.kind,
              roleB: cB.kind,
              origin: midCenter,
              axis: axisA,
              radiusA: cA.radius,
              radiusB: cB.radius,
              radialClearance: clr,
              axialOverlap: Math.max(0, overlap),
              confidence
            });
          } else if (isBoreBore) {
            if (maxR / minR > 1.65) continue;
            if (axialGap > Math.max(cA.height, cB.height) * 4.5) continue;
            const midCenter = scaleVec3(addVec3(cA.center, cB.center), 0.5);
            const confidence = Math.max(
              0.42,
              Math.min(
                0.9,
                alignment * 0.5 + (1 - Math.abs(cA.radius - cB.radius) / maxR) * 0.25 + Math.max(0, 1 - axisOffset / offsetTol) * 0.15
              )
            );
            candidates.push({
              id: `${partA}__${partB}__coax_${cA.radius.toFixed(1)}`,
              kind: "coaxial_bore",
              partA,
              partB,
              roleA: "bore",
              roleB: "bore",
              origin: midCenter,
              axis: axisA,
              radiusA: cA.radius,
              radiusB: cB.radius,
              radialClearance: Math.abs(cA.radius - cB.radius),
              axialOverlap: Math.max(0, overlap),
              confidence
            });
          }
        }
      }
    }
  }
  candidates.sort((a, b) => {
    if (a.kind !== b.kind) return a.kind === "revolute_pin" ? -1 : 1;
    return b.confidence - a.confidence;
  });
  const deduped = [];
  for (const c2 of candidates) {
    const dup = deduped.some(
      (d) => d.partA === c2.partA && d.partB === c2.partB && Math.abs(dotVec3(d.axis, c2.axis)) > 0.99 && pointLineDistance(d.origin, d.axis, c2.origin) < 1 && Math.hypot(...subVec3(d.origin, c2.origin)) < 15
    );
    if (!dup) deduped.push(c2);
  }
  return deduped.slice(0, 12);
}
function buildSweepValues(joint, stepsOverride) {
  const steps = Math.max(4, stepsOverride ?? joint.steps);
  const raw = [];
  const lo = Math.min(joint.min, joint.max);
  const hi = Math.max(joint.min, joint.max);
  const tol = Math.max(0, joint.tol);
  for (let i = 0; i <= steps; i++) {
    raw.push(lo + (hi - lo) * i / steps);
  }
  if (tol > 0) {
    raw.push(lo - tol);
    raw.push(hi + tol);
    if (steps >= 14) {
      raw.push(lo - tol * 0.5);
      raw.push(hi + tol * 0.5);
    }
  }
  if (0 >= lo - tol && 0 <= hi + tol) {
    raw.push(0);
  }
  raw.sort((a, b) => a - b);
  const unique = [];
  for (const v of raw) {
    if (unique.length === 0 || Math.abs(v - unique[unique.length - 1]) > 1e-5) {
      unique.push(v);
    }
  }
  return unique;
}
function evaluatePose(session, joint, targets, value, checkpointTag) {
  session.tx("rollback", checkpointTag);
  const stmts = [];
  const mainStmt = buildPartTransformPipe(
    joint.movingPart,
    joint.kind,
    joint.origin,
    joint.axis,
    value
  );
  if (mainStmt) stmts.push(mainStmt);
  if (joint.coupled) {
    for (const f of joint.coupled) {
      const fStmt = buildPartTransformPipe(
        f.part,
        f.kind,
        f.origin,
        f.axis,
        value * f.ratio
      );
      if (fStmt) stmts.push(fStmt);
    }
  }
  for (const t of targets) {
    stmts.push(`clearance(${joint.movingPart}, ${t})`);
  }
  const obs = session.eval(stmts.join("\n"), { strict: false });
  let bestDist = Infinity;
  let bestStatus = "clear";
  let bestA = null;
  let bestB = null;
  let bestTarget = targets[0] ?? joint.targetPart;
  for (const t of targets) {
    const parsed = parseClearanceForPair(obs.text, joint.movingPart, t);
    if (parsed.status === "intersecting") {
      return {
        value,
        status: "intersecting",
        minDist: 0,
        closestA: null,
        closestB: null,
        hitPart: t
      };
    }
    if (parsed.status === "clear" && parsed.minDist < bestDist) {
      bestDist = parsed.minDist;
      bestA = parsed.closestA;
      bestB = parsed.closestB;
      bestTarget = t;
    }
  }
  if (!Number.isFinite(bestDist)) bestDist = 0;
  bestStatus = bestDist <= 1e-5 ? "intersecting" : bestDist < joint.minClearance ? "warn" : "clear";
  return {
    value,
    status: bestStatus,
    minDist: bestDist,
    closestA: bestA,
    closestB: bestB,
    hitPart: bestTarget
  };
}
function runArticulationSweep(session, joint, existingParts, opts = {}) {
  const checkpointTag = opts.checkpointTag ?? "__sweep_rest";
  if (!existingParts.has(joint.movingPart)) return null;
  const targets = [joint.targetPart, ...joint.secondaryTargets ?? []].filter(
    (t, idx, arr) => t !== joint.movingPart && existingParts.has(t) && arr.indexOf(t) === idx
  );
  if (targets.length === 0) return null;
  const t0 = nowMs2();
  const lo = Math.min(joint.min, joint.max);
  const hi = Math.max(joint.min, joint.max);
  const values = opts.focusValues ? [...opts.focusValues].sort((a, b) => a - b) : buildSweepValues(joint, opts.stepsOverride);
  const samples = [];
  let bisectionEvals = 0;
  session.tx("checkpoint", checkpointTag);
  try {
    for (const v of values) {
      const zone = v < lo - 1e-6 ? "tol_low" : v > hi + 1e-6 ? "tol_high" : "nominal";
      const res = evaluatePose(session, joint, targets, v, checkpointTag);
      samples.push({ ...res, zone });
    }
    let firstHitAt = null;
    let firstHitPoint = null;
    const doBisect = opts.bisect !== false;
    const nominalStartIdx = Math.max(
      0,
      samples.findIndex((s) => s.value >= lo - 1e-5)
    );
    const orderedPairs = [];
    for (let i = nominalStartIdx; i < samples.length - 1; i++) {
      orderedPairs.push([samples[i], samples[i + 1]]);
    }
    for (let i = nominalStartIdx; i > 0; i--) {
      orderedPairs.push([samples[i], samples[i - 1]]);
    }
    for (const [sClear, sHit] of orderedPairs) {
      if (sClear.status !== "intersecting" && sHit.status === "intersecting") {
        let a = sClear.value;
        let b = sHit.value;
        let lastA = sClear.closestA;
        let lastB = sClear.closestB;
        if (doBisect) {
          for (let k = 0; k < 7; k++) {
            const mid = (a + b) * 0.5;
            const probe = evaluatePose(session, joint, targets, mid, checkpointTag);
            bisectionEvals++;
            if (probe.status === "intersecting") {
              b = mid;
            } else {
              a = mid;
              if (probe.closestA && probe.closestB) {
                lastA = probe.closestA;
                lastB = probe.closestB;
              }
            }
          }
        }
        firstHitAt = b;
        if (lastA && lastB) {
          firstHitPoint = scaleVec3(addVec3(lastA, lastB), 0.5);
        }
        break;
      }
    }
    if (firstHitAt === null && samples.some((s) => s.status === "intersecting")) {
      const hit = samples.find((s) => s.status === "intersecting");
      firstHitAt = hit.value;
    }
    let minNominalDist = Infinity;
    let minNominalAt = lo;
    let minEnvelopeDist = Infinity;
    let minEnvelopeAt = lo;
    for (const s of samples) {
      if (s.minDist < minEnvelopeDist) {
        minEnvelopeDist = s.minDist;
        minEnvelopeAt = s.value;
      }
      if (s.zone === "nominal" && s.minDist < minNominalDist) {
        minNominalDist = s.minDist;
        minNominalAt = s.value;
      }
    }
    if (!Number.isFinite(minNominalDist)) minNominalDist = 0;
    if (!Number.isFinite(minEnvelopeDist)) minEnvelopeDist = 0;
    let safeMaxStroke = lo;
    for (let i = nominalStartIdx; i < samples.length; i++) {
      const s = samples[i];
      if (s.status === "intersecting" || s.minDist < joint.minClearance) {
        break;
      }
      safeMaxStroke = Math.min(hi, s.value);
    }
    if (firstHitAt !== null && firstHitAt > lo && firstHitAt < safeMaxStroke) {
      safeMaxStroke = firstHitAt;
    }
    const passNominal = minNominalDist >= joint.minClearance - 1e-6 && !samples.some((s) => s.zone === "nominal" && s.status === "intersecting");
    const passEnvelope = minEnvelopeDist >= joint.minClearance - 1e-6 && !samples.some((s) => s.status === "intersecting");
    return {
      joint,
      samples,
      minNominalDist,
      minNominalAt,
      minEnvelopeDist,
      minEnvelopeAt,
      firstHitAt,
      firstHitPoint,
      safeMaxStroke,
      passNominal,
      passEnvelope,
      elapsedMs: Number((nowMs2() - t0).toFixed(2)),
      bisectionEvals
    };
  } finally {
    session.tx("rollback", checkpointTag);
  }
}
function evaluateContracts(session, contracts, obs, lint, features, activeSweep, unit) {
  const results = [];
  const partSet = new Set(Object.keys(obs.parts));
  for (const c2 of contracts) {
    const t0 = nowMs2();
    if (c2.kind === "watertight") {
      const entries = Object.entries(obs.parts);
      const failing = entries.filter(
        ([, inv]) => !inv.watertight || inv.non_manifold_edges > 0 || inv.boundary_edges > 0
      );
      const passed = entries.length > 0 && failing.length === 0;
      results.push({
        contract: c2,
        passed,
        actualLabel: passed ? `${entries.length}/${entries.length} WT` : `${failing.length} open`,
        expectedLabel: "all WT, NM=0",
        deltaLabel: passed ? "0 defects" : failing.map(([n]) => n).join(", "),
        actualValue: failing.length,
        elapsedMs: Number((nowMs2() - t0).toFixed(2)),
        detail: passed ? "Every named solid is strictly closed and manifold." : `Non-manifold parts: ${failing.map(([n]) => n).join(", ")}`
      });
      continue;
    }
    if (c2.kind === "no_intersections") {
      const clashes = lint.contacts.filter((k) => k.kind === "Intersecting");
      const passed = clashes.length === 0;
      results.push({
        contract: c2,
        passed,
        actualLabel: `${clashes.length} clash${clashes.length === 1 ? "" : "es"}`,
        expectedLabel: "0 clashes",
        deltaLabel: passed ? "clear" : clashes.map((k) => `${k.a}/${k.b}`).join(", "),
        actualValue: clashes.length,
        elapsedMs: Number((nowMs2() - t0).toFixed(2)),
        detail: passed ? "No volumetric rest-pose intersections detected by BVH contact graph." : `Intersecting pairs: ${clashes.map((k) => `${k.a} <-> ${k.b}`).join("; ")}`
      });
      continue;
    }
    if (c2.kind === "grounded" && c2.partA) {
      const inv = obs.parts[c2.partA];
      const targetZ = c2.z ?? 0;
      if (!inv) {
        results.push({
          contract: c2,
          passed: false,
          actualLabel: "missing",
          expectedLabel: `z=${fmtNum(targetZ)} ${unit}`,
          deltaLabel: "not found",
          actualValue: null,
          elapsedMs: Number((nowMs2() - t0).toFixed(2)),
          detail: `Part "${c2.partA}" does not exist in scene.`
        });
        continue;
      }
      const zMin = inv.bbox_min[2];
      const delta = zMin - targetZ;
      const passed = Math.abs(delta) <= 0.05;
      results.push({
        contract: c2,
        passed,
        actualLabel: `${fmtNum(zMin, 3)} ${unit}`,
        expectedLabel: `${fmtNum(targetZ, 2)} ${unit}`,
        deltaLabel: `${delta >= 0 ? "+" : ""}${fmtNum(delta, 3)} ${unit}`,
        actualValue: zMin,
        elapsedMs: Number((nowMs2() - t0).toFixed(2)),
        detail: passed ? `"${c2.partA}" rests cleanly on datum Z = ${fmtNum(targetZ, 2)} ${unit}.` : `"${c2.partA}" bottom Z is offset by ${fmtNum(delta, 3)} ${unit}.`
      });
      continue;
    }
    if (c2.kind === "clearance" && c2.partA && c2.partB && c2.op && c2.expected !== void 0) {
      if (!partSet.has(c2.partA) || !partSet.has(c2.partB)) {
        results.push({
          contract: c2,
          passed: false,
          actualLabel: "missing",
          expectedLabel: `${c2.op} ${fmtNum(c2.expected, 2)} ${unit}`,
          deltaLabel: "n/a",
          actualValue: null,
          elapsedMs: Number((nowMs2() - t0).toFixed(2)),
          detail: `Part "${c2.partA}" or "${c2.partB}" missing.`
        });
        continue;
      }
      const qObs = session.eval(`clearance(${c2.partA}, ${c2.partB})`, { strict: false });
      const parsed = parseClearanceForPair(qObs.text, c2.partA, c2.partB);
      const actual = parsed.status === "intersecting" ? 0 : parsed.minDist;
      const passed = parsed.status !== "intersecting" && evalCompare(actual, c2.op, c2.expected);
      const delta = actual - c2.expected;
      results.push({
        contract: c2,
        passed,
        actualLabel: parsed.status === "intersecting" ? "CLASH (0.00)" : `${fmtNum(actual, 3)} ${unit}`,
        expectedLabel: `${c2.op} ${fmtNum(c2.expected, 2)} ${unit}`,
        deltaLabel: `${delta >= 0 ? "+" : ""}${fmtNum(delta, 3)} ${unit}`,
        actualValue: actual,
        elapsedMs: Number((nowMs2() - t0).toFixed(2)),
        detail: parsed.status === "intersecting" ? `${c2.partA} and ${c2.partB} interpenetrate at rest pose.` : `Rest-pose minimum BVH distance between ${c2.partA} and ${c2.partB}.`
      });
      continue;
    }
    if (c2.kind === "section_loops" && c2.partA && c2.z !== void 0 && c2.op && c2.expected !== void 0) {
      if (!partSet.has(c2.partA)) {
        results.push({
          contract: c2,
          passed: false,
          actualLabel: "missing",
          expectedLabel: `${c2.op} ${c2.expected}`,
          deltaLabel: "n/a",
          actualValue: null,
          elapsedMs: Number((nowMs2() - t0).toFixed(2)),
          detail: `Part "${c2.partA}" missing.`
        });
        continue;
      }
      const qObs = session.eval(`section(${c2.partA}, ${c2.z})`, { strict: false });
      const sec = parseSectionLine(qObs.text, c2.partA);
      const loops = sec?.loops ?? 0;
      const passed = evalCompare(loops, c2.op, c2.expected);
      const delta = loops - c2.expected;
      results.push({
        contract: c2,
        passed,
        actualLabel: `${loops} loops`,
        expectedLabel: `${c2.op} ${c2.expected} loops`,
        deltaLabel: delta === 0 ? "exact" : `${delta > 0 ? "+" : ""}${delta}`,
        actualValue: loops,
        elapsedMs: Number((nowMs2() - t0).toFixed(2)),
        detail: sec ? `Slice Z=${fmtNum(c2.z, 2)} ${unit}: area ${fmtNum(sec.area, 1)} ${unit}^2, perimeter ${fmtNum(sec.perimeter, 1)} ${unit}.` : `No cross-section loop found at Z=${fmtNum(c2.z, 2)} ${unit}.`
      });
      continue;
    }
    if (c2.kind === "wall_min" && c2.partA && c2.op && c2.expected !== void 0) {
      const wt = features[c2.partA]?.wall_thickness;
      if (!wt) {
        results.push({
          contract: c2,
          passed: false,
          actualLabel: "n/a",
          expectedLabel: `${c2.op} ${fmtNum(c2.expected, 2)} ${unit}`,
          deltaLabel: "no samples",
          actualValue: null,
          elapsedMs: Number((nowMs2() - t0).toFixed(2)),
          detail: `No inward-ray wall thickness samples for "${c2.partA}".`
        });
        continue;
      }
      const actual = wt.p01;
      const passed = evalCompare(actual, c2.op, c2.expected);
      const delta = actual - c2.expected;
      results.push({
        contract: c2,
        passed,
        actualLabel: `${fmtNum(actual, 2)} ${unit}`,
        expectedLabel: `${c2.op} ${fmtNum(c2.expected, 2)} ${unit}`,
        deltaLabel: `${delta >= 0 ? "+" : ""}${fmtNum(delta, 2)} ${unit}`,
        actualValue: actual,
        elapsedMs: Number((nowMs2() - t0).toFixed(2)),
        detail: `p01=${fmtNum(wt.p01, 2)}, min=${fmtNum(wt.min, 2)}, med=${fmtNum(wt.median, 2)} ${unit} (${wt.samples} rays).`
      });
      continue;
    }
    if ((c2.kind === "swing_clear" || c2.kind === "slide_clear") && c2.partA && c2.partB && c2.op && c2.expected !== void 0) {
      const wantKind = c2.kind === "swing_clear" ? "revolute" : "prismatic";
      const reuse = activeSweep && activeSweep.joint.kind === wantKind && activeSweep.joint.movingPart === c2.partA && activeSweep.joint.targetPart === c2.partB && Math.abs(activeSweep.joint.max - (c2.max ?? activeSweep.joint.max)) < 0.01 && Math.abs(activeSweep.joint.tol - (c2.tol ?? activeSweep.joint.tol)) < 0.01;
      const sweep = reuse ? activeSweep : runArticulationSweep(
        session,
        {
          id: c2.id,
          label: c2.raw,
          kind: wantKind,
          movingPart: c2.partA,
          targetPart: c2.partB,
          origin: c2.origin ?? [0, 0, 0],
          axis: normalizeVec3(c2.axis ?? c2.dir ?? [0, 0, 1]),
          min: c2.min ?? 0,
          max: c2.max ?? (wantKind === "revolute" ? 90 : 30),
          tol: c2.tol ?? 0,
          minClearance: c2.expected,
          steps: 20
        },
        partSet,
        { checkpointTag: "__contract_rest" }
      );
      if (!sweep) {
        results.push({
          contract: c2,
          passed: false,
          actualLabel: "missing",
          expectedLabel: `${c2.op} ${fmtNum(c2.expected, 2)} ${unit}`,
          deltaLabel: "n/a",
          actualValue: null,
          elapsedMs: Number((nowMs2() - t0).toFixed(2)),
          detail: `Unable to sweep ${c2.partA} against ${c2.partB}.`
        });
        continue;
      }
      const unitSym = wantKind === "revolute" ? "deg" : unit;
      const actual = sweep.minEnvelopeDist;
      const hasHit = sweep.samples.some((s) => s.status === "intersecting");
      const passed = !hasHit && evalCompare(actual, c2.op, c2.expected);
      const delta = actual - c2.expected;
      results.push({
        contract: c2,
        passed,
        actualLabel: hasHit ? `HIT @ ${fmtNum(sweep.firstHitAt ?? sweep.minEnvelopeAt, 1)} ${unitSym}` : `${fmtNum(actual, 3)} ${unit}`,
        expectedLabel: `${c2.op} ${fmtNum(c2.expected, 2)} ${unit}`,
        deltaLabel: `${delta >= 0 ? "+" : ""}${fmtNum(delta, 3)} ${unit}`,
        actualValue: actual,
        elapsedMs: reuse ? sweep.elapsedMs : Number((nowMs2() - t0).toFixed(2)),
        detail: hasHit ? `Collision begins at ${fmtNum(sweep.firstHitAt ?? sweep.minEnvelopeAt, 2)} ${unitSym} inside [${fmtNum(sweep.joint.min - sweep.joint.tol, 1)}, ${fmtNum(sweep.joint.max + sweep.joint.tol, 1)}] ${unitSym} envelope.` : `Envelope min ${fmtNum(actual, 3)} ${unit} at ${fmtNum(sweep.minEnvelopeAt, 1)} ${unitSym} (incl. +/-${fmtNum(sweep.joint.tol, 1)} ${unitSym} tol).`
      });
    }
  }
  return results;
}
function pearsonCorrelation(xs, ys) {
  const n = xs.length;
  if (n < 3) return 0;
  let mx = 0;
  let my = 0;
  for (let i = 0; i < n; i++) {
    mx += xs[i];
    my += ys[i];
  }
  mx /= n;
  my /= n;
  let num = 0;
  let dx = 0;
  let dy = 0;
  for (let i = 0; i < n; i++) {
    const a = xs[i] - mx;
    const b = ys[i] - my;
    num += a * b;
    dx += a * a;
    dy += b * b;
  }
  if (dx < 1e-12 || dy < 1e-12) return 0;
  return num / Math.sqrt(dx * dy);
}
var FormaKineKernel = class {
  engine;
  session;
  revision = 0;
  constructor(engine) {
    this.engine = engine;
    this.session = engine.createSession();
  }
  insertAsset(name, bytes) {
    return this.session.insertAsset(name, bytes);
  }
  resetSession() {
    this.session.free();
    this.session = this.engine.createSession();
  }
  dispose() {
    this.session.free();
  }
  analyze(code, joint, opts = {}) {
    const unit = parseUnit(code);
    const mpu = metersPerUnit(unit);
    const params = parseParams(code, unit);
    const tokenEstimate = estimateTokens(code);
    const { executableCode, contracts } = splitExecutableAndContracts(code);
    const t0 = nowMs2();
    this.session.tx("reset", "root");
    try {
      const obs = this.session.eval(executableCode, { strict: true, unit });
      const evalMs = Number((nowMs2() - t0).toFixed(2));
      const lint = this.session.lint({ includeRawBox: false });
      const features = {};
      const partNames = Object.keys(obs.parts);
      for (const name of partNames) {
        try {
          const rep = this.session.features(name);
          features[name] = rep.features;
        } catch {
        }
      }
      const detectedJoints = discoverJoints(features);
      const partSet = new Set(partNames);
      let glbBytes = null;
      if (opts.includeGlb !== false && partNames.length > 0) {
        glbBytes = this.session.exportSceneBytes("glb");
      }
      const sweep = joint ? runArticulationSweep(this.session, joint, partSet, {
        checkpointTag: "__rest",
        stepsOverride: opts.sweepSteps,
        bisect: true
      }) : null;
      const contractResults = evaluateContracts(
        this.session,
        contracts,
        obs,
        lint,
        features,
        sweep,
        unit
      );
      this.revision++;
      return {
        ok: true,
        unit,
        metersPerUnit: mpu,
        code,
        tokenEstimate,
        evalMs,
        observation: obs,
        lint,
        features,
        detectedJoints,
        params,
        glbBytes,
        sweep,
        contracts: contractResults,
        allContractsPass: contractResults.every((r) => r.passed),
        revision: this.revision
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return {
        ok: false,
        error: message,
        unit,
        metersPerUnit: mpu,
        code,
        tokenEstimate,
        evalMs: Number((nowMs2() - t0).toFixed(2)),
        observation: null,
        lint: null,
        features: {},
        detectedJoints: [],
        params,
        glbBytes: null,
        sweep: null,
        contracts: [],
        allContractsPass: false,
        revision: this.revision
      };
    }
  }
  resweep(code, joint) {
    const unit = parseUnit(code);
    const { contracts } = splitExecutableAndContracts(code);
    const obs = this.session.inspect();
    const lint = this.session.lint({ includeRawBox: false });
    const features = {};
    for (const name of Object.keys(obs.parts)) {
      try {
        features[name] = this.session.features(name).features;
      } catch {
      }
    }
    const sweep = runArticulationSweep(this.session, joint, new Set(Object.keys(obs.parts)), {
      checkpointTag: "__rest",
      bisect: true
    });
    const contractResults = evaluateContracts(
      this.session,
      contracts,
      obs,
      lint,
      features,
      sweep,
      unit
    );
    return {
      sweep,
      contracts: contractResults,
      allContractsPass: contractResults.every((r) => r.passed)
    };
  }
  probePose(joint, value) {
    const obs = this.session.inspect();
    const existing = new Set(Object.keys(obs.parts));
    if (!existing.has(joint.movingPart)) return null;
    const targets = [joint.targetPart, ...joint.secondaryTargets ?? []].filter(
      (t, idx, arr) => t !== joint.movingPart && existing.has(t) && arr.indexOf(t) === idx
    );
    if (targets.length === 0) return null;
    const lo = Math.min(joint.min, joint.max);
    const hi = Math.max(joint.min, joint.max);
    const zone = value < lo - 1e-6 ? "tol_low" : value > hi + 1e-6 ? "tol_high" : "nominal";
    this.session.tx("checkpoint", "__probe_rest");
    try {
      const res = evaluatePose(this.session, joint, targets, value, "__probe_rest");
      return { ...res, zone };
    } finally {
      this.session.tx("rollback", "__probe_rest");
    }
  }
  querySection(z) {
    const obs = this.session.inspect();
    const names = Object.keys(obs.parts);
    if (names.length === 0) return [];
    const stmts = names.map((n) => `section(${n}, ${z.toFixed(4)})`).join("\n");
    const out = this.session.eval(stmts, { strict: false });
    const rows = [];
    for (const n of names) {
      const parsed = parseSectionLine(out.text, n);
      if (parsed && parsed.loops > 0) {
        rows.push({ part: n, z, ...parsed });
      }
    }
    return rows;
  }
  exportArtifact(format, opts = {}) {
    const t0 = nowMs2();
    const usePose = opts.pose && Math.abs(opts.pose.value) > 1e-5;
    if (usePose && opts.pose) {
      this.session.tx("checkpoint", "__export_rest");
      const { joint, value } = opts.pose;
      const stmts = [];
      const mainStmt = buildPartTransformPipe(
        joint.movingPart,
        joint.kind,
        joint.origin,
        joint.axis,
        value
      );
      if (mainStmt) stmts.push(mainStmt);
      if (joint.coupled) {
        for (const f of joint.coupled) {
          const fStmt = buildPartTransformPipe(
            f.part,
            f.kind,
            f.origin,
            f.axis,
            value * f.ratio
          );
          if (fStmt) stmts.push(fStmt);
        }
      }
      if (stmts.length > 0) {
        this.session.eval(stmts.join("\n"), { strict: false });
      }
    }
    try {
      let bytes;
      if (format === "png") {
        bytes = this.session.exportScenePngBytes(opts.size ?? 640, opts.view ?? "quad");
      } else if (format === "svg") {
        bytes = new TextEncoder().encode(this.session.exportSceneSvg());
      } else {
        bytes = this.session.exportSceneBytes(format);
      }
      return { bytes, elapsedMs: Number((nowMs2() - t0).toFixed(2)) };
    } finally {
      if (usePose) {
        this.session.tx("rollback", "__export_rest");
      }
    }
  }
  /**
   * Deterministic transactional auto-rectification (bisection search under strict manifold gate).
   * Returns beforeSweep, beforeGlbBytes (for 3D ghost overlay), unified diff, and iteration trace.
   */
  autoRectify(code, baseJoint, target, resolveJoint, opts = {}) {
    const tStart = nowMs2();
    const unit = parseUnit(code);
    const params = parseParams(code, unit);
    const paramMeta = params.find((p) => p.name === target.param);
    const paramUnit = paramMeta?.unit ?? unit;
    const scalars0 = extractScalarMap(code);
    const beforeValue = scalars0[target.param];
    if (beforeValue === void 0) {
      return {
        success: false,
        param: target.param,
        changes: [],
        beforeValue: 0,
        afterValue: 0,
        beforeMinDist: 0,
        afterMinDist: 0,
        beforeHitAt: null,
        afterHitAt: null,
        iterations: [],
        totalMs: Number((nowMs2() - tStart).toFixed(2)),
        updatedCode: code,
        unifiedDiff: "",
        message: `Scalar parameter "${target.param}" was not found in script.`,
        beforeSweep: null,
        beforeGlbBytes: null,
        analysis: null
      };
    }
    const beforeAnalysis = this.analyze(code, baseJoint, {
      includeGlb: opts.includeBeforeGlb !== false
    });
    const beforeSweep = beforeAnalysis.sweep;
    const beforeGlbBytes = beforeAnalysis.glbBytes ? beforeAnalysis.glbBytes.slice() : null;
    const beforeMinDist = beforeSweep?.minEnvelopeDist ?? 0;
    const beforeHitAt = beforeSweep?.firstHitAt ?? null;
    const required = baseJoint.minClearance + (opts.extraMargin ?? 0);
    const margin = Math.max(0.015, required * 0.04);
    if (beforeAnalysis.ok && beforeSweep && beforeSweep.minEnvelopeDist >= required - 1e-6 && !beforeSweep.samples.some((s) => s.status === "intersecting")) {
      const full = this.analyze(code, baseJoint, { includeGlb: true });
      return {
        success: true,
        param: target.param,
        changes: [],
        beforeValue,
        afterValue: beforeValue,
        beforeMinDist,
        afterMinDist: beforeMinDist,
        beforeHitAt,
        afterHitAt: beforeHitAt,
        iterations: [],
        totalMs: Number((nowMs2() - tStart).toFixed(2)),
        updatedCode: code,
        unifiedDiff: "",
        message: `Envelope already clears >= ${fmtNum(required, 2)} ${unit} (min ${fmtNum(beforeMinDist, 3)} ${unit}).`,
        beforeSweep,
        beforeGlbBytes: null,
        analysis: full
      };
    }
    const iterations = [];
    const evalCandidate = (val, stepsOverride = 14) => {
      const t0 = nowMs2();
      const candCode = updateParamInCode(code, target.param, val);
      const candScalars = { ...scalars0, [target.param]: val };
      const candJoint = resolveJoint ? {
        ...resolveJoint(candScalars),
        min: baseJoint.min,
        max: baseJoint.max,
        tol: baseJoint.tol,
        minClearance: baseJoint.minClearance,
        steps: baseJoint.steps
      } : baseJoint;
      const { executableCode } = splitExecutableAndContracts(candCode);
      this.session.tx("reset", "root");
      try {
        const obs = this.session.eval(executableCode, { strict: true, unit });
        const lint = this.session.lint({ includeRawBox: false });
        const hasRestClash = lint.contacts.some(
          (k) => k.kind === "Intersecting" && (k.a === candJoint.movingPart || k.b === candJoint.movingPart)
        );
        const sweep = runArticulationSweep(
          this.session,
          candJoint,
          new Set(Object.keys(obs.parts)),
          { checkpointTag: "__rect_rest", stepsOverride, bisect: false }
        );
        const dist = !sweep || hasRestClash ? 0 : sweep.minEnvelopeDist;
        const hitAt = sweep?.firstHitAt ?? null;
        const passed = !hasRestClash && !!sweep && sweep.minEnvelopeDist >= required + margin && !sweep.samples.some((s) => s.status === "intersecting");
        iterations.push({
          iter: iterations.length + 1,
          value: Number(val.toFixed(3)),
          minEnvelopeDist: Number(dist.toFixed(4)),
          firstHitAt: hitAt !== null ? Number(hitAt.toFixed(2)) : null,
          passed,
          watertight: true,
          evalMs: Number((nowMs2() - t0).toFixed(1))
        });
        return { passed, dist, hitAt, watertight: true };
      } catch {
        iterations.push({
          iter: iterations.length + 1,
          value: Number(val.toFixed(3)),
          minEnvelopeDist: 0,
          firstHitAt: null,
          passed: false,
          watertight: false,
          evalMs: Number((nowMs2() - t0).toFixed(1))
        });
        return { passed: false, dist: 0, hitAt: null, watertight: false };
      }
    };
    const searchDirections = target.direction === "up" ? ["up"] : target.direction === "down" ? ["down"] : ["up", "down"];
    let bestSolution = null;
    let bestDelta = Infinity;
    for (const dir of searchDirections) {
      const bound = dir === "up" ? target.max : target.min;
      if (Math.abs(bound - beforeValue) < target.step * 0.5) continue;
      let passBound = null;
      let failBound = beforeValue;
      const endCheck = evalCandidate(bound, 12);
      if (endCheck.passed) {
        passBound = bound;
      } else {
        for (const frac of [0.25, 0.5, 0.75]) {
          const probeV = beforeValue + (bound - beforeValue) * frac;
          const p = evalCandidate(probeV, 12);
          if (p.passed) {
            passBound = probeV;
            break;
          }
          failBound = probeV;
        }
      }
      if (passBound === null) continue;
      let loFail = failBound;
      let hiPass = passBound;
      for (let k = 0; k < 8; k++) {
        if (Math.abs(hiPass - loFail) <= target.step * 0.65) break;
        const mid = (loFail + hiPass) * 0.5;
        const r = evalCandidate(mid, 14);
        if (r.passed) {
          hiPass = mid;
        } else {
          loFail = mid;
        }
      }
      const snapped = dir === "up" ? Math.min(target.max, Math.ceil(hiPass / target.step) * target.step) : Math.max(target.min, Math.floor(hiPass / target.step) * target.step);
      const finalVal = Number(snapped.toFixed(3));
      const d = Math.abs(finalVal - beforeValue);
      if (d < bestDelta) {
        bestDelta = d;
        bestSolution = finalVal;
      }
    }
    if (bestSolution === null) {
      const restored = this.analyze(code, baseJoint, { includeGlb: true });
      return {
        success: false,
        param: target.param,
        changes: [],
        beforeValue,
        afterValue: beforeValue,
        beforeMinDist,
        afterMinDist: beforeMinDist,
        beforeHitAt,
        afterHitAt: beforeHitAt,
        iterations,
        totalMs: Number((nowMs2() - tStart).toFixed(2)),
        updatedCode: code,
        unifiedDiff: "",
        message: `No watertight solution found for ${target.param} within [${target.min}, ${target.max}].`,
        beforeSweep,
        beforeGlbBytes: null,
        analysis: restored
      };
    }
    let chosen = bestSolution;
    let updatedCode = updateParamInCode(code, target.param, chosen);
    let finalJoint = resolveJoint ? {
      ...resolveJoint({ ...scalars0, [target.param]: chosen }),
      min: baseJoint.min,
      max: baseJoint.max,
      tol: baseJoint.tol,
      minClearance: baseJoint.minClearance,
      steps: baseJoint.steps
    } : baseJoint;
    let finalAnalysis = this.analyze(updatedCode, finalJoint, { includeGlb: true });
    for (let nudge = 0; nudge < 3; nudge++) {
      if (finalAnalysis.ok && finalAnalysis.sweep && finalAnalysis.sweep.minEnvelopeDist >= required - 1e-6 && !finalAnalysis.sweep.samples.some((s) => s.status === "intersecting")) {
        break;
      }
      const stepSign = chosen >= beforeValue ? 1 : -1;
      const next = Number(
        Math.max(target.min, Math.min(target.max, chosen + stepSign * target.step)).toFixed(3)
      );
      if (next === chosen) break;
      chosen = next;
      updatedCode = updateParamInCode(code, target.param, chosen);
      finalJoint = resolveJoint ? {
        ...resolveJoint({ ...scalars0, [target.param]: chosen }),
        min: baseJoint.min,
        max: baseJoint.max,
        tol: baseJoint.tol,
        minClearance: baseJoint.minClearance,
        steps: baseJoint.steps
      } : baseJoint;
      finalAnalysis = this.analyze(updatedCode, finalJoint, { includeGlb: true });
    }
    const afterMinDist = finalAnalysis.sweep?.minEnvelopeDist ?? 0;
    const afterHitAt = finalAnalysis.sweep?.firstHitAt ?? null;
    const success = Boolean(
      finalAnalysis.ok && finalAnalysis.sweep && finalAnalysis.sweep.minEnvelopeDist >= required - 1e-6 && !finalAnalysis.sweep.samples.some((s) => s.status === "intersecting")
    );
    const changes = Math.abs(chosen - beforeValue) > 1e-6 ? [{ param: target.param, before: beforeValue, after: chosen, unit: paramUnit }] : [];
    const unifiedDiff = buildUnifiedDiff(code, updatedCode);
    return {
      success,
      param: target.param,
      changes,
      beforeValue,
      afterValue: chosen,
      beforeMinDist,
      afterMinDist,
      beforeHitAt,
      afterHitAt,
      iterations,
      totalMs: Number((nowMs2() - tStart).toFixed(2)),
      updatedCode,
      unifiedDiff,
      message: success ? `Adjusted ${target.param}: ${fmtNum(beforeValue, 2)} -> ${fmtNum(chosen, 2)} ${paramUnit} (${iterations.length} evals). Envelope min clearance is now ${fmtNum(afterMinDist, 3)} ${unit}.` : `Closest valid ${target.param}=${fmtNum(chosen, 2)} reached ${fmtNum(afterMinDist, 3)} ${unit} (below target ${fmtNum(required, 2)} ${unit}).`,
      beforeSweep,
      beforeGlbBytes,
      analysis: finalAnalysis
    };
  }
  /**
   * Real Monte Carlo manufacturing tolerance stack-up & first-pass assembly yield simulator.
   * Perturbs all top-level scalar parameters simultaneously using Gaussian 3-sigma distributions
   * matching real FDM / SLS / SLA / CNC process tolerances + systematic radial bore shrink.
   * Computes Yield %, Cpk, P05/P50/P95, worst-case parameter corner, histogram, and sensitivity tornado.
   */
  runToleranceStudy(code, baseJoint, profile, opts = {}) {
    const t0 = nowMs2();
    const unit = parseUnit(code);
    const sampleCount = Math.max(8, Math.min(80, opts.samples ?? 28));
    const seed = opts.seed ?? 202612;
    const rng = mulberry32(seed);
    const params = parseParams(code, unit);
    const baseScalars = extractScalarMap(code);
    const required = baseJoint.minClearance;
    const nom = this.analyze(code, baseJoint, { includeGlb: false, sweepSteps: 18 });
    const nomSweep = nom.sweep;
    const nominalMinDist = nomSweep?.minEnvelopeDist ?? 0;
    const lo = Math.min(baseJoint.min, baseJoint.max);
    const hi = Math.max(baseJoint.min, baseJoint.max);
    const tol = Math.max(0, baseJoint.tol);
    const poseSet = /* @__PURE__ */ new Set([lo - tol, lo, (lo + hi) * 0.5, hi, hi + tol]);
    if (nomSweep) {
      const sorted = [...nomSweep.samples].sort((a, b) => a.minDist - b.minDist);
      for (const s of sorted.slice(0, 5)) {
        poseSet.add(s.value);
      }
      if (nomSweep.firstHitAt !== null) poseSet.add(nomSweep.firstHitAt);
    }
    const focusValues = Array.from(poseSet).sort((a, b) => a - b);
    const trials = [];
    const paramDeltasMatrix = {};
    for (const p of params) paramDeltasMatrix[p.name] = [];
    const validDists = [];
    let passCount = 0;
    let warnCount = 0;
    let clashCount = 0;
    let rollbackCount = 0;
    let worstDist = Infinity;
    let bestDist = -Infinity;
    let worstDeltas = {};
    for (let i = 0; i < sampleCount; i++) {
      let candCode = code;
      const candScalars = { ...baseScalars };
      const deltas = {};
      for (const p of params) {
        const isAngle = p.unit === "deg";
        const sigma = (isAngle ? profile.angularTol : profile.linearTol) / 3;
        const isBoreClr = /clr|clear|gap|offset/i.test(p.name) && !isAngle;
        const bias = isBoreClr ? -profile.boreShrink : 0;
        const scale = p.name === "mod" ? 0.12 : 1;
        const delta = Number((bias + randNormal3(rng) * sigma * scale).toFixed(4));
        const val = Math.max(p.min - Math.abs(delta), Math.min(p.max + Math.abs(delta), p.value + delta));
        deltas[p.name] = Number((val - p.value).toFixed(4));
        candScalars[p.name] = val;
        candCode = updateParamInCode(candCode, p.name, val);
      }
      const candJoint = opts.resolveJoint ? {
        ...opts.resolveJoint(candScalars),
        min: baseJoint.min,
        max: baseJoint.max,
        tol: baseJoint.tol,
        minClearance: baseJoint.minClearance
      } : baseJoint;
      const { executableCode } = splitExecutableAndContracts(candCode);
      this.session.tx("reset", "root");
      try {
        const obs = this.session.eval(executableCode, { strict: true, unit });
        const sweep = runArticulationSweep(
          this.session,
          candJoint,
          new Set(Object.keys(obs.parts)),
          { checkpointTag: "__mc_rest", focusValues, bisect: false }
        );
        const clashed = !sweep || sweep.samples.some((s) => s.status === "intersecting");
        const minDist = clashed ? 0 : sweep?.minEnvelopeDist ?? 0;
        const passed = !clashed && minDist >= required - 1e-6;
        if (passed) passCount++;
        else if (clashed) clashCount++;
        else warnCount++;
        if (minDist < worstDist) {
          worstDist = minDist;
          worstDeltas = deltas;
        }
        if (minDist > bestDist) bestDist = minDist;
        for (const p of params) paramDeltasMatrix[p.name].push(deltas[p.name]);
        validDists.push(minDist);
        trials.push({
          index: i + 1,
          deltas,
          minDist: Number(minDist.toFixed(4)),
          passed,
          clashed,
          watertight: true
        });
      } catch {
        rollbackCount++;
        clashCount++;
        trials.push({
          index: i + 1,
          deltas,
          minDist: 0,
          passed: false,
          clashed: true,
          watertight: false
        });
      }
      opts.onProgress?.(i + 1, sampleCount);
    }
    const { executableCode: origExec } = splitExecutableAndContracts(code);
    this.session.tx("reset", "root");
    try {
      this.session.eval(origExec, { strict: true, unit });
    } catch {
    }
    const sortedD = [...validDists].sort((a, b) => a - b);
    const n = sortedD.length;
    const meanDist = n > 0 ? sortedD.reduce((s, v) => s + v, 0) / n : 0;
    const variance = n > 1 ? sortedD.reduce((s, v) => s + (v - meanDist) ** 2, 0) / (n - 1) : 0;
    const stdDev = Math.sqrt(variance);
    const pct = (q) => n === 0 ? 0 : sortedD[Math.min(n - 1, Math.max(0, Math.floor(q * (n - 1))))];
    const p05Dist = pct(0.05);
    const p50Dist = pct(0.5);
    const p95Dist = pct(0.95);
    if (!Number.isFinite(worstDist)) worstDist = 0;
    if (!Number.isFinite(bestDist)) bestDist = 0;
    const cpk = stdDev > 1e-5 ? (meanDist - required) / (3 * stdDev) : meanDist >= required ? 2 : -1;
    const binCount = 10;
    const hMax = Math.max(bestDist * 1.05, required * 1.4, 0.5);
    const binW = hMax / binCount;
    const histogram = [];
    for (let b = 0; b < binCount; b++) {
      const bMin = b * binW;
      const bMax = (b + 1) * binW;
      const count = sortedD.filter(
        (d) => b === binCount - 1 ? d >= bMin && d <= bMax + 1e-6 : d >= bMin && d < bMax
      ).length;
      const mid = (bMin + bMax) * 0.5;
      const status = b === 0 && sortedD.some((d) => d <= 1e-4) ? "clash" : mid < required ? "warn" : "clear";
      histogram.push({
        binMin: Number(bMin.toFixed(3)),
        binMax: Number(bMax.toFixed(3)),
        count,
        status
      });
    }
    const rawSens = params.map((p) => {
      const xs = paramDeltasMatrix[p.name];
      const r = pearsonCorrelation(xs, validDists);
      const halfSpan = p.unit === "deg" ? profile.angularTol : profile.linearTol;
      return {
        param: p.name,
        label: p.label,
        correlation: Number(r.toFixed(3)),
        r2: r * r,
        deltaWorst: Number((r * stdDev * 2 * (halfSpan > 0 ? 1 : 0)).toFixed(3))
      };
    });
    const r2Sum = rawSens.reduce((s, x) => s + x.r2, 0) || 1;
    const sensitivities = rawSens.map((x) => ({
      param: x.param,
      label: x.label,
      correlation: x.correlation,
      sharePct: Math.round(x.r2 / r2Sum * 100),
      deltaWorst: x.deltaWorst
    })).sort((a, b) => b.sharePct - a.sharePct);
    return {
      profile,
      sampleCount,
      seed,
      requiredClearance: required,
      nominalMinDist,
      yieldPct: Number((passCount / sampleCount * 100).toFixed(1)),
      clashRatePct: Number((clashCount / sampleCount * 100).toFixed(1)),
      passCount,
      warnCount,
      clashCount,
      rollbackCount,
      meanDist: Number(meanDist.toFixed(4)),
      stdDev: Number(stdDev.toFixed(4)),
      p05Dist: Number(p05Dist.toFixed(4)),
      p50Dist: Number(p50Dist.toFixed(4)),
      p95Dist: Number(p95Dist.toFixed(4)),
      worstDist: Number(worstDist.toFixed(4)),
      bestDist: Number(bestDist.toFixed(4)),
      cpk: Number(Math.max(-3, Math.min(5, cpk)).toFixed(2)),
      worstDeltas,
      histogram,
      sensitivities,
      trials,
      elapsedMs: Number((nowMs2() - t0).toFixed(1))
    };
  }
  /**
   * Real 2D parametric feasibility & volume-Pareto design-space heatmap.
   * Evaluates a gridSize x gridSize matrix of (paramX, paramY) pairs through strict forma.wasm + BVH sweep.
   */
  runDesignSpaceMap(code, baseJoint, paramXName, paramYName, opts = {}) {
    const t0 = nowMs2();
    const unit = parseUnit(code);
    const gridSize = Math.max(4, Math.min(9, opts.gridSize ?? 6));
    const params = parseParams(code, unit);
    const pX = params.find((p) => p.name === paramXName) ?? params[0];
    const pY = params.find((p) => p.name === paramYName && p.name !== pX?.name) ?? params[1] ?? params[0];
    const baseScalars = extractScalarMap(code);
    const required = baseJoint.minClearance;
    const linspace = (min, max, n) => {
      const out = [];
      for (let i = 0; i < n; i++) {
        out.push(Number((min + (max - min) * i / Math.max(1, n - 1)).toFixed(3)));
      }
      return out;
    };
    const xValues = linspace(pX.min, pX.max, gridSize);
    const yValues = linspace(pY.min, pY.max, gridSize);
    const cells = [];
    const total = gridSize * gridSize;
    let done = 0;
    let optimalCell = null;
    let bestNormDist = Infinity;
    let lightestCell = null;
    const xSpan = Math.max(1e-6, pX.max - pX.min);
    const ySpan = Math.max(1e-6, pY.max - pY.min);
    for (let iy = 0; iy < gridSize; iy++) {
      const yVal = yValues[iy];
      for (let ix = 0; ix < gridSize; ix++) {
        const xVal = xValues[ix];
        let candCode = updateParamInCode(code, pX.name, xVal);
        if (pY.name !== pX.name) {
          candCode = updateParamInCode(candCode, pY.name, yVal);
        }
        const candScalars = { ...baseScalars, [pX.name]: xVal, [pY.name]: yVal };
        const candJoint = opts.resolveJoint ? {
          ...opts.resolveJoint(candScalars),
          min: baseJoint.min,
          max: baseJoint.max,
          tol: baseJoint.tol,
          minClearance: baseJoint.minClearance
        } : baseJoint;
        const { executableCode } = splitExecutableAndContracts(candCode);
        this.session.tx("reset", "root");
        let cell;
        try {
          const obs = this.session.eval(executableCode, { strict: true, unit });
          const vol = Object.values(obs.parts).reduce((s, p) => s + p.volume, 0);
          const sweep = runArticulationSweep(
            this.session,
            candJoint,
            new Set(Object.keys(obs.parts)),
            { checkpointTag: "__ds_rest", stepsOverride: 10, bisect: false }
          );
          const clashed = !sweep || sweep.samples.some((s) => s.status === "intersecting");
          const minDist = clashed ? 0 : sweep?.minEnvelopeDist ?? 0;
          const status = clashed ? "intersecting" : minDist < required - 1e-6 ? "warn" : "clear";
          cell = {
            ix,
            iy,
            xVal,
            yVal,
            minDist: Number(minDist.toFixed(4)),
            firstHitAt: sweep?.firstHitAt ?? null,
            volume: Number(vol.toFixed(1)),
            status
          };
          if (status === "clear") {
            const nd = Math.hypot((xVal - pX.value) / xSpan, (yVal - pY.value) / ySpan);
            if (nd < bestNormDist) {
              bestNormDist = nd;
              optimalCell = cell;
            }
            if (!lightestCell || vol < lightestCell.volume) {
              lightestCell = cell;
            }
          }
        } catch {
          cell = {
            ix,
            iy,
            xVal,
            yVal,
            minDist: 0,
            firstHitAt: null,
            volume: 0,
            status: "invalid"
          };
        }
        cells.push(cell);
        done++;
        opts.onProgress?.(done, total);
      }
    }
    const { executableCode: origExec } = splitExecutableAndContracts(code);
    this.session.tx("reset", "root");
    try {
      this.session.eval(origExec, { strict: true, unit });
    } catch {
    }
    const feasibleCount = cells.filter((c2) => c2.status === "clear").length;
    return {
      paramX: pX.name,
      paramY: pY.name,
      unitX: pX.unit,
      unitY: pY.unit,
      xValues,
      yValues,
      currentX: pX.value,
      currentY: pY.value,
      requiredClearance: required,
      cells,
      feasibleCount,
      totalCount: total,
      feasiblePct: Number((feasibleCount / total * 100).toFixed(1)),
      optimalCell,
      lightestCell,
      elapsedMs: Number((nowMs2() - t0).toFixed(1))
    };
  }
};
async function sha256Hex(bytes) {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const digest = await crypto.subtle.digest("SHA-256", copy.buffer);
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("");
}
async function buildVerificationReceipt(presetId, presetName, analysis) {
  const glb = analysis.glbBytes ?? new Uint8Array(0);
  const hash = await sha256Hex(glb);
  const parts = analysis.observation ? Object.values(analysis.observation.parts) : [];
  const totalVerts = parts.reduce((acc, p) => acc + p.verts, 0);
  const totalFaces = parts.reduce((acc, p) => acc + p.faces, 0);
  const watertightAll = parts.length > 0 && parts.every((p) => p.watertight && p.non_manifold_edges === 0);
  return {
    schema: "forma-kine/receipt/v1",
    generatedAt: (/* @__PURE__ */ new Date()).toISOString(),
    presetId,
    presetName,
    engine: "wrong-nebula/forma-wasm",
    unit: analysis.unit,
    glbSha256: hash,
    glbBytes: glb.byteLength,
    tokenEstimate: analysis.tokenEstimate,
    watertightAll,
    totalParts: parts.length,
    totalVerts,
    totalFaces,
    lintClean: analysis.lint?.clean ?? false,
    lintFindings: analysis.lint?.findings.length ?? 0,
    contacts: (analysis.lint?.contacts ?? []).map((c2) => ({
      a: c2.a,
      b: c2.b,
      kind: c2.kind,
      min_distance: c2.min_distance
    })),
    detectedJoints: analysis.detectedJoints,
    sweepSummary: analysis.sweep ? {
      kind: analysis.sweep.joint.kind,
      movingPart: analysis.sweep.joint.movingPart,
      targetPart: analysis.sweep.joint.targetPart,
      nominalRange: [analysis.sweep.joint.min, analysis.sweep.joint.max],
      tolerance: analysis.sweep.joint.tol,
      requiredClearance: analysis.sweep.joint.minClearance,
      minNominalDist: Number(analysis.sweep.minNominalDist.toFixed(4)),
      minEnvelopeDist: Number(analysis.sweep.minEnvelopeDist.toFixed(4)),
      firstHitAt: analysis.sweep.firstHitAt !== null ? Number(analysis.sweep.firstHitAt.toFixed(3)) : null,
      safeMaxStroke: Number(analysis.sweep.safeMaxStroke.toFixed(3)),
      passEnvelope: analysis.sweep.passEnvelope
    } : null,
    contracts: analysis.contracts.map((r) => ({
      expression: r.contract.raw,
      passed: r.passed,
      actual: r.actualLabel,
      expected: r.expectedLabel,
      delta: r.deltaLabel
    })),
    sourceCode: analysis.code
  };
}

// src/engine/types.ts
var PROCESS_PROFILES = [
  {
    id: "fdm_draft",
    name: "FDM draft (0.28 mm layer)",
    shortName: "FDM draft",
    linearTol: 0.3,
    angularTol: 0.9,
    boreShrink: 0.18,
    minWall: 1.6,
    notes: "Desktop FFF draft profile with noticeable hole undersize."
  },
  {
    id: "fdm_precision",
    name: "FDM precision (0.16 mm layer)",
    shortName: "FDM precision",
    linearTol: 0.18,
    angularTol: 0.5,
    boreShrink: 0.1,
    minWall: 1.2,
    notes: "Tuned CoreXY printer (PLA/PETG/ABS) with calibrated flow."
  },
  {
    id: "sls_pa12",
    name: "SLS nylon PA12",
    shortName: "SLS PA12",
    linearTol: 0.15,
    angularTol: 0.4,
    boreShrink: 0.06,
    minWall: 0.9,
    notes: "Powder-bed laser sintering, isotropic with minor thermal shrink."
  },
  {
    id: "sla_resin",
    name: "SLA engineering resin",
    shortName: "SLA resin",
    linearTol: 0.06,
    angularTol: 0.2,
    boreShrink: 0.03,
    minWall: 0.6,
    notes: "Photopolymer stereolithography with fine mating bores."
  },
  {
    id: "cnc_mill",
    name: "CNC 3-axis aluminum",
    shortName: "CNC mill",
    linearTol: 0.03,
    angularTol: 0.08,
    boreShrink: 0,
    minWall: 0.8,
    notes: "ISO 2768-f machined metal tolerances."
  }
];

// src/presets/mechanisms.ts
var MECHANISM_PRESETS = [
  {
    id: "robot-gripper",
    name: "Dual-jaw robotic gripper",
    shortName: "Robotic gripper",
    category: "Robotics",
    summary: "Coupled symmetrical two-jaw servo end-effector on an ISO-style mounting collar with twin titanium pivot shafts and a brass target cylinder. Default grip pad thickness crushes the payload before full 16 deg stroke.",
    jointLabel: "Coupled revolute (+Z / -Z)",
    defaultSpaceAxes: ["pad_t", "payload_r"],
    initialScrub: 13.5,
    cameraHint: { position: [1.5, 1.32, 1.6] },
    rectifyTarget: {
      param: "pad_t",
      min: 2,
      max: 14,
      step: 0.5,
      direction: "down",
      description: "Thin the opposing grip pads until both coupled jaws close 16 deg (+1.5 deg overtravel) around the brass payload with >= 0.80 mm clearance."
    },
    defaultJoint: (s) => {
      const sep = s.pivot_sep ?? 34;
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
            ratio: -1
          }
        ]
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
assert swing_clear(jaw_left, payload, origin=(16, pivot_sep, 20), axis=(0, 0, -1), deg=16, tol=1.5) >= 0.80`
  },
  {
    id: "clevis-hinge",
    name: "Clevis knuckle hinge",
    shortName: "Clevis hinge",
    category: "Linkage",
    summary: "Multi-part steel clevis base with socket-head mounting bolts, ground titanium dowel pin, copper lever arm, and brass rear stop block. The initial stop height fouls the arm before full 155 deg opening.",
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
      description: "Lower the brass rear stop block until the copper arm clears 155 deg with 4 deg overtravel."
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
      minClearance: 1,
      steps: 26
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
assert swing_clear(arm, stop, origin=(-30, 0, pivot_z), axis=(0, -1, 0), deg=155, tol=4) >= 1.00`
  },
  {
    id: "clamshell-box",
    name: "Clamshell IoT enclosure",
    shortName: "Flip enclosure",
    category: "Enclosure",
    summary: "Anodized teal hollow shell housing with side ventilation louvers, USB-C front cutout, finned PCB heatsink inside, stainless hinge rod, and brushed aluminum flip lid.",
    jointLabel: "Revolute (-X axis)",
    defaultSpaceAxes: ["hinge_off", "lip_drop"],
    initialScrub: 76,
    cameraHint: { position: [1.65, 1.18, 1.52] },
    rectifyTarget: {
      param: "hinge_off",
      min: 6,
      max: 16,
      step: 0.5,
      direction: "up",
      description: "Move the hinge pivot outward in +Y so the rear overhang tab clears the teal housing across 115 deg opening."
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
      steps: 24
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
assert swing_clear(lid, housing, origin=(0, _hy, _hz), axis=(-1, 0, 0), deg=115, tol=2) >= 0.60`
  },
  {
    id: "gear-train",
    name: "Involute spur gear train",
    shortName: "Spur gear train",
    category: "Transmission",
    summary: "Coupled 12-tooth tool-steel pinion and 20-tooth spoked brass wheel with twin titanium axles and bronze thrust collars. Tight center distance (-0.25 mm) creates tooth flank interference.",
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
      description: "Widen the center-distance offset until meshing involute flanks maintain >= 0.25 mm backlash across one full tooth pitch."
    },
    defaultJoint: (s) => {
      const m = s.mod ?? 2.5;
      const cd = m * (12 + 20) / 2 + (s.cd_offset ?? -0.25);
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
            ratio: -12 / 20
          }
        ]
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
assert swing_clear(pinion, wheel, origin=(0, 0, 14), axis=(0, 0, 1), deg=30, tol=3) >= 0.25`
  },
  {
    id: "sliding-latch",
    name: "Prismatic linear latch",
    shortName: "Linear latch",
    category: "Linear",
    summary: "Machined aluminum guide chassis with brass cylindrical guide bridge, copper sliding bolt carriage with twin guide bores, and bolted carbon-steel end bumper. Tests slide_clear across 42 mm + 2.5 mm overtravel.",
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
      description: "Shift the carbon-steel end-stop bumper along +X until the sliding bolt clears 42 mm + 2.5 mm overtravel."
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
      steps: 24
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
assert slide_clear(carriage, bumper, dir=(1, 0, 0), dist=42, tol=2.5) >= 0.80`
  },
  {
    id: "valve-flange",
    name: "Quarter-turn valve manifold",
    shortName: "Valve manifold",
    category: "Fluid",
    summary: "Four-bolt brushed-steel ANSI-style pipe flange with raised seating collar, titanium hex stem, rotating brass quarter-turn handle, and crimson stop post. Stop post at 80 deg blocks full 90 deg open.",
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
      description: "Rotate the anodized stop post until the brass lever reaches full 90 deg open with 4 deg overtravel."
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
      minClearance: 1,
      steps: 26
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
assert swing_clear(handle, stop_lug, origin=(0, 0, 32), axis=(0, 0, 1), deg=90, tol=4) >= 1.00`
  }
];

// cli/forma-kine.ts
var __dirname = path.dirname(fileURLToPath(import.meta.url));
var WASM_CANDIDATES = [
  path.resolve(__dirname, "../public/forma.wasm"),
  path.resolve(__dirname, "../dist/forma.wasm")
];
var useColor = process.stdout.isTTY && !process.env.NO_COLOR;
var c = {
  green: (s) => useColor ? `\x1B[32m${s}\x1B[0m` : s,
  red: (s) => useColor ? `\x1B[31m${s}\x1B[0m` : s,
  yellow: (s) => useColor ? `\x1B[33m${s}\x1B[0m` : s,
  cyan: (s) => useColor ? `\x1B[36m${s}\x1B[0m` : s,
  bold: (s) => useColor ? `\x1B[1m${s}\x1B[0m` : s,
  dim: (s) => useColor ? `\x1B[2m${s}\x1B[0m` : s
};
async function loadWasmBytes() {
  for (const p of WASM_CANDIDATES) {
    try {
      return await readFile(p);
    } catch {
    }
  }
  throw new Error("Could not locate forma.wasm in public/ or dist/.");
}
function parseFlags(args) {
  const positional = [];
  const flags = {};
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a.startsWith("--")) {
      const eq = a.indexOf("=");
      if (eq >= 0) {
        flags[a.slice(2, eq)] = a.slice(eq + 1);
      } else {
        const key = a.slice(2);
        const next = args[i + 1];
        if (next && !next.startsWith("--")) {
          flags[key] = next;
          i++;
        } else {
          flags[key] = true;
        }
      }
    } else {
      positional.push(a);
    }
  }
  return { positional, flags };
}
function inferJointFromCode(code, presetHint) {
  const scalars = extractScalarMap(code);
  if (presetHint) {
    const preset = MECHANISM_PRESETS.find((p) => p.id === presetHint);
    if (preset) return preset.defaultJoint(scalars);
  }
  const { contracts } = splitExecutableAndContracts(code);
  const motion = contracts.find(
    (k) => k.kind === "swing_clear" || k.kind === "slide_clear"
  );
  if (motion && motion.partA && motion.partB) {
    return {
      id: "inferred",
      label: `${motion.partA} vs ${motion.partB}`,
      kind: motion.kind === "swing_clear" ? "revolute" : "prismatic",
      movingPart: motion.partA,
      targetPart: motion.partB,
      origin: motion.origin ?? [0, 0, 0],
      axis: motion.axis ?? motion.dir ?? [0, 0, 1],
      min: motion.min ?? 0,
      max: motion.max ?? (motion.kind === "swing_clear" ? 90 : 30),
      tol: motion.tol ?? 0,
      minClearance: motion.expected ?? 0.5,
      steps: 24
    };
  }
  return null;
}
function renderAsciiChart(sweep, unit) {
  const W = 54;
  const H = 10;
  const samples = sweep.samples;
  if (samples.length === 0) return "";
  const maxD = Math.max(
    ...samples.map((s) => s.minDist),
    sweep.joint.minClearance * 1.4,
    1
  );
  const grid = Array.from({ length: H }, () => Array(W).fill(" "));
  const reqRow = Math.max(
    0,
    Math.min(H - 1, H - 1 - Math.round(sweep.joint.minClearance / maxD * (H - 1)))
  );
  for (let x = 0; x < W; x++) grid[reqRow][x] = "\xB7";
  const xMin = samples[0].value;
  const xMax = samples[samples.length - 1].value;
  const span = Math.max(1e-6, xMax - xMin);
  for (let x = 0; x < W; x++) {
    const targetV = xMin + span * x / (W - 1);
    let nearest = samples[0];
    let best = Math.abs(nearest.value - targetV);
    for (const s of samples) {
      const d = Math.abs(s.value - targetV);
      if (d < best) {
        best = d;
        nearest = s;
      }
    }
    const row = Math.max(
      0,
      Math.min(H - 1, H - 1 - Math.round(nearest.minDist / maxD * (H - 1)))
    );
    grid[row][x] = nearest.status === "intersecting" ? "X" : nearest.status === "warn" ? "!" : "\u2588";
  }
  const lines = [];
  for (let r = 0; r < H; r++) {
    const val = maxD * (1 - r / (H - 1));
    const label = val.toFixed(1).padStart(5, " ");
    const colored = grid[r].map(
      (ch) => ch === "X" ? c.red(ch) : ch === "!" ? c.yellow(ch) : ch === "\u2588" ? c.green(ch) : c.dim(ch)
    ).join("");
    lines.push(`  ${c.dim(label)} ${unit} \u2502${colored}`);
  }
  const sym = sweep.joint.kind === "revolute" ? "deg" : unit;
  lines.push(`  ${" ".repeat(6 + unit.length)} \u2514${"\u2500".repeat(W)}`);
  lines.push(
    `  ${" ".repeat(7 + unit.length)} ${xMin.toFixed(1).padEnd(18)}${sym.padEnd(18)}${xMax.toFixed(1).padStart(18)}`
  );
  return lines.join("\n");
}
function printHelp() {
  console.log(`
${c.bold("forma-kine")} \u2014 Articulation clearance, spatial contract CI gate & tolerance yield CLI

${c.bold("Usage:")}
  forma-kine check <file.forma | preset-id> [--json] [--receipt out.json]
  forma-kine sweep <file.forma | preset-id> [--json]
  forma-kine rectify <file.forma | preset-id> [--param name] [--margin 0.0] [--diff] [--write] [--json]
  forma-kine tolerance <file.forma | preset-id> [--profile fdm_precision] [--samples 28] [--seed 202612] [--json]
  forma-kine list

${c.bold("Process profiles:")}
  ${PROCESS_PROFILES.map((p) => `${p.id.padEnd(15)} +/-${p.linearTol.toFixed(2)} mm, bore shrink ${p.boreShrink.toFixed(2)} mm`).join("\n  ")}

${c.bold("Exit codes:")}
  0  All assertions / rectification passed (watertight)
  1  One or more spatial contracts failed or interference detected
  2  Input error or strict manifold rollback
`);
}
async function loadInput(target) {
  const preset = MECHANISM_PRESETS.find((p) => p.id === target);
  if (preset) {
    return { code: preset.code, name: preset.name, presetId: preset.id };
  }
  const abs = path.resolve(process.cwd(), target);
  const code = await readFile(abs, "utf-8");
  const stem = path.basename(abs, path.extname(abs));
  const matchedPreset = MECHANISM_PRESETS.find((p) => p.id === stem);
  return { code, name: path.basename(abs), filePath: abs, presetId: matchedPreset?.id };
}
async function main() {
  const [, , cmd, ...rest] = process.argv;
  if (!cmd || cmd === "-h" || cmd === "--help" || cmd === "help") {
    printHelp();
    process.exit(0);
  }
  if (cmd === "list") {
    console.log(c.bold("Built-in parametric mechanisms:"));
    for (const p of MECHANISM_PRESETS) {
      console.log(`  ${c.cyan(p.id.padEnd(16))} ${p.name.padEnd(28)} ${c.dim(p.jointLabel)}`);
    }
    process.exit(0);
  }
  const { positional, flags } = parseFlags(rest);
  const target = positional[0];
  if (!target) {
    console.error("Error: missing <file.forma | preset-id> argument.");
    process.exit(2);
  }
  const input = await loadInput(target);
  const wasmBytes = await loadWasmBytes();
  const engine = await loadForma(wasmBytes);
  const kernel = new FormaKineKernel(engine);
  const jsonOut = Boolean(flags.json);
  const preset = input.presetId ? MECHANISM_PRESETS.find((p) => p.id === input.presetId) : void 0;
  const joint = inferJointFromCode(input.code, input.presetId);
  try {
    if (cmd === "check" || cmd === "sweep") {
      const analysis = kernel.analyze(input.code, joint, {
        includeGlb: Boolean(flags.receipt) || cmd === "check"
      });
      if (!analysis.ok || !analysis.observation) {
        if (jsonOut) {
          console.log(JSON.stringify({ ok: false, error: analysis.error }, null, 2));
        } else {
          console.error(c.red(`ROLLBACK: ${analysis.error}`));
        }
        process.exit(2);
      }
      if (typeof flags.receipt === "string") {
        const receipt = await buildVerificationReceipt(
          input.presetId ?? input.name,
          input.name,
          analysis
        );
        await writeFile(path.resolve(process.cwd(), flags.receipt), JSON.stringify(receipt, null, 2));
      }
      if (jsonOut) {
        console.log(
          JSON.stringify(
            {
              ok: analysis.ok,
              allContractsPass: analysis.allContractsPass,
              unit: analysis.unit,
              evalMs: analysis.evalMs,
              tokenEstimate: analysis.tokenEstimate,
              parts: Object.keys(analysis.observation.parts),
              detectedJoints: analysis.detectedJoints,
              sweep: analysis.sweep,
              contracts: analysis.contracts.map((r) => ({
                expression: r.contract.raw,
                passed: r.passed,
                actual: r.actualLabel,
                expected: r.expectedLabel,
                delta: r.deltaLabel
              }))
            },
            null,
            2
          )
        );
      } else {
        const pCount = Object.keys(analysis.observation.parts).length;
        console.log(
          `${c.bold(input.name)} \xB7 ${pCount} watertight solids \xB7 ${analysis.evalMs} ms \xB7 ~${analysis.tokenEstimate} tokens`
        );
        if (analysis.detectedJoints.length > 0) {
          console.log(
            c.dim(
              `Auto-joints: ${analysis.detectedJoints.slice(0, 4).map((j) => `${j.partA}/${j.partB} (clr=${j.radialClearance.toFixed(2)} ${analysis.unit})`).join(", ")}`
            )
          );
        }
        if (analysis.sweep) {
          const sw = analysis.sweep;
          const sym = sw.joint.kind === "revolute" ? "deg" : analysis.unit;
          console.log(
            `
Sweep ${sw.joint.movingPart} -> ${sw.joint.targetPart} (${sw.elapsedMs} ms, ${sw.samples.length} poses, ${sw.bisectionEvals} bisect):`
          );
          console.log(
            `  minEnv=${sw.minEnvelopeDist.toFixed(3)} ${analysis.unit} | firstHit=${sw.firstHitAt !== null ? `${sw.firstHitAt.toFixed(2)} ${sym}` : "none"} | safeMax=${sw.safeMaxStroke.toFixed(1)} ${sym} | ${sw.passEnvelope ? c.green("PASS") : c.red("FAIL")}`
          );
          if (cmd === "sweep") {
            console.log("\n" + renderAsciiChart(sw, analysis.unit));
          }
        }
        if (cmd === "check" && analysis.contracts.length > 0) {
          console.log("\nSpatial contracts:");
          for (const r of analysis.contracts) {
            const tag = r.passed ? c.green("PASS") : c.red("FAIL");
            console.log(
              `  [${tag}] ${r.contract.raw}  ${c.dim(`(${r.actualLabel}, delta ${r.deltaLabel})`)}`
            );
          }
        }
        if (typeof flags.receipt === "string") {
          console.log(c.dim(`
Receipt written to ${flags.receipt}`));
        }
      }
      const pass = cmd === "sweep" ? Boolean(analysis.sweep?.passEnvelope) : analysis.allContractsPass;
      process.exit(pass ? 0 : 1);
    }
    if (cmd === "rectify") {
      if (!joint) {
        console.error("Error: no swing_clear or slide_clear assertion found to rectify.");
        process.exit(2);
      }
      const unit = parseUnit(input.code);
      const params = parseParams(input.code, unit);
      const chosenName = typeof flags.param === "string" ? flags.param : preset?.rectifyTarget.param ?? params.find((p) => p.rectifiable)?.name ?? params[0]?.name;
      const spec = params.find((p) => p.name === chosenName);
      if (!chosenName || !spec) {
        console.error(`Error: scalar parameter "${chosenName ?? ""}" not found.`);
        process.exit(2);
      }
      const rectTarget = preset && preset.rectifyTarget.param === chosenName ? preset.rectifyTarget : {
        param: chosenName,
        min: flags.min !== void 0 ? Number(flags.min) : spec.min,
        max: flags.max !== void 0 ? Number(flags.max) : spec.max,
        step: flags.step !== void 0 ? Number(flags.step) : spec.step,
        direction: spec.direction ?? "both",
        description: `Rectify ${chosenName}`
      };
      const extraMargin = flags.margin !== void 0 ? Number(flags.margin) : 0;
      const res = kernel.autoRectify(
        input.code,
        joint,
        rectTarget,
        preset?.defaultJoint,
        { includeBeforeGlb: false, extraMargin }
      );
      if (flags.write && res.success && input.filePath && res.updatedCode !== input.code) {
        await writeFile(input.filePath, res.updatedCode, "utf-8");
      }
      if (jsonOut) {
        console.log(
          JSON.stringify(
            {
              success: res.success,
              param: res.param,
              beforeValue: res.beforeValue,
              afterValue: res.afterValue,
              beforeMinDist: res.beforeMinDist,
              afterMinDist: res.afterMinDist,
              iterations: res.iterations,
              totalMs: res.totalMs,
              unifiedDiff: res.unifiedDiff,
              message: res.message
            },
            null,
            2
          )
        );
      } else {
        console.log(res.success ? c.green(`SOLVED (${res.totalMs} ms)`) : c.red(`FAILED (${res.totalMs} ms)`));
        console.log(`  ${res.message}`);
        if ((flags.diff || !flags.write) && res.unifiedDiff) {
          console.log("\n" + res.unifiedDiff);
        }
        if (flags.write && res.success && input.filePath) {
          console.log(c.dim(`
Updated ${input.filePath}`));
        }
      }
      process.exit(res.success ? 0 : 1);
    }
    if (cmd === "tolerance") {
      if (!joint) {
        console.error("Error: no articulation joint found for tolerance study.");
        process.exit(2);
      }
      const profileId = typeof flags.profile === "string" ? flags.profile : "fdm_precision";
      const profile = PROCESS_PROFILES.find((p) => p.id === profileId) ?? PROCESS_PROFILES[1];
      const samples = flags.samples !== void 0 ? Number(flags.samples) : 24;
      const seed = flags.seed !== void 0 ? Number(flags.seed) : 202612;
      const study = kernel.runToleranceStudy(input.code, joint, profile, {
        samples,
        seed,
        resolveJoint: preset?.defaultJoint
      });
      if (jsonOut) {
        console.log(JSON.stringify(study, null, 2));
      } else {
        const unit = parseUnit(input.code);
        console.log(
          `${c.bold("Tolerance stack-up")} \xB7 ${input.name} \xB7 ${profile.name} (${study.sampleCount} trials, ${study.elapsedMs} ms)`
        );
        const yColor = study.yieldPct >= 95 ? c.green : study.yieldPct >= 70 ? c.yellow : c.red;
        console.log(
          `  Yield: ${yColor(`${study.yieldPct.toFixed(1)}%`)} (${study.passCount} pass / ${study.warnCount} warn / ${study.clashCount} clash) | Cpk: ${study.cpk.toFixed(2)}`
        );
        console.log(
          `  Clearance (${unit}): mean=${study.meanDist.toFixed(3)} std=${study.stdDev.toFixed(3)} p05=${study.p05Dist.toFixed(3)} worst=${study.worstDist.toFixed(3)} req>=${study.requiredClearance.toFixed(2)}`
        );
        console.log("\n  Top variance drivers:");
        for (const s of study.sensitivities.slice(0, 5)) {
          const bar = "\u2588".repeat(Math.max(1, Math.round(s.sharePct / 4)));
          console.log(`    ${s.param.padEnd(14)} ${String(s.sharePct).padStart(3)}%  ${c.cyan(bar)}  r=${s.correlation.toFixed(2)}`);
        }
      }
      process.exit(study.yieldPct >= 95 ? 0 : 1);
    }
    console.error(`Unknown command: ${cmd}`);
    printHelp();
    process.exit(2);
  } finally {
    kernel.dispose();
  }
}
main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(2);
});
