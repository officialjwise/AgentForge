import { Activity, Check, Package, RotateCcw, ShieldCheck, UserCheck } from "lucide-react";
import { useCurrentFrame } from "remotion";
import { pipeline, release, rolloutHealth } from "@/content/story";
import { MaskWords } from "../components/Kinetic";
import { Beam, Bokeh, Dust, Floor, Glow, Sweep } from "../components/Light";
import { MiniChart } from "../components/Mini";
import { Pill, SyntheticTag } from "../components/Pill";
import { Avatar } from "../components/People";
import { SceneShell } from "../components/SceneShell";
import { Plane, Stage, camPath, keys, sway } from "../components/Stage";
import type { SceneProps } from "../Explainer";
import { easeInOut, lerp, prog, rise } from "../lib/motion";
import { cue } from "../timeline";

/**
 * ForgeDeploy. Release 1.4.0 travels a nine-stage track in depth: reviewed, tested, scanned,
 * built once, verified and signed, proven in staging, approved by Kofi, rolled out in steps while
 * ForgeObserve watches health, with the rollback to 1.3.2 ready. Each stage credits its module.
 */
const GAP = 640;
const X0 = -1100;
const sx = (i: number) => X0 + i * GAP;
const CARD_W = 540;
const CARD_H = 250;
const RAIL_Y = 150;

const mono = { fontFamily: "var(--font-mono)" } as const;

