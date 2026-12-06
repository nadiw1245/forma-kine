import { useEffect, useState } from "react";
import { Grid3x3, Loader2, Sparkles } from "lucide-react";
import type {
  DesignSpaceCell,
  DesignSpaceResult,
  ModelUnit,
  ParamSpec,
} from "../engine/types.ts";
import { fmtNum } from "../engine/math.ts";

interface DesignSpacePanelProps {
  params: ParamSpec[];
  defaultAxes: [string, string];
  unit: ModelUnit;
  result: DesignSpaceResult | null;
  running: boolean;
  progress: { done: number; total: number } | null;
  onRunMap: (paramX: string, paramY: string, gridSize: number) => void;
  onSelectCell: (paramX: string, xVal: number, paramY: string, yVal: number) => void;
  disabled: boolean;
}

function cellColor(cell: DesignSpaceCell, maxClear: number, req: number): string {
  if (cell.status === "invalid") return "#d6dce5";
  if (cell.status === "intersecting") return "#c42727";
  if (cell.status === "warn") {
    const t = Math.max(0, Math.min(1, cell.minDist / Math.max(0.01, req)));
    return t < 0.5 ? "#d97706" : "#e5a00d";
  }
  const span = Math.max(0.2, maxClear - req);
  const t = Math.max(0, Math.min(1, (cell.minDist - req) / span));
  // Smooth crisp emerald gradient
  const r = Math.round(52 - t * 41);
  const g = Math.round(179 - t * 62);
  const b = Math.round(124 - t * 49);
  return `rgb(${r}, ${g}, ${b})`;
}

