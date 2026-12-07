import {
  Activity,
  CircleAlert,
  CircleX,
  GitBranch,
  MessageSquare,
  Rocket,
  ShieldAlert,
  Unlink,
} from "lucide-react";
import { AbsoluteFill, Easing, interpolate, random, useCurrentFrame } from "remotion";
import { Monitor } from "../components/Devices";
import { IdeMock } from "../components/IdeMock";
import { MaskWords } from "../components/Kinetic";
import { Bokeh, Dust, Flare, Glow } from "../components/Light";
import {
  Bars,
  MiniBoard,
  MiniChart,
  MiniCode,
  MiniLogs,
  MiniScreen,
  Panel,
} from "../components/Mini";
import { Silhouette, type Hair } from "../components/People";
import { PreviewTag } from "../components/Pill";
import { SceneShell } from "../components/SceneShell";
import { Group, Plane, Stage, dof, nearFade, sway } from "../components/Stage";
import type { SceneProps } from "../Explainer";
import { easeInOut, lerp, prog, rise } from "../lib/motion";
import { cue } from "../timeline";

/**
 * Opening: one unbroken move forward through five vignettes of the problem, 2,400 units apart.
 * Every image is an illustration; nothing here depicts a real organization or incident.
 */
const P = 2000;
const S = 2400;
const fly = Easing.bezier(0.7, 0, 0.2, 1);

/** Camera dolly: slow creep while a line is spoken, a fast push between lines. */
function dolly(frame: number, moves: number[]): number {
  const segs: Array<[number, number, number, number, boolean]> = [
    [0, moves[0]!, -300, 110, false],
    [moves[0]!, moves[0]! + 30, 110, S - 190, true],
    [moves[0]! + 30, moves[1]!, S - 190, S + 100, false],
    [moves[1]!, moves[1]! + 30, S + 100, 2 * S - 210, true],
    [moves[1]! + 30, moves[2]!, 2 * S - 210, 2 * S + 110, false],
    [moves[2]!, moves[2]! + 30, 2 * S + 110, 3 * S - 210, true],
    [moves[2]! + 30, moves[3]!, 3 * S - 210, 3 * S + 110, false],
    [moves[3]!, moves[3]! + 30, 3 * S + 110, 4 * S - 230, true],
    [moves[3]! + 30, 640, 4 * S - 230, 4 * S + 90, false],
  ];
  for (const [f0, f1, z0, z1, eased] of segs) {
    if (frame <= f1)
      return interpolate(frame, [f0, f1], [z0, z1], {
        extrapolateLeft: "clamp",
        extrapolateRight: "clamp",
        easing: eased ? fly : undefined,
      });
  }
  return 4 * S + 90;
}