export function Deploy({ duration, enter, exit }: SceneProps) {
  const frame = useCurrentFrame();
  const c = (line: number, phrase?: string, off = 0) =>
    cue("deploy", `deploy-${line}`, phrase, off);

  const doneAt = [
    c(2, "Reviewed"),
    c(2, "tested"),
    c(2, "scanned"),
    c(2, "built once"),
    c(2, "verified and signed"),
    c(3, "staging"),
    c(3, "a named person", 10),
    c(4, "rolls out gradually"),
    c(4, "ForgeObserve"),
  ];
  const approveAt = doneAt[6]!;
  const rollAt = doneAt[7]!;
  const steps = [rollAt + 12, rollAt + 44, rollAt + 82];
  const rollbackAt = c(4, "with a rollback", -4);

  const cam = camPath(frame, [
    { f: 0, x: 900, y: -100, z: -2300, rx: 8, ry: -16 },
    { f: c(1, "ForgeDeploy"), x: 700, y: -90, z: -2100, rx: 8, ry: -15 },
    { f: c(2) - 6, x: sx(0) + 200, y: -20, z: -1100, rx: 5, ry: -12 },
    { f: doneAt[4]! + 10, x: sx(4), y: -20, z: -1150, rx: 5, ry: -10 },
    { f: doneAt[5]! + 6, x: sx(5) + 120, y: 60, z: -1150, rx: 6, ry: -8 },
    { f: approveAt + 14, x: sx(6), y: 40, z: -1050, rx: 5, ry: -8 },
    { f: rollAt + 20, x: sx(7) + 80, y: 140, z: -1350, rx: 7, ry: -6 },
    { f: rollbackAt + 10, x: sx(7) + 360, y: 140, z: -1700, rx: 7, ry: -4 },
    { f: duration + 18, x: sx(7) + 420, y: 140, z: -1600, rx: 7, ry: -3 },
  ]);
  const drift = sway(frame, 0.6, 31);

  // The release travels the rail: it sits at the last stage that is done.
  const reached = doneAt.filter((d) => frame >= d).length;
  const travel = keys(
    frame,
    doneAt.map((d, i) => [d - 8, i]),
    easeInOut,
  );
  const artX = lerp(sx(0) - 340, sx(0), prog(frame, c(1, "ForgeDeploy"), 30)) + travel * GAP;
  const signed = frame >= doneAt[4]!;
  const pct = frame >= steps[2]! ? 100 : frame >= steps[1]! ? 50 : frame >= steps[0]! ? 10 : 0;
  const migrated = pct === 100 ? 6 : pct === 50 ? 3 : pct === 10 ? 1 : 0;

  return (
    <SceneShell duration={duration} enter={enter} exit={exit}>
      <Stage cam={{ ...cam, x: cam.x + drift.x, y: cam.y + drift.y, ry: cam.ry + drift.ry }}>
        <Bokeh
          frame={frame}
          seed="deploy"
          z={-3600}
          y={-400}
          w={12000}
          h={3600}
          count={34}
          opacity={0.6}
        />
        <Glow x={1600} z={-1400} w={8000} h={2600} color="rgb(127 156 255 / 0.16)" />
        <Floor y={620} z={-300} w={10000} d={5000} color="rgb(127 156 255 / 0.13)" />

        {/* The rail. */}
        <Beam
          a={[sx(0) - 420, RAIL_Y, 0]}
          b={[sx(8) + 400, RAIL_Y, 0]}
          p={prog(frame, 4, 50, easeInOut)}
          width={3}
          opacity={0.35}
          color="rgb(127 156 255)"
        />
        <Beam
          a={[sx(0) - 340, RAIL_Y, 0]}
          b={[artX, RAIL_Y, 0]}
          p={1}
          width={4}
          color="rgb(95 212 155)"
          opacity={prog(frame, c(1, "ForgeDeploy"), 20)}
        />

        {/* The opening card: an approved change at the start of the track. */}
        <Plane
          x={sx(0) - 420}
          y={-40}
          z={0}
          w={460}
          h={200}
          opacity={prog(frame, 8, 20) * (1 - prog(frame, c(2) + 20, 16))}
        >
          <div
            style={{
              position: "absolute",
              inset: 0,
              padding: 24,
              borderRadius: 24,
              background: "rgb(14 30 24 / 0.96)",
              border: "1.5px solid rgb(95 212 155 / 0.6)",
              display: "grid",
              gap: 8,
              alignContent: "center",
            }}
          >
            <span style={{ ...mono, fontSize: 18, color: "var(--af-color-success)" }}>
              APPROVED CHANGE
            </span>
            <b style={{ fontSize: 32, fontWeight: 620 }}>PR #214 · reservations</b>
            <span style={{ fontSize: 21, color: "var(--af-color-text-muted)" }}>
              commit {release.commit} · approved by Marco Ruiz
            </span>
          </div>
        </Plane>

        {pipeline.map((st, i) => {
          const at = doneAt[i]!;
          const done = frame >= at;
          const near = prog(frame, at - 30, 20);
          const pop = rise(frame, at, 220, 15);
          const human = st.gate === "human";
          const tone = human ? "rgb(242 192 99)" : "rgb(95 212 155)";
          return (
            <Plane
              key={st.id}
              x={sx(i)}
              y={-60}
              z={0}
              w={CARD_W}
              h={CARD_H}
              opacity={lerp(0.62, 1, Math.max(near, done ? 1 : 0))}
            >
              <div
                style={{
                  position: "absolute",
                  inset: 0,
                  display: "flex",
                  flexDirection: "column",
                  gap: 10,
                  padding: 24,
                  borderRadius: 24,
                  overflow: "hidden",
                  background: "linear-gradient(180deg, rgb(21 22 29 / 0.97), rgb(13 14 18 / 0.97))",
                  border: `1.5px solid ${done ? tone.replace(")", " / 0.65)") : "var(--af-color-border-strong)"}`,
                  boxShadow: `0 40px 80px -30px rgb(0 0 0 / 0.9), 0 0 ${done ? 60 * Math.min(1, pop) : 0}px -14px ${tone}`,
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
                  <span
                    style={{
                      ...mono,
                      fontSize: 20,
                      color: "var(--af-color-text-subtle)",
                    }}
                  >
                    {String(i + 1).padStart(2, "0")}
                  </span>
                  <b style={{ flex: 1, fontSize: 34, fontWeight: 640, letterSpacing: "-0.02em" }}>
                    {st.label}
                  </b>
                  <span
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      width: 46,
                      height: 46,
                      borderRadius: 46,
                      border: `2px solid ${done ? tone : "var(--af-color-border-strong)"}`,
                      background: done ? tone.replace(")", " / 0.16)") : "transparent",
                      color: tone,
                      transform: `scale(${done ? Math.min(1.15, pop) : 1})`,
                    }}
                  >
                    {done ? human ? <UserCheck size={26} /> : <Check size={28} /> : null}
                  </span>
                </div>
                <span
                  style={{ fontSize: 23, lineHeight: 1.3, color: "var(--af-color-text-muted)" }}
                >
                  {st.detail}
                </span>
                <span style={{ marginTop: "auto" }}>
                  <Pill
                    tone={
                      st.by === "ForgeDeploy" || st.by === "ForgeObserve" ? "accent" : "neutral"
                    }
                    size={17}
                  >
                    {st.by}
                  </Pill>
                </span>
                <Sweep p={prog(frame, at - 2, 18)} color="rgb(255 255 255 / 0.14)" />
              </div>
            </Plane>
          );
        })}
        {pipeline.map((st, i) => (
          <Plane
            key={`n-${st.id}`}
            x={sx(i)}
            y={RAIL_Y}
            z={1}
            w={30}
            h={30}
            style={{
              borderRadius: 30,
              background:
                frame >= doneAt[i]! ? "var(--af-color-success)" : "var(--af-color-surface-3)",
              boxShadow: frame >= doneAt[i]! ? "0 0 20px rgb(95 212 155)" : undefined,
            }}
          />
        ))}

        {/* The release itself: one artifact, built once, carried along. */}
        <Glow
          x={artX}
          y={RAIL_Y}
          z={4}
          w={500}
          h={300}
          color="rgb(95 212 155 / 0.35)"
          opacity={prog(frame, c(1, "ForgeDeploy"), 20)}
        />
        <Plane
          x={artX}
          y={RAIL_Y + 92}
          z={40}
          w={470}
          h={110}
          opacity={prog(frame, c(1, "ForgeDeploy"), 20)}
        >
          <div
            style={{
              position: "absolute",
              inset: 0,
              display: "flex",
              alignItems: "center",
              gap: 16,
              padding: "0 18px",
              borderRadius: 20,
              background: "rgb(16 18 24 / 0.97)",
              border: `1.5px solid ${signed ? "rgb(95 212 155 / 0.75)" : "var(--af-color-border-strong)"}`,
              boxShadow: "0 24px 50px -18px rgb(0 0 0 / 0.9)",
            }}
          >
            <span
              style={{
                color: signed ? "var(--af-color-success)" : "var(--af-color-accent-strong)",
                display: "flex",
              }}
            >
              {signed ? <ShieldCheck size={42} /> : <Package size={42} />}
            </span>
            <span style={{ minWidth: 0 }}>
              <b style={{ display: "block", fontSize: 27, fontWeight: 620 }}>
                inventory-service {release.version}
              </b>
              <span
                style={{
                  ...mono,
                  fontSize: 18,
                  color: "var(--af-color-text-subtle)",
                  whiteSpace: "nowrap",
                }}
              >
                {reached >= 4 ? release.artifact : "building…"}
                {signed ? " · signed" : ""}
              </span>
            </span>
          </div>
        </Plane>

        {/* Staging: proven before production. */}
        <Environment
          x={sx(5)}
          label="Staging"
          version={release.version}
          note="smoke tests 12 of 12"
          frame={frame}
          at={doneAt[5]! - 10}
          count={3}
          migrated={3}
        />

        {/* Kofi's release approval, bound to this digest. */}
        <Plane
          x={sx(6)}
          y={-60 - CARD_H / 2 - 100}
          z={140}
          w={640}
          h={140}
          s={lerp(0.85, 1, Math.min(1, rise(frame, approveAt - 4, 200, 15)))}
          opacity={
            frame < approveAt - 4 ? 0 : Math.min(1, rise(frame, approveAt - 4, 200, 15) * 1.4)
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
              background: "rgb(36 30 14 / 0.97)",
              border: "1.5px solid rgb(242 192 99 / 0.7)",
              boxShadow: "0 30px 60px -20px rgb(0 0 0 / 0.9), 0 0 70px -12px rgb(242 192 99 / 0.7)",
            }}
          >
            <Avatar person={release.approver} size={72} />
            <span>
              <b style={{ display: "block", fontSize: 29, color: "var(--af-color-warning)" }}>
                Release approved · Kofi Mensah
              </b>
              <span style={{ ...mono, fontSize: 19, color: "var(--af-color-text-muted)" }}>
                {release.approval} · this digest only
              </span>
            </span>
          </div>
        </Plane>

        {/* Production: a gradual rollout with health and a rollback ready. */}
        <Environment
          x={sx(7)}
          label="Production"
          version={pct === 100 ? release.version : `${release.previous} → ${release.version}`}
          note={pct ? `rollout ${pct}%` : "waiting for approval"}
          frame={frame}
          at={rollAt - 16}
          count={6}
          migrated={migrated}
          previous={release.previous}
          next={release.version}
        />
        <Plane
          x={sx(8) + 170}
          y={RAIL_Y + 330}
          z={120}
          w={560}
          h={330}
          opacity={prog(frame, doneAt[8]! - 4, 16)}
        >
          <div
            style={{
              position: "absolute",
              inset: 0,
              display: "flex",
              flexDirection: "column",
              gap: 12,
              padding: 22,
              borderRadius: 22,
              background: "rgb(16 17 23 / 0.97)",
              border: "1.5px solid var(--af-color-accent-line)",
              boxShadow: "0 30px 70px -24px rgb(0 0 0 / 0.9)",
            }}
          >
            <span
              style={{
                display: "flex",
                alignItems: "center",
                gap: 10,
                fontSize: 25,
                fontWeight: 620,
              }}
            >
              <Activity size={26} color="var(--af-color-accent-strong)" /> ForgeObserve · health
              <SyntheticTag size={13} style={{ marginLeft: "auto" }} />
            </span>
            <div style={{ height: 80 }}>
              <MiniChart
                seed="deploy-health"
                bars={22}
                color="var(--af-color-success)"
                t={prog(frame, doneAt[8]!, 40)}
              />
            </div>
            {[
              ["Error rate", rolloutHealth.errorRate],
              ["Latency p95", rolloutHealth.latencyP95],
              ["Instances", rolloutHealth.instances],
            ].map(([k, v]) => (
              <span
                key={k}
                style={{ display: "flex", fontSize: 21, color: "var(--af-color-text-muted)" }}
              >
                <span style={{ flex: 1 }}>{k}</span>
                <b style={{ ...mono, color: "var(--af-color-success)", fontWeight: 500 }}>{v}</b>
              </span>
            ))}
          </div>
        </Plane>
        <Plane
          x={sx(7) - 40}
          y={RAIL_Y + 590}
          z={200}
          w={520}
          h={92}
          s={lerp(0.85, 1, Math.min(1, rise(frame, rollbackAt, 200, 16)))}
          opacity={frame < rollbackAt ? 0 : Math.min(1, rise(frame, rollbackAt, 200, 16) * 1.4)}
        >
          <div
            style={{
              position: "absolute",
              inset: 0,
              display: "flex",
              alignItems: "center",
              gap: 14,
              padding: "0 22px",
              borderRadius: 20,
              background: "rgb(20 21 28 / 0.97)",
              border: "1.5px dashed rgb(127 176 255 / 0.7)",
              color: "var(--af-color-info)",
              fontSize: 27,
              fontWeight: 600,
            }}
          >
            <RotateCcw size={30} /> Rollback to {release.previous} ready
          </div>
        </Plane>

        <Dust
          frame={frame}
          seed="deploy"
          count={40}
          spread={[9000, 2000, 2600]}
          zOffset={-100}
          opacity={0.8}
        />
      </Stage>

      <div style={{ position: "absolute", left: 0, right: 0, top: 830, textAlign: "center" }}>
        <MaskWords
          text="To production, with the same care."
          at={c(1, "takes it") - 4}
          out={c(2) - 8}
          stagger={2.6}
          gradient
          accent={["care."]}
          style={{ fontSize: 80, fontWeight: 620, letterSpacing: "-0.04em" }}
        />
      </div>
    </SceneShell>
  );
}

