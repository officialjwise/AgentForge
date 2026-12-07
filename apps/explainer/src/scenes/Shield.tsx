import { Activity, AlertTriangle, KeyRound, Package, RotateCcw, ShieldAlert } from "lucide-react";
import type { ReactNode } from "react";
import { useCurrentFrame } from "remotion";
import { incident, lifecycleStages } from "@/content/story";
import { Beam, Bokeh, Dust, Floor, Glow, Sweep } from "../components/Light";
import { Pill, SyntheticTag } from "../components/Pill";
import { Avatar, Silhouette } from "../components/People";
import { SceneShell } from "../components/SceneShell";
import { Plane, Stage, camPath, dof, sway } from "../components/Stage";
import type { SceneProps } from "../Explainer";
import { easeInOut, lerp, prog, rise } from "../lib/motion";
import { cue } from "../timeline";

/**
 * ForgeShield. A scan sweeps the lifecycle rail; three checks rise where they apply (dependencies,
 * secrets, runtime behaviour). The runtime check turns red and becomes FINDING-0042, which Priya
 * reviews; she escalates it and requests a rollback that waits for approval.
 */
const RAIL_Y = -330;
const RAIL_Z = -420;
const STEP = 420;
const rx = (i: number) => (i - (lifecycleStages.length - 1) / 2) * STEP;
const RED = "rgb(244 123 123)";
const mono = { fontFamily: "var(--font-mono)" } as const;

const CHECKS = [
  {
    phrase: "vulnerable dependencies",
    stage: 5,
    x: -980,
    icon: <Package size={34} />,
    title: "Dependencies",
    detail: `${incident.dependency} · 1 low finding`,
    tone: "warning" as const,
    status: "Reviewed",
  },
  {
    phrase: "exposed secrets",
    stage: 7,
    x: 0,
    icon: <KeyRound size={34} />,
    title: "Secrets",
    detail: "PR #214 · none found",
    tone: "success" as const,
    status: "Clear",
  },
  {
    phrase: "unusual behavior",
    stage: 10,
    x: 980,
    icon: <Activity size={34} />,
    title: "Runtime behaviour",
    detail: `Outbound attempt to ${incident.address}`,
    tone: "danger" as const,
    status: "Unusual",
  },
];

