import { useMemo, useRef } from "react";
import { Play, Upload } from "lucide-react";
import type { BuildAnalysis, ContractResult } from "../engine/types.ts";

interface FormaCodeEditorProps {
  value: string;
  onChange: (next: string) => void;
  onRun: (code: string) => void;
  onPickFile: (file: File) => void;
  analysis: BuildAnalysis | null;
  busy: boolean;
}

const KEYWORDS = new Set(["units", "def", "for", "in", "range", "assert", "true", "false"]);
const PRIMITIVES = new Set([
  "box",
  "cyl",
  "cone",
  "sphere",
  "torus",
  "pipe",
  "gear",
  "revolve",
  "loft",
  "thread",
  "arc_tube",
  "tube",
  "extrude2d",
  "sweep",
  "text3d",
  "load",
]);
const OPS = new Set([
  "add",
  "cut",
  "intersect",
  "bevel",
  "shell",
  "subsurf",
  "extrude",
  "inset",
  "mirror",
  "move",
  "rot",
  "scale",
  "on",
  "align",
  "align_z0",
  "mat",
  "color",
  "decimate",
  "remesh",
  "deform",
  "clearance",
  "section",
  "watertight",
  "grounded",
  "no_intersections",
  "section_loops",
  "wall_min",
  "swing_clear",
  "slide_clear",
]);
const SELECTORS = new Set([
  "vertical",
  "horizontal",
  "top_rim",
  "bottom_rim",
  "outer_rim",
  "sharp",
  "top",
  "bottom",
  "sides",
  "all",
  "x",
  "y",
  "z",
  "pi",
  "sin",
  "cos",
  "sqrt",
]);

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function highlightLine(line: string): string {
  // Split comment outside quotes
  let inStr: string | null = null;
  let commentIdx = -1;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inStr) {
      if (ch === inStr && line[i - 1] !== "\\") inStr = null;
    } else if (ch === '"' || ch === "'") {
      inStr = ch;
    } else if (ch === "#") {
      commentIdx = i;
      break;
    }
  }
  const codePart = commentIdx >= 0 ? line.slice(0, commentIdx) : line;
  const commentPart = commentIdx >= 0 ? line.slice(commentIdx) : "";

  const tokenRe = /("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|\b\d+(?:\.\d+)?\b|\b[a-zA-Z_][a-zA-Z0-9_]*\b|\||>=|<=|==)/g;
  let out = "";
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = tokenRe.exec(codePart)) !== null) {
    if (m.index > last) out += escapeHtml(codePart.slice(last, m.index));
    const tok = m[0];
    if (tok.startsWith('"') || tok.startsWith("'")) {
      out += `<span class="tok-str">${escapeHtml(tok)}</span>`;
    } else if (/^\d/.test(tok)) {
      out += `<span class="tok-num">${tok}</span>`;
    } else if (tok === "|") {
      out += `<span class="tok-pipe">|</span>`;
    } else if (tok === ">=" || tok === "<=" || tok === "==") {
      out += `<span class="tok-op">${escapeHtml(tok)}</span>`;
    } else if (KEYWORDS.has(tok)) {
      out += `<span class="tok-kw">${tok}</span>`;
    } else if (PRIMITIVES.has(tok)) {
      out += `<span class="tok-prim">${tok}</span>`;
    } else if (OPS.has(tok)) {
      out += `<span class="tok-fn">${tok}</span>`;
    } else if (SELECTORS.has(tok)) {
      out += `<span class="tok-sel">${tok}</span>`;
    } else {
      out += escapeHtml(tok);
    }
    last = m.index + tok.length;
  }
  if (last < codePart.length) out += escapeHtml(codePart.slice(last));

  if (commentPart) {
    const isParam = commentPart.includes("@param");
    out += `<span class="${isParam ? "tok-meta" : "tok-cmt"}">${escapeHtml(commentPart)}</span>`;
  }
  return out || "&nbsp;";
}

export function FormaCodeEditor({
  value,
  onChange,
  onRun,
  onPickFile,
  analysis,
  busy,
}: FormaCodeEditorProps) {
  const preRef = useRef<HTMLPreElement>(null);
  const gutterRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const lines = useMemo(() => value.split("\n"), [value]);
  const contractByLine = useMemo(() => {
    const map = new Map<number, ContractResult>();
    for (const c of analysis?.contracts ?? []) {
      map.set(c.contract.lineIndex, c);
    }
    return map;
  }, [analysis?.contracts]);

  const highlightedHtml = useMemo(
    () => lines.map((l) => highlightLine(l)).join("\n") + "\n",
    [lines]
  );

  const syncScroll = (el: HTMLTextAreaElement) => {
    if (preRef.current) {
      preRef.current.scrollTop = el.scrollTop;
      preRef.current.scrollLeft = el.scrollLeft;
    }
    if (gutterRef.current) {
      gutterRef.current.scrollTop = el.scrollTop;
    }
  };

  return (
    <div className="code-pane">
      <div className="code-toolbar">
        <span
          className="mono"
          style={{ whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", minWidth: 0 }}
          title="Press Ctrl+Enter (or Cmd+Enter) to evaluate"
        >
          ~{analysis?.tokenEstimate ?? 0} tok
        </span>
        <div style={{ display: "flex", alignItems: "center", gap: 6, flexShrink: 0 }}>
          <input
            ref={fileRef}
            type="file"
            accept=".forma,.stl,.obj,.glb,.txt"
            style={{ display: "none" }}
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) onPickFile(f);
              e.target.value = "";
            }}
          />
          <button
            type="button"
            className="btn-secondary"
            style={{ padding: "4px 8px" }}
            onClick={() => fileRef.current?.click()}
            title="Import .forma script or .stl/.glb/.obj mesh"
          >
            <Upload size={12} />
            Open
          </button>
          <button
            type="button"
            className="btn-primary"
            style={{ padding: "4px 10px" }}
            onClick={() => onRun(value)}
            disabled={busy}
          >
            <Play size={12} fill="currentColor" />
            Eval
          </button>
        </div>
      </div>

      <div className="hl-editor-wrap">
        <div className="hl-gutter" ref={gutterRef} aria-hidden="true">
          {lines.map((_, idx) => {
            const c = contractByLine.get(idx);
            return (
              <div
                key={idx}
                className={`hl-gutter-line ${
                  c ? (c.passed ? "is-pass" : "is-fail") : ""
                }`}
              >
                {idx + 1}
              </div>
            );
          })}
        </div>

        <div className="hl-surface">
          <pre
            ref={preRef}
            className="hl-pre"
            aria-hidden="true"
            dangerouslySetInnerHTML={{ __html: highlightedHtml }}
          />
          <textarea
            className="hl-textarea"
            spellCheck={false}
            autoCapitalize="off"
            autoComplete="off"
            value={value}
            onChange={(e) => onChange(e.target.value)}
            onScroll={(e) => syncScroll(e.currentTarget)}
            onKeyDown={(e) => {
              if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
                e.preventDefault();
                onRun(value);
              }
            }}
            aria-label="Forma-Pipe script source editor"
          />
        </div>
      </div>

      {analysis && !analysis.ok && analysis.error && (
        <div className="code-error" role="alert">
          Strict rollback: {analysis.error}
        </div>
      )}
    </div>
  );
}