function Environment({
  x,
  label,
  version,
  note,
  frame,
  at,
  count,
  migrated,
  previous,
  next,
}: {
  x: number;
  label: string;
  version: string;
  note: string;
  frame: number;
  at: number;
  count: number;
  migrated: number;
  previous?: string;
  next?: string;
}) {
  const p = rise(frame, at, 160, 19);
  if (frame < at) return null;
  const w = count > 3 ? 760 : 540;
  return (
    <Plane
      x={x + (count > 3 ? 110 : 0)}
      y={RAIL_Y + 330}
      z={120}
      w={w}
      h={330}
      s={lerp(0.88, 1, Math.min(1, p))}
      opacity={Math.min(1, p * 1.4)}
    >
      <div
        style={{
          position: "absolute",
          inset: 0,
          display: "flex",
          flexDirection: "column",
          gap: 14,
          padding: 22,
          borderRadius: 22,
          background: "rgb(16 17 23 / 0.97)",
          border: "1.5px solid var(--af-color-border-strong)",
          boxShadow: "0 30px 70px -24px rgb(0 0 0 / 0.9)",
        }}
      >
        <span style={{ display: "flex", alignItems: "baseline", gap: 14 }}>
          <b style={{ fontSize: 30, fontWeight: 640 }}>{label}</b>
          <span style={{ ...mono, fontSize: 19, color: "var(--af-color-text-subtle)" }}>
            {version}
          </span>
          <span style={{ marginLeft: "auto" }}>
            <Pill tone={label === "Production" ? "info" : "success"} size={15}>
              {note}
            </Pill>
          </span>
        </span>
        <div
          style={{
            display: "grid",
            gridTemplateColumns: `repeat(${count > 3 ? 3 : 3}, 1fr)`,
            gap: 12,
          }}
        >
          {Array.from({ length: count }, (_, i) => {
            const isNew = i < migrated || !previous;
            return (
              <div
                key={i}
                style={{
                  padding: "14px 12px",
                  borderRadius: 14,
                  background: isNew ? "rgb(95 212 155 / 0.12)" : "var(--af-color-surface-2)",
                  border: `1px solid ${isNew ? "rgb(95 212 155 / 0.5)" : "var(--af-color-border)"}`,
                  display: "grid",
                  gap: 4,
                }}
              >
                <span style={{ ...mono, fontSize: 15, color: "var(--af-color-text-subtle)" }}>
                  instance {i + 1}
                </span>
                <span
                  style={{
                    ...mono,
                    fontSize: 21,
                    color: isNew ? "var(--af-color-success)" : "var(--af-color-text-muted)",
                  }}
                >
                  {isNew ? (next ?? version) : previous}
                </span>
              </div>
            );
          })}
        </div>
      </div>
    </Plane>
  );
}
