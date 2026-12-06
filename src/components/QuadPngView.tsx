import { useEffect, useState } from "react";
import { Download, RefreshCw } from "lucide-react";
import type { FormaWorkerClient } from "../engine/client.ts";
import type { JointConfig } from "../engine/types.ts";
import { fmtNum } from "../engine/math.ts";

interface QuadPngViewProps {
  client: FormaWorkerClient | null;
  revision: number;
  joint: JointConfig | null;
  scrubValue: number;
  presetId: string;
}

const VIEWS = ["quad", "iso", "front", "top", "right", "back", "left"] as const;

export function QuadPngView({
  client,
  revision,
  joint,
  scrubValue,
  presetId,
}: QuadPngViewProps) {
  const [view, setView] = useState<(typeof VIEWS)[number]>("quad");
  const [usePosed, setUsePosed] = useState(true);
  const [imgUrl, setImgUrl] = useState<string | null>(null);
  const [meta, setMeta] = useState<{ ms: number; kb: number } | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    if (!client || revision === 0) return;
    let cancelled = false;
    let createdUrl: string | null = null;
    setLoading(true);
    setError(null);

    client
      .exportArtifact("png", {
        size: view === "quad" ? 768 : 640,
        view,
        pose: usePosed && joint ? { joint, value: scrubValue } : undefined,
      })
      .then(({ bytes, elapsedMs }) => {
        if (cancelled) return;
        const copy = new Uint8Array(bytes.byteLength);
        copy.set(bytes);
        const blob = new Blob([copy.buffer], { type: "image/png" });
        createdUrl = URL.createObjectURL(blob);
        setImgUrl((prev) => {
          if (prev) URL.revokeObjectURL(prev);
          return createdUrl;
        });
        setMeta({ ms: elapsedMs, kb: bytes.byteLength / 1024 });
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [client, revision, view, usePosed, tick]);

  const downloadPng = () => {
    if (!imgUrl) return;
    const a = document.createElement("a");
    a.href = imgUrl;
    a.download = `${presetId}-${view}.png`;
    a.click();
  };

  return (
    <div className="alt-stage">
      <div className="alt-stage-bar">
        <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
          <span style={{ fontWeight: 600 }}>Pure-Rust software rasterizer</span>
          <select
            className="select-field"
            value={view}
            onChange={(e) => setView(e.target.value as (typeof VIEWS)[number])}
            aria-label="Rasterizer camera view"
          >
            {VIEWS.map((v) => (
              <option key={v} value={v}>
                {v === "quad" ? "4-view quad studio" : `Single view: ${v}`}
              </option>
            ))}
          </select>
          <label style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: "var(--text-sm)", color: "var(--ink-secondary)", cursor: "pointer" }}>
            <input
              type="checkbox"
              checked={usePosed}
              onChange={(e) => setUsePosed(e.target.checked)}
            />
            Render at active pose ({fmtNum(scrubValue, 1)})
          </label>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          {meta && (
            <span className="mono" style={{ fontSize: "var(--text-sm)", color: "var(--ink-muted)" }}>
              {fmtNum(meta.ms, 1)} ms · {fmtNum(meta.kb, 1)} KB · zero GPU
            </span>
          )}
          <button
            type="button"
            className="btn-icon"
            onClick={() => setTick((t) => t + 1)}
            title="Re-render PNG"
            aria-label="Re-render PNG"
          >
            <RefreshCw size={14} />
          </button>
          <button
            type="button"
            className="btn-secondary"
            onClick={downloadPng}
            disabled={!imgUrl}
          >
            <Download size={14} />
            Save PNG
          </button>
        </div>
      </div>

      <div className="alt-stage-body">
        {error ? (
          <div style={{ color: "var(--clash)" }}>{error}</div>
        ) : loading && !imgUrl ? (
          <div style={{ color: "var(--ink-muted)" }}>Rasterizing inside forma.wasm...</div>
        ) : imgUrl ? (
          <img
            src={imgUrl}
            alt={`Forma pure-Rust ${view} studio render`}
            className="alt-stage-img"
            style={{ opacity: loading ? 0.65 : 1 }}
          />
        ) : null}
      </div>
    </div>
  );
}
