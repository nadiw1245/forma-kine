import { useState } from "react";
import { Check, Code2, Copy, RotateCcw, SlidersHorizontal, Terminal } from "lucide-react";
import type { BuildAnalysis, MechanismPreset, ParamSpec } from "../engine/types.ts";
import { fmtNum } from "../engine/math.ts";
import { FormaCodeEditor } from "./FormaCodeEditor.tsx";

interface LeftPaneProps {
  preset: MechanismPreset;
  code: string;
  draftCode: string;
  onChangeDraftCode: (next: string) => void;
  onRunCode: (nextCode: string) => void;
  onPickFile: (file: File) => void;
  params: ParamSpec[];
  onParamInput: (name: string, value: number) => void;
  onResetPreset: () => void;
  analysis: BuildAnalysis | null;
  busy: boolean;
}

export function LeftPane({
  preset,
  code,
  draftCode,
  onChangeDraftCode,
  onRunCode,
  onPickFile,
  params,
  onParamInput,
  onResetPreset,
  analysis,
  busy,
}: LeftPaneProps) {
  const [tab, setTab] = useState<"params" | "code">("params");
  const [copiedCmd, setCopiedCmd] = useState<string | null>(null);
  const isDirty = draftCode !== code;

  const partValues = analysis?.observation ? Object.values(analysis.observation.parts) : [];
  const totalVol = partValues.reduce((sum, p) => sum + p.volume, 0);
  const totalFaces = partValues.reduce((sum, p) => sum + p.faces, 0);
  const totalVerts = partValues.reduce((sum, p) => sum + p.verts, 0);
  const estBpyTokens = analysis ? Math.round(analysis.tokenEstimate * 3.49) : 0;

  const cliSnippet = `npx forma-kine check examples/${preset.id}.forma\nnpx forma-kine rectify examples/${preset.id}.forma --diff\nnpx forma-kine tolerance examples/${preset.id}.forma --profile fdm_precision`;

  const mcpSnippet = JSON.stringify(
    {
      mcpServers: {
        "forma-kine": {
          command: "node",
          args: ["bin/forma-kine-mcp.mjs"],
        },
      },
    },
    null,
    2
  );

  const copyText = (key: string, text: string) => {
    navigator.clipboard?.writeText(text).then(() => {
      setCopiedCmd(key);
      window.setTimeout(() => setCopiedCmd((k) => (k === key ? null : k)), 1800);
    });
  };

  return (
    <aside className="pane pane-left" aria-label="Parameters and Forma-Pipe editor">
      <div className="pane-tabs" role="tablist">
        <button
          type="button"
          className="pane-tab"
          role="tab"
          aria-selected={tab === "params"}
          onClick={() => setTab("params")}
        >
          <SlidersHorizontal size={14} strokeWidth={1.9} />
          Parameters
        </button>
        <button
          type="button"
          className="pane-tab"
          role="tab"
          aria-selected={tab === "code"}
          onClick={() => setTab("code")}
        >
          <Code2 size={14} strokeWidth={1.9} />
          Forma-Pipe{isDirty ? " *" : ""}
        </button>
      </div>

      {tab === "params" ? (
        <div className="pane-scroll">
          <div className="section-block">
            <div className="row-between" style={{ marginBottom: 4 }}>
              <h1 className="section-heading" style={{ margin: 0 }}>
                {preset.shortName}
              </h1>
              <button
                type="button"
                className="btn-text-link"
                onClick={onResetPreset}
                disabled={busy}
                title="Restore initial preset parameters"
              >
                <RotateCcw size={13} />
                Reset
              </button>
            </div>
            <p className="section-sub" style={{ marginBottom: 0 }}>
              {preset.summary}
            </p>
          </div>

          <div className="section-block">
            <h2 className="section-heading">Parametric dimensions</h2>
            {params.length === 0 ? (
              <p className="section-sub">
                Add top-level scalar lines in Forma-Pipe (for example <code className="mono">wall_t = 3.2</code>) to control them live here.
              </p>
            ) : (
              <div>
                {params.map((p) => (
                  <div className="param-row" key={p.name}>
                    <div className="row-between">
                      <label htmlFor={`param-${p.name}`} className="param-label">
                        <span>{p.label}</span>
                      </label>
                      <span className="param-value">
                        {fmtNum(p.value, p.step < 0.1 ? 2 : p.step < 1 ? 1 : 0)} {p.unit}
                      </span>
                    </div>
                    <div className="param-code-sub mono">{p.name}</div>
                    <input
                      id={`param-${p.name}`}
                      type="range"
                      className="studio-slider"
                      min={p.min}
                      max={p.max}
                      step={p.step}
                      value={p.value}
                      onChange={(e) => onParamInput(p.name, Number(e.target.value))}
                    />
                  </div>
                ))}
              </div>
            )}
          </div>

          {analysis?.ok && (
            <div className="section-block">
              <h2 className="section-heading">Kernel telemetry</h2>
              <div className="metric-grid">
                <div>
                  <div className="metric-cell-label">WASM eval</div>
                  <div className="metric-cell-val">{fmtNum(analysis.evalMs, 1)} ms</div>
                </div>
                <div>
                  <div className="metric-cell-label">Script tokens</div>
                  <div className="metric-cell-val">~{analysis.tokenEstimate}</div>
                </div>
                <div>
                  <div className="metric-cell-label">Mesh faces</div>
                  <div className="metric-cell-val">{totalFaces.toLocaleString()}</div>
                </div>
                <div>
                  <div className="metric-cell-label">Solid volume</div>
                  <div className="metric-cell-val">
                    {totalVol >= 1000
                      ? `${fmtNum(totalVol / 1000, 1)} cm3`
                      : `${fmtNum(totalVol, 1)} ${analysis.unit}3`}
                  </div>
                </div>
              </div>
              <p className="section-sub" style={{ marginBottom: 0 }}>
                {totalVerts.toLocaleString()} vertices across {partValues.length} closed solids. Equivalent imperative bpy averages ~{estBpyTokens} tokens (3.49x benchmark ratio).
              </p>
            </div>
          )}

          <div className="section-block">
            <details>
              <summary
                style={{
                  cursor: "pointer",
                  fontSize: "var(--text-sm)",
                  fontWeight: 600,
                  color: "var(--ink)",
                  display: "flex",
                  alignItems: "center",
                  gap: 6,
                }}
              >
                <Terminal size={13} />
                Run headless CLI &amp; MCP server
              </summary>
              <div style={{ marginTop: 8, display: "flex", flexDirection: "column", gap: 8 }}>
                <div className="snippet-box">
                  <div className="row-between" style={{ marginBottom: 4 }}>
                    <span className="mono" style={{ color: "var(--ink-muted)" }}>CLI / CI gate</span>
                    <button
                      type="button"
                      className="btn-text-link"
                      style={{ padding: 0 }}
                      onClick={() => copyText("cli", cliSnippet)}
                    >
                      {copiedCmd === "cli" ? <Check size={12} /> : <Copy size={12} />}
                      {copiedCmd === "cli" ? "Copied" : "Copy"}
                    </button>
                  </div>
                  <pre className="snippet-pre">{cliSnippet}</pre>
                </div>
                <div className="snippet-box">
                  <div className="row-between" style={{ marginBottom: 4 }}>
                    <span className="mono" style={{ color: "var(--ink-muted)" }}>MCP stdio (3 tools)</span>
                    <button
                      type="button"
                      className="btn-text-link"
                      style={{ padding: 0 }}
                      onClick={() => copyText("mcp", mcpSnippet)}
                    >
                      {copiedCmd === "mcp" ? <Check size={12} /> : <Copy size={12} />}
                      {copiedCmd === "mcp" ? "Copied" : "Copy"}
                    </button>
                  </div>
                  <pre className="snippet-pre">{mcpSnippet}</pre>
                </div>
              </div>
            </details>
          </div>
        </div>
      ) : (
        <FormaCodeEditor
          value={draftCode}
          onChange={onChangeDraftCode}
          onRun={onRunCode}
          onPickFile={onPickFile}
          analysis={analysis}
          busy={busy}
        />
      )}
    </aside>
  );
}
