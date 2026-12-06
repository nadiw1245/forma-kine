import { useRef } from "react";
import type { ModelUnit, SweepResult } from "../engine/types.ts";
import { fmtNum } from "../engine/math.ts";

interface ClearanceChartProps {
  sweep: SweepResult;
  beforeSweep?: SweepResult | null;
  currentValue: number;
  unit: ModelUnit;
  onScrub: (value: number) => void;
}

export function ClearanceChart({
  sweep,
  beforeSweep,
  currentValue,
  unit,
  onScrub,
}: ClearanceChartProps) {
  const svgRef = useRef<SVGSVGElement>(null);
  const draggingRef = useRef(false);

  const W = 324;
  const H = 164;
  const padL = 38;
  const padR = 12;
  const padT = 14;
  const padB = 26;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const lo = Math.min(sweep.joint.min, sweep.joint.max);
  const hi = Math.max(sweep.joint.min, sweep.joint.max);
  const tol = Math.max(0, sweep.joint.tol);
  const xMin = lo - tol;
  const xMax = hi + tol;
  const xSpan = Math.max(1e-4, xMax - xMin);

  const allVals = [
    ...sweep.samples.map((s) => s.minDist),
    ...(beforeSweep ? beforeSweep.samples.map((s) => s.minDist) : []),
    sweep.joint.minClearance * 1.4,
  ];
  const rawMaxY = Math.max(...allVals, 1.0);
  // Friendly nice ceiling
  const yMax = rawMaxY <= 2 ? Math.ceil(rawMaxY * 4) / 4 : rawMaxY <= 10 ? Math.ceil(rawMaxY) : Math.ceil(rawMaxY / 5) * 5;

  const toX = (v: number) => padL + ((v - xMin) / xSpan) * plotW;
  const toY = (d: number) => padT + plotH - (Math.max(0, Math.min(yMax, d)) / yMax) * plotH;

  const fromClientX = (clientX: number) => {
    const svg = svgRef.current;
    if (!svg) return;
    const rect = svg.getBoundingClientRect();
    const relX = ((clientX - rect.left) / rect.width) * W;
    const t = Math.max(0, Math.min(1, (relX - padL) / plotW));
    onScrub(xMin + t * xSpan);
  };

  const makePath = (samples: SweepResult["samples"]) => {
    if (samples.length === 0) return "";
    return samples
      .map((s, i) => `${i === 0 ? "M" : "L"}${toX(s.value).toFixed(1)},${toY(s.minDist).toFixed(1)}`)
      .join(" ");
  };

  const makeArea = (samples: SweepResult["samples"]) => {
    if (samples.length === 0) return "";
    const line = makePath(samples);
    const lastX = toX(samples[samples.length - 1].value).toFixed(1);
    const firstX = toX(samples[0].value).toFixed(1);
    const baseY = toY(0).toFixed(1);
    return `${line} L${lastX},${baseY} L${firstX},${baseY} Z`;
  };

  const mainPath = makePath(sweep.samples);
  const mainArea = makeArea(sweep.samples);
  const ghostPath = beforeSweep ? makePath(beforeSweep.samples) : "";

  const reqY = toY(sweep.joint.minClearance);
  const curX = toX(Math.max(xMin, Math.min(xMax, currentValue)));

  // Interpolate Y at currentValue for cursor dot
  let curDist = sweep.minEnvelopeDist;
  for (let i = 0; i < sweep.samples.length - 1; i++) {
    const a = sweep.samples[i];
    const b = sweep.samples[i + 1];
    if (currentValue >= a.value && currentValue <= b.value) {
      const f = (currentValue - a.value) / Math.max(1e-6, b.value - a.value);
      curDist = a.minDist + (b.minDist - a.minDist) * f;
      break;
    }
  }
  const curY = toY(curDist);
  const curColor =
    curDist <= 1e-4 ? "#bf2626" : curDist < sweep.joint.minClearance ? "#9a5700" : "#0b7a4b";

  const strokeUnit = sweep.joint.kind === "revolute" ? "°" : ` ${unit}`;
  const yTicks = [0, yMax * 0.5, yMax];

  return (
    <div style={{ width: "100%", userSelect: "none" }}>
      <svg
        ref={svgRef}
        viewBox={`0 0 ${W} ${H}`}
        style={{
          width: "100%",
          height: "auto",
          display: "block",
          background: "#ffffff",
          border: "1px solid var(--border)",
          borderRadius: 6,
          cursor: "ew-resize",
        }}
        role="img"
        aria-label={`Minimum clearance versus ${sweep.joint.label}`}
        onPointerDown={(e) => {
          draggingRef.current = true;
          e.currentTarget.setPointerCapture(e.pointerId);
          fromClientX(e.clientX);
        }}
        onPointerMove={(e) => {
          if (draggingRef.current) fromClientX(e.clientX);
        }}
        onPointerUp={(e) => {
          draggingRef.current = false;
          e.currentTarget.releasePointerCapture(e.pointerId);
        }}
      >
        {/* Tolerance overtravel shading */}
        {tol > 0 && (
          <>
            <rect
              x={toX(xMin)}
              y={padT}
              width={Math.max(0, toX(lo) - toX(xMin))}
              height={plotH}
              fill="#edf0f5"
            />
            <rect
              x={toX(hi)}
              y={padT}
              width={Math.max(0, toX(xMax) - toX(hi))}
              height={plotH}
              fill="#edf0f5"
            />
          </>
        )}

        {/* Below-threshold warning band */}
        <rect
          x={padL}
          y={reqY}
          width={plotW}
          height={Math.max(0, toY(0) - reqY)}
          fill="rgba(191, 38, 38, 0.05)"
        />

        {/* Horizontal grid lines & Y ticks */}
        {yTicks.map((tv) => {
          const y = toY(tv);
          return (
            <g key={tv}>
              <line
                x1={padL}
                y1={y}
                x2={W - padR}
                y2={y}
                stroke={tv === 0 ? "#b9c3d1" : "#e5e9f0"}
                strokeWidth={tv === 0 ? 1.2 : 1}
              />
              <text
                x={padL - 5}
                y={y + 3.5}
                textAnchor="end"
                fontSize="10"
                fontFamily="IBM Plex Mono, monospace"
                fill="#525e70"
              >
                {yMax <= 2 ? fmtNum(tv, 2) : fmtNum(tv, tv % 1 === 0 ? 0 : 1)}
              </text>
            </g>
          );
        })}

        {/* Nominal range bounds */}
        {tol > 0 && (
          <>
            <line
              x1={toX(lo)}
              y1={padT}
              x2={toX(lo)}
              y2={padT + plotH}
              stroke="#c7cfdb"
              strokeDasharray="2.5 2.5"
              strokeWidth={1}
            />
            <line
              x1={toX(hi)}
              y1={padT}
              x2={toX(hi)}
              y2={padT + plotH}
              stroke="#c7cfdb"
              strokeDasharray="2.5 2.5"
              strokeWidth={1}
            />
          </>
        )}

        {/* Required clearance threshold line */}
        <line
          x1={padL}
          y1={reqY}
          x2={W - padR}
          y2={reqY}
          stroke="#9a5700"
          strokeDasharray="4 3"
          strokeWidth={1.1}
        />

        {/* Intersecting red baseline segments */}
        {sweep.samples.map((s, i) => {
          if (i >= sweep.samples.length - 1) return null;
          const next = sweep.samples[i + 1];
          if (s.status !== "intersecting" && next.status !== "intersecting") return null;
          return (
            <line
              key={i}
              x1={toX(s.value)}
              y1={toY(0)}
              x2={toX(next.value)}
              y2={toY(0)}
              stroke="#bf2626"
              strokeWidth={3.5}
            />
          );
        })}

        {/* Before-rectify ghost curve */}
        {ghostPath && (
          <path
            d={ghostPath}
            fill="none"
            stroke="#7b8799"
            strokeWidth={1.4}
            strokeDasharray="4 3"
          />
        )}

        {/* Active curve fill + stroke */}
        <path
          d={mainArea}
          fill={sweep.passEnvelope ? "rgba(11, 122, 75, 0.11)" : "rgba(20, 86, 216, 0.10)"}
        />
        <path
          d={mainPath}
          fill="none"
          stroke={sweep.passEnvelope ? "#0b7a4b" : "#1456d8"}
          strokeWidth={2}
          strokeLinejoin="round"
        />

        {/* First bisected hit marker */}
        {sweep.firstHitAt !== null && (
          <g>
            <line
              x1={toX(sweep.firstHitAt)}
              y1={padT}
              x2={toX(sweep.firstHitAt)}
              y2={padT + plotH}
              stroke="rgba(191, 38, 38, 0.45)"
              strokeDasharray="2 2"
            />
            <polygon
              points={`${toX(sweep.firstHitAt)},${toY(0) - 5} ${toX(sweep.firstHitAt) + 4.5},${toY(0)} ${toX(sweep.firstHitAt)},${toY(0) + 5} ${toX(sweep.firstHitAt) - 4.5},${toY(0)}`}
              fill="#bf2626"
              stroke="#ffffff"
              strokeWidth={1}
            />
          </g>
        )}

        {/* Live scrub cursor */}
        <line
          x1={curX}
          y1={padT}
          x2={curX}
          y2={padT + plotH}
          stroke="#131821"
          strokeWidth={1.2}
          strokeOpacity={0.7}
        />
        <circle
          cx={curX}
          cy={curY}
          r={4}
          fill={curColor}
          stroke="#ffffff"
          strokeWidth={1.5}
        />

        {/* X-axis ticks */}
        <text
          x={padL}
          y={H - 7}
          textAnchor="start"
          fontSize="10"
          fontFamily="IBM Plex Mono, monospace"
          fill="#525e70"
        >
          {fmtNum(xMin, 0)}
          {strokeUnit}
        </text>
        <text
          x={toX((lo + hi) * 0.5)}
          y={H - 7}
          textAnchor="middle"
          fontSize="10"
          fontFamily="IBM Plex Mono, monospace"
          fill="#525e70"
        >
          {fmtNum((lo + hi) * 0.5, 0)}
          {strokeUnit}
        </text>
        <text
          x={W - padR}
          y={H - 7}
          textAnchor="end"
          fontSize="10"
          fontFamily="IBM Plex Mono, monospace"
          fill="#525e70"
        >
          {fmtNum(xMax, 0)}
          {strokeUnit}
        </text>
      </svg>

      <div
        className="row-between"
        style={{ marginTop: 5, fontSize: "var(--text-sm)", color: "var(--ink-muted)" }}
      >
        <span>
          Drag chart to scrub · req {fmtNum(sweep.joint.minClearance, 2)} {unit}
        </span>
        {beforeSweep ? (
          <span>Dashed: before rectify</span>
        ) : (
          <span>Shaded: +/-{fmtNum(tol, 1)}{strokeUnit} tol</span>
        )}
      </div>
    </div>
  );
}
