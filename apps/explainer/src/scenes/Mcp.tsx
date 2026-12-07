import {
  Ban,
  Check,
  Cloud,
  Database,
  FileText,
  FolderGit2,
  GitBranch,
  Globe,
  Hammer,
  LayoutDashboard,
  type LucideIcon,
  Plug,
  ScrollText,
  ShieldCheck,
  Wrench,
} from "lucide-react";
import { useCurrentFrame } from "remotion";
import { AgentCore } from "@/components/agent/AgentCore";
import { toolCall, toolFamilies } from "@/content/story";
import { MaskWords } from "../components/Kinetic";
import { Beam, Bokeh, Dust, Floor, Glow } from "../components/Light";
import { Pill, SyntheticTag } from "../components/Pill";
import { Avatar } from "../components/People";
import { SceneShell } from "../components/SceneShell";
import { Plane, Stage, camPath, sway } from "../components/Stage";
import type { SceneProps } from "../Explainer";
import { easeInOut, lerp, map, prog, rise } from "../lib/motion";
import { cue } from "../timeline";

/**
 * ForgeMCP. An agent, the gateway and eleven tool families in depth. One governed tool call goes
 * through the four checks, waits for Marco's approval, runs and leaves a record; a request to
 * promote to production is refused. Families are generic, never vendor logos.
 */
const AGENT: [number, number, number] = [-1150, -40, 0];
const GATE: [number, number, number] = [0, -40, 0];
const GATE_W = 640;
const GATE_H = 700;

const ICONS: Record<string, LucideIcon> = {
  git: GitBranch,
  repos: FolderGit2,
  files: FileText,
  db: Database,
  dev: Wrench,
  build: Hammer,
  browser: Globe,
  cloud: Cloud,
  project: LayoutDashboard,
  security: ShieldCheck,
  external: Plug,
};

/** Phrase in mcp-2 at which each family lights. */
const NAMED: Record<string, string> = {
  git: "repositories",
  repos: "repositories",
  files: "files",
  db: "databases",
  dev: "build systems",
  build: "build systems",
  browser: "browsers",
  cloud: "cloud infrastructure",
  project: "and more",
  security: "and more",
  external: "and more",
};

const ACCESS = {
  allowed: { label: "Allowed", tone: "success" as const },
  approval: { label: "Needs approval", tone: "warning" as const },
  "read-only": { label: "Read-only", tone: "info" as const },
};

/** World position of each family chip: two staggered columns receding to the right. */
function famPos(i: number): [number, number, number] {
  const col = i < 6 ? 0 : 1;
  const row = col === 0 ? i : i - 6;
  const n = col === 0 ? 6 : 5;
  const y = (row - (n - 1) / 2) * 124 - 40;
  return [col === 0 ? 900 : 1480, y, col === 0 ? 0 : -320];
}

const mono = { fontFamily: "var(--font-mono)" } as const;

