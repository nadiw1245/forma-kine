import { useEffect, useState } from "react";
import { Download, ZoomIn, ZoomOut } from "lucide-react";
import type { FormaWorkerClient } from "../engine/client.ts";
import type { JointConfig } from "../engine/types.ts";
import { fmtNum } from "../engine/math.ts";

interface BlueprintSvgViewProps {
  client: FormaWorkerClient | null;
  revision: number;
  joint: JointConfig | null;
  scrubValue: number;
  presetId: string;
}

export function BlueprintSvgView({
  client,
  revision,
  joint,
  scrubValue,
  presetId,
}: BlueprintSvgViewProps) {
  const [svgText, setSvgText] = useState<string>("");
  const [usePosed, setUsePosed] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [meta, setMeta] = useState<{ ms: number; kb: number } | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!client || revision === 0) return;
    let cancelled = false;
    setLoading(true);

    client
      .exportArtifact("svg", {
        pose: usePosed && joint ? { joint, value: scrubValue } : undefined,
      })
      .then(({ bytes, elapsedMs }) => {
        if (cancelled) return;
        const decoded = new TextDecoder("utf-8").decode(bytes);
        setSvgText(decoded);
        setMeta({ ms: elapsedMs, kb: bytes.byteLength / 1024 });
      })
      .catch((err) => {
        if (!cancelled) console.error(err);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [client, revision, usePosed]);

  const downloadSvg = () => {
    if (!svgText) return;
    const blob = new Blob([svgText], { type: "image/svg+xml;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${presetId}-blueprint.svg`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="alt-stage">
      <div className="alt-stage-bar">
        <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
          <span style={{ fontWeight: 600 }}>Orthographic vector blueprint (1200x900)</span>
          <label style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: "var(--text-sm)", color: "var(--ink-secondary)", cursor: "pointer" }}>
            <input
              type="checkbox"
              checked={usePosed}
              onChange={(e) => setUsePosed(e.target.checked)}
            />
            Draw active pose ({fmtNum(scrubValue, 1)})
          </label>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          {meta && (
            <span className="mono" style={{ fontSize: "var(--text-sm)", color: "var(--ink-muted)" }}>
              {fmtNum(meta.ms, 1)} ms · {fmtNum(meta.kb, 0)} KB
            </span>
          )}
          <button
            type="button"
            className="btn-icon"
            onClick={() => setZoom((z) => Math.max(0.6, Number((z - 0.2).toFixed(1))))}
            aria-label="Zoom out blueprint"
          >
            <ZoomOut size={14} />
          </button>
          <span className="mono" style={{ fontSize: "var(--text-sm)", minWidth: 42, textAlign: "center" }}>
            {Math.round(zoom * 100)}%
          </span>
          <button
            type="button"
            className="btn-icon"
            onClick={() => setZoom((z) => Math.min(2.2, Number((z + 0.2).toFixed(1))))}
            aria-label="Zoom in blueprint"
          >
            <ZoomIn size={14} />
          </button>
          <button
            type="button"
            className="btn-secondary"
            onClick={downloadSvg}
            disabled={!svgText}
          >
            <Download size={14} />
            Save SVG
          </button>
        </div>
      </div>

      <div className="alt-stage-body" style={{ alignItems: zoom > 1 ? "flex-start" : "center" }}>
        {loading && !svgText ? (
          <div style={{ color: "var(--ink-muted)" }}>Drafting SVG blueprint inside forma.wasm...</div>
        ) : (
          <div
            className="svg-sheet"
            style={{ transform: `scale(${zoom})`, opacity: loading ? 0.65 : 1 }}
            dangerouslySetInnerHTML={{ __html: svgText }}
          />
        )}
      </div>
    </div>
  );
}