/** Visibility of something at view depth `zv`: fades in from the distance, out before the lens. */
function seen(zv: number): number {
  const far = interpolate(zv, [-S * 1.35, -S * 0.5], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  return far * nearFade(zv, P, 0.3, 0.68);
}

/* Beat 1: an office at night ------------------------------------------------------------------- */

const DESKS: Array<{
  x: number;
  z: number;
  hair?: Hair;
  ui: "code" | "board" | "chart" | "logs";
  tint: string;
}> = [
  { x: -1030, z: 330, hair: "long", ui: "board", tint: "#7fb0ff" },
  { x: 1060, z: 300, hair: "short", ui: "logs", tint: "#8f80ff" },
  { x: -470, z: -520, hair: "bun", ui: "code", tint: "#8f80ff" },
  { x: 560, z: -560, ui: "chart", tint: "#5fd49b" },
  { x: -1640, z: -1250, hair: "short", ui: "chart", tint: "#8f80ff" },
  { x: -610, z: -1420, ui: "logs", tint: "#7fb0ff" },
  { x: 420, z: -1380, hair: "curly", ui: "code", tint: "#8f80ff" },
  { x: 1500, z: -1300, hair: "short", ui: "board", tint: "#f0a35e" },
  { x: -1250, z: -2300, ui: "code", tint: "#7fb0ff" },
  { x: 60, z: -2350, hair: "long", ui: "board", tint: "#8f80ff" },
  { x: 1350, z: -2250, ui: "chart", tint: "#8f80ff" },
];

function DeskUi({ ui, seed, tint }: { ui: string; seed: string; tint: string }) {
  return (
    <MiniScreen tint={tint}>
      <div
        style={{ transform: "scale(2.6)", transformOrigin: "0 0", width: "38.4%", height: "38%" }}
      >
        {ui === "code" ? <MiniCode seed={seed} rows={11} /> : null}
        {ui === "board" ? <MiniBoard seed={seed} /> : null}
        {ui === "chart" ? <MiniChart seed={seed} /> : null}
        {ui === "logs" ? <MiniLogs seed={seed} rows={10} /> : null}
      </div>
    </MiniScreen>
  );
}

function Office({ frame, camZ }: { frame: number; camZ: number }) {
  const floorY = 470;
  const deskY = 250;
  // The room itself (windows, ceiling, floor) stays until the camera has left it.
  const room = interpolate(camZ, [S * 0.2, S * 0.85], [1, 0], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  if (room <= 0.001) return null;
  return (
    <Group>
      {/* The city beyond the glass. */}
      <Bokeh
        frame={frame}
        z={-4300}
        y={-420}
        w={9000}
        h={1300}
        count={80}
        size={[110, 300]}
        colors={["rgb(255 214 150)", "rgb(170 160 255)", "rgb(140 190 255)", "rgb(255 170 120)"]}
        opacity={room}
        boost={2.2}
      />
      <Plane
        z={-3300}
        y={-330}
        w={9000}
        h={2500}
        opacity={room * 0.85}
        style={{
          backgroundImage:
            "repeating-linear-gradient(90deg, rgb(3 4 7 / 0.95) 0 22px, transparent 22px 640px), linear-gradient(180deg, transparent 58%, rgb(3 4 7 / 0.95) 58% 59.4%, transparent 59.4%), linear-gradient(180deg, rgb(60 66 120 / 0.2), rgb(20 22 40 / 0.05) 70%)",
        }}
      />
      <Plane
        y={floorY}
        z={-1200}
        w={7600}
        h={6000}
        rx={90}
        opacity={room}
        style={{
          background:
            "radial-gradient(ellipse 46% 50% at 50% 60%, rgb(54 50 110 / 0.5), rgb(14 15 24 / 0.9) 60%, #07080b 100%)",
          maskImage: "radial-gradient(ellipse 50% 50% at 50% 55%, black 40%, transparent 72%)",
        }}
      />
      {DESKS.map((d, i) => {
        const zv = d.z + camZ;
        const far = interpolate(zv, [-3400, -1500], [0.35, 1], {
          extrapolateLeft: "clamp",
          extrapolateRight: "clamp",
        });
        const o = far * nearFade(zv, P, 0.3, 0.62) * room;
        if (o <= 0.01) return null;
        const blur = dof(zv + 640, 0.0065, 12);
        return (
          <Group key={i} x={d.x} z={d.z}>
            {/* Desk top, lit by its screen. */}
            <Plane
              y={deskY}
              z={150}
              w={980}
              h={520}
              rx={90}
              opacity={o}
              blur={blur}
              style={{
                borderRadius: 14,
                background: `radial-gradient(ellipse 52% 70% at 50% 26%, color-mix(in srgb, ${d.tint} 34%, #14151c), #0d0e13 80%)`,
                border: "1px solid rgb(255 255 255 / 0.08)",
              }}
            />
            <Monitor w={700} y={deskY} glow={d.tint} stand={110} opacity={o} blur={blur}>
              <DeskUi ui={d.ui} seed={`desk-${i}`} tint={d.tint} />
            </Monitor>
            {d.hair ? (
              <Plane
                x={random(`sit-${i}`) * 50 - 25}
                y={deskY - 150 + Math.sin(frame / 46 + i) * 2.5}
                z={340}
                w={430}
                h={516}
                rz={Math.sin(frame / 70 + i * 2) * 1.2}
                opacity={o}
                blur={dof(zv + 340 + 640, 0.0065, 13) + 0.8}
              >
                <Silhouette w={430} hair={d.hair} rim={d.tint} rimOpacity={1} />
              </Plane>
            ) : null}
          </Group>
        );
      })}
    </Group>
  );
}

/* Beat 2: code is only part of it -------------------------------------------------------------- */

function CodeAndMore({ frame, camZ, at }: { frame: number; camZ: number; at: number }) {
  const more = cue("open", "open-2", "only part");
  const zv = -S + camZ;
  const side = [
    {
      x: -1330,
      y: -330,
      z: -760,
      w: 720,
      h: 430,
      title: "Sprint board",
      icon: <GitBranch size={22} />,
      body: <MiniBoard seed="b2-board" />,
    },
    {
      x: 1290,
      y: -390,
      z: -980,
      w: 700,
      h: 380,
      title: "Delivery pipeline",
      icon: <Rocket size={22} />,
      body: <MiniChart seed="b2-pipe" color="var(--af-color-info)" />,
    },
    {
      x: 1210,
      y: 420,
      z: -620,
      w: 640,
      h: 360,
      title: "Alerts",
      icon: <CircleAlert size={22} color="var(--af-color-warning)" />,
      body: <MiniLogs seed="b2-alerts" rows={7} />,
    },
    {
      x: -1240,
      y: 440,
      z: -1180,
      w: 700,
      h: 360,
      title: "Audit requests",
      icon: <ShieldAlert size={22} />,
      body: <Bars seed="b2-audit" rows={6} />,
    },
  ];
  const dim = prog(frame, more, 26, easeInOut);
  return (
    <Group z={-S}>
      <Glow z={-1500} w={3600} h={2200} color="rgb(127 156 255 / 0.2)" opacity={seen(zv - 1500)} />
      {side.map((s, i) => {
        const p = rise(frame, more - 6 + i * 5, 110, 20);
        const o = seen(zv + s.z) * p;
        return (
          <Plane
            key={s.title}
            x={s.x}
            y={s.y}
            z={s.z + (1 - p) * -500}
            w={s.w}
            h={s.h}
            ry={s.x < 0 ? 16 : -16}
            opacity={o}
            blur={dof(zv + s.z, 0.004, 6) * (1 - dim * 0.6)}
          >
            <Panel title={s.title} icon={s.icon} lit={dim * 0.8}>
              {s.body}
            </Panel>
          </Plane>
        );
      })}
      <Plane
        x={-40}
        y={-30}
        w={1500}
        h={860}
        ry={lerp(10, 4, prog(frame, at, 70, easeInOut))}
        opacity={seen(zv)}
      >
        <IdeMock
          width={1500}
          height={860}
          state={{
            typed: Infinity,
            bug: "none",
            terminal: [
              { text: "~/inventory-service  (feat/reservations)", tone: "muted" },
              { text: "$ pnpm test", tone: "fg" },
              { text: "  Tests  6 passed (6)   exit 0", tone: "success" },
            ],
            planAt: 3,
            agent: "coding",
          }}
        />
      </Plane>
    </Group>
  );
}

/* Beat 3: plan together, deliver on time, ship securely ---------------------------------------- */

function TeamsApart({ frame, camZ }: { frame: number; camZ: number }) {
  const zv = -2 * S + camZ;
  const planAt = cue("open", "open-3", "plan together");
  const timeAt = cue("open", "open-3", "deliver on time");
  const shipAt = cue("open", "open-3", "ship securely");
  const lit = (at: number) => prog(frame, at - 4, 14) * (1 - prog(frame, at + 44, 26) * 0.55);
  const slip = prog(frame, timeAt + 4, 34, easeInOut);
  const fail = frame >= shipAt + 10;
  const o = seen(zv);
  return (
    <Group z={-2 * S}>
      <Glow z={-900} y={-80} w={3800} h={2000} color="rgb(107 90 143 / 0.24)" opacity={o} />
      {/* Plan together: two tools that do not share a plan. */}
      <Plane x={-650} y={-10} z={-300} w={560} h={540} ry={18} opacity={o}>
        <Panel
          title="Team chat"
          icon={<MessageSquare size={22} />}
          lit={lit(planAt)}
          tone="rgb(244 123 123)"
        >
          <Bars seed="b3-chat" rows={4} h={12} gap={16} />
          <div
            style={{
              marginTop: 26,
              display: "flex",
              alignItems: "center",
              gap: 14,
              padding: "14px 16px",
              borderRadius: 12,
              border: "1px dashed rgb(244 123 123 / 0.6)",
              color: "var(--af-color-danger)",
              fontSize: 22,
              opacity: prog(frame, planAt + 6, 14),
            }}
          >
            <Unlink size={24} /> Not linked to the plan
          </div>
          <p style={{ marginTop: 18, fontSize: 19, color: "var(--af-color-text-subtle)" }}>
            4 tools · 3 teams · no shared view
          </p>
        </Panel>
      </Plane>
      {/* Deliver on time: a milestone slips. */}
      <Plane x={0} y={-30} z={-600} w={760} h={520} opacity={o}>
        <Panel
          title="Release timeline"
          icon={<Activity size={22} />}
          lit={lit(timeAt)}
          tone="rgb(242 192 99)"
        >
          <div style={{ position: "relative", height: 300, marginTop: 18 }}>
            {[0, 1, 2, 3].map((r) => (
              <span
                key={r}
                style={{
                  position: "absolute",
                  left: `${6 + r * 14}%`,
                  top: 16 + r * 58,
                  width: `${30 + r * 6 + (r === 3 ? slip * 22 : 0)}%`,
                  height: 26,
                  borderRadius: 8,
                  background: r === 3 ? "rgb(242 192 99 / 0.5)" : "var(--af-color-surface-3)",
                }}
              />
            ))}
            {/* Planned and actual milestone markers. */}
            <span
              style={{
                position: "absolute",
                left: "70%",
                top: 0,
                bottom: 20,
                width: 2,
                background: "var(--af-color-border-strong)",
              }}
            />
            <span
              style={{
                position: "absolute",
                left: `${70 + slip * 20}%`,
                top: 0,
                bottom: 20,
                width: 3,
                background: "var(--af-color-danger)",
                boxShadow: "0 0 18px rgb(244 123 123 / 0.8)",
                opacity: prog(frame, timeAt, 8),
              }}
            />
            <span
              style={{
                position: "absolute",
                left: `${70 + slip * 20}%`,
                bottom: -18,
                transform: "translateX(-50%)",
                padding: "5px 12px",
                borderRadius: 8,
                background: "var(--af-color-danger-soft)",
                border: "1px solid rgb(244 123 123 / 0.5)",
                color: "var(--af-color-danger)",
                fontFamily: "var(--font-mono)",
                fontSize: 18,
                whiteSpace: "nowrap",
                opacity: prog(frame, timeAt + 14, 12),
              }}
            >
              Milestone missed · {Math.round(slip * 9)} days late
            </span>
          </div>
        </Panel>
      </Plane>
      {/* Ship securely: a failed deployment and an open finding. */}
      <Plane x={650} y={-10} z={-300} w={560} h={540} ry={-18} opacity={o}>
        <Panel
          title="Deployment"
          icon={<Rocket size={22} />}
          lit={lit(shipAt)}
          tone="rgb(244 123 123)"
        >
          <div style={{ display: "flex", alignItems: "center", gap: 12, marginTop: 10 }}>
            {["Build", "Test", "Scan", "Deploy"].map((s, i) => {
              const bad = fail && i === 3;
              return (
                <span key={s} style={{ flex: 1, textAlign: "center" }}>
                  <span
                    style={{
                      display: "block",
                      height: 10,
                      borderRadius: 10,
                      background: bad
                        ? "var(--af-color-danger)"
                        : i < 3
                          ? "var(--af-color-success)"
                          : "var(--af-color-surface-3)",
                      boxShadow: bad ? "0 0 22px rgb(244 123 123 / 0.9)" : undefined,
                    }}
                  />
                  <span
                    style={{
                      display: "block",
                      marginTop: 10,
                      fontSize: 18,
                      color: "var(--af-color-text-muted)",
                    }}
                  >
                    {s}
                  </span>
                </span>
              );
            })}
          </div>
          <div
            style={{
              marginTop: 30,
              display: "grid",
              gap: 14,
              fontSize: 22,
              opacity: fail ? prog(frame, shipAt + 10, 12) : 0,
            }}
          >
            <span
              style={{
                display: "flex",
                gap: 12,
                alignItems: "center",
                color: "var(--af-color-danger)",
              }}
            >
              <CircleX size={24} /> Deployment failed · rolled back by hand
            </span>
            <span
              style={{
                display: "flex",
                gap: 12,
                alignItems: "center",
                color: "var(--af-color-warning)",
              }}
            >
              <ShieldAlert size={24} /> 2 security findings still open
            </span>
          </div>
        </Panel>
      </Plane>
      {/* Two people, each at their own screen. */}
      <Plane
        x={-1010}
        y={480}
        z={470}
        w={640}
        h={770}
        opacity={o}
        blur={8}
        rz={Math.sin(frame / 60) * 1}
      >
        <Silhouette w={640} hair="long" rim="rgb(244 123 123)" rimOpacity={0.5} />
      </Plane>
      <Plane
        x={1040}
        y={500}
        z={520}
        w={660}
        h={790}
        opacity={o}
        blur={9}
        rz={Math.cos(frame / 66) * 1}
      >
        <Silhouette w={660} hair="short" rim="rgb(242 192 99)" rimOpacity={0.5} flip />
      </Plane>
    </Group>
  );
}

/* Beat 4: what is really happening inside the system ------------------------------------------- */

function Runtime({ frame, camZ }: { frame: number; camZ: number }) {
  const zv = -3 * S + camZ;
  const o = seen(zv);
  const odd = cue("open", "open-4", "really happening");
  const alert = prog(frame, odd, 16);
  const nodes = [
    { label: "api", a: -150, r: 520 },
    { label: "database", a: -30, r: 560 },
    { label: "cache", a: 40, r: 480 },
    { label: "queue", a: 150, r: 540 },
    { label: "worker", a: 205, r: 470 },
  ];
  const pulse = (frame % 44) / 44;
  return (
    <Group z={-3 * S}>
      <Glow z={-600} w={2600} h={2000} color="rgb(79 195 224 / 0.2)" opacity={o} />
      <Plane w={1900} h={1000} opacity={o} y={-40}>
        <svg
          viewBox="-950 -500 1900 1000"
          width={1900}
          height={1000}
          style={{ overflow: "visible" }}
        >
          {/* Orbit rings around the running service. */}
          {[210, 330, 450].map((r, i) => (
            <ellipse
              key={r}
              rx={r * 1.5}
              ry={r * 0.62}
              fill="none"
              stroke="rgb(79 195 224 / 0.28)"
              strokeWidth={1.4}
              strokeDasharray={i === 1 ? "4 10" : undefined}
              transform={`rotate(${-8 + i * 3})`}
            />
          ))}
          {nodes.map((n, i) => {
            const rad = ((n.a + frame * 0.05) * Math.PI) / 180;
            const x = Math.cos(rad) * n.r * 1.35;
            const y = Math.sin(rad) * n.r * 0.62;
            return (
              <g key={n.label}>
                <line
                  x1={0}
                  y1={0}
                  x2={x}
                  y2={y}
                  stroke="rgb(79 195 224 / 0.4)"
                  strokeWidth={1.6}
                />
                <circle
                  cx={x * ((pulse + i * 0.21) % 1)}
                  cy={y * ((pulse + i * 0.21) % 1)}
                  r={5}
                  fill="#bdf0ff"
                />
                <rect
                  x={x - 74}
                  y={y - 24}
                  width={148}
                  height={48}
                  rx={12}
                  fill="#11151b"
                  stroke="rgb(79 195 224 / 0.55)"
                />
                <text
                  x={x}
                  y={y + 7}
                  textAnchor="middle"
                  fontSize={21}
                  fill="#cfd3dc"
                  fontFamily="var(--font-mono)"
                >
                  {n.label}
                </text>
              </g>
            );
          })}
          {/* The connection nobody expected. */}
          <g opacity={alert}>
            <line
              x1={0}
              y1={0}
              x2={640 * alert}
              y2={-250 * alert}
              stroke="rgb(244 123 123)"
              strokeWidth={2.6}
              strokeDasharray="10 8"
            />
            <circle
              cx={640}
              cy={-250}
              r={34 + Math.sin(frame / 4) * 6}
              fill="rgb(244 123 123 / 0.16)"
              stroke="rgb(244 123 123)"
              strokeWidth={2}
            />
            <text
              x={640}
              y={-241}
              textAnchor="middle"
              fontSize={30}
              fill="rgb(244 123 123)"
              fontWeight={600}
            >
              ?
            </text>
          </g>
          <rect
            x={-150}
            y={-56}
            width={300}
            height={112}
            rx={22}
            fill="#0f1319"
            stroke="rgb(79 195 224 / 0.8)"
            strokeWidth={2}
          />
          <text x={0} y={-6} textAnchor="middle" fontSize={25} fill="#e9ebf0" fontWeight={600}>
            inventory-service
          </text>
          <text
            x={0}
            y={28}
            textAnchor="middle"
            fontSize={18}
            fill="#8b8f9b"
            fontFamily="var(--font-mono)"
          >
            production · running
          </text>
        </svg>
      </Plane>
      <Plane x={330} y={-360} z={120} w={430} h={64} opacity={o * alert}>
        <div
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 12,
            padding: "12px 20px",
            borderRadius: 14,
            background: "rgb(40 16 18 / 0.92)",
            border: "1px solid rgb(244 123 123 / 0.6)",
            boxShadow: "0 0 50px -8px rgb(244 123 123 / 0.7)",
            color: "var(--af-color-danger)",
            fontSize: 24,
            fontWeight: 560,
            whiteSpace: "nowrap",
          }}
        >
          <CircleAlert size={26} /> Unexpected activity
        </div>
      </Plane>
    </Group>
  );
}

