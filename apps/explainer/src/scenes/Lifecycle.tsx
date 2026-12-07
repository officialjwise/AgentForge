import {
  Activity,
  CodeXml,
  FlaskConical,
  Lightbulb,
  ListChecks,
  Network,
  PenTool,
  Rocket,
  ScanSearch,
  ShieldCheck,
  SquareKanban,
  UserCheck,
} from "lucide-react";
import type { ReactNode } from "react";
import { useCurrentFrame } from "remotion";
import { lifecycleStages, project, type PersonId } from "@/content/story";
import { MaskWords, Typed } from "../components/Kinetic";
import { Beam, Bokeh, Dust, Glow } from "../components/Light";
import { Mark } from "../components/Mark";
import { Panel } from "../components/Mini";
import { AgentDot, Avatar } from "../components/People";
import { SceneShell } from "../components/SceneShell";
import { Group, Plane, Stage, dof, keys, sway } from "../components/Stage";
import type { SceneProps } from "../Explainer";
import { easeInOut, lerp, prog, rise } from "../lib/motion";
import { cue } from "../timeline";

/**
 * The lifecycle as a wheel of twelve stages. The idea becomes the first stage, the wheel turns to
 * each stage as it is named, and the last move rises above it: one loop, with people and agents
 * around the same table.
 */
const R = 900;
const N = lifecycleStages.length;
const STEP = 360 / N;

const STAGES: Array<{ icon: ReactNode; tone: string }> = [
  { icon: <Lightbulb />, tone: "#f2c063" },
  { icon: <ListChecks />, tone: "#8f80ff" },
  { icon: <SquareKanban />, tone: "#8f80ff" },
  { icon: <Network />, tone: "#8f80ff" },
  { icon: <PenTool />, tone: "#f0a35e" },
  { icon: <CodeXml />, tone: "#7fb0ff" },
  { icon: <FlaskConical />, tone: "#7fb0ff" },
  { icon: <ShieldCheck />, tone: "#f47b7b" },
  { icon: <UserCheck />, tone: "#5fd49b" },
  { icon: <Rocket />, tone: "#6fa8ff" },
  { icon: <Activity />, tone: "#4fc3e0" },
  { icon: <ScanSearch />, tone: "#f0a35e" },
];

const TABLE: Array<{ person?: PersonId }> = [
  { person: "dana" },
  {},
  { person: "kofi" },
  { person: "lena" },
  { person: "ama" },
  {},
  { person: "marco" },
  { person: "priya" },
  {},
  {},
  {},
  { person: "sam" },
];