export function DesignSpacePanel({
  params,
  defaultAxes,
  unit,
  result,
  running,
  progress,
  onRunMap,
  onSelectCell,
  disabled,
}: DesignSpacePanelProps) {
  const [paramX, setParamX] = useState(defaultAxes[0] ?? params[0]?.name ?? "");
  const [paramY, setParamY] = useState(defaultAxes[1] ?? params[1]?.name ?? "");
  const [gridSize, setGridSize] = useState(6);
  const [hovered, setHovered] = useState<DesignSpaceCell | null>(null);

  useEffect(() => {
    const names = new Set(params.map((p) => p.name));
    if (defaultAxes[0] && names.has(defaultAxes[0])) setParamX(defaultAxes[0]);
    else if (params[0] && !names.has(paramX)) setParamX(params[0].name);

    if (defaultAxes[1] && names.has(defaultAxes[1])) setParamY(defaultAxes[1]);
    else if (params[1] && !names.has(paramY)) setParamY(params[1].name);
  }, [defaultAxes[0], defaultAxes[1], params.length]);

  const canRun = params.length >= 2 && paramX && paramY && paramX !== paramY;

  const maxClear = result
    ? Math.max(...result.cells.map((c) => c.minDist), result.requiredClearance + 1)
    : 1;

  return (
    <>
      <div className="section-block">
        <h2 className="section-heading">2D feasibility heatmap</h2>
        <p className="section-sub">
          Evaluate a parametric grid through strict <code className="mono">forma.wasm</code> CSG and BVH clearance sweeps. Click any cell to morph the 3D assembly.
        </p>

        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
          <label className="field-label">
            X-axis parameter
            <select
              className="select-field"
              value={paramX}
              onChange={(e) => setParamX(e.target.value)}
              disabled={running || disabled}
            >
              {params.map((p) => (
                <option key={p.name} value={p.name}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
          <label className="field-label">
            Y-axis parameter
            <select
              className="select-field"
              value={paramY}
              onChange={(e) => setParamY(e.target.value)}
              disabled={running || disabled}
            >
              {params
                .filter((p) => p.name !== paramX)
                .map((p) => (
                  <option key={p.name} value={p.name}>
                    {p.name}
                  </option>
                ))}
            </select>
          </label>
        </div>

        <div style={{ display: "flex", gap: 8, marginTop: 10, alignItems: "center" }}>
          <select
            className="select-field"
            style={{ width: 98 }}
            value={gridSize}
            onChange={(e) => setGridSize(Number(e.target.value))}
            disabled={running || disabled}
            aria-label="Grid resolution"
          >
            <option value={5}>5x5 (25)</option>
            <option value={6}>6x6 (36)</option>
            <option value={7}>7x7 (49)</option>
          </select>

          <button
            type="button"
            className="btn-primary"
            style={{ flex: 1 }}
            onClick={() => onRunMap(paramX, paramY, gridSize)}
            disabled={!canRun || running || disabled}
          >
            {running ? (
              <>
                <Loader2 size={14} style={{ animation: "spin 0.9s linear infinite" }} />
                Mapping {progress ? `${progress.done}/${progress.total}` : "..."}
              </>
            ) : (
              <>
                <Grid3x3 size={14} />
                Map design space
              </>
            )}
          </button>
        </div>

        {running && progress && (
          <div className="progress-track" style={{ marginTop: 8 }}>
            <div
              className="progress-fill"
              style={{ width: `${Math.round((progress.done / Math.max(1, progress.total)) * 100)}%` }}
            />
          </div>
        )}
      </div>

      {result && (
        <div className="section-block">
          <div className="row-between" style={{ marginBottom: 6 }}>
            <span style={{ fontWeight: 600 }}>
              {result.feasibleCount}/{result.totalCount} feasible ({fmtNum(result.feasiblePct, 0)}%)
            </span>
            <span className="mono" style={{ fontSize: "var(--text-sm)", color: "var(--ink-muted)" }}>
              {fmtNum(result.elapsedMs / 1000, 2)} s
            </span>
          </div>

          {(() => {
            const nX = result.xValues.length;
            const nY = result.yValues.length;
            const W = 324;
            const H = 266;
            const padL = 44;
            const padR = 10;
            const padT = 10;
            const padB = 34;
            const cw = (W - padL - padR) / nX;
            const ch = (H - padT - padB) / nY;

            // Locate current design crosshair in grid coords
            const x0 = result.xValues[0];
            const x1 = result.xValues[nX - 1];
            const y0 = result.yValues[0];
            const y1 = result.yValues[nY - 1];
            const cxFrac = Math.max(0, Math.min(1, (result.currentX - x0) / Math.max(1e-6, x1 - x0)));
            const cyFrac = Math.max(0, Math.min(1, (result.currentY - y0) / Math.max(1e-6, y1 - y0)));
            const crossX = padL + cw * 0.5 + cxFrac * cw * (nX - 1);
            const crossY = padT + (nY - 0.5) * ch - cyFrac * ch * (nY - 1);

            return (
              <svg
                viewBox={`0 0 ${W} ${H}`}
                style={{
                  width: "100%",
                  height: "auto",
                  display: "block",
                  background: "#ffffff",
                  border: "1px solid var(--border)",
                  borderRadius: 6,
                }}
                role="img"
                aria-label={`2D feasibility heatmap of ${result.paramX} versus ${result.paramY}`}
                onMouseLeave={() => setHovered(null)}
              >
                {result.cells.map((cell) => {
                  const x = padL + cell.ix * cw;
                  // iy=0 at bottom, iy=nY-1 at top
                  const y = padT + (nY - 1 - cell.iy) * ch;
                  const bg = cellColor(cell, maxClear, result.requiredClearance);
                  const isOpt =
                    result.optimalCell &&
                    result.optimalCell.ix === cell.ix &&
                    result.optimalCell.iy === cell.iy;
                  const isLight =
                    result.lightestCell &&
                    result.lightestCell.ix === cell.ix &&
                    result.lightestCell.iy === cell.iy;
                  const isHov = hovered && hovered.ix === cell.ix && hovered.iy === cell.iy;
                  return (
                    <g
                      key={`${cell.ix}-${cell.iy}`}
                      style={{ cursor: cell.status === "invalid" ? "not-allowed" : "pointer" }}
                      onMouseEnter={() => setHovered(cell)}
                      onClick={() => {
                        if (cell.status !== "invalid") {
                          onSelectCell(result.paramX, cell.xVal, result.paramY, cell.yVal);
                        }
                      }}
                    >
                      <rect
                        x={x + 1}
                        y={y + 1}
                        width={cw - 2}
                        height={ch - 2}
                        rx={2.5}
                        fill={bg}
                        stroke={isHov ? "#131821" : isOpt ? "#ffffff" : "none"}
                        strokeWidth={isHov ? 2 : isOpt ? 1.8 : 0}
                      />
                      <text
                        x={x + cw / 2}
                        y={y + ch / 2 + 3.5}
                        textAnchor="middle"
                        fontSize={nX >= 7 ? "8.5" : "9.5"}
                        fontWeight="600"
                        fontFamily="IBM Plex Mono, monospace"
                        fill={cell.status === "invalid" ? "#525e70" : "#ffffff"}
                        pointerEvents="none"
                      >
                        {cell.status === "invalid"
                          ? "ERR"
                          : cell.status === "intersecting"
                            ? "HIT"
                            : fmtNum(cell.minDist, cell.minDist >= 10 ? 0 : 1)}
                      </text>
                      {isLight && (
                        <circle
                          cx={x + cw - 6}
                          cy={y + 6}
                          r={2.8}
                          fill="#fde047"
                          stroke="#131821"
                          strokeWidth={0.8}
                          pointerEvents="none"
                        />
                      )}
                    </g>
                  );
                })}

                {/* Current design point crosshair */}
                <g pointerEvents="none">
                  <circle
                    cx={crossX}
                    cy={crossY}
                    r={6}
                    fill="none"
                    stroke="#131821"
                    strokeWidth={2}
                  />
                  <circle
                    cx={crossX}
                    cy={crossY}
                    r={4.2}
                    fill="none"
                    stroke="#ffffff"
                    strokeWidth={1.5}
                  />
                </g>

                {/* X-axis tick labels */}
                {[0, Math.floor((nX - 1) / 2), nX - 1].map((ix) => (
                  <text
                    key={`x-${ix}`}
                    x={padL + ix * cw + cw / 2}
                    y={H - 18}
                    textAnchor="middle"
                    fontSize="9.5"
                    fontFamily="IBM Plex Mono, monospace"
                    fill="#525e70"
                  >
                    {fmtNum(result.xValues[ix], Math.abs(result.xValues[ix]) < 5 ? 1 : 0)}
                  </text>
                ))}
                <text
                  x={padL + (nX * cw) / 2}
                  y={H - 5}
                  textAnchor="middle"
                  fontSize="10"
                  fontWeight="600"
                  fontFamily="IBM Plex Mono, monospace"
                  fill="#131821"
                >
                  {result.paramX} ({result.unitX})
                </text>

                {/* Y-axis tick labels */}
                {[0, Math.floor((nY - 1) / 2), nY - 1].map((iy) => (
                  <text
                    key={`y-${iy}`}
                    x={padL - 5}
                    y={padT + (nY - 1 - iy) * ch + ch / 2 + 3.5}
                    textAnchor="end"
                    fontSize="9.5"
                    fontFamily="IBM Plex Mono, monospace"
                    fill="#525e70"
                  >
                    {fmtNum(result.yValues[iy], Math.abs(result.yValues[iy]) < 5 ? 1 : 0)}
                  </text>
                ))}
              </svg>
            );
          })()}

          <div
            className="mono"
            style={{
              marginTop: 7,
              fontSize: "var(--text-sm)",
              color: "var(--ink-secondary)",
              minHeight: 20,
            }}
          >
            {hovered
              ? `${result.paramX}=${fmtNum(hovered.xVal, 2)}, ${result.paramY}=${fmtNum(hovered.yVal, 2)} -> ${
                  hovered.status === "intersecting"
                    ? "CLASH"
                    : `${fmtNum(hovered.minDist, 3)} ${unit}`
                } (${fmtNum(hovered.volume / 1000, 1)} cm3)`
              : `Y: ${result.paramY} (${result.unitY}) · Ring: current · Yellow dot: lightest`}
          </div>

          <div style={{ display: "flex", flexDirection: "column", gap: 6, marginTop: 10 }}>
            {result.optimalCell && (
              <div className="row-between" style={{ fontSize: "var(--text-sm)" }}>
                <span className="mono" style={{ color: "var(--ink-secondary)" }}>
                  Nearest clear: ({fmtNum(result.optimalCell.xVal, 1)},{" "}
                  {fmtNum(result.optimalCell.yVal, 1)})
                </span>
                <button
                  type="button"
                  className="btn-text-link"
                  style={{ padding: 0 }}
                  onClick={() =>
                    onSelectCell(
                      result.paramX,
                      result.optimalCell!.xVal,
                      result.paramY,
                      result.optimalCell!.yVal
                    )
                  }
                >
                  <Sparkles size={12} />
                  Apply
                </button>
              </div>
            )}
            {result.lightestCell && (
              <div className="row-between" style={{ fontSize: "var(--text-sm)" }}>
                <span className="mono" style={{ color: "var(--ink-secondary)" }}>
                  Lightest clear: {fmtNum(result.lightestCell.volume / 1000, 1)} cm3
                </span>
                <button
                  type="button"
                  className="btn-text-link"
                  style={{ padding: 0 }}
                  onClick={() =>
                    onSelectCell(
                      result.paramX,
                      result.lightestCell!.xVal,
                      result.paramY,
                      result.lightestCell!.yVal
                    )
                  }
                >
                  Apply
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </>
  );
}
