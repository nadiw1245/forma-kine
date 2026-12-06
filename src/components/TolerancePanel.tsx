import { useState } from "react";
import { BarChart3, Loader2, ShieldPlus } from "lucide-react";
import {
  PROCESS_PROFILES,
  type ModelUnit,
  type ProcessProfile,
  type ProcessProfileId,
  type ToleranceStudyResult,
} from "../engine/types.ts";
import { fmtNum } from "../engine/math.ts";

interface TolerancePanelProps {
  unit: ModelUnit;
  result: ToleranceStudyResult | null;
  running: boolean;
  progress: { done: number; total: number } | null;
  onRunStudy: (profile: ProcessProfile, samples: number) => void;
  onApplyWorstCase: (deltas: Record<string, number>) => void;
  onRectifyWithMargin: (extraMargin: number) => void;
  disabled: boolean;
}

export function TolerancePanel({
  unit,
  result,
  running,
  progress,
  onRunStudy,
  onApplyWorstCase,
  onRectifyWithMargin,
  disabled,
}: TolerancePanelProps) {
  const [profileId, setProfileId] = useState<ProcessProfileId>("fdm_precision");
  const [samples, setSamples] = useState(24);
  const profile =
    PROCESS_PROFILES.find((p) => p.id === profileId) ?? PROCESS_PROFILES[1];

  const yieldTone = !result
    ? "var(--ink)"
    : result.yieldPct >= 95
      ? "var(--clear)"
      : result.yieldPct >= 70
        ? "var(--warn)"
        : "var(--clash)";

  return (
    <>
      <div className="section-block">
        <h2 className="section-heading">Print &amp; CNC tolerance yield</h2>
        <p className="section-sub">
          Seeded Monte Carlo stack-up perturbing all scalar dimensions inside <code className="mono">forma.wasm</code> with real process variance and bore shrinkage.
        </p>

        <label className="field-label" style={{ marginBottom: 8 }}>
          Manufacturing process
          <select
            className="select-field"
            value={profileId}
            onChange={(e) => setProfileId(e.target.value as ProcessProfileId)}
            disabled={running || disabled}
          >
            {PROCESS_PROFILES.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>

        <div
          className="mono"
          style={{
            fontSize: "var(--text-sm)",
            color: "var(--ink-muted)",
            marginBottom: 10,
          }}
        >
          3-sigma +/-{fmtNum(profile.linearTol, 2)} mm · +/-{fmtNum(profile.angularTol, 2)} deg · bore shrink {fmtNum(profile.boreShrink, 2)} mm
        </div>

        <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
          <select
            className="select-field"
            style={{ width: 96 }}
            value={samples}
            onChange={(e) => setSamples(Number(e.target.value))}
            disabled={running || disabled}
            aria-label="Monte Carlo trial count"
          >
            <option value={16}>16 runs</option>
            <option value={24}>24 runs</option>
            <option value={40}>40 runs</option>
          </select>

          <button
            type="button"
            className="btn-primary"
            style={{ flex: 1 }}
            onClick={() => onRunStudy(profile, samples)}
            disabled={running || disabled}
          >
            {running ? (
              <>
                <Loader2 size={14} style={{ animation: "spin 0.9s linear infinite" }} />
                Trial {progress ? `${progress.done}/${progress.total}` : "..."}
              </>
            ) : (
              <>
                <BarChart3 size={14} />
                Run Monte Carlo
              </>
            )}
          </button>
        </div>

        {running && progress && (
          <div className="progress-track" style={{ marginTop: 8 }}>
            <div
              className="progress-fill"
              style={{
                width: `${Math.round((progress.done / Math.max(1, progress.total)) * 100)}%`,
              }}
            />
          </div>
        )}
      </div>

      {result && (
        <>
          <div className="section-block">
            <div className="row-between" style={{ marginBottom: 4 }}>
              <h3 style={{ margin: 0, fontSize: "var(--text-body)", fontWeight: 600 }}>
                {result.profile.shortName} capability
              </h3>
              <span
                className={`status-cell ${
                  result.yieldPct >= 95 ? "pass" : result.yieldPct >= 70 ? "warn" : "fail"
                }`}
              >
                {fmtNum(result.yieldPct, 1)}% yield
              </span>
            </div>

            <div className="metric-grid">
              <div>
                <div className="metric-cell-label">First-pass yield</div>
                <div className="metric-cell-val" style={{ color: yieldTone }}>
                  {fmtNum(result.yieldPct, 1)}%
                </div>
              </div>
              <div>
                <div className="metric-cell-label">Capability (Cpk)</div>
                <div className="metric-cell-val">{fmtNum(result.cpk, 2)}</div>
              </div>
              <div>
                <div className="metric-cell-label">P05 / Mean</div>
                <div className="metric-cell-val" style={{ fontSize: "var(--text-body)" }}>
                  {fmtNum(result.p05Dist, 2)} / {fmtNum(result.meanDist, 2)} {unit}
                </div>
              </div>
              <div>
                <div className="metric-cell-label">Worst-case min</div>
                <div
                  className="metric-cell-val"
                  style={{
                    fontSize: "var(--text-body)",
                    color:
                      result.worstDist <= 1e-4
                        ? "var(--clash)"
                        : result.worstDist < result.requiredClearance
                          ? "var(--warn)"
                          : "var(--clear)",
                  }}
                >
                  {fmtNum(result.worstDist, 3)} {unit}
                </div>
              </div>
            </div>

            {/* Clearance Distribution Histogram */}
            {(() => {
              const W = 324;
              const H = 112;
              const padL = 26;
              const padR = 10;
              const padT = 10;
              const padB = 22;
              const plotW = W - padL - padR;
              const plotH = H - padT - padB;
              const maxCnt = Math.max(...result.histogram.map((b) => b.count), 1);
              const bw = plotW / result.histogram.length;
              const xMax = result.histogram[result.histogram.length - 1]?.binMax || 1;
              const reqX =
                padL +
                (Math.max(0, Math.min(xMax, result.requiredClearance)) / xMax) * plotW;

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
                    marginTop: 4,
                  }}
                  role="img"
                  aria-label="Monte Carlo minimum clearance histogram"
                >
                  <line
                    x1={padL}
                    y1={padT + plotH}
                    x2={W - padR}
                    y2={padT + plotH}
                    stroke="#b9c3d1"
                  />
                  {result.histogram.map((bin, i) => {
                    const bh = (bin.count / maxCnt) * (plotH - 6);
                    const fill =
                      bin.status === "clash"
                        ? "#c42727"
                        : bin.status === "warn"
                          ? "#d97706"
                          : "#0b7a4b";
                    return (
                      <g key={i}>
                        <rect
                          x={padL + i * bw + 2}
                          y={padT + plotH - bh}
                          width={Math.max(2, bw - 4)}
                          height={bh}
                          rx={1.5}
                          fill={fill}
                          fillOpacity={0.86}
                        />
                        {bin.count > 0 && (
                          <text
                            x={padL + i * bw + bw / 2}
                            y={padT + plotH - bh - 3}
                            textAnchor="middle"
                            fontSize="8.5"
                            fontFamily="IBM Plex Mono, monospace"
                            fill="#394455"
                          >
                            {bin.count}
                          </text>
                        )}
                      </g>
                    );
                  })}
                  <line
                    x1={reqX}
                    y1={padT}
                    x2={reqX}
                    y2={padT + plotH}
                    stroke="#131821"
                    strokeWidth={1.3}
                    strokeDasharray="3 2.5"
                  />
                  <text
                    x={padL}
                    y={H - 6}
                    fontSize="9.5"
                    fontFamily="IBM Plex Mono, monospace"
                    fill="#525e70"
                  >
                    0
                  </text>
                  <text
                    x={reqX}
                    y={H - 6}
                    textAnchor="middle"
                    fontSize="9.5"
                    fontWeight="600"
                    fontFamily="IBM Plex Mono, monospace"
                    fill="#131821"
                  >
                    LSL {fmtNum(result.requiredClearance, 2)}
                  </text>
                  <text
                    x={W - padR}
                    y={H - 6}
                    textAnchor="end"
                    fontSize="9.5"
                    fontFamily="IBM Plex Mono, monospace"
                    fill="#525e70"
                  >
                    {fmtNum(xMax, 1)} {unit}
                  </text>
                </svg>
              );
            })()}

            <div
              className="row-between"
              style={{ marginTop: 8, fontSize: "var(--text-sm)", color: "var(--ink-muted)" }}
            >
              <span>
                {result.passCount} pass · {result.warnCount} warn · {result.clashCount} clash
              </span>
              <span className="mono">{fmtNum(result.elapsedMs / 1000, 2)} s</span>
            </div>

            <div style={{ display: "flex", gap: 8, marginTop: 10, flexWrap: "wrap" }}>
              {result.yieldPct < 99 && (
                <button
                  type="button"
                  className="btn-secondary"
                  style={{ flex: 1 }}
                  onClick={() =>
                    onRectifyWithMargin(
                      Number((result.profile.linearTol * 1.4 + result.profile.boreShrink).toFixed(2))
                    )
                  }
                  disabled={disabled || running}
                >
                  <ShieldPlus size={13} />
                  Rectify for {result.profile.shortName} (+
                  {fmtNum(result.profile.linearTol * 1.4 + result.profile.boreShrink, 2)} {unit})
                </button>
              )}
              {Object.keys(result.worstDeltas).length > 0 && (
                <button
                  type="button"
                  className="btn-text-link"
                  onClick={() => onApplyWorstCase(result.worstDeltas)}
                  disabled={disabled || running}
                >
                  Inspect worst sample
                </button>
              )}
            </div>
          </div>

          <div className="section-block">
            <h3 style={{ margin: "0 0 8px", fontSize: "var(--text-body)", fontWeight: 600 }}>
              Sensitivity ranking (variance share)
            </h3>
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              {result.sensitivities.map((s) => (
                <div key={s.param}>
                  <div className="row-between mono" style={{ fontSize: "var(--text-sm)" }}>
                    <span style={{ fontWeight: 500, color: "var(--ink)" }}>{s.param}</span>
                    <span style={{ color: "var(--ink-muted)" }}>
                      {s.sharePct}% (r={s.correlation >= 0 ? "+" : ""}
                      {fmtNum(s.correlation, 2)})
                    </span>
                  </div>
                  <div className="tornado-track">
                    <div
                      className="tornado-fill"
                      style={{
                        width: `${Math.max(2, s.sharePct)}%`,
                        backgroundColor: s.correlation < 0 ? "#c42727" : "#1456d8",
                      }}
                    />
                  </div>
                </div>
              ))}
            </div>
          </div>
        </>
      )}
    </>
  );
}