/* Beat 5: fragments instead of evidence -------------------------------------------------------- */

const FRAGMENTS = Array.from({ length: 15 }, (_, i) => {
  const r = (k: string) => random(`frag-${i}-${k}`);
  return {
    x: (r("x") - 0.56) * 2300,
    y: (r("y") - 0.5) * 900 - 60,
    z: -200 - r("z") * 900,
    rz: (r("rz") - 0.5) * 16,
    ry: (r("ry") - 0.5) * 30,
    w: 300 + r("w") * 170,
    missing: i % 5 === 3,
    clock: `${String(13 + Math.floor(r("h") * 2)).padStart(2, "0")}:${String(Math.floor(r("m") * 60)).padStart(2, "0")}:${String(Math.floor(r("s") * 60)).padStart(2, "0")}`,
  };
});

function Fragments({ frame, camZ, collapse }: { frame: number; camZ: number; collapse: number }) {
  const zv = -4 * S + camZ;
  const o = seen(zv);
  const q = cue("open", "open-5");
  const questions = [
    { text: "What happened?", at: q + 4, x: -420, y: -400 },
    { text: "When?", at: q + 22, x: 60, y: -230 },
    { text: "Who approved it?", at: q + 40, x: -330, y: -60 },
  ];
  return (
    <Group z={-4 * S}>
      <Glow
        z={-1200}
        w={3600}
        h={2200}
        color="rgb(240 163 94 / 0.3)"
        opacity={o * (1 - collapse)}
      />
      {FRAGMENTS.map((f, i) => {
        const inP = rise(frame, q - 40 + i * 2, 90, 18);
        const flicker = 0.82 + 0.18 * Math.sin(frame / (3 + (i % 4)) + i * 3);
        const k = collapse;
        return (
          <Plane
            key={i}
            x={lerp(f.x, 0, k)}
            y={lerp(f.y, 0, k)}
            z={lerp(f.z, -300, k)}
            rz={f.rz * (1 - k)}
            ry={f.ry * (1 - k)}
            s={lerp(1, 0.05, k)}
            w={f.w}
            h={150}
            opacity={o * inP * (f.missing ? 1 : flicker) * (1 - k * k)}
            blur={dof(f.z + 500, 0.005, 4)}
          >
            {f.missing ? (
              <div
                style={{
                  position: "absolute",
                  inset: 0,
                  borderRadius: 12,
                  border: "2px dashed rgb(240 163 94 / 0.6)",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  fontSize: 22,
                  fontFamily: "var(--font-mono)",
                  color: "var(--af-color-ember)",
                }}
              >
                missing
              </div>
            ) : (
              <div
                style={{
                  position: "absolute",
                  inset: 0,
                  borderRadius: 12,
                  padding: "16px 18px",
                  background: "rgb(17 18 23 / 0.95)",
                  border: "1px solid var(--af-color-border-strong)",
                  clipPath:
                    i % 3 === 0
                      ? "polygon(0 0, 100% 0, 100% 62%, 86% 78%, 70% 66%, 52% 100%, 0 100%)"
                      : undefined,
                }}
              >
                <p
                  style={{
                    fontFamily: "var(--font-mono)",
                    fontSize: 17,
                    color: "var(--af-color-text-subtle)",
                  }}
                >
                  {f.clock}{" "}
                  <span style={{ color: "var(--af-color-ember)" }}>
                    {i % 4 === 1 ? "UTC?" : ""}
                  </span>
                </p>
                <div style={{ marginTop: 14 }}>
                  <Bars seed={`frag-${i}`} rows={3} h={9} gap={11} />
                </div>
              </div>
            )}
          </Plane>
        );
      })}
      {questions.map((qq) => {
        const p = rise(frame, qq.at, 130, 20);
        return (
          <Plane
            key={qq.text}
            x={qq.x}
            y={qq.y}
            z={120}
            w={900}
            h={120}
            opacity={o * p * (1 - prog(frame, cue("open", "open-5", "evidence") + 12, 16))}
          >
            <span
              style={{
                display: "inline-block",
                fontSize: 78,
                fontWeight: 620,
                letterSpacing: "-0.04em",
                color: "var(--af-color-text)",
                textShadow: "0 0 60px rgb(240 163 94 / 0.55)",
                transform: `translateY(${(1 - p) * 30}px)`,
                whiteSpace: "nowrap",
              }}
            >
              {qq.text}
            </span>
          </Plane>
        );
      })}
      {/* The investigator, in the foreground. */}
      <Plane
        x={470}
        y={300 + Math.sin(frame / 50) * 3}
        z={560}
        w={760}
        h={910}
        opacity={o * (1 - collapse)}
        blur={9}
        rz={-2 + Math.sin(frame / 80) * 1.2}
      >
        <Silhouette w={760} hair="headset" rim="rgb(240 163 94)" rimOpacity={0.65} />
      </Plane>
    </Group>
  );
}

