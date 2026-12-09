import { useEffect, useRef, useState } from "react";
import {
  Box,
  ChevronDown,
  Download,
  FileCode2,
  FileJson,
  Grid2x2,
  Link2,
  Network,
  Ruler,
} from "lucide-react";
import type { BuildAnalysis, MechanismPreset } from "../engine/types.ts";

export type StageViewMode = "3d" | "png" | "svg" | "graph";

export type ExportFormat =
  | "glb"
  | "step"
  | "3mf"
  | "stl"
  | "obj"
  | "svg"
  | "png"
  | "forma"
  | "receipt";

interface TopBarProps {
  presets: MechanismPreset[];
  activePresetId: string;
  onSelectPreset: (id: string) => void;
  stageView: StageViewMode;
  onChangeStageView: (mode: StageViewMode) => void;
  analysis: BuildAnalysis | null;
  busy: boolean;
  onExport: (format: ExportFormat) => void;
  onShareLink: () => void;
}

const VIEW_ITEMS: Array<{
  id: StageViewMode;
  label: string;
  mobileLabel: string;
  icon: typeof Box;
}> = [
  { id: "3d", label: "3D viewport", mobileLabel: "3D", icon: Box },
  { id: "png", label: "Quad PNG", mobileLabel: "Quad PNG", icon: Grid2x2 },
  { id: "svg", label: "Blueprint SVG", mobileLabel: "SVG", icon: Ruler },
  { id: "graph", label: "Contact graph", mobileLabel: "Graph", icon: Network },
];

