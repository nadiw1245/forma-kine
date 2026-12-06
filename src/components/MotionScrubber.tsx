import { Pause, Play, RotateCcw } from "lucide-react";
import type { JointConfig, ModelUnit, SweepResult } from "../engine/types.ts";
import { fmtNum } from "../engine/math.ts";

interface MotionScrubberProps {
  joint: JointConfig;
  sweep: SweepResult | null;
  value: number;
  unit: ModelUnit;
  playing: boolean;
  onTogglePlay: () => void;
  onChange: (value: number) => void;
  onResetPose: () => void;
}

export function MotionScrubber({
  joint,
  sweep,
  value,
  unit,
  playing,
  onTogglePlay,
  onChange,
  onResetPose,
}: MotionScrubberProps) {
  const lo = Math.min(joint.min, joint.max);
  const hi = Math.max(joint.min, joint.max);
  const tol = Math.max(0, joint.tol);
  const xMin = lo - tol;
  const xMax = hi + tol;
  const span = Math.max(1e-4, xMax - xMin);
  const unitSym = joint.kind === "revolute" ? "deg" : unit;

  const segments: Array<{ widthPct: number; color: string; isTol: boolean }> = [];
  if (sweep && sweep.samples.length >= 2) {
    for (let i = 0; i < sweep.samples.length - 1; i++) {
      const a = sweep.samples[i];
      const b = sweep.samples[i + 1];
      const widthPct = ((b.value - a.value) / span) * 100;
      const mid = (a.value + b.value) * 0.5;
      const isTol = mid < lo || mid > hi;
      let color = "#0b7a4b";
      if (a.status === "intersecting" || b.status === "intersecting") {
        color = "#bf2626";
      } else if (a.status === "warn" || b.status === "warn") {
        color = "#c97a16";
      }
      segments.push({ widthPct, color, isTol });
    }
  } else {
    segments.push({ widthPct: 100, color: "#1456d8", isTol: false });
  }

  return (
    <div className="scrubber-dock" role="region" aria-label="Mechanism motion scrubber">
      <div className="scrubber-head">
        <div className="scrubber-head-left">
          <button
            type="button"
            className="btn-icon"
            onClick={onTogglePlay}
            aria-label={playing ? "Pause motion sweep" : "Play motion sweep"}
            aria-pressed={playing}
            title={playing ? "Pause" : "Play oscillation"}
          >
            {playing ? <Pause size={14} /> : <Play size={14} />}
          </button>
          <button
            type="button"
            className="btn-icon"
            onClick={onResetPose}
            aria-label="Reset to rest pose"
            title="Reset to 0"
          >
            <RotateCcw size={14} />
          </button>
          <span className="scrubber-title">{joint.label}</span>
          <span className="mono scrubber-pair">
            {joint.movingPart} to {joint.targetPart}
          </span>
        </div>

        <div className="scrubber-head-right">
          {sweep?.firstHitAt !== null && sweep?.firstHitAt !== undefined && (
            <button
              type="button"
              className="btn-text-link scrubber-hit-btn"
              onClick={() => onChange(sweep.firstHitAt!)}
            >
              Hit {fmtNum(sweep.firstHitAt, 1)}
              {joint.kind === "revolute" ? "°" : ` ${unit}`}
            </button>
          )}
          <span className="mono scrubber-val">
            {fmtNum(value, 1)} {unitSym}
          </span>
        </div>
      </div>

      <div className="scrubber-track-wrap">
        <div className="scrubber-track-canvas" aria-hidden="true">
          {segments.map((seg, i) => (
            <div
              key={i}
              style={{
                width: `${seg.widthPct}%`,
                height: "100%",
                backgroundColor: seg.color,
                opacity: seg.isTol ? 0.5 : 0.88,
              }}
            />
          ))}
        </div>
        <input
          type="range"
          className="scrubber-range"
          min={xMin}
          max={xMax}
          step={joint.kind === "revolute" ? 0.25 : 0.1}
          value={Math.max(xMin, Math.min(xMax, value))}
          onChange={(e) => onChange(Number(e.target.value))}
          aria-label={`${joint.label} position in ${unitSym}`}
        />
      </div>

      <div className="scrubber-foot mono">
        <span>
          {fmtNum(xMin, 0)}
          {joint.kind === "revolute" ? "°" : ` ${unit}`}
          <span className="scrubber-nom">
            {tol > 0 ? ` (nom ${fmtNum(lo, 0)})` : ""}
          </span>
        </span>
        <span className="scrubber-axis">
          {joint.coupled && joint.coupled.length > 0
            ? `Coupled: ${joint.coupled.map((c) => `${c.part} ${c.ratio.toFixed(2)}x`).join(", ")}`
            : joint.kind === "revolute"
              ? `Axis (${joint.axis.map((n) => fmtNum(n, 0)).join(", ")})`
              : `Dir (${joint.axis.map((n) => fmtNum(n, 0)).join(", ")})`}
        </span>
        <span>
          <span className="scrubber-nom">
            {tol > 0 ? `(nom ${fmtNum(hi, 0)}) ` : ""}
          </span>
          {fmtNum(xMax, 0)}
          {joint.kind === "revolute" ? "°" : ` ${unit}`}
        </span>
      </div>
    </div>
  );
}