/* Scene ---------------------------------------------------------------------------------------- */

const STATEMENTS: Array<{ line: string; text: string; accent: string[]; phrases?: string[] }> = [
  { line: "open-1", text: "Every organization runs on software.", accent: ["software"] },
  { line: "open-2", text: "Building it is only part of the challenge.", accent: ["only", "part"] },
  {
    line: "open-3",
    text: "Plan together. Deliver on time. Ship securely.",
    accent: [],
    phrases: ["plan together", "deliver on time", "ship securely"],
  },
  { line: "open-4", text: "Know what is really happening.", accent: ["really", "happening"] },
  { line: "open-5", text: "Evidence you can trust.", accent: ["trust"] },
];

export function Open({ duration, enter, exit }: SceneProps) {
  const frame = useCurrentFrame();
  const starts = STATEMENTS.map((s) => cue("open", s.line));
  // The camera leaves each vignette just before the next line is spoken.
  const moves = [starts[1]! - 12, starts[2]! - 12, starts[3]! - 12, starts[4]! - 12];
  const camZ = dolly(frame, moves);
  const collapse = prog(frame, duration - 24, 34, easeInOut);
  const drift = sway(frame, 1.2);
  // In the office the camera stands above the desks and looks down; afterwards it levels out.
  const leaveRoom = prog(frame, moves[0]!, 34, easeInOut);
  const flare = prog(frame, duration - 14, 30, easeInOut);

  return (
    <SceneShell duration={duration} enter={enter} exit={exit}>
      <Stage
        perspective={P}
        cam={{
          tz: -camZ,
          x: drift.x + Math.sin(frame / 130) * 60,
          y: drift.y + lerp(-150, 80, leaveRoom),
          rx: lerp(8, 2.4, leaveRoom) + drift.rx,
          ry: drift.ry + Math.sin(frame / 170) * 1.6,
        }}
      >
        <Office frame={frame} camZ={camZ} />
        {camZ > S * 0.2 ? <CodeAndMore frame={frame} camZ={camZ} at={starts[1]!} /> : null}
        {camZ > S * 1.1 ? <TeamsApart frame={frame} camZ={camZ} /> : null}
        {camZ > S * 2.1 ? <Runtime frame={frame} camZ={camZ} /> : null}
        {camZ > S * 3.1 ? <Fragments frame={frame} camZ={camZ} collapse={collapse} /> : null}
        <Group z={-camZ}>
          <Dust frame={frame} count={40} spread={[3600, 1900, 2400]} zOffset={-500} opacity={0.9} />
        </Group>
      </Stage>

      {/* Lower-third statements: the film's own words, above where player captions sit. */}
      <AbsoluteFill
        style={{
          background:
            "linear-gradient(to top, rgb(5 6 9 / 0.78) 0%, rgb(5 6 9 / 0.4) 26%, transparent 46%)",
          opacity: 1 - collapse,
        }}
      />
      {STATEMENTS.map((s, i) => {
        const at = starts[i]! - 2;
        const out = i < STATEMENTS.length - 1 ? starts[i + 1]! - 14 : duration - 26;
        if (frame < at - 2 || frame > out + 24) return null;
        const type = { fontSize: 70, fontWeight: 600, letterSpacing: "-0.04em", lineHeight: 1.1 };
        return (
          <div key={s.line} style={{ position: "absolute", left: 120, top: 760, right: 120 }}>
            {s.phrases ? (
              s.phrases.map((ph, k) => (
                <MaskWords
                  key={ph}
                  text={`${ph.charAt(0).toUpperCase()}${ph.slice(1)}.`}
                  at={cue("open", s.line, ph) - 2}
                  out={out}
                  gradient
                  style={{ ...type, marginRight: 22 }}
                />
              ))
            ) : (
              <MaskWords
                text={s.text}
                at={at}
                out={out}
                stagger={2.4}
                gradient
                accent={s.accent}
                style={type}
              />
            )}
          </div>
        );
      })}
      <div
        style={{
          position: "absolute",
          right: 80,
          top: 52,
          opacity: prog(frame, 14, 20) * (1 - collapse),
        }}
      >
        <PreviewTag>Illustrative scenes</PreviewTag>
      </div>

      {/* Everything gathers into one point of light, which the title opens from. */}
      <Flare x={960} y={540} w={lerp(200, 2400, flare)} h={lerp(2, 9, flare)} opacity={flare} />
      <div
        style={{
          position: "absolute",
          left: 960 - 500,
          top: 540 - 500,
          width: 1000,
          height: 1000,
          borderRadius: "50%",
          background:
            "radial-gradient(circle, rgb(190 180 255 / 0.9), rgb(143 128 255 / 0.35) 30%, transparent 62%)",
          opacity: flare * 0.9,
          transform: `scale(${lerp(0.05, 1.25, flare)})`,
          filter: "blur(18px)",
        }}
      />
    </SceneShell>
  );
}
