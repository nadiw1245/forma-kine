import type { BuildAnalysis, JointConfig } from "../engine/types.ts";
import { fmtNum } from "../engine/math.ts";

interface ContactGraphViewProps {
  analysis: BuildAnalysis | null;
  joint: JointConfig | null;
}

const TAG_COLORS: Record<string, string> = {
  top: "#1456d8",
  bottom: "#4f7ee0",
  side: "#3b506b",
  bevel: "#0b7a4b",
  hole: "#c97a16",
  front: "#64748b",
  back: "#94a3b8",
  left: "#7c8ea6",
  right: "#8ca0b8",
};

function contactStyle(kind: string): { color: string; label: string; dash?: string } {
  if (kind === "Intersecting") return { color: "#bf2626", label: "INTERSECTING" };
  if (kind === "FlushContact") return { color: "#0b7a4b", label: "CONTACT" };
  if (kind === "NearGap") return { color: "#9a5700", label: "NEAR GAP", dash: "4 3" };
  return { color: "#64748b", label: kind.toUpperCase(), dash: "3 4" };
}

export function ContactGraphView({ analysis, joint }: ContactGraphViewProps) {
  if (!analysis?.ok || !analysis.observation || !analysis.lint) {
    return (
      <div className="alt-stage">
        <div className="alt-stage-body" style={{ color: "var(--ink-muted)" }}>
          Evaluate a valid watertight assembly to inspect its contact graph and topology.
        </div>
      </div>
    );
  }

  const parts = Object.entries(analysis.observation.parts);
  const contacts = analysis.lint.contacts;
  const detected = analysis.detectedJoints;
  const n = parts.length;
  const W = 540;
  const H = 260;
  const cx = W / 2;
  const cy = H / 2;
  const rx = Math.min(182, 108 + n * 18);
  const ry = Math.min(86, 62 + n * 7);

  const positions = new Map<string, { x: number; y: number }>();
  parts.forEach(([name], i) => {
    const angle = -Math.PI / 2 + (2 * Math.PI * i) / Math.max(1, n);
    positions.set(name, {
      x: cx + rx * Math.cos(angle),
      y: cy + ry * Math.sin(angle),
    });
  });

  // Collect joint edges not already in contacts so coaxial mating relationships show clearly
  const contactKeys = new Set(contacts.map((c) => [c.a, c.b].sort().join("::")));
  const pinEdges = detected.filter((d) => !contactKeys.has([d.partA, d.partB].sort().join("::")));

  return (
    <div className="alt-stage">
      <div className="alt-stage-bar">
        <span style={{ fontWeight: 600 }}>Assembly contact graph and polyhedral topology</span>
        <span className="mono" style={{ fontSize: "var(--text-sm)", color: analysis.lint.clean ? "var(--clear)" : "var(--warn)" }}>
          {analysis.lint.clean
            ? `Layer A lint: 0 findings · ${contacts.length} contact edge(s)`
            : `Layer A lint: ${analysis.lint.findings.length} finding(s)`}
        </span>
      </div>

      <div
        className="alt-stage-body"
        style={{ flexDirection: "column", justifyContent: "flex-start", gap: 20, padding: 24 }}
      >
        <div
          style={{
            width: "100%",
            maxWidth: 780,
            background: "#ffffff",
            border: "1px solid var(--border)",
            borderRadius: 8,
            padding: 16,
          }}
        >
          <svg viewBox={`0 0 ${W} ${H}`} style={{ width: "100%", height: "auto", display: "block" }}>
            {/* Coaxial bore/boss pin joints from session.features() */}
            {pinEdges.map((d) => {
              const pA = positions.get(d.partA);
              const pB = positions.get(d.partB);
              if (!pA || !pB) return null;
              const mx = (pA.x + pB.x) / 2;
              const my = (pA.y + pB.y) / 2;
              return (
                <g key={d.id}>
                  <line
                    x1={pA.x}
                    y1={pA.y}
                    x2={pB.x}
                    y2={pB.y}
                    stroke="#1456d8"
                    strokeWidth={1.6}
                    strokeDasharray="5 4"
                    strokeOpacity={0.7}
                  />
                  <rect x={mx - 48} y={my - 9} width={96} height={18} rx={4} fill="#e8effd" />
                  <text
                    x={mx}
                    y={my + 4}
                    textAnchor="middle"
                    fontSize="10"
                    fontFamily="IBM Plex Mono, monospace"
                    fill="#1456d8"
                  >
                    pin {fmtNum(d.radialClearance, 2)} {analysis.unit}
                  </text>
                </g>
              );
            })}

            {/* Exact BVH contact edges from session.lint().contacts */}
            {contacts.map((c, idx) => {
              const pA = positions.get(c.a);
              const pB = positions.get(c.b);
              if (!pA || !pB) return null;
              const st = contactStyle(c.kind);
              const mx = (pA.x + pB.x) / 2;
              const my = (pA.y + pB.y) / 2;
              return (
                <g key={`${c.a}-${c.b}-${idx}`}>
                  <line
                    x1={pA.x}
                    y1={pA.y}
                    x2={pB.x}
                    y2={pB.y}
                    stroke={st.color}
                    strokeWidth={c.kind === "Intersecting" ? 2.6 : 2}
                    strokeDasharray={st.dash}
                  />
                  <rect x={mx - 44} y={my - 9} width={88} height={18} rx={4} fill="#ffffff" stroke={st.color} strokeWidth={1} />
                  <text
                    x={mx}
                    y={my + 3.5}
                    textAnchor="middle"
                    fontSize="9.5"
                    fontWeight="600"
                    fontFamily="IBM Plex Mono, monospace"
                    fill={st.color}
                  >
                    {st.label}
                  </text>
                </g>
              );
            })}

            {/* Active sweep target edge if not drawn */}
            {joint &&
              positions.has(joint.movingPart) &&
              positions.has(joint.targetPart) &&
              !contactKeys.has([joint.movingPart, joint.targetPart].sort().join("::")) && (
                <line
                  x1={positions.get(joint.movingPart)!.x}
                  y1={positions.get(joint.movingPart)!.y}
                  x2={positions.get(joint.targetPart)!.x}
                  y2={positions.get(joint.targetPart)!.y}
                  stroke={analysis.sweep?.passEnvelope ? "#0b7a4b" : "#bf2626"}
                  strokeWidth={1.5}
                  strokeDasharray="2 4"
                />
              )}

            {/* Named Part Nodes */}
            {parts.map(([name, inv]) => {
              const pos = positions.get(name)!;
              const isMoving = joint?.movingPart === name;
              const isTarget = joint?.targetPart === name;
              return (
                <g key={name}>
                  <rect
                    x={pos.x - 66}
                    y={pos.y - 26}
                    width={132}
                    height={52}
                    rx={7}
                    fill={isMoving ? "#e8effd" : "#f6f7f9"}
                    stroke={isMoving ? "#1456d8" : isTarget ? "#394455" : "#b9c3d1"}
                    strokeWidth={isMoving || isTarget ? 2 : 1.2}
                  />
                  <text
                    x={pos.x}
                    y={pos.y - 3}
                    textAnchor="middle"
                    fontSize="14.5"
                    fontWeight="600"
                    fontFamily="IBM Plex Mono, monospace"
                    fill="#131821"
                  >
                    {name}
                  </text>
                  <text
                    x={pos.x}
                    y={pos.y + 15}
                    textAnchor="middle"
                    fontSize="12"
                    fontFamily="IBM Plex Mono, monospace"
                    fill="#525e70"
                  >
                    F={inv.faces} · g={inv.genus}
                  </text>
                </g>
              );
            })}
          </svg>
        </div>

        {/* Topological Invariants & Semantic Face Tags Table */}
        <div
          style={{
            width: "100%",
            maxWidth: 780,
            background: "#ffffff",
            border: "1px solid var(--border)",
            borderRadius: 8,
            padding: "14px 18px",
          }}
        >
          <h2 className="section-heading" style={{ marginBottom: 10 }}>
            Part invariants and semantic face lineage
          </h2>
          <div style={{ overflowX: "auto" }}>
            <table className="trace-table" style={{ minWidth: 520 }}>
              <thead>
                <tr>
                  <th>Part</th>
                  <th style={{ whiteSpace: "nowrap" }}>V / E / F</th>
                  <th>Genus</th>
                  <th>Status</th>
                  <th style={{ whiteSpace: "nowrap" }}>Vol ({analysis.unit}3)</th>
                  <th>Semantic face tags</th>
                </tr>
              </thead>
              <tbody>
                {parts.map(([name, inv]) => {
                  const tagEntries = Object.entries(inv.tags).sort((a, b) => b[1] - a[1]);
                  const tagTotal = tagEntries.reduce((s, [, c]) => s + c, 0) || 1;
                  return (
                    <tr key={name}>
                      <td className="mono" style={{ fontWeight: 600, whiteSpace: "nowrap" }}>
                        {name}
                      </td>
                      <td className="mono" style={{ whiteSpace: "nowrap" }}>
                        {inv.verts}/{inv.edges}/{inv.faces}
                      </td>
                      <td className="mono" style={{ whiteSpace: "nowrap" }}>g={inv.genus}</td>
                      <td style={{ whiteSpace: "nowrap" }}>
                        <span
                          className={`status-cell ${inv.watertight && inv.non_manifold_edges === 0 ? "pass" : "fail"}`}
                        >
                          {inv.watertight && inv.non_manifold_edges === 0 ? "WT ok" : `NM=${inv.non_manifold_edges}`}
                        </span>
                      </td>
                      <td className="mono" style={{ whiteSpace: "nowrap" }}>{fmtNum(inv.volume, 0)}</td>
                      <td style={{ minWidth: 165 }}>
                        <div className="tag-bar" title={tagEntries.map(([k, v]) => `${k}: ${v}`).join(", ")}>
                          {tagEntries.map(([tag, count]) => (
                            <div
                              key={tag}
                              style={{
                                width: `${(count / tagTotal) * 100}%`,
                                backgroundColor: TAG_COLORS[tag] ?? "#64748b",
                              }}
                            />
                          ))}
                        </div>
                        <div className="mono" style={{ color: "var(--ink-muted)", fontSize: "var(--text-sm)", whiteSpace: "nowrap" }}>
                          {tagEntries.slice(0, 3).map(([k, v]) => `${k}(${v})`).join(" ")}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}
