import { Ban, Check, GitPullRequest, Link2, Sparkles } from "lucide-react";
import type { CSSProperties, ReactNode } from "react";
import { useCurrentFrame } from "remotion";
import {
  agentNames,
  milestones,
  people,
  project,
  projectSummary,
  type AgentId,
  type PersonId,
} from "@/content/story";
import { Typed } from "../components/Kinetic";
import { Bokeh, Dust, Glow } from "../components/Light";
import { Mark } from "../components/Mark";
import { AgentDot, Avatar, AvatarStack, Cursor, Silhouette } from "../components/People";
import { SceneShell } from "../components/SceneShell";
import { Plane, Stage, camPath, nearFade, sway } from "../components/Stage";
import type { SceneProps } from "../Explainer";
import { easeInOut, lerp, prog, rise } from "../lib/motion";
import { cue } from "../timeline";

/**
 * Plan and collaborate: one shared workspace surface, 2200 x 1240, that the camera explores.
 * The idea becomes requirements, milestones and tasks; a manager assigns work to an agent; and
 * the plan updates itself as engineering events arrive. A concept of a planned capability.
 */
const W = 2200;
const H = 1240;
const COL_X = 576;
const COL_W = 200;
const COL_GAP = 11;
const BOARD_Y = 254;
const CARD_H = 120;
const ROW = 132;
const COLS = ["To do", "In progress", "In review", "Blocked", "Done"] as const;

type Who = { person: PersonId } | { agent: AgentId };

interface CardSpec {
  id: string;
  title: string;
  who?: Who;
  chip?: string;
  /** [column, row] before and after the card moves. */
  from: [number, number];
  to?: [number, number];
}

const CARDS: CardSpec[] = [
  { id: "STK-35", title: "Threat model: stock API", from: [0, 0], to: [1, 2] },
  {
    id: "STK-37",
    title: "Load test: reservations at 200 rps",
    who: { agent: "qa" },
    from: [0, 1],
    to: [0, 0],
  },
  {
    id: "STK-38",
    title: "Release 1.4.0 to staging",
    who: { agent: "devops" },
    from: [0, 2],
    to: [0, 1],
  },
  {
    id: "STK-32",
    title: "Expire reservations after the TTL",
    who: { agent: "engineer" },
    from: [1, 0],
  },
  {
    id: "STK-33",
    title: "Prevent oversell under concurrent checkout",
    who: { person: "marco" },
    from: [1, 1],
  },
  {
    id: "STK-31",
    title: "Reserve stock with a row lock and a TTL",
    who: { agent: "engineer" },
    chip: "PR #214",
    from: [2, 0],
    to: [4, 3],
  },
  { id: "STK-34", title: "Migration: reservations table", who: { agent: "devops" }, from: [3, 0] },
  {
    id: "STK-21",
    title: "Requirements: reservations with a TTL",
    who: { agent: "analyst" },
    from: [4, 0],
  },
  {
    id: "STK-24",
    title: "Architecture: service and data model",
    who: { agent: "architect" },
    from: [4, 1],
  },
  { id: "STK-27", title: "Wireframes: reservation flow", who: { agent: "designer" }, from: [4, 2] },
];

const REQS = [
  ["REQ-INV-001", "Track stock per warehouse and SKU"],
  ["REQ-INV-002", "Reserve stock for 15 minutes at checkout"],
  ["REQ-INV-003", "Never sell more than is available"],
] as const;

const slot = ([c, r]: [number, number]) => ({
  x: COL_X + c * (COL_W + COL_GAP),
  y: BOARD_Y + 52 + r * ROW,
});

const surface: CSSProperties = {
  position: "absolute",
  borderRadius: 16,
  background: "#191b25",
  border: "1px solid rgb(255 255 255 / 0.1)",
};

function Label({ children, style }: { children: ReactNode; style?: CSSProperties }) {
  return (
    <p
      style={{
        fontFamily: "var(--font-mono)",
        fontSize: 15,
        letterSpacing: "0.1em",
        textTransform: "uppercase",
        color: "var(--af-color-text-subtle)",
        ...style,
      }}
    >
      {children}
    </p>
  );
}

function WhoBadge({ who, size = 30 }: { who: Who; size?: number }) {
  return "person" in who ? <Avatar person={who.person} size={size} /> : <AgentDot size={size} />;
}

const whoName = (who: Who) => ("person" in who ? people[who.person].name : agentNames[who.agent]);