export function Shield({ duration, enter, exit }: SceneProps) {
  const frame = useCurrentFrame();
  const c = (line: number, phrase?: string, off = 0) =>
    cue("shield", `shield-${line}`, phrase, off);
  const at = CHECKS.map((k) => c(1, k.phrase, -6));
  const findAt = c(2, "it raises a finding", -6);
  const teamAt = c(2, "for the security team", -2);

  const cam = camPath(frame, [
    { f: 0, x: -1500, y: -330, z: -900, rx: 3, ry: 10 },
    { f: 70, x: -700, y: -300, z: -1050, rx: 4, ry: 6 },
    { f: at[0]! - 4, x: -500, y: -120, z: -1800, rx: 7, ry: 4 },
    { f: at[1]! + 4, x: 0, y: -100, z: -1500, rx: 6, ry: 0 },
    { f: at[2]! + 8, x: 700, y: -80, z: -1300, rx: 5, ry: -6 },
    { f: c(2) - 6, x: 760, y: -60, z: -1250, rx: 5, ry: -7 },
    { f: findAt + 18, x: 120, y: 40, z: -520, rx: 3, ry: -2 },
    { f: duration + 18, x: 160, y: 40, z: -420, rx: 3, ry: -3 },
  ]);
  const drift = sway(frame, 0.7, 53);
  const sweep = prog(frame, 10, at[2]! + 20, easeInOut);
  const sweepX = lerp(rx(0) - 300, rx(11) + 300, sweep);
  const find = rise(frame, findAt, 150, 18);
  const priya = prog(frame, teamAt - 6, 20);

  return (
    <SceneShell duration={duration} enter={enter} exit={exit}>
      <Stage cam={{ ...cam, x: cam.x + drift.x, y: cam.y + drift.y, ry: cam.ry + drift.ry }}>
        <Bokeh
          frame={frame}
          seed="shield"
          z={-3600}
          y={-400}
          w={9000}
          h={3600}
          count={30}
          opacity={0.55}
          colors={["rgb(143 128 255)", "rgb(244 123 123)", "rgb(127 176 255)"]}
        />
        <Glow z={-1300} w={6000} h={2600} color="rgb(143 128 255 / 0.15)" />
        <Glow
          x={300}
          y={100}
          z={-200}
          w={3000}
          h={1600}
          color="rgb(244 123 123 / 0.16)"
          opacity={prog(frame, at[2]!, 30)}
        />
        <Floor y={560} z={-300} w={8000} d={4800} color="rgb(143 128 255 / 0.12)" />

        {/* The lifecycle rail, swept by the scan. */}
        <Beam
          a={[rx(0) - 260, RAIL_Y, RAIL_Z]}
          b={[rx(11) + 260, RAIL_Y, RAIL_Z]}
          width={3}
          opacity={0.4}
        />
        {lifecycleStages.map((s, i) => {
          const hit = Math.max(0, 1 - Math.abs(sweepX - rx(i)) / 260);
          const isCheck = CHECKS.some((k) => k.stage === i);
          return (
            <Plane key={s} x={rx(i)} y={RAIL_Y - 56} z={RAIL_Z} w={380} h={80}>
              <div
                style={{
                  position: "absolute",
                  inset: 0,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  borderRadius: 18,
                  fontSize: 24,
                  fontWeight: 560,
                  background: "rgb(18 19 25 / 0.95)",
                  border: `1.5px solid ${hit > 0.1 ? `rgb(143 128 255 / ${0.3 + hit * 0.6})` : isCheck ? "var(--af-color-border-strong)" : "var(--af-color-border)"}`,
                  boxShadow: `0 0 ${50 * hit}px -8px rgb(143 128 255)`,
                  color: isCheck ? "var(--af-color-text)" : "var(--af-color-text-muted)",
                }}
              >
                {s}
              </div>
            </Plane>
          );
        })}
        {sweep > 0 && sweep < 1 ? (
          <Plane x={sweepX} y={RAIL_Y - 56} z={RAIL_Z + 2} w={90} h={360}>
            <div
              style={{
                position: "absolute",
                inset: 0,
                background:
                  "linear-gradient(90deg, transparent, rgb(169 156 255 / 0.55), transparent)",
                filter: "blur(6px)",
              }}
            />
          </Plane>
        ) : null}
        <Plane x={0} y={RAIL_Y - 190} z={RAIL_Z} w={900} h={90} opacity={prog(frame, 6, 20)}>
          <div style={{ display: "flex", justifyContent: "center" }}>
            <Pill tone="accent" size={26} icon={<ShieldAlert size={26} />}>
              ForgeShield · watching the whole lifecycle
            </Pill>
          </div>
        </Plane>

        {/* The three checks. */}
        {CHECKS.map((k, i) => {
          const p = rise(frame, at[i]!, 170, 19);
          if (frame < at[i]!) return null;
          const bad = k.tone === "danger";
          const color = bad ? RED : k.tone === "warning" ? "rgb(242 192 99)" : "rgb(95 212 155)";
          return (
            <Check3
              key={k.title}
              x={k.x}
              stageX={rx(k.stage)}
              p={p}
              color={color}
              icon={k.icon}
              title={k.title}
              detail={k.detail}
              status={k.status}
              tone={k.tone}
              frame={frame}
              at={at[i]!}
              dim={bad ? 0 : prog(frame, findAt - 8, 16)}
            />
          );
        })}

        {/* The finding. */}
        <Beam
          a={[980, 160, 0]}
          b={[60, 60, 360]}
          p={prog(frame, findAt - 4, 14, easeInOut)}
          color={RED}
          width={3.5}
        />
        <Plane
          x={60}
          y={60}
          z={380}
          w={1040}
          h={470}
          s={lerp(0.85, 1, Math.min(1, find))}
          opacity={frame < findAt ? 0 : Math.min(1, find * 1.4)}
        >
          <div
            style={{
              position: "absolute",
              inset: 0,
              display: "flex",
              flexDirection: "column",
              gap: 16,
              padding: 32,
              borderRadius: 30,
              overflow: "hidden",
              background: "linear-gradient(180deg, rgb(38 16 19 / 0.98), rgb(16 11 13 / 0.98))",
              border: "2px solid rgb(244 123 123 / 0.7)",
              boxShadow:
                "0 50px 100px -30px rgb(0 0 0 / 0.95), 0 0 100px -20px rgb(244 123 123 / 0.7)",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
              <AlertTriangle size={40} color={RED} />
              <span style={{ ...mono, fontSize: 26, color: "var(--af-color-danger)" }}>
                {incident.finding.id}
              </span>
              <Pill tone="danger" size={18}>
                {incident.finding.severity}
              </Pill>
              <SyntheticTag size={15} style={{ marginLeft: "auto" }} />
            </div>
            <b style={{ fontSize: 46, fontWeight: 640, letterSpacing: "-0.03em", lineHeight: 1.1 }}>
              {incident.finding.title}
            </b>
            <span style={{ fontSize: 25, color: "var(--af-color-text-muted)" }}>
              {incident.finding.where} · raised by {incident.finding.raisedBy}
            </span>
            <span style={{ ...mono, fontSize: 21, color: "var(--af-color-text-subtle)" }}>
              evidence ev_7a16, ev_7a17 · sensor records linked
            </span>
            <div
              style={{
                marginTop: "auto",
                display: "flex",
                alignItems: "center",
                gap: 16,
                opacity: priya,
              }}
            >
              <Avatar person={incident.finding.reviewer} size={60} />
              <span style={{ fontSize: 24 }}>
                <b style={{ fontWeight: 620 }}>Priya Nair</b>
                <span style={{ color: "var(--af-color-text-muted)" }}> · reviewing</span>
              </span>
              <span style={{ marginLeft: "auto", display: "flex", gap: 10 }}>
                <Pill tone="warning" size={18} icon={<RotateCcw size={18} />}>
                  Rollback to 1.3.2 · awaiting approval
                </Pill>
              </span>
            </div>
            <Sweep p={prog(frame, findAt + 4, 20)} color="rgb(255 200 200 / 0.12)" />
          </div>
        </Plane>

        {/* The analyst, out of focus in the foreground. */}
        <Plane
          x={980}
          y={420}
          z={760}
          w={640}
          h={770}
          opacity={priya * 0.95}
          blur={dof(760 - 380, 0.03, 12)}
        >
          <Silhouette w={640} hair="long" rim={RED} rimOpacity={0.8} flip />
        </Plane>

        <Dust frame={frame} seed="shield" count={36} spread={[5000, 2000, 2400]} opacity={0.75} />
      </Stage>
    </SceneShell>
  );
}

function Check3({
  x,
  stageX,
  p,
  color,
  icon,
  title,
  detail,
  status,
  tone,
  frame,
  at,
  dim,
}: {
  x: number;
  stageX: number;
  p: number;
  color: string;
  icon: ReactNode;
  title: string;
  detail: string;
  status: string;
  tone: "success" | "warning" | "danger";
  frame: number;
  at: number;
  dim: number;
}) {
  const bad = tone === "danger";
  return (
    <>
      <Beam
        a={[stageX, RAIL_Y - 14, RAIL_Z]}
        b={[x, 0, 0]}
        p={prog(frame, at - 6, 14, easeInOut)}
        color={color}
        width={2.5}
        opacity={0.8 * (1 - dim)}
      />
      <Plane
        x={x}
        y={160}
        z={0}
        w={860}
        h={250}
        s={lerp(0.86, 1, Math.min(1, p))}
        opacity={Math.min(1, p * 1.4) * (1 - dim)}
      >
        <div
          style={{
            position: "absolute",
            inset: 0,
            display: "flex",
            flexDirection: "column",
            gap: 14,
            padding: 28,
            borderRadius: 26,
            background: bad ? "rgb(36 16 19 / 0.97)" : "rgb(18 19 25 / 0.97)",
            border: `1.5px solid ${color.replace(")", " / 0.6)")}`,
            boxShadow: `0 40px 80px -30px rgb(0 0 0 / 0.9), 0 0 ${bad ? 80 : 40}px -16px ${color}`,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
            <span style={{ color, display: "flex" }}>{icon}</span>
            <b style={{ flex: 1, fontSize: 38, fontWeight: 640, letterSpacing: "-0.02em" }}>
              {title}
            </b>
            <Pill tone={tone} size={19}>
              {status}
            </Pill>
          </div>
          <span style={{ fontSize: 27, color: "var(--af-color-text-muted)" }}>{detail}</span>
          <span style={{ ...mono, fontSize: 19, color: "var(--af-color-text-subtle)" }}>
            ForgeShield check
          </span>
        </div>
      </Plane>
    </>
  );
}