export function TopBar({
  presets,
  activePresetId,
  onSelectPreset,
  stageView,
  onChangeStageView,
  analysis,
  busy,
  onExport,
  onShareLink,
}: TopBarProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const onDocClick = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMenuOpen(false);
    };
    document.addEventListener("mousedown", onDocClick);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDocClick);
      document.removeEventListener("keydown", onKey);
    };
  }, [menuOpen]);

  const partEntries = analysis?.observation ? Object.entries(analysis.observation.parts) : [];
  const wtCount = partEntries.filter(
    ([, inv]) => inv.watertight && inv.non_manifold_edges === 0
  ).length;
  const passedContracts = analysis?.contracts.filter((c) => c.passed).length ?? 0;
  const totalContracts = analysis?.contracts.length ?? 0;

  const chooseExport = (fmt: ExportFormat) => {
    setMenuOpen(false);
    onExport(fmt);
  };

  return (
    <>
      <header className="topbar">
        <div className="topbar-left">
          <div className="brand">
            <svg
              className="brand-mark"
              viewBox="0 0 28 28"
              fill="none"
              aria-hidden="true"
            >
              <rect x="1.5" y="1.5" width="25" height="25" rx="5.5" fill="#131821" />
              <path
                d="M7 19.5A8.5 8.5 0 0 1 19.8 10.2"
                stroke="#6ca0ff"
                strokeWidth="2"
                strokeLinecap="round"
                strokeDasharray="2.5 2.5"
              />
              <circle cx="9.5" cy="19.5" r="2.7" fill="#ffffff" />
              <line
                x1="11.5"
                y1="17.8"
                x2="20"
                y2="10.2"
                stroke="#ffffff"
                strokeWidth="2.4"
                strokeLinecap="round"
              />
              <circle cx="20.4" cy="9.9" r="2.1" fill="#1456d8" stroke="#ffffff" strokeWidth="1.2" />
            </svg>
            <span className="brand-wordmark">
              Forma <span>Kine</span>
            </span>
          </div>

          <div className="topbar-divider" />

          <div className="preset-select-wrap">
            <label
              htmlFor="mechanism-select"
              style={{ position: "absolute", width: 1, height: 1, overflow: "hidden" }}
            >
              Select mechanism preset
            </label>
            <select
              id="mechanism-select"
              className="select-field"
              value={activePresetId}
              onChange={(e) => onSelectPreset(e.target.value)}
              disabled={busy}
            >
              {presets.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </div>
        </div>

        <nav className="topbar-views" aria-label="Viewport output mode">
          <div className="segmented" role="tablist">
            {VIEW_ITEMS.map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={stageView === id}
                onClick={() => onChangeStageView(id)}
              >
                <Icon size={14} strokeWidth={1.9} />
                {label}
              </button>
            ))}
          </div>
        </nav>

        <div className="topbar-right">
          {analysis?.ok && (
            <div className="status-summary tabular" aria-live="polite">
              <span className="status-wt">
                {wtCount}/{partEntries.length} watertight
              </span>
              {totalContracts > 0 && (
                <span
                  className={
                    passedContracts === totalContracts
                      ? "status-text-clear"
                      : "status-text-clash"
                  }
                >
                  {passedContracts}/{totalContracts} pass
                </span>
              )}
            </div>
          )}

          <a
            href="https://github.com/nadiw1245/forma-kine"
            target="_blank"
            rel="noopener noreferrer"
            className="btn-icon"
            title="View source & star on GitHub"
            aria-label="View source on GitHub"
          >
            <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              <path d="M12 .5C5.65.5.5 5.65.5 12c0 5.08 3.29 9.39 7.86 10.91.58.11.79-.25.79-.56 0-.28-.01-1.02-.02-2-3.2.7-3.88-1.54-3.88-1.54-.52-1.33-1.28-1.69-1.28-1.69-1.05-.72.08-.7.08-.7 1.16.08 1.77 1.19 1.77 1.19 1.03 1.77 2.7 1.26 3.36.96.1-.75.4-1.26.73-1.55-2.55-.29-5.24-1.28-5.24-5.69 0-1.26.45-2.28 1.19-3.09-.12-.29-.52-1.46.11-3.05 0 0 .97-.31 3.18 1.18a11.08 11.08 0 0 1 5.8 0c2.21-1.49 3.18-1.18 3.18-1.18.63 1.59.23 2.76.11 3.05.74.81 1.19 1.83 1.19 3.09 0 4.42-2.69 5.39-5.26 5.68.41.36.78 1.07.78 2.15 0 1.55-.01 2.8-.01 3.18 0 .31.21.68.8.56A11.51 11.51 0 0 0 23.5 12C23.5 5.65 18.35.5 12 .5Z" />
            </svg>
          </a>

          <button
            type="button"
            className="btn-icon"
            onClick={onShareLink}
            title="Copy shareable design URL"
            aria-label="Copy shareable design URL"
          >
            <Link2 size={14} strokeWidth={2} />
          </button>

          <div className="dropdown-wrap" ref={menuRef}>
            <button
              type="button"
              className="btn-secondary"
              onClick={() => setMenuOpen((v) => !v)}
              disabled={!analysis?.ok || busy}
              aria-expanded={menuOpen}
              aria-haspopup="menu"
            >
              <Download size={14} strokeWidth={2} />
              Export
              <ChevronDown size={13} strokeWidth={2} />
            </button>
            {menuOpen && (
              <div className="dropdown-menu" role="menu">
                <button type="button" className="dropdown-item" role="menuitem" onClick={() => chooseExport("glb")}>
                  <span>glTF 2.0 binary (PBR)</span>
                  <span className="dropdown-item-ext">.glb</span>
                </button>
                <button type="button" className="dropdown-item" role="menuitem" onClick={() => chooseExport("step")}>
                  <span>STEP AP214 solid</span>
                  <span className="dropdown-item-ext">.step</span>
                </button>
                <button type="button" className="dropdown-item" role="menuitem" onClick={() => chooseExport("3mf")}>
                  <span>3MF slicer assembly</span>
                  <span className="dropdown-item-ext">.3mf</span>
                </button>
                <button type="button" className="dropdown-item" role="menuitem" onClick={() => chooseExport("stl")}>
                  <span>Binary STL mesh</span>
                  <span className="dropdown-item-ext">.stl</span>
                </button>
                <button type="button" className="dropdown-item" role="menuitem" onClick={() => chooseExport("obj")}>
                  <span>Wavefront OBJ</span>
                  <span className="dropdown-item-ext">.obj</span>
                </button>
                <div className="dropdown-sep" />
                <button type="button" className="dropdown-item" role="menuitem" onClick={() => chooseExport("svg")}>
                  <span>Engineering blueprint</span>
                  <span className="dropdown-item-ext">.svg</span>
                </button>
                <button type="button" className="dropdown-item" role="menuitem" onClick={() => chooseExport("png")}>
                  <span>Quad studio render</span>
                  <span className="dropdown-item-ext">.png</span>
                </button>
                <div className="dropdown-sep" />
                <button type="button" className="dropdown-item" role="menuitem" onClick={() => chooseExport("forma")}>
                  <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                    <FileCode2 size={13} /> Forma-Pipe script
                  </span>
                  <span className="dropdown-item-ext">.forma</span>
                </button>
                <button type="button" className="dropdown-item" role="menuitem" onClick={() => chooseExport("receipt")}>
                  <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                    <FileJson size={13} /> Verification receipt
                  </span>
                  <span className="dropdown-item-ext">.json</span>
                </button>
              </div>
            )}
          </div>
        </div>
      </header>

      <nav className="mobile-nav" aria-label="Mobile viewport mode">
        <div className="segmented" role="tablist" style={{ width: "100%", justifyContent: "space-between" }}>
          {VIEW_ITEMS.map(({ id, mobileLabel, icon: Icon }) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={stageView === id}
              onClick={() => onChangeStageView(id)}
              style={{ flex: 1, justifyContent: "center", padding: "6px 6px" }}
            >
              <Icon size={13} strokeWidth={1.9} />
              {mobileLabel}
            </button>
          ))}
        </div>
      </nav>
    </>
  );
}