export function Plan({ duration, enter, exit }: SceneProps) {
  const frame = useCurrentFrame();
  const c2 = (phrase: string) => cue("plan", "plan-2", phrase);
  const ideaAt = c2("Describe");
  const reqAt = c2("requirements") - 4;
  const msAt = c2("milestones") - 4;
  const taskAt = c2("tasks") - 4;
  const ownAt = c2("owners") - 3;
  const depAt = c2("dependencies") - 3;
  const blockAt = c2("blockers") - 3;
  const assignAt = cue("plan", "plan-3");
  const takeAt = cue("plan", "plan-3", "agents take") - 2;
  const landAt = cue("plan", "plan-4");
  const testsAt = cue("plan", "plan-4", "tests") - 2;
  const apprAt = cue("plan", "plan-4", "approvals") - 2;
  const syncAt = cue("plan", "plan-4", "the plan keeps") - 2;

  const cam = camPath(frame, [
    { f: 0, x: 0, y: -40, z: -1000, rx: 9, ry: -15 },
    { f: ideaAt - 12, x: 0, y: -20, z: -760, rx: 6, ry: -9 },
    { f: ideaAt + 30, x: -720, y: -250, z: 560, rx: 2, ry: 7 },
    { f: msAt - 10, x: -700, y: -150, z: 520, rx: 2, ry: 6 },
    { f: msAt + 16, x: -20, y: -330, z: 300, rx: 3, ry: 0 },
    { f: taskAt + 24, x: 0, y: -90, z: 250, rx: 4, ry: -3 },
    { f: depAt + 24, x: 0, y: 110, z: -40, rx: 8, ry: -6 },
    { f: blockAt + 22, x: 250, y: -170, z: 640, rx: 3, ry: -8 },
    { f: assignAt - 6, x: 260, y: -170, z: 660, rx: 3, ry: -8 },
    { f: assignAt + 26, x: -330, y: -150, z: 640, rx: 3, ry: 5 },
    { f: landAt - 10, x: -310, y: -130, z: 680, rx: 3, ry: 4 },
    { f: landAt + 30, x: 520, y: -90, z: 240, rx: 4, ry: -7 },
    { f: syncAt, x: 540, y: -60, z: 260, rx: 4, ry: -8 },
    { f: syncAt + 44, x: 120, y: 0, z: -620, rx: 8, ry: -12 },
    { f: duration + 18, x: 160, y: 0, z: -700, rx: 8, ry: -14 },
  ]);
  const drift = sway(frame, 0.8, 2);

  const moved = prog(frame, takeAt, 26, easeInOut);
  const landed = prog(frame, syncAt, 26, easeInOut);
  const owners = (i: number) => rise(frame, ownAt + i * 2, 190, 16);
  const assigned = frame >= assignAt + 46;
  const popover = prog(frame, assignAt + 16, 10) * (1 - prog(frame, assignAt + 52, 8));
  const blockPulse = frame >= blockAt ? 0.6 + 0.4 * Math.sin((frame - blockAt) / 5) : 0;
  const sprintDone = 9 + (frame >= syncAt + 20 ? 1 : 0);

  // Kofi's cursor: rests on the board, then goes to the card he assigns.
  const target = slot([0, 0]);
  const kx = lerp(980, target.x + 150, prog(frame, assignAt - 4, 20, easeInOut));
  const ky = lerp(700, target.y + 92, prog(frame, assignAt - 4, 20, easeInOut));
  const kofiX = lerp(kx, target.x + 250, prog(frame, assignAt + 26, 14, easeInOut));
  const kofiY = lerp(ky, target.y + 196, prog(frame, assignAt + 26, 14, easeInOut));
  const press = prog(frame, assignAt + 42, 4) * (1 - prog(frame, assignAt + 46, 5));

  const newActivity: Array<{ at: number; who: Who; text: string; icon: ReactNode }> = [
    {
      at: landAt + 4,
      who: { agent: "engineer" },
      text: "pushed 3 commits to feat/reservations",
      icon: <GitPullRequest size={20} />,
    },
    {
      at: testsAt,
      who: { agent: "qa" },
      text: "ran the tests: 6 of 6 passed",
      icon: <Check size={20} />,
    },
    { at: apprAt, who: { person: "marco" }, text: "approved PR #214", icon: <Check size={20} /> },
  ];
  const shown = newActivity.filter((a) => frame >= a.at).length;

  return (
    <SceneShell duration={duration} enter={enter} exit={exit}>
      <Stage cam={{ ...cam, x: cam.x + drift.x, y: cam.y + drift.y, ry: cam.ry + drift.ry }}>
        <Bokeh frame={frame} seed="plan" z={-3200} w={8000} h={3600} count={30} opacity={0.7} />
        <Glow z={-700} w={3600} h={2200} color="rgb(127 156 255 / 0.2)" />

        {/* The workspace. */}
        <Plane w={W} h={H}>
          <div
            style={{
              position: "absolute",
              inset: 0,
              borderRadius: 26,
              background: "linear-gradient(180deg, #14161e, #0e0f15)",
              border: "1px solid var(--af-color-border-strong)",
              boxShadow:
                "0 80px 160px -50px rgb(0 0 0 / 0.9), 0 0 140px -40px rgb(127 156 255 / 0.5)",
              overflow: "hidden",
            }}
          >
            {/* Top bar. */}
            <div
              style={{
                position: "absolute",
                left: 0,
                right: 0,
                top: 0,
                height: 76,
                display: "flex",
                alignItems: "center",
                gap: 18,
                padding: "0 28px",
                borderBottom: "1px solid var(--af-color-border)",
                background: "rgb(255 255 255 / 0.02)",
              }}
            >
              <Mark size={34} />
              <span style={{ fontSize: 24, fontWeight: 600, letterSpacing: "-0.02em" }}>
                <span style={{ color: "var(--af-color-text-subtle)", fontWeight: 450 }}>
                  {project.org} /{" "}
                </span>
                {project.name}
              </span>
              <span style={{ display: "flex", gap: 6, marginLeft: 34 }}>
                {["Overview", "Backlog", "Board", "Timeline", "Docs", "Activity"].map((t, i) => (
                  <span
                    key={t}
                    style={{
                      padding: "8px 16px",
                      borderRadius: 10,
                      fontSize: 19,
                      color: i === 2 ? "var(--af-color-text)" : "var(--af-color-text-subtle)",
                      background: i === 2 ? "var(--af-color-surface-3)" : "transparent",
                    }}
                  >
                    {t}
                  </span>
                ))}
              </span>
              <span style={{ flex: 1 }} />
              <span style={{ fontSize: 18, color: "var(--af-color-text-subtle)" }}>
                {project.sprint.name} · {project.sprint.range}
              </span>
              <AvatarStack ids={["dana", "kofi", "ama", "lena", "marco"]} size={40} />
              <span
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 8,
                  padding: "7px 14px",
                  borderRadius: 999,
                  fontSize: 17,
                  color: "var(--af-color-accent-strong)",
                  background: "var(--af-color-accent-soft)",
                  border: "1px solid var(--af-color-accent-line)",
                }}
              >
                <AgentDot size={20} /> 6 agents
              </span>
            </div>

            {/* Brief. */}
            <div style={{ ...surface, left: 28, top: 104, width: 520, height: 226, padding: 24 }}>
              <Label>Brief</Label>
              <p
                style={{
                  marginTop: 14,
                  fontSize: 27,
                  fontWeight: 560,
                  lineHeight: 1.25,
                  letterSpacing: "-0.02em",
                  minHeight: 102,
                }}
              >
                <Typed text={project.idea} at={ideaAt} cps={50} />
              </p>
              <p
                style={{
                  marginTop: 12,
                  display: "flex",
                  alignItems: "center",
                  gap: 10,
                  fontSize: 17,
                  color: "var(--af-color-text-subtle)",
                }}
              >
                <Avatar person="dana" size={28} /> Dana Okafor · Product owner
              </p>
            </div>

            {/* Requirements. */}
            <div style={{ ...surface, left: 28, top: 350, width: 520, height: 340, padding: 24 }}>
              <Label>Requirements · drafted with the Product analyst agent</Label>
              <div style={{ marginTop: 16, display: "grid", gap: 12 }}>
                {REQS.map(([id, text], i) => {
                  const p = rise(frame, reqAt + i * 7, 170, 20);
                  return (
                    <div
                      key={id}
                      style={{
                        padding: "13px 16px",
                        borderRadius: 12,
                        background: "var(--af-color-surface-2)",
                        border: "1px solid var(--af-color-border)",
                        opacity: Math.min(1, p * 1.4),
                        transform: `translateX(${(1 - p) * -40}px)`,
                      }}
                    >
                      <span
                        style={{
                          fontFamily: "var(--font-mono)",
                          fontSize: 15,
                          color: "var(--af-color-accent-strong)",
                        }}
                      >
                        {id}
                      </span>
                      <span
                        style={{
                          display: "block",
                          marginTop: 4,
                          fontSize: 20,
                          color: "var(--af-color-text)",
                        }}
                      >
                        {text}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Sprint progress. */}
            <div style={{ ...surface, left: 28, top: 710, width: 520, height: 190, padding: 24 }}>
              <Label>{project.sprint.name}</Label>
              <p style={{ marginTop: 10, fontSize: 44, fontWeight: 620, letterSpacing: "-0.03em" }}>
                {sprintDone}
                <span
                  style={{ fontSize: 24, fontWeight: 450, color: "var(--af-color-text-subtle)" }}
                >
                  {" "}
                  of {project.sprint.total} tasks done
                </span>
              </p>
              <div
                style={{
                  marginTop: 14,
                  height: 12,
                  borderRadius: 12,
                  background: "var(--af-color-surface-3)",
                  overflow: "hidden",
                }}
              >
                <div
                  style={{
                    width: `${lerp(56.25, 62.5, prog(frame, syncAt + 20, 24, easeInOut)) * prog(frame, taskAt, 40)}%`,
                    height: "100%",
                    borderRadius: 12,
                    background:
                      "linear-gradient(90deg, var(--af-color-accent), var(--af-color-accent-strong))",
                  }}
                />
              </div>
            </div>

            {/* Team. */}
            <div style={{ ...surface, left: 28, top: 920, width: 520, height: 292, padding: 24 }}>
              <Label>People and agents</Label>
              <div
                style={{
                  marginTop: 14,
                  display: "grid",
                  gridTemplateColumns: "1fr 1fr",
                  gap: "12px 16px",
                }}
              >
                {(["dana", "kofi", "ama", "lena", "marco", "priya"] as PersonId[]).map((id) => (
                  <span
                    key={id}
                    style={{ display: "flex", alignItems: "center", gap: 10, fontSize: 18 }}
                  >
                    <Avatar person={id} size={32} />
                    <span>
                      {people[id].first}
                      <span
                        style={{
                          display: "block",
                          fontSize: 14,
                          color: "var(--af-color-text-subtle)",
                        }}
                      >
                        {people[id].role}
                      </span>
                    </span>
                  </span>
                ))}
              </div>
            </div>

            {/* Milestone rail. */}
            <div
              style={{
                ...surface,
                left: COL_X,
                top: 104,
                width: 1044,
                height: 130,
                padding: "20px 28px",
              }}
            >
              <Label>Milestones</Label>
              <div
                style={{
                  position: "absolute",
                  left: 110,
                  right: 110,
                  top: 78,
                  height: 4,
                  borderRadius: 4,
                  background: "var(--af-color-surface-3)",
                }}
              >
                <div
                  style={{
                    width: `${lerp(52, 60, prog(frame, syncAt + 20, 24, easeInOut)) * prog(frame, msAt, 34, easeInOut)}%`,
                    height: "100%",
                    borderRadius: 4,
                    background: "var(--af-color-accent-strong)",
                    boxShadow: "0 0 14px rgb(143 128 255 / 0.8)",
                  }}
                />
                {milestones.map((m, i) => {
                  const p = rise(frame, msAt + 6 + i * 5, 200, 15);
                  const tone =
                    m.state === "done"
                      ? "var(--af-color-success)"
                      : m.state === "active"
                        ? "var(--af-color-accent-strong)"
                        : "var(--af-color-text-subtle)";
                  return (
                    <span
                      key={m.id}
                      style={{
                        position: "absolute",
                        left: `${m.at * 100}%`,
                        top: -9,
                        transform: `scale(${p})`,
                        opacity: Math.min(1, p * 1.5),
                      }}
                    >
                      <span
                        style={{
                          display: "block",
                          width: 22,
                          height: 22,
                          marginLeft: -11,
                          borderRadius: 6,
                          transform: "rotate(45deg)",
                          background: "#0e0f14",
                          border: `2.5px solid ${tone}`,
                          boxShadow:
                            m.state === "active" ? "0 0 16px rgb(143 128 255 / 0.9)" : undefined,
                        }}
                      />
                      <span
                        style={{
                          position: "absolute",
                          top: i % 2 === 0 ? -36 : 28,
                          left: 0,
                          transform: "translateX(-50%)",
                          fontSize: 16,
                          whiteSpace: "nowrap",
                          color: "var(--af-color-text-muted)",
                        }}
                      >
                        <b style={{ color: tone, fontFamily: "var(--font-mono)", fontWeight: 500 }}>
                          {m.id}
                        </b>{" "}
                        {m.name}
                      </span>
                    </span>
                  );
                })}
              </div>
            </div>

            {/* Board columns. */}
            {COLS.map((name, c) => (
              <div
                key={name}
                style={{
                  ...surface,
                  left: COL_X + c * (COL_W + COL_GAP) - 5,
                  top: BOARD_Y,
                  width: COL_W + 10,
                  height: 606,
                  background:
                    c === 3 && blockPulse > 0
                      ? `color-mix(in srgb, var(--af-color-danger) ${Math.round(blockPulse * 9)}%, var(--af-color-surface-1))`
                      : "rgb(255 255 255 / 0.03)",
                  opacity: lerp(0.55, 1, prog(frame, taskAt - 10 + c * 2, 14)),
                }}
              >
                <p
                  style={{
                    padding: "14px 14px 0",
                    display: "flex",
                    alignItems: "center",
                    gap: 8,
                    fontSize: 17,
                    fontWeight: 560,
                    color: "var(--af-color-text-muted)",
                  }}
                >
                  <span
                    style={{
                      width: 9,
                      height: 9,
                      borderRadius: 9,
                      background: ["#8b8f9b", "#7fb0ff", "#8f80ff", "#f47b7b", "#5fd49b"][c],
                    }}
                  />
                  {name}
                </p>
              </div>
            ))}

            {/* Dependencies between cards. */}
            <svg
              width={W}
              height={H}
              style={{ position: "absolute", inset: 0, pointerEvents: "none" }}
            >
              {(
                [
                  [[2, 0], [1, 0], "#8f80ff"],
                  [[2, 0], [1, 1], "#8f80ff"],
                  [[4, 1], [3, 0], "#8f80ff"],
                  [[3, 0], [0, 2], "#f47b7b"],
                ] as Array<[[number, number], [number, number], string]>
              ).map(([a, b, color], i) => {
                const A = slot(a);
                const B = slot(b);
                const x1 = A.x;
                const y1 = A.y + CARD_H / 2;
                const x2 = B.x + COL_W;
                const y2 = B.y + CARD_H / 2;
                const p =
                  prog(frame, depAt + i * 5, 24, easeInOut) * (1 - prog(frame, assignAt - 14, 12));
                return (
                  <path
                    key={i}
                    d={`M${x1} ${y1} C${x1 - 40} ${y1}, ${x2 + 40} ${y2}, ${x2} ${y2}`}
                    fill="none"
                    stroke={color}
                    strokeWidth={3}
                    strokeLinecap="round"
                    pathLength={1}
                    strokeDasharray={1}
                    strokeDashoffset={1 - p}
                    opacity={p > 0 ? 0.95 : 0}
                    style={{ filter: `drop-shadow(0 0 6px ${color})` }}
                  />
                );
              })}
            </svg>

            {/* Cards. */}
            {CARDS.map((card, i) => {
              const drop = rise(frame, taskAt + i * 2.4, 150, 17);
              const a = slot(card.from);
              const b = slot(card.to ?? card.from);
              const t = card.id === "STK-31" ? landed : moved;
              const x = lerp(a.x, b.x, t);
              const y = lerp(a.y, b.y, t);
              const moving =
                t > 0.02 &&
                t < 0.98 &&
                card.to !== undefined &&
                (card.id === "STK-35" || card.id === "STK-31");
              const who: Who | undefined =
                card.id === "STK-35" ? (assigned ? { agent: "security" } : undefined) : card.who;
              const blocked = card.id === "STK-34";
              const done = card.from[0] === 4 || (card.id === "STK-31" && landed > 0.9);
              const o = card.id === "STK-35" ? 1 : owners(i);
              return (
                <div
                  key={card.id}
                  style={{
                    position: "absolute",
                    left: x,
                    top: y - (1 - drop) * 60,
                    width: COL_W,
                    height: CARD_H,
                    padding: "12px 14px",
                    borderRadius: 13,
                    background: "#242735",
                    border: `1.5px solid ${blocked && blockPulse > 0 ? `rgb(244 123 123 / ${0.4 + blockPulse * 0.6})` : moving ? "var(--af-color-accent-strong)" : "var(--af-color-border-strong)"}`,
                    boxShadow: moving
                      ? "0 30px 50px -14px rgb(0 0 0 / 0.9), 0 0 40px -6px rgb(143 128 255 / 0.8)"
                      : blocked && blockPulse > 0
                        ? `0 0 ${40 * blockPulse}px -6px rgb(244 123 123 / 0.9)`
                        : "0 10px 22px -14px rgb(0 0 0 / 0.8)",
                    opacity: Math.min(1, drop * 1.5),
                    transform: `scale(${moving ? 1.06 : 1}) rotate(${moving ? -1.5 : 0}deg)`,
                    zIndex: moving ? 5 : 1,
                  }}
                >
                  <p
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: 7,
                      fontFamily: "var(--font-mono)",
                      fontSize: 13.5,
                      color: "var(--af-color-text-subtle)",
                    }}
                  >
                    {card.id}
                    {done ? <Check size={15} color="var(--af-color-success)" /> : null}
                    {blocked && blockPulse > 0 ? (
                      <Ban size={14} color="var(--af-color-danger)" />
                    ) : null}
                    {card.chip ? (
                      <span
                        style={{
                          marginLeft: "auto",
                          display: "inline-flex",
                          alignItems: "center",
                          gap: 4,
                          color: "var(--af-color-accent-strong)",
                        }}
                      >
                        <Link2 size={13} /> {card.chip}
                      </span>
                    ) : null}
                  </p>
                  <p
                    style={{
                      marginTop: 5,
                      height: 42,
                      overflow: "hidden",
                      fontSize: 16.5,
                      lineHeight: 1.26,
                      color: "var(--af-color-text)",
                    }}
                  >
                    {card.title}
                  </p>
                  <p
                    style={{
                      marginTop: 7,
                      height: 28,
                      display: "flex",
                      alignItems: "center",
                      gap: 8,
                      fontSize: 13.5,
                      color: "var(--af-color-text-muted)",
                      whiteSpace: "nowrap",
                      overflow: "hidden",
                    }}
                  >
                    {who ? (
                      <>
                        <span style={{ display: "flex", transform: `scale(${o})` }}>
                          <WhoBadge who={who} size={26} />
                        </span>
                        <span style={{ opacity: Math.min(1, o) }}>{whoName(who)}</span>
                      </>
                    ) : (
                      <span style={{ color: "var(--af-color-text-subtle)" }}>Unassigned</span>
                    )}
                  </p>
                </div>
              );
            })}

            {/* Timeline. */}
            <div
              style={{
                ...surface,
                left: COL_X,
                top: 880,
                width: 1044,
                height: 332,
                padding: "20px 28px",
                opacity: lerp(0.55, 1, prog(frame, taskAt + 16, 20)),
              }}
            >
              <Label>Timeline · Nov 3 to Nov 21</Label>
              <div style={{ position: "relative", marginTop: 16, height: 240 }}>
                {[0.2, 0.4, 0.6, 0.8].map((g) => (
                  <span
                    key={g}
                    style={{
                      position: "absolute",
                      left: `${g * 100}%`,
                      top: 0,
                      bottom: 0,
                      width: 1,
                      background: "var(--af-color-border)",
                    }}
                  />
                ))}
                {(
                  [
                    ["Requirements", 0, 0.08, "#5fd49b"],
                    ["Architecture and design", 0.08, 0.22, "#5fd49b"],
                    ["Reservations", 0.22, 0.6, "#8f80ff"],
                    ["Migration", 0.5, 0.66, "#f47b7b"],
                    ["Load test", 0.6, 0.74, "#7fb0ff"],
                    ["Staging release", 0.74, 0.8, "#7fb0ff"],
                  ] as Array<[string, number, number, string]>
                ).map(([name, a, b, color], i) => {
                  const p = prog(frame, taskAt + 22 + i * 4, 26, easeInOut);
                  return (
                    <span
                      key={name}
                      style={{
                        position: "absolute",
                        left: `${a * 100}%`,
                        top: i * 38,
                        width: `${(b - a) * 100 * p}%`,
                        minWidth: p > 0 ? 8 : 0,
                        height: 28,
                        borderRadius: 8,
                        background: `color-mix(in srgb, ${color} 34%, #14151b)`,
                        border: `1px solid color-mix(in srgb, ${color} 70%, transparent)`,
                        overflow: "visible",
                        whiteSpace: "nowrap",
                        fontSize: 15,
                        lineHeight: "26px",
                        paddingLeft: 10,
                        color: "var(--af-color-text)",
                      }}
                    >
                      <span style={{ opacity: p }}>{name}</span>
                    </span>
                  );
                })}
                <span
                  style={{
                    position: "absolute",
                    left: "52%",
                    top: -6,
                    bottom: 0,
                    width: 2,
                    background: "var(--af-color-accent-strong)",
                    boxShadow: "0 0 12px rgb(143 128 255 / 0.9)",
                  }}
                />
              </div>
            </div>

            {/* Activity. */}
            <div
              style={{
                ...surface,
                left: 1648,
                top: 104,
                width: 524,
                height: 596,
                padding: 24,
                overflow: "hidden",
              }}
            >
              <Label>Activity</Label>
              <div style={{ position: "relative", marginTop: 14 }}>
                {[...newActivity]
                  .reverse()
                  .filter((a) => frame >= a.at)
                  .map((a, i) => {
                    const p = rise(frame, a.at, 170, 18);
                    return (
                      <ActivityRow
                        key={a.text}
                        y={i * 92 - (1 - p) * 60}
                        o={Math.min(1, p * 1.4)}
                        who={a.who}
                        text={a.text}
                        time="now"
                        fresh
                        icon={a.icon}
                      />
                    );
                  })}
                {(
                  [
                    [{ person: "kofi" }, "assigned the migration to the DevOps agent", "1 h ago"],
                    [{ person: "ama" }, "approved the reservation wireframes", "Yesterday"],
                    [
                      { agent: "coordinator" },
                      "marked the milestone reached: Design approved",
                      "Yesterday",
                    ],
                    [{ person: "lena" }, "approved the architecture, ADR-0004", "Nov 6"],
                  ] as Array<[Who, string, string]>
                ).map(([who, text, time], i) => (
                  <ActivityRow
                    key={text}
                    y={
                      (i + shown) * 92 -
                      (1 - rise(frame, newActivity[shown - 1]?.at ?? -99, 170, 18)) * 92
                    }
                    o={1}
                    who={who}
                    text={text}
                    time={time}
                  />
                ))}
              </div>
            </div>

            {/* Summary. */}
            <div
              style={{
                ...surface,
                left: 1648,
                top: 720,
                width: 524,
                height: 492,
                padding: 24,
                border: `1px solid color-mix(in srgb, var(--af-color-accent-strong) ${Math.round(prog(frame, syncAt + 10, 20) * 60)}%, var(--af-color-border))`,
                boxShadow: `0 0 ${prog(frame, syncAt + 10, 20) * 60}px -10px rgb(143 128 255 / 0.7)`,
              }}
            >
              <Label style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <Sparkles size={17} color="var(--af-color-accent-strong)" /> Summary ·{" "}
                {projectSummary.author}
              </Label>
              <p
                style={{
                  marginTop: 14,
                  fontSize: 25,
                  fontWeight: 560,
                  lineHeight: 1.28,
                  letterSpacing: "-0.015em",
                  minHeight: 64,
                }}
              >
                <Typed text={projectSummary.headline} at={syncAt + 14} cps={60} caret={false} />
              </p>
              <ul
                style={{
                  marginTop: 14,
                  display: "grid",
                  gap: 10,
                  fontSize: 18,
                  lineHeight: 1.35,
                  color: "var(--af-color-text-muted)",
                }}
              >
                {projectSummary.points.map((pt, i) => (
                  <li key={pt} style={{ opacity: prog(frame, syncAt + 40 + i * 9, 14) }}>
                    {pt}
                  </li>
                ))}
              </ul>
              <p
                style={{
                  position: "absolute",
                  left: 24,
                  right: 24,
                  bottom: 20,
                  fontSize: 15,
                  color: "var(--af-color-text-subtle)",
                }}
              >
                {projectSummary.basis}
              </p>
            </div>

            {/* Live cursors. */}
            <Cursor
              x={lerp(420, 330, prog(frame, ideaAt, 30, easeInOut))}
              y={lerp(560, 300, prog(frame, ideaAt, 30, easeInOut))}
              person="dana"
              opacity={prog(frame, 20, 12) * (1 - prog(frame, taskAt, 12))}
              size={34}
            />
            <Cursor
              x={kofiX}
              y={kofiY}
              person="kofi"
              press={press}
              opacity={prog(frame, taskAt + 30, 12) * (1 - prog(frame, landAt, 12))}
              size={34}
            />
            <Cursor
              x={1500 + Math.sin(frame / 30) * 40}
              y={480 + Math.cos(frame / 24) * 26}
              person="marco"
              opacity={prog(frame, apprAt - 20, 12)}
              size={34}
            />
          </div>
        </Plane>

        {/* The blocker, called out above the board. */}
        <Plane
          x={slot([3, 0]).x + COL_W / 2 - W / 2 + 190}
          y={slot([3, 0]).y - H / 2 + 196}
          z={90}
          w={470}
          h={104}
          s={rise(frame, blockAt + 8, 180, 16)}
          opacity={
            Math.min(1, rise(frame, blockAt + 8, 180, 16)) * (1 - prog(frame, assignAt - 10, 10))
          }
        >
          <div
            style={{
              position: "absolute",
              inset: 0,
              padding: "14px 18px",
              borderRadius: 14,
              background: "rgb(38 16 18 / 0.96)",
              border: "1px solid rgb(244 123 123 / 0.6)",
              boxShadow:
                "0 24px 50px -18px rgb(0 0 0 / 0.9), 0 0 50px -12px rgb(244 123 123 / 0.7)",
            }}
          >
            <p
              style={{
                display: "flex",
                alignItems: "center",
                gap: 8,
                fontSize: 17,
                fontWeight: 600,
                color: "var(--af-color-danger)",
              }}
            >
              <Ban size={18} /> Blocked · STK-34
            </p>
            <p
              style={{ marginTop: 6, fontSize: 18, lineHeight: 1.3, color: "var(--af-color-text)" }}
            >
              Waiting for Kofi Mensah to approve the staging migration
            </p>
          </div>
        </Plane>

        {/* Assigning the task. */}
        <Plane
          x={target.x + 330 - W / 2}
          y={target.y + 150 - H / 2}
          z={110}
          w={360}
          h={176}
          s={lerp(0.9, 1, popover)}
          opacity={popover}
        >
          <div
            style={{
              position: "absolute",
              inset: 0,
              padding: 14,
              borderRadius: 16,
              background: "rgb(22 23 30 / 0.98)",
              border: "1px solid var(--af-color-border-strong)",
              boxShadow: "0 30px 60px -18px rgb(0 0 0 / 0.95)",
            }}
          >
            <Label style={{ fontSize: 13 }}>Assign STK-35</Label>
            {(
              [
                [{ person: "priya" }, "Priya Nair", false],
                [{ agent: "security" }, "Security agent", true],
              ] as Array<[Who, string, boolean]>
            ).map(([who, name, pick]) => (
              <p
                key={name}
                style={{
                  marginTop: 8,
                  display: "flex",
                  alignItems: "center",
                  gap: 10,
                  padding: "8px 10px",
                  borderRadius: 10,
                  fontSize: 19,
                  background:
                    pick && frame >= assignAt + 34 ? "var(--af-color-accent-soft)" : "transparent",
                  border: `1px solid ${pick && frame >= assignAt + 34 ? "var(--af-color-accent-line)" : "transparent"}`,
                }}
              >
                <WhoBadge who={who} size={30} /> {name}
                {pick && frame >= assignAt + 44 ? (
                  <Check
                    size={18}
                    style={{ marginLeft: "auto" }}
                    color="var(--af-color-accent-strong)"
                  />
                ) : null}
              </p>
            ))}
          </div>
        </Plane>

        {/* The agent answers. */}
        <Plane
          x={slot([1, 2]).x + 330 - W / 2}
          y={slot([1, 2]).y + 30 - H / 2}
          z={130}
          w={430}
          h={112}
          s={rise(frame, takeAt + 24, 180, 16)}
          opacity={
            Math.min(1, rise(frame, takeAt + 24, 180, 16)) * (1 - prog(frame, landAt - 4, 12))
          }
        >
          <div
            style={{
              position: "absolute",
              inset: 0,
              display: "flex",
              gap: 12,
              padding: "14px 16px",
              borderRadius: "16px 16px 16px 4px",
              background: "rgb(24 23 38 / 0.98)",
              border: "1px solid var(--af-color-accent-line)",
              boxShadow:
                "0 26px 50px -18px rgb(0 0 0 / 0.95), 0 0 50px -14px rgb(143 128 255 / 0.8)",
            }}
          >
            <AgentDot size={38} />
            <p style={{ fontSize: 18.5, lineHeight: 1.32, color: "var(--af-color-text)" }}>
              <b style={{ fontWeight: 600 }}>Security agent</b>
              <br />
              Picked up STK-35. Plan ready for Priya&rsquo;s review.
            </p>
          </div>
        </Plane>

        {/* Two people at the same workspace, out of focus in the foreground. */}
        {(
          [
            [-760, "long", "rgb(127 176 255)", false],
            [820, "short", "rgb(143 128 255)", true],
          ] as const
        ).map(([x, hair, rim, flip]) => {
          const zv = 950 + cam.z;
          return (
            <Plane
              key={x}
              x={x}
              y={560}
              z={950}
              w={640}
              h={770}
              opacity={nearFade(zv, 2000, 0.02, 0.3) * prog(frame, 0, 12)}
              blur={10}
            >
              <Silhouette w={640} hair={hair} rim={rim} rimOpacity={0.9} flip={flip} />
            </Plane>
          );
        })}

        <Dust
          frame={frame}
          seed="plan"
          count={30}
          spread={[3200, 1700, 1600]}
          zOffset={500}
          opacity={0.7}
        />
      </Stage>
    </SceneShell>
  );
}

function ActivityRow({
  y,
  o,
  who,
  text,
  time,
  fresh,
  icon,
}: {
  y: number;
  o: number;
  who: Who;
  text: string;
  time: string;
  fresh?: boolean;
  icon?: ReactNode;
}) {
  return (
    <div
      style={{
        position: "absolute",
        left: 0,
        right: 0,
        top: y,
        height: 80,
        display: "flex",
        gap: 12,
        padding: "12px 14px",
        borderRadius: 12,
        background: fresh ? "var(--af-color-accent-soft)" : "transparent",
        border: `1px solid ${fresh ? "var(--af-color-accent-line)" : "transparent"}`,
        opacity: o,
      }}
    >
      <WhoBadge who={who} size={36} />
      <p style={{ flex: 1, fontSize: 18, lineHeight: 1.3, color: "var(--af-color-text-muted)" }}>
        <b style={{ color: "var(--af-color-text)", fontWeight: 580 }}>{whoName(who)}</b> {text}
        <span style={{ display: "block", fontSize: 14.5, color: "var(--af-color-text-subtle)" }}>
          {time}
        </span>
      </p>
      {icon ? <span style={{ color: "var(--af-color-accent-strong)" }}>{icon}</span> : null}
    </div>
  );
}