export function Mcp({ duration, enter, exit }: SceneProps) {
  const frame = useCurrentFrame();
  const c = (line: number, phrase?: string, off = 0) => cue("mcp", `mcp-${line}`, phrase, off);

  const gateAt = c(2, "ForgeMCP", -2);
  const reqAt = c(3, undefined, -10);
  const checkAt = reqAt + 20;
  const deniedAt = c(3, "scoped permissions", -14);
  const refuseAt = deniedAt + 18;
  const waitAt = c(4, undefined, -4);
  const approveAt = c(4, "wait for a person", 4);
  const execAt = approveAt + 26;
  const resultAt = execAt + 18;
  const recordAt = Math.max(c(4, "leaves a record", -6), resultAt + 6);

  const cam = camPath(frame, [
    { f: 0, x: -1010, y: 0, z: -420, rx: 3, ry: 12 },
    { f: c(2) - 4, x: -930, y: -10, z: -560, rx: 3, ry: 10 },
    { f: c(2, "repositories", -6), x: 400, y: -40, z: -1640, rx: 5, ry: -4 },
    { f: c(2, "and more", 10), x: 440, y: -40, z: -1560, rx: 5, ry: -7 },
    { f: reqAt + 6, x: -540, y: -40, z: -760, rx: 3, ry: 6 },
    { f: refuseAt + 14, x: -480, y: -60, z: -700, rx: 3, ry: 4 },
    { f: approveAt + 4, x: -40, y: -180, z: -980, rx: 4, ry: -2 },
    { f: resultAt + 6, x: 120, y: -100, z: -1220, rx: 4, ry: -4 },
    { f: duration + 18, x: 160, y: -60, z: -1120, rx: 4, ry: -6 },
  ]);
  const drift = sway(frame, 0.7, 23);

  const gate = rise(frame, gateAt, 150, 18);
  const checksDone = toolCall.checks.filter((_, i) => frame >= checkAt + i * 8).length;
  const refused = frame >= refuseAt;
  const waiting = frame >= checkAt + 32 && frame < approveAt;
  const approved = frame >= approveAt;
  const reqTravel = prog(frame, reqAt, 22, easeInOut);
  const denyTravel = prog(frame, deniedAt, 18, easeInOut);
  const execTravel = prog(frame, execAt, 18, easeInOut);
  const resultTravel = prog(frame, resultAt, 24, easeInOut);
  const gitPos = famPos(0);

  const agentState =
    frame >= resultAt + 24
      ? "done"
      : frame >= reqAt
        ? "awaiting"
        : frame >= c(2)
          ? "planning"
          : "idle";

  return (
    <SceneShell duration={duration} enter={enter} exit={exit}>
      <Stage cam={{ ...cam, x: cam.x + drift.x, y: cam.y + drift.y, ry: cam.ry + drift.ry }}>
        <Bokeh
          frame={frame}
          seed="mcp"
          z={-3600}
          y={-300}
          w={9400}
          h={3400}
          count={30}
          opacity={0.6}
        />
        <Glow z={-1300} w={5600} h={2600} color="rgb(143 128 255 / 0.16)" />
        <Floor y={560} z={-300} w={8000} d={4800} color="rgb(143 128 255 / 0.14)" />

        {/* The agent. */}
        <Glow x={AGENT[0]} y={AGENT[1]} z={-60} w={900} h={900} color="rgb(143 128 255 / 0.4)" />
        <Plane x={AGENT[0]} y={AGENT[1] - 40} z={AGENT[2]} w={340} h={360}>
          <div style={{ display: "flex", justifyContent: "center" }}>
            <AgentCore state={agentState} size={320} />
          </div>
        </Plane>
        <Plane x={AGENT[0]} y={AGENT[1] + 230} z={40} w={600} h={110}>
          <div style={{ textAlign: "center" }}>
            <b style={{ fontSize: 40, fontWeight: 640, letterSpacing: "-0.02em" }}>
              {toolCall.agent}
            </b>
            <p
              style={{ ...mono, fontSize: 21, marginTop: 6, color: "var(--af-color-text-subtle)" }}
            >
              {toolCall.identity}
            </p>
          </div>
        </Plane>
        {/* Before the gateway: reaching for tools it cannot use. */}
        {[-160, -40, 80].map((dy, i) => (
          <Beam
            key={dy}
            a={[AGENT[0] + 170, AGENT[1] + dy * 0.5, 0]}
            b={[AGENT[0] + 760, AGENT[1] + dy * 1.8, -100]}
            p={prog(frame, 20 + i * 10, 40, easeInOut)}
            dashed
            width={2.5}
            opacity={0.45 * (1 - prog(frame, gateAt - 10, 14))}
          />
        ))}

        {/* Agent to gateway. */}
        <Beam
          a={[AGENT[0] + 170, AGENT[1], 0]}
          b={[GATE[0] - GATE_W / 2, GATE[1], 0]}
          p={prog(frame, gateAt + 4, 20, easeInOut)}
          width={3}
          pulse={reqTravel > 0 && reqTravel < 1 ? reqTravel : undefined}
        />
        <Beam
          a={[AGENT[0] + 170, AGENT[1] + 90, 0]}
          b={[GATE[0] - GATE_W / 2, GATE[1] + 90, 0]}
          p={denyTravel}
          width={2.5}
          color="rgb(244 123 123)"
          opacity={1 - prog(frame, refuseAt + 30, 16)}
          pulse={denyTravel < 1 ? denyTravel : undefined}
        />

        {/* Gateway to tool families. */}
        {toolFamilies.map((f, i) => {
          const pos = famPos(i);
          const lit = frame >= c(2, NAMED[f.id]!, -4);
          return (
            <Beam
              key={f.id}
              a={[GATE[0] + GATE_W / 2, GATE[1], 0]}
              b={[pos[0] - 250, pos[1], pos[2]]}
              p={prog(frame, c(2, NAMED[f.id]!, -6), 14, easeInOut)}
              width={f.id === "git" && frame >= execAt ? 4 : 2}
              opacity={lit ? (f.id === "git" && frame >= execAt ? 1 : 0.5) : 0}
              color={f.id === "git" && frame >= execAt ? "rgb(95 212 155)" : "rgb(143 128 255)"}
              pulse={f.id === "git" && execTravel > 0 && execTravel < 1 ? execTravel : undefined}
            />
          );
        })}

        {toolFamilies.map((f, i) => {
          const pos = famPos(i);
          const at = c(2, NAMED[f.id]!, -4);
          const p = rise(frame, at, 200, 18);
          const Icon = ICONS[f.id]!;
          const active = f.id === "git" && frame >= execAt + 14;
          const acc = ACCESS[f.access];
          return (
            <Plane
              key={f.id}
              x={pos[0]}
              y={pos[1]}
              z={pos[2]}
              ry={-14}
              w={520}
              h={100}
              opacity={lerp(0.22, 1, Math.min(1, p))}
            >
              <div
                style={{
                  position: "absolute",
                  inset: 0,
                  display: "flex",
                  alignItems: "center",
                  gap: 18,
                  padding: "0 20px",
                  borderRadius: 20,
                  background: "rgb(18 19 25 / 0.96)",
                  border: `1.5px solid ${active ? "rgb(95 212 155 / 0.8)" : p > 0.5 ? "var(--af-color-accent-line)" : "var(--af-color-border)"}`,
                  boxShadow: `0 24px 50px -20px rgb(0 0 0 / 0.85), 0 0 ${active ? 60 : 36 * Math.min(1, p)}px -12px ${active ? "rgb(95 212 155 / 0.9)" : "rgb(143 128 255 / 0.6)"}`,
                }}
              >
                <span
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    width: 58,
                    height: 58,
                    borderRadius: 16,
                    background: active
                      ? "var(--af-color-success-soft)"
                      : "var(--af-color-accent-soft)",
                    color: active ? "var(--af-color-success)" : "var(--af-color-accent-strong)",
                  }}
                >
                  <Icon size={32} />
                </span>
                <span style={{ flex: 1, minWidth: 0 }}>
                  <b
                    style={{
                      display: "block",
                      fontSize: 27,
                      fontWeight: 600,
                      whiteSpace: "nowrap",
                    }}
                  >
                    {f.label}
                  </b>
                  <span
                    style={{
                      fontSize: 19,
                      color: "var(--af-color-text-subtle)",
                      whiteSpace: "nowrap",
                    }}
                  >
                    {f.examples}
                  </span>
                </span>
                <Pill tone={acc.tone} size={15}>
                  {acc.label}
                </Pill>
              </div>
            </Plane>
          );
        })}

        {/* The gateway. */}
        <Glow
          x={GATE[0]}
          y={GATE[1]}
          z={-80}
          w={1500}
          h={1200}
          color="rgb(143 128 255 / 0.3)"
          opacity={gate}
        />
        <Plane
          x={GATE[0]}
          y={GATE[1]}
          z={GATE[2]}
          w={GATE_W}
          h={GATE_H}
          s={lerp(0.85, 1, Math.min(1, gate))}
          opacity={Math.min(1, gate * 1.4)}
        >
          <div
            style={{
              position: "absolute",
              inset: 0,
              display: "flex",
              flexDirection: "column",
              gap: 16,
              padding: 30,
              borderRadius: 32,
              background: "linear-gradient(180deg, rgb(28 26 46 / 0.98), rgb(14 14 20 / 0.98))",
              border: `2px solid ${refused && frame < refuseAt + 40 ? "rgb(244 123 123 / 0.8)" : waiting ? "rgb(242 192 99 / 0.75)" : "var(--af-color-accent-line)"}`,
              boxShadow:
                "0 50px 100px -30px rgb(0 0 0 / 0.9), 0 0 100px -20px rgb(143 128 255 / 0.7)",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
              <span
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  width: 76,
                  height: 76,
                  borderRadius: 22,
                  background: "var(--af-color-accent-soft)",
                  color: "var(--af-color-accent-strong)",
                }}
              >
                <ShieldCheck size={44} />
              </span>
              <span>
                <b
                  style={{
                    display: "block",
                    fontSize: 52,
                    fontWeight: 660,
                    letterSpacing: "-0.035em",
                  }}
                >
                  ForgeMCP
                </b>
                <span style={{ fontSize: 22, color: "var(--af-color-text-muted)" }}>
                  Tool gateway · scoped permissions
                </span>
              </span>
            </div>

            {frame < reqAt + 18 ? (
              <div style={{ display: "grid", gap: 12, marginTop: 8 }}>
                {[
                  "11 tool families registered",
                  "Schemas pinned and validated",
                  "Policy before every call",
                ].map((t, i) => (
                  <span
                    key={t}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: 12,
                      fontSize: 25,
                      color: "var(--af-color-text-muted)",
                      opacity: prog(frame, gateAt + 14 + i * 6, 12),
                    }}
                  >
                    <Check size={24} color="var(--af-color-accent-strong)" /> {t}
                  </span>
                ))}
              </div>
            ) : (
              <>
                <div
                  style={{
                    padding: "12px 16px",
                    borderRadius: 14,
                    background: "var(--af-color-surface-2)",
                    border: "1px solid var(--af-color-border)",
                  }}
                >
                  <span
                    style={{
                      ...mono,
                      fontSize: 15,
                      letterSpacing: "0.08em",
                      color: "var(--af-color-text-subtle)",
                    }}
                  >
                    REQUEST
                  </span>
                  <p style={{ ...mono, fontSize: 24, marginTop: 4, color: "var(--af-color-text)" }}>
                    {toolCall.tool}
                  </p>
                  <p
                    style={{
                      fontSize: 18,
                      marginTop: 2,
                      color: "var(--af-color-text-subtle)",
                      whiteSpace: "nowrap",
                    }}
                  >
                    {toolCall.target}
                  </p>
                </div>
                <div style={{ display: "grid", gap: 9 }}>
                  {toolCall.checks.map((ck, i) => {
                    const ok = i < checksDone;
                    const q = rise(frame, checkAt + i * 8, 220, 16);
                    return (
                      <div
                        key={ck.label}
                        style={{ display: "flex", alignItems: "center", gap: 14, fontSize: 23 }}
                      >
                        <span
                          style={{
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "center",
                            width: 36,
                            height: 36,
                            borderRadius: 36,
                            flex: "none",
                            border: `2px solid ${ok ? "var(--af-color-success)" : "var(--af-color-border-strong)"}`,
                            background: ok ? "var(--af-color-success-soft)" : "transparent",
                            color: "var(--af-color-success)",
                          }}
                        >
                          {ok ? <Check size={22} style={{ transform: `scale(${q})` }} /> : null}
                        </span>
                        <b style={{ width: 128, fontWeight: 600 }}>{ck.label}</b>
                        <span
                          style={{
                            fontSize: 19,
                            color: "var(--af-color-text-muted)",
                            whiteSpace: "nowrap",
                          }}
                        >
                          {ck.detail}
                        </span>
                      </div>
                    );
                  })}
                </div>
                <div
                  style={{
                    marginTop: "auto",
                    display: "flex",
                    alignItems: "center",
                    gap: 12,
                    padding: "14px 16px",
                    borderRadius: 14,
                    fontSize: 24,
                    fontWeight: 600,
                    background:
                      frame >= resultAt
                        ? "var(--af-color-success-soft)"
                        : approved
                          ? "var(--af-color-success-soft)"
                          : "var(--af-color-warning-soft)",
                    color:
                      frame >= approveAt ? "var(--af-color-success)" : "var(--af-color-warning)",
                    opacity: prog(frame, checkAt + 32, 10),
                  }}
                >
                  {frame >= resultAt
                    ? `✓ ${toolCall.result}`
                    : approved
                      ? `Approved · running on Git and GitHub`
                      : "Waiting for a person · 1 approval required"}
                </div>
              </>
            )}
          </div>
        </Plane>

        {/* Request packets travelling along the beams. */}
        {reqTravel > 0 && reqTravel < 1 ? (
          <Plane
            x={lerp(AGENT[0] + 300, GATE[0] - GATE_W / 2 - 160, reqTravel)}
            y={AGENT[1] - 56}
            z={40}
            w={420}
            h={52}
          >
            <Pill tone="accent" size={20}>
              {toolCall.tool}
            </Pill>
          </Plane>
        ) : null}
        {denyTravel > 0 && frame < refuseAt + 40 ? (
          <Plane
            x={lerp(AGENT[0] + 300, GATE[0] - GATE_W / 2 - 160, denyTravel)}
            y={AGENT[1] + 140}
            z={40}
            w={420}
            h={52}
            opacity={1 - prog(frame, refuseAt + 26, 14)}
          >
            <Pill tone="danger" size={20}>
              {toolCall.denied.tool}
            </Pill>
          </Plane>
        ) : null}

        {/* The refusal. */}
        <Plane
          x={GATE[0] - 120}
          y={GATE[1] + GATE_H / 2 + 20}
          z={180}
          w={720}
          h={150}
          s={lerp(0.85, 1, Math.min(1, rise(frame, refuseAt, 200, 16)))}
          opacity={
            frame < refuseAt
              ? 0
              : Math.min(1, rise(frame, refuseAt, 200, 16) * 1.4) *
                (1 - prog(frame, waitAt + 4, 12))
          }
        >
          <div
            style={{
              position: "absolute",
              inset: 0,
              display: "flex",
              alignItems: "center",
              gap: 18,
              padding: "0 24px",
              borderRadius: 22,
              background: "rgb(40 16 18 / 0.97)",
              border: "1.5px solid rgb(244 123 123 / 0.7)",
              boxShadow:
                "0 30px 60px -20px rgb(0 0 0 / 0.9), 0 0 70px -14px rgb(244 123 123 / 0.7)",
            }}
          >
            <Ban size={46} color="var(--af-color-danger)" />
            <span>
              <b style={{ display: "block", fontSize: 28, color: "var(--af-color-danger)" }}>
                Refused · {toolCall.denied.tool}
              </b>
              <span style={{ fontSize: 21, color: "var(--af-color-text-muted)" }}>
                {toolCall.denied.reason}
              </span>
            </span>
          </div>
        </Plane>

        {/* Marco's approval, bound to this one call. */}
        <Plane
          x={GATE[0] + 40}
          y={GATE[1] - GATE_H / 2 - 110}
          z={160}
          w={680}
          h={140}
          s={lerp(0.85, 1, Math.min(1, rise(frame, approveAt - 6, 200, 15)))}
          opacity={
            frame < approveAt - 6 ? 0 : Math.min(1, rise(frame, approveAt - 6, 200, 15) * 1.4)
          }
        >
          <div
            style={{
              position: "absolute",
              inset: 0,
              display: "flex",
              alignItems: "center",
              gap: 18,
              padding: "0 24px",
              borderRadius: 22,
              background: "rgb(14 30 24 / 0.97)",
              border: "1.5px solid rgb(95 212 155 / 0.7)",
              boxShadow: "0 30px 60px -20px rgb(0 0 0 / 0.9), 0 0 70px -12px rgb(95 212 155 / 0.8)",
            }}
          >
            <Avatar person={toolCall.approval.by} size={72} />
            <span>
              <b
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 8,
                  fontSize: 29,
                  color: "var(--af-color-success)",
                }}
              >
                <Check size={28} /> Approved by Marco Ruiz
              </b>
              <span style={{ ...mono, fontSize: 20, color: "var(--af-color-text-muted)" }}>
                {toolCall.approval.id} · {toolCall.approval.note}
              </span>
            </span>
          </div>
        </Plane>

        {/* The result returns to the agent. */}
        {resultTravel > 0 && resultTravel < 1 ? (
          <Plane
            x={lerp(GATE[0] - GATE_W / 2 - 160, AGENT[0] + 300, resultTravel)}
            y={AGENT[1] - 56}
            z={40}
            w={420}
            h={52}
          >
            <Pill tone="success" size={20}>
              PR #214 opened
            </Pill>
          </Plane>
        ) : null}
        <Beam
          a={[GATE[0] - GATE_W / 2, GATE[1] - 30, 0]}
          b={[AGENT[0] + 170, AGENT[1] - 30, 0]}
          p={resultTravel}
          width={3}
          color="rgb(95 212 155)"
          opacity={1 - prog(frame, resultAt + 40, 16)}
          pulse={resultTravel < 1 ? resultTravel : undefined}
        />
        <Beam
          a={[gitPos[0] - 250, gitPos[1] + 14, gitPos[2]]}
          b={[GATE[0] + GATE_W / 2, GATE[1] + 14, 0]}
          p={prog(frame, execAt + 12, 12, easeInOut)}
          width={2.5}
          color="rgb(95 212 155)"
          opacity={1 - prog(frame, resultAt + 30, 16)}
        />

        {/* The audit trail. */}
        <Plane
          x={GATE[0] + 260}
          y={GATE[1] + GATE_H / 2 + 190}
          z={120}
          rx={-8}
          w={1100}
          h={250}
          opacity={prog(frame, waitAt, 16)}
        >
          <div
            style={{
              position: "absolute",
              inset: 0,
              display: "flex",
              flexDirection: "column",
              gap: 10,
              padding: "18px 24px",
              borderRadius: 22,
              background: "rgb(17 18 24 / 0.96)",
              border: "1px solid var(--af-color-border-strong)",
              boxShadow: "0 30px 60px -20px rgb(0 0 0 / 0.9)",
            }}
          >
            <span
              style={{
                display: "flex",
                alignItems: "center",
                gap: 12,
                fontSize: 24,
                fontWeight: 600,
              }}
            >
              <ScrollText size={26} color="var(--af-color-ember)" /> Audit trail
              <SyntheticTag size={14} style={{ marginLeft: "auto" }} />
            </span>
            {[
              {
                at: waitAt,
                text: `refused · ${toolCall.denied.tool} · agent:engineer`,
                tone: "var(--af-color-danger)",
              },
              { at: recordAt, text: toolCall.record, tone: "var(--af-color-success)" },
            ].map((r) => {
              const q = rise(frame, r.at, 200, 18);
              return (
                <span
                  key={r.text}
                  style={{
                    ...mono,
                    display: "flex",
                    alignItems: "center",
                    gap: 12,
                    fontSize: 21,
                    color: "var(--af-color-text-muted)",
                    opacity: frame < r.at ? 0 : Math.min(1, q * 1.5),
                    transform: `translateY(${(1 - Math.min(1, q)) * -24}px)`,
                    padding: "8px 12px",
                    borderRadius: 10,
                    background: "var(--af-color-surface-2)",
                    borderLeft: `3px solid ${r.tone}`,
                    whiteSpace: "nowrap",
                  }}
                >
                  {r.text}
                </span>
              );
            })}
          </div>
        </Plane>

        <Dust
          frame={frame}
          seed="mcp"
          count={36}
          spread={[5200, 2000, 2400]}
          zOffset={-100}
          opacity={0.8}
        />
      </Stage>

      <div
        style={{
          position: "absolute",
          left: 0,
          right: 0,
          top: 840,
          textAlign: "center",
          opacity: map(frame, [c(2) - 10, c(2) + 4], [1, 0]),
        }}
      >
        <MaskWords
          text="Only as useful as the work they can do."
          at={c(1) + 6}
          out={c(2) - 10}
          stagger={2.6}
          gradient
          accent={["work"]}
          style={{ fontSize: 76, fontWeight: 620, letterSpacing: "-0.04em" }}
        />
      </div>
    </SceneShell>
  );
}