export function Lifecycle({ duration, enter, exit }: SceneProps) {
  const frame = useCurrentFrame();
  const l2 = (phrase: string) => cue("lifecycle", "lifecycle-2", phrase) - 3;
  const ideaAt = cue("lifecycle", "lifecycle-1", "from the first idea");
  const prodAt = cue("lifecycle", "lifecycle-1", "production");
  const revealAt = cue("lifecycle", "lifecycle-3") - 6;

  // Which stage (fractional, increasing) faces the camera. The wheel only ever turns forward.
  const pos = keys(frame, [
    [ideaAt, 0],
    [prodAt + 8, 9],
    [l2("Planning") - 16, 12.4],
    [l2("Planning"), 14],
    [l2("design") - 9, 14],
    [l2("design"), 16],
    [l2("code") - 8, 16],
    [l2("code"), 17],
    [l2("testing") - 8, 17],
    [l2("testing"), 18],
    [l2("security") - 8, 18],
    [l2("security"), 19],
    [l2("deployment") - 10, 19],
    [l2("deployment"), 21],
    [l2("monitoring") - 8, 21],
    [l2("monitoring"), 22],
    [l2("investigation") - 8, 22],
    [l2("investigation"), 23],
    [revealAt, 23],
    [revealAt + 70, 24],
  ]);
  const reveal = prog(frame, revealAt, 64, easeInOut);
  const card = 1 - prog(frame, ideaAt - 4, 22, easeInOut);
  const wheel = prog(frame, ideaAt - 6, 44, easeInOut);
  const camRx = lerp(lerp(7, 21, wheel), 30, reveal);
  const drift = sway(frame, 1, 5);
  const front = ((Math.round(pos) % N) + N) % N;
  const spinning = frame > ideaAt;

  return (
    <SceneShell duration={duration} enter={enter} exit={exit}>
      <Stage
        cam={{
          tz: lerp(0, -R, reveal),
          z: lerp(lerp(90, 250, wheel), -1250, reveal),
          y: lerp(lerp(-10, -120, wheel), 300, reveal) + drift.y,
          x: drift.x,
          rx: camRx + drift.rx,
          ry: drift.ry * 1.4 + Math.sin(frame / 120) * 1.4,
        }}
      >
        <Bokeh
          frame={frame}
          seed="life"
          z={-3600}
          y={-500}
          w={8000}
          h={2400}
          count={30}
          opacity={0.8}
        />
        <Glow y={-80} z={-R} w={3000} h={1900} color="rgb(143 128 255 / 0.22)" />

        <Group z={-R} y={40}>
          {/* The floor the wheel stands on: rings and spokes, turning with it. */}
          <Plane
            y={96}
            w={R * 2 + 520}
            h={R * 2 + 520}
            rx={90}
            rz={pos * STEP}
            style={{
              borderRadius: "50%",
              background: `repeating-conic-gradient(from 0deg, rgb(143 128 255 / 0.22) 0deg 0.35deg, transparent 0.35deg ${STEP}deg), radial-gradient(circle, rgb(143 128 255 / 0.2) 0%, rgb(143 128 255 / 0.05) 34%, transparent 70%)`,
              maskImage:
                "radial-gradient(circle, transparent 12%, black 13%, black 30%, rgb(0 0 0 / 0.5) 58%, transparent 70%)",
            }}
          />
          <Plane
            y={94}
            w={R * 2}
            h={R * 2}
            rx={90}
            style={{
              borderRadius: "50%",
              border: "2px solid rgb(143 128 255 / 0.5)",
              boxShadow: "0 0 60px rgb(143 128 255 / 0.35), inset 0 0 60px rgb(143 128 255 / 0.2)",
            }}
          />

          {/* The platform at the centre. */}
          <Plane y={-70} w={170} h={170} rx={camRx * 0.9}>
            <Mark size={170} glow={0.5 + 0.5 * Math.sin(frame / 14)} />
          </Plane>
          <Glow y={60} w={900} h={520} color="rgb(143 128 255 / 0.5)" rx={90} />
          {spinning ? (
            <Beam
              a={[0, 92, 0]}
              b={[0, 92, R]}
              pulse={(frame % 36) / 36}
              color={STAGES[front]!.tone}
              opacity={0.8 * (1 - reveal)}
            />
          ) : null}

          {/* Twelve stages. */}
          {lifecycleStages.map((label, i) => {
            const a = ((i - pos) * STEP * Math.PI) / 180;
            const x = Math.sin(a) * R;
            const z = Math.cos(a) * R;
            const depth = R - z; // 0 at the front
            const near = Math.max(0, 1 - Math.abs(((i - pos + N * 4 + N / 2) % N) - N / 2));
            const active = spinning ? near : 0;
            const lit = lerp(active, 0.55, reveal);
            const stage = STAGES[i]!;
            const visited = pos >= i - 0.2;
            return (
              <Plane
                key={label}
                x={x}
                y={lerp(0, 14, reveal)}
                z={z}
                w={400}
                h={150}
                s={lerp(1, 0.86, reveal) + active * 0.06 * (1 - reveal)}
                rx={camRx * 0.9}
                opacity={
                  (visited || reveal > 0 ? 1 : 0.5) *
                  lerp(lerp(1, 0.45, depth / (2 * R)), 1, reveal) *
                  (card > 0.5 && i !== 0 ? 0.35 : 1)
                }
                blur={dof(depth, 0.0042, 7) * (1 - reveal)}
              >
                <div
                  style={{
                    position: "absolute",
                    inset: 0,
                    display: "flex",
                    alignItems: "center",
                    gap: 22,
                    padding: "0 30px",
                    borderRadius: 22,
                    background: `linear-gradient(180deg, color-mix(in srgb, ${stage.tone} ${Math.round(8 + lit * 14)}%, #15161c), #0e0f14)`,
                    border: `1.5px solid color-mix(in srgb, ${stage.tone} ${Math.round(18 + lit * 70)}%, var(--af-color-border-strong))`,
                    boxShadow: `0 30px 70px -28px rgb(0 0 0 / 0.9), 0 0 ${70 * lit}px -10px ${stage.tone}`,
                  }}
                >
                  <span
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      width: 70,
                      height: 70,
                      flex: "none",
                      borderRadius: 18,
                      color: stage.tone,
                      background: `color-mix(in srgb, ${stage.tone} 14%, transparent)`,
                      border: `1px solid color-mix(in srgb, ${stage.tone} 40%, transparent)`,
                    }}
                  >
                    <span style={{ display: "flex", transform: "scale(1.5)" }}>{stage.icon}</span>
                  </span>
                  <span style={{ minWidth: 0 }}>
                    <span
                      style={{
                        display: "block",
                        fontFamily: "var(--font-mono)",
                        fontSize: 17,
                        letterSpacing: "0.1em",
                        color: "var(--af-color-text-subtle)",
                      }}
                    >
                      {String(i + 1).padStart(2, "0")} / {N}
                    </span>
                    <span
                      style={{
                        display: "block",
                        marginTop: 4,
                        fontSize: 33,
                        fontWeight: 600,
                        letterSpacing: "-0.025em",
                        whiteSpace: "nowrap",
                        color: "var(--af-color-text)",
                      }}
                    >
                      {label}
                    </span>
                  </span>
                </div>
              </Plane>
            );
          })}

          {/* People and agents around the same table. */}
          {reveal > 0
            ? TABLE.map((seat, i) => {
                const a = ((i + 0.5) * STEP * Math.PI) / 180;
                const p = rise(frame, revealAt + 26 + i * 3, 170, 16);
                const r = 470;
                return (
                  <Group key={i} x={Math.sin(a) * r} z={Math.cos(a) * r}>
                    <Beam
                      a={[0, 92, 0]}
                      b={[-Math.sin(a) * (r - 120), 92, -Math.cos(a) * (r - 120)]}
                      p={p}
                      pulse={((frame + i * 9) % 50) / 50}
                      color={seat.person ? "rgb(200 196 255)" : "rgb(143 128 255)"}
                      width={2}
                      opacity={0.55}
                    />
                    <Plane
                      y={20}
                      w={92}
                      h={92}
                      s={p}
                      rx={camRx * 0.9}
                      opacity={Math.min(1, p * 1.4)}
                    >
                      {seat.person ? (
                        <Avatar person={seat.person} size={92} ring />
                      ) : (
                        <AgentDot size={92} />
                      )}
                    </Plane>
                  </Group>
                );
              })
            : null}
        </Group>

        {/* The idea, before it becomes stage one. */}
        <Plane
          y={lerp(40, -70, card)}
          z={lerp(0, 150, card)}
          w={1040}
          h={300}
          s={lerp(0.4, 1, card)}
          opacity={card}
        >
          <Panel
            title={
              <span style={{ display: "flex", alignItems: "center", gap: 14 }}>
                <Avatar person="dana" size={40} /> Dana Okafor
                <span style={{ color: "var(--af-color-text-subtle)", fontWeight: 450 }}>
                  · Product owner
                </span>
              </span>
            }
            right={
              <span style={{ fontSize: 18, color: "var(--af-color-text-subtle)" }}>
                New project
              </span>
            }
            lit={0.7}
            pad={30}
            titleSize={24}
          >
            <p
              style={{
                fontSize: 44,
                fontWeight: 560,
                lineHeight: 1.22,
                letterSpacing: "-0.025em",
                color: "var(--af-color-text)",
              }}
            >
              <Typed text={project.idea} at={10} cps={46} />
            </p>
          </Panel>
        </Plane>

        <Dust frame={frame} seed="life" count={40} spread={[3400, 1700, 2400]} zOffset={-500} />
      </Stage>

      <div style={{ position: "absolute", left: 120, right: 120, top: 858, textAlign: "center" }}>
        <MaskWords
          text="From the first idea to production, and beyond."
          at={ideaAt - 2}
          out={cue("lifecycle", "lifecycle-2") - 10}
          gradient
          accent={["beyond"]}
          style={{ fontSize: 60, fontWeight: 600, letterSpacing: "-0.035em" }}
        />
      </div>
      <div style={{ position: "absolute", left: 120, right: 120, top: 822, textAlign: "center" }}>
        <MaskWords
          text="One ecosystem. People and AI agents, side by side."
          at={revealAt + 8}
          gradient
          accent={["People", "agents"]}
          style={{ fontSize: 60, fontWeight: 600, letterSpacing: "-0.035em" }}
        />
      </div>
    </SceneShell>
  );
}
