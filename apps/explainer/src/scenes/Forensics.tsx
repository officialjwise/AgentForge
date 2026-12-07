import {
  Bot,
  Boxes,
  Check,
  FileCheck2,
  FolderOpen,
  GitBranch,
  Hammer,
  Lock,
  Radar,
  Rocket,
  Sparkles,
} from "lucide-react";
import type { ReactNode } from "react";
import { useCurrentFrame } from "remotion";
import {
  assistant,
  caseEvents,
  caseReport,
  custody,
  evidenceLinkLabel,
  evidenceSources,
  incident,
  type CaseEvent,
  type EvidenceLink,
  type EvidenceSource,
} from "@/content/story";
import { MaskWords } from "../components/Kinetic";
import { Beam, Bokeh, Dust, Floor, Glow, Sweep } from "../components/Light";
import { Pill, SyntheticTag } from "../components/Pill";
import { Avatar, Comment, Silhouette } from "../components/People";
import { SceneShell } from "../components/SceneShell";
import { Plane, Stage, camPath, dof, sway } from "../components/Stage";
import type { SceneProps } from "../Explainer";
import { easeInOut, lerp, prog, rise } from "../lib/motion";
import { cue } from "../timeline";

/**
 * ForgeForensics, the film's differentiator, in six beats that follow the narration:
 *   1. records from five sources are preserved and sealed into a chain as they happen;
 *   2. Sam opens CASE-0207 and the same records rearrange into a timeline by source;
 *   3. each record is verified and the chain of custody fills;
 *   4. the records become a relationship graph that keeps observed, corroborated, inferred and
 *      unknown visibly apart, while the forensic assistant suggests questions;
 *   5. Sam keeps the inferred link pending and the report is ready for independent review;
 *   6. what that means: answers backed by evidence.
 * The records are the same objects throughout, so the evidence visibly carries from beat to
 * beat. Amber is the colour of evidence. Nothing here claims guilt, attribution or certainty.
 */
const AMBER = "rgb(240 163 94)";
const mono = { fontFamily: "var(--font-mono)" } as const;

const SOURCES: EvidenceSource[] = ["agent", "git", "build", "deploy", "sensor"];
const SOURCE_COLOR: Record<EvidenceSource, string> = {
  agent: "var(--af-color-source-agent)",
  git: "var(--af-color-source-git)",
  build: "var(--af-color-source-ci)",
  deploy: "var(--af-color-source-cloud)",
  sensor: "var(--af-color-source-sensor)",
};
const SOURCE_ICON: Record<EvidenceSource, ReactNode> = {
  agent: <Bot size={34} />,
  git: <GitBranch size={34} />,
  build: <Hammer size={34} />,
  deploy: <Rocket size={34} />,
  sensor: <Radar size={34} />,
};
const LINK_COLOR: Record<EvidenceLink, string> = {
  observed: "rgb(79 195 224)",
  corroborated: "rgb(95 212 155)",
  inferred: "rgb(169 156 255)",
  unknown: "rgb(150 152 165)",
};

const CARD_W = 520;
const CARD_H = 118;
type V3 = [number, number, number];

/** Beat 1: sources at the back, the chain in the middle. */
const srcPos = (s: EvidenceSource): V3 => [(SOURCES.indexOf(s) - 2) * 620, -430, -420];
const chainPos = (i: number): V3 => [(i - 3) * 470, 80, 0];
/** Beat 2: a timeline running down, one column per source. */
const laneX = (s: EvidenceSource) => (SOURCES.indexOf(s) - 2) * 560;
const timePos = (e: CaseEvent, i: number): V3 => [laneX(e.source), -330 + i * 128, 0];
/** Beat 4: the relationship graph. */
const GRAPH: Record<string, V3> = {
  ev_7a01: [-1070, -300, 0],
  ev_7a05: [-480, -470, 0],
  ev_7a09: [110, -300, 0],
  ev_7a12: [700, -470, 0],
  ev_7a16: [700, -40, 0],
  ev_7a17: [110, 150, 0],
  gap_01: [700, 360, 0],
};
const EDGES: Array<{ a: string; b: string; link: EvidenceLink }> = [
  { a: "ev_7a01", b: "ev_7a05", link: "corroborated" },
  { a: "ev_7a05", b: "ev_7a09", link: "corroborated" },
  { a: "ev_7a09", b: "ev_7a12", link: "corroborated" },
  { a: "ev_7a12", b: "ev_7a16", link: "observed" },
  { a: "ev_7a16", b: "ev_7a17", link: "observed" },
  { a: "ev_7a17", b: "gap_01", link: "unknown" },
  { a: "ev_7a01", b: "ev_7a17", link: "inferred" },
];

function mix(a: V3, b: V3, t: number): V3 {
  return [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
}

export function Forensics({ duration, enter, exit }: SceneProps) {
  const frame = useCurrentFrame();
  const c = (line: number, phrase?: string, off = 0) =>
    cue("forensics", `forensics-${line}`, phrase, off);

  // Beat timings, all from the narration.
  const recAt = caseEvents.map((_, i) => c(1, "ForgeForensics", -10) + i * 13);
  const preservedAt = c(1, "preserved from the start", -6);
  const caseAt = c(2, undefined, -6);
  const timeAt = c(2, "the timeline comes together", -12);
  const whoAt = c(2, "which people", -6);
  const verifyAt = c(3, "verified", -14);
  const custodyAt = c(3, "chain of custody", -16);
  const graphAt = c(4, undefined, -8);
  const askAt = c(4, "suggests the next question", -8);
  const obsAt = c(4, "observed", -6);
  const infAt = c(4, "inferred", -6);
  const unkAt = c(4, "still unknown", -6);
  const chargeAt = c(5, undefined, -6);
  const reportAt = c(5, "the report", -10);
  const readyAt = c(5, "ready for independent review", -4);
  const valueAt = c(6, undefined, -6);

  const tB = prog(frame, timeAt, 44, easeInOut);
  const tD = prog(frame, graphAt, 46, easeInOut);
  const rep = rise(frame, reportAt, 140, 19);
  const graphDim = prog(frame, reportAt, 30) * 0.65;

  const cam = camPath(frame, [
    { f: 0, x: 0, y: -120, z: -600, rx: 4, ry: 0 },
    { f: recAt[3]!, x: -160, y: -140, z: -1300, rx: 6, ry: 5 },
    { f: preservedAt + 30, x: 60, y: -120, z: -1420, rx: 6, ry: -3 },
    { f: caseAt + 4, x: 0, y: -260, z: -1400, rx: 4, ry: 0 },
    { f: whoAt + 10, x: -60, y: -170, z: -1350, rx: 3, ry: 2 },
    { f: custodyAt + 20, x: 0, y: 40, z: -1250, rx: 5, ry: -2 },
    { f: graphAt + 40, x: 200, y: -80, z: -1300, rx: 4, ry: 3 },
    { f: unkAt + 4, x: 260, y: -60, z: -1260, rx: 4, ry: -2 },
    { f: chargeAt + 30, x: -250, y: -40, z: -1100, rx: 3, ry: 4 },
    { f: readyAt + 12, x: 0, y: 0, z: -560, rx: 2, ry: 0 },
    { f: valueAt + 20, x: 0, y: -20, z: -1250, rx: 4, ry: 0 },
    { f: duration + 18, x: 0, y: -20, z: -1150, rx: 4, ry: -3 },
  ]);
  const drift = sway(frame, 0.6, 67);

  const where = (e: CaseEvent, i: number): V3 => {
    const p = recAt[i]!;
    const fly = prog(frame, p, 20, easeInOut);
    const a = mix(srcPos(e.source), chainPos(i), fly);
    const b = mix(a, timePos(e, i), tB);
    return mix(b, GRAPH[e.id]!, tD);
  };
  const posOf = Object.fromEntries(caseEvents.map((e, i) => [e.id, where(e, i)])) as Record<
    string,
    V3
  >;
  const sealedOf = (i: number) => frame >= recAt[i]! + 22;
  const verifiedOf = (i: number) => frame >= verifyAt + i * 5;

  return (
    <SceneShell duration={duration} enter={enter} exit={exit}>
      <Stage cam={{ ...cam, x: cam.x + drift.x, y: cam.y + drift.y, ry: cam.ry + drift.ry }}>
        <Bokeh
          frame={frame}
          seed="forensics"
          z={-3800}
          y={-300}
          w={9600}
          h={4000}
          count={36}
          opacity={0.6}
          colors={[AMBER, "rgb(143 128 255)", "rgb(79 195 224)"]}
        />
        <Glow z={-1200} w={6000} h={3000} color="rgb(240 163 94 / 0.1)" />
        <Glow z={-1000} y={-300} w={4000} h={2000} color="rgb(143 128 255 / 0.12)" />
        <Floor y={720} z={-300} w={8000} d={5000} color="rgb(240 163 94 / 0.09)" />

        {/* Beat 1: the five sources, preserving as things happen. */}
        {SOURCES.map((s, j) => {
          const p = rise(frame, 4 + j * 5, 150, 20);
          const [x, y, z] = srcPos(s);
          const o = Math.min(1, p * 1.4) * (1 - prog(frame, timeAt, 20));
          return (
            <Plane key={s} x={x} y={y} z={z} w={560} h={120} opacity={o}>
              <div
                style={{
                  position: "absolute",
                  inset: 0,
                  display: "flex",
                  alignItems: "center",
                  gap: 16,
                  padding: "0 22px",
                  borderRadius: 22,
                  background: "rgb(18 19 25 / 0.95)",
                  border: `1.5px solid color-mix(in srgb, ${SOURCE_COLOR[s]} 55%, transparent)`,
                }}
              >
                <span style={{ color: SOURCE_COLOR[s], display: "flex" }}>{SOURCE_ICON[s]}</span>
                <span>
                  <b style={{ display: "block", fontSize: 30, fontWeight: 620 }}>
                    {evidenceSources[s].label}
                  </b>
                  <span style={{ fontSize: 20, color: "var(--af-color-text-subtle)" }}>
                    {evidenceSources[s].acquired}
                  </span>
                </span>
              </div>
            </Plane>
          );
        })}

        {/* Hash chain links between consecutive records while they are a chain. */}
        {caseEvents.slice(1).map((e, k) => {
          const i = k + 1;
          const prev = posOf[caseEvents[k]!.id]!;
          const cur = posOf[e.id]!;
          return (
            <Beam
              key={`chain-${e.id}`}
              a={[prev[0] + CARD_W / 2 - 10, prev[1], prev[2]]}
              b={[cur[0] - CARD_W / 2 + 10, cur[1], cur[2]]}
              p={prog(frame, recAt[i]! + 16, 10)}
              color={e.link === "unknown" ? "rgb(150 152 165)" : AMBER}
              dotted={e.link === "unknown"}
              width={3}
              opacity={0.85 * (1 - tB)}
            />
          );
        })}

        {/* Beat 2: lane headers and the case. */}
        {SOURCES.map((s) => (
          <Plane
            key={`lane-${s}`}
            x={laneX(s)}
            y={-470}
            z={0}
            w={CARD_W}
            h={60}
            opacity={tB * (1 - tD)}
          >
            <div
              style={{
                ...mono,
                display: "flex",
                alignItems: "center",
                gap: 10,
                fontSize: 21,
                letterSpacing: "0.06em",
                textTransform: "uppercase",
                color: SOURCE_COLOR[s],
                borderBottom: `2px solid color-mix(in srgb, ${SOURCE_COLOR[s]} 50%, transparent)`,
                paddingBottom: 10,
              }}
            >
              {evidenceSources[s].label}
            </div>
          </Plane>
        ))}
        <Plane
          x={0}
          y={-700}
          z={40}
          w={2200}
          h={170}
          s={lerp(0.92, 1, Math.min(1, rise(frame, caseAt, 150, 19)))}
          opacity={
            frame < caseAt
              ? 0
              : Math.min(1, rise(frame, caseAt, 150, 19) * 1.4) * (1 - prog(frame, graphAt, 20))
          }
        >
          <div
            style={{
              position: "absolute",
              inset: 0,
              display: "flex",
              alignItems: "center",
              gap: 28,
              padding: "0 34px",
              borderRadius: 28,
              background: "rgb(26 21 16 / 0.97)",
              border: "1.5px solid rgb(240 163 94 / 0.55)",
              boxShadow: "0 40px 90px -30px rgb(0 0 0 / 0.9), 0 0 70px -20px rgb(240 163 94 / 0.6)",
            }}
          >
            <FolderOpen size={56} color={AMBER} />
            <span style={{ display: "grid", gap: 4 }}>
              <span style={{ display: "flex", alignItems: "center", gap: 16 }}>
                <b style={{ ...mono, fontSize: 30, color: AMBER, fontWeight: 500 }}>
                  {incident.case.id}
                </b>
                <SyntheticTag size={15} />
              </span>
              <b style={{ fontSize: 36, fontWeight: 640, letterSpacing: "-0.02em" }}>
                {incident.case.title}
              </b>
            </span>
            <span style={{ marginLeft: "auto", display: "grid", gap: 10, justifyItems: "end" }}>
              <span style={{ display: "flex", alignItems: "center", gap: 12, fontSize: 23 }}>
                <Avatar person="sam" size={46} /> Sam Whitaker · investigator
              </span>
              <span
                style={{
                  display: "flex",
                  gap: 10,
                  opacity: prog(frame, whoAt, 14),
                }}
              >
                {["People 2", "Agents 2", "Processes 3"].map((t) => (
                  <Pill key={t} tone="ember" size={17}>
                    {t}
                  </Pill>
                ))}
              </span>
            </span>
          </div>
        </Plane>
        <Plane x={-1560} y={-330 + 3 * 128} z={0} w={300} h={900} opacity={tB * (1 - tD)}>
          <div style={{ display: "grid", gap: 0, justifyItems: "end", paddingTop: 0 }}>
            {caseEvents.map((e) => (
              <span
                key={e.id}
                style={{
                  ...mono,
                  height: 128,
                  display: "flex",
                  alignItems: "center",
                  fontSize: 21,
                  color: "var(--af-color-text-subtle)",
                }}
              >
                {e.time.slice(0, 12)}
              </span>
            ))}
          </div>
        </Plane>

        {/* Beat 3: the chain of custody. */}
        <Plane
          x={0}
          y={640}
          z={160}
          w={2000}
          h={170}
          opacity={prog(frame, custodyAt, 16) * (1 - prog(frame, graphAt + 10, 20))}
        >
          <div
            style={{
              position: "absolute",
              inset: 0,
              display: "flex",
              alignItems: "center",
              gap: 18,
              padding: "0 28px",
              borderRadius: 26,
              background: "rgb(18 17 15 / 0.97)",
              border: "1.5px solid rgb(240 163 94 / 0.45)",
            }}
          >
            <b
              style={{
                ...mono,
                fontSize: 20,
                letterSpacing: "0.08em",
                color: AMBER,
                width: 140,
                lineHeight: 1.2,
              }}
            >
              CHAIN OF CUSTODY
            </b>
            {custody.map((s, i) => {
              const q = rise(frame, custodyAt + 6 + i * 8, 200, 17);
              return (
                <span
                  key={s.step}
                  style={{
                    flex: 1,
                    display: "flex",
                    alignItems: "center",
                    gap: 14,
                    padding: "14px 16px",
                    borderRadius: 16,
                    background: "var(--af-color-surface-2)",
                    border: "1px solid rgb(240 163 94 / 0.3)",
                    opacity: Math.min(1, q * 1.5),
                    transform: `translateY(${(1 - Math.min(1, q)) * 20}px)`,
                  }}
                >
                  <Check size={26} color={AMBER} />
                  <span>
                    <b style={{ display: "block", fontSize: 25, fontWeight: 620 }}>
                      {s.step}{" "}
                      <span style={{ ...mono, fontSize: 17, color: "var(--af-color-text-subtle)" }}>
                        {s.time}
                      </span>
                    </b>
                    <span style={{ fontSize: 18, color: "var(--af-color-text-muted)" }}>
                      {s.detail}
                    </span>
                  </span>
                </span>
              );
            })}
          </div>
        </Plane>

        {/* Beat 4: relationship edges, each kind drawn differently. */}
        {EDGES.map((ed, k) => {
          const a = posOf[ed.a]!;
          const b = posOf[ed.b]!;
          const shown =
            ed.link === "inferred" ? infAt : ed.link === "unknown" ? unkAt : obsAt - 10 + k * 4;
          const p = prog(frame, shown, 16, easeInOut) * tD;
          const color = LINK_COLOR[ed.link];
          const o = 1 - graphDim;
          const off = ed.link === "corroborated" ? 7 : 0;
          return (
            <Edge
              key={`${ed.a}-${ed.b}`}
              a={a}
              b={b}
              p={p}
              color={color}
              link={ed.link}
              o={o}
              off={off}
            />
          );
        })}

        {/* The records themselves. */}
        {caseEvents.map((e, i) => {
          if (frame < recAt[i]!) return null;
          const [x, y, z] = posOf[e.id]!;
          const fly = prog(frame, recAt[i]!, 20, easeInOut);
          const gap = e.link === "unknown";
          const inferredMark =
            e.id === "ev_7a17" || e.id === "ev_7a01" ? prog(frame, infAt, 14) * tD : 0;
          return (
            <Plane
              key={e.id}
              x={x}
              y={y}
              z={z}
              w={CARD_W}
              h={CARD_H}
              s={lerp(0.6, 0.86, fly) * lerp(1, 1.163, tB) * lerp(1, 0.86, tD)}
              opacity={Math.min(1, fly * 1.6) * (1 - graphDim)}
            >
              <Record
                e={e}
                gap={gap}
                sealed={sealedOf(i)}
                verified={verifiedOf(i) && !gap}
                mode={tD > 0.5 ? "graph" : tB > 0.5 ? "time" : "chain"}
                inferred={inferredMark}
                frame={frame}
                verifyAt={verifyAt + i * 5}
              />
            </Plane>
          );
        })}

        {/* Legend: the four kinds of link, as they are named. */}
        <Plane
          x={-480}
          y={560}
          z={120}
          w={1500}
          h={90}
          opacity={tD * (1 - prog(frame, reportAt, 20))}
        >
          <div style={{ display: "flex", gap: 34, alignItems: "center", justifyContent: "center" }}>
            {(["observed", "corroborated", "inferred", "unknown"] as EvidenceLink[]).map((l) => {
              const at =
                l === "observed" || l === "corroborated" ? obsAt : l === "inferred" ? infAt : unkAt;
              return (
                <span
                  key={l}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 12,
                    fontSize: 27,
                    fontWeight: 560,
                    opacity: lerp(0.25, 1, prog(frame, at, 10)),
                  }}
                >
                  <LinkSwatch link={l} />
                  {evidenceLinkLabel[l]}
                </span>
              );
            })}
          </div>
        </Plane>
        <Plane
          x={(GRAPH.ev_7a01![0] + GRAPH.ev_7a17![0]) / 2 - 80}
          y={(GRAPH.ev_7a01![1] + GRAPH.ev_7a17![1]) / 2 + 40}
          z={60}
          w={560}
          h={60}
          opacity={prog(frame, chargeAt + 20, 12) * (1 - graphDim)}
        >
          <Pill tone="accent" size={20}>
            Inferred · pending package comparison
          </Pill>
        </Plane>

        {/* The forensic assistant. */}
        <Plane
          x={1500}
          y={-120}
          z={60}
          ry={-14}
          w={760}
          h={700}
          s={lerp(0.9, 1, Math.min(1, rise(frame, askAt - 30, 150, 19)))}
          opacity={
            frame < askAt - 30
              ? 0
              : Math.min(1, rise(frame, askAt - 30, 150, 19) * 1.4) * (1 - graphDim)
          }
        >
          <div
            style={{
              position: "absolute",
              inset: 0,
              display: "flex",
              flexDirection: "column",
              gap: 16,
              padding: 30,
              borderRadius: 28,
              background: "linear-gradient(180deg, rgb(26 24 40 / 0.98), rgb(13 13 19 / 0.98))",
              border: "1.5px solid var(--af-color-accent-line)",
              boxShadow:
                "0 40px 90px -30px rgb(0 0 0 / 0.9), 0 0 70px -20px rgb(143 128 255 / 0.6)",
            }}
          >
            <span
              style={{
                display: "flex",
                alignItems: "center",
                gap: 12,
                fontSize: 30,
                fontWeight: 640,
              }}
            >
              <Sparkles size={30} color="var(--af-color-accent-strong)" /> {assistant.name}
            </span>
            <span style={{ fontSize: 23, lineHeight: 1.4, color: "var(--af-color-text-muted)" }}>
              {assistant.summary}
            </span>
            <span
              style={{
                ...mono,
                fontSize: 17,
                letterSpacing: "0.08em",
                color: "var(--af-color-text-subtle)",
              }}
            >
              SUGGESTED NEXT QUESTIONS
            </span>
            {assistant.questions.map((q, i) => {
              const r = rise(frame, askAt + i * 10, 200, 18);
              return (
                <span
                  key={q}
                  style={{
                    padding: "12px 16px",
                    borderRadius: 14,
                    fontSize: 22,
                    lineHeight: 1.3,
                    background: "var(--af-color-surface-2)",
                    border: "1px solid var(--af-color-accent-line)",
                    opacity: frame < askAt + i * 10 ? 0 : Math.min(1, r * 1.4),
                    transform: `translateX(${(1 - Math.min(1, r)) * 24}px)`,
                  }}
                >
                  {q}
                </span>
              );
            })}
            <span style={{ marginTop: "auto", fontSize: 19, color: "var(--af-color-ember)" }}>
              {assistant.caution}
            </span>
          </div>
        </Plane>

        {/* Beat 5: Sam decides; the report assembles. */}
        <Plane
          x={-700}
          y={-40}
          z={240}
          w={640}
          h={150}
          s={lerp(0.9, 1, Math.min(1, rise(frame, chargeAt, 170, 18)))}
          opacity={
            frame < chargeAt
              ? 0
              : Math.min(1, rise(frame, chargeAt, 170, 18) * 1.4) *
                (1 - prog(frame, reportAt + 10, 14))
          }
        >
          <Comment person="sam" width={640} size={22}>
            Keep the dependency link inferred until the package comparison is done.
          </Comment>
        </Plane>
        <Plane
          x={0}
          y={0}
          z={320}
          w={1240}
          h={700}
          s={lerp(0.86, 1, Math.min(1, rep))}
          opacity={frame < reportAt ? 0 : Math.min(1, rep * 1.4)}
        >
          <Report frame={frame} at={reportAt} readyAt={readyAt} />
        </Plane>

        {/* Beat 6: what it is for. */}
        {[
          ["Incident response", -900, -470, 120],
          ["Audit readiness", 900, -470, 60],
          ["AI governance", -1000, 430, 200],
          ["Supply-chain investigations", 980, 430, 160],
          ["Evidence preservation", 0, -560, -100],
        ].map(([t, x, y, z], i) => {
          const r = rise(frame, valueAt + i * 9, 170, 18);
          if (frame < valueAt + i * 9) return null;
          return (
            <Plane
              key={t as string}
              x={x as number}
              y={(y as number) + Math.sin((frame + i * 40) / 40) * 8}
              z={z as number}
              w={680}
              h={90}
              s={lerp(0.85, 1, Math.min(1, r))}
              opacity={Math.min(1, r * 1.4)}
            >
              <div style={{ display: "flex", justifyContent: "center" }}>
                <Pill tone="ember" size={38} mono={false}>
                  {t}
                </Pill>
              </div>
            </Plane>
          );
        })}

        {/* The investigator, out of focus in the foreground while the case is open. */}
        <Plane
          x={-1150}
          y={520}
          z={700}
          w={700}
          h={840}
          opacity={prog(frame, caseAt - 10, 24) * (1 - prog(frame, graphAt + 20, 24)) * 0.95}
          blur={dof(700, 0.016, 12)}
        >
          <Silhouette w={700} hair="curly" rim={AMBER} rimOpacity={0.85} />
        </Plane>

        <Dust
          frame={frame}
          seed="forensics"
          count={42}
          spread={[5400, 2400, 2600]}
          color="rgb(255 220 180)"
          opacity={0.75}
        />
      </Stage>

      <div style={{ position: "absolute", left: 0, right: 0, top: 850, textAlign: "center" }}>
        <MaskWords
          text="Preserved from the start."
          at={preservedAt}
          out={caseAt - 8}
          stagger={2.6}
          gradient
          accent={["start."]}
          accentColor={AMBER}
          style={{ fontSize: 80, fontWeight: 620, letterSpacing: "-0.04em" }}
        />
      </div>
      <div style={{ position: "absolute", left: 0, right: 0, top: 860, textAlign: "center" }}>
        <MaskWords
          text="Answers backed by evidence."
          at={c(6, "answers backed", -4)}
          stagger={2.8}
          gradient
          accent={["evidence."]}
          accentColor={AMBER}
          style={{ fontSize: 84, fontWeight: 640, letterSpacing: "-0.04em" }}
        />
      </div>
    </SceneShell>
  );
}

function Edge({
  a,
  b,
  p,
  color,
  link,
  o,
  off,
}: {
  a: V3;
  b: V3;
  p: number;
  color: string;
  link: EvidenceLink;
  o: number;
  off: number;
}) {
  if (p <= 0.001) return null;
  const common = { p, color, opacity: o } as const;
  if (link === "corroborated") {
    return (
      <>
        <Beam a={[a[0], a[1] - off, -4]} b={[b[0], b[1] - off, -4]} width={3} {...common} />
        <Beam a={[a[0], a[1] + off, -4]} b={[b[0], b[1] + off, -4]} width={3} {...common} />
      </>
    );
  }
  return (
    <Beam
      a={[a[0], a[1], -4]}
      b={[b[0], b[1], -4]}
      width={link === "inferred" ? 4 : 3}
      dashed={link === "inferred"}
      dotted={link === "unknown"}
      {...common}
    />
  );
}

function LinkSwatch({ link }: { link: EvidenceLink }) {
  const c = LINK_COLOR[link];
  const line = (style: React.CSSProperties) => (
    <span style={{ display: "block", width: 56, height: 4, borderRadius: 4, ...style }} />
  );
  if (link === "corroborated")
    return (
      <span style={{ display: "grid", gap: 5 }}>
        {line({ background: c })}
        {line({ background: c })}
      </span>
    );
  if (link === "inferred")
    return line({
      background: `repeating-linear-gradient(90deg, ${c} 0 10px, transparent 10px 18px)`,
    });
  if (link === "unknown")
    return line({
      background: `repeating-linear-gradient(90deg, ${c} 0 4px, transparent 4px 11px)`,
    });
  return line({ background: c });
}

function Record({
  e,
  gap,
  sealed,
  verified,
  mode,
  inferred,
  frame,
  verifyAt,
}: {
  e: CaseEvent;
  gap: boolean;
  sealed: boolean;
  verified: boolean;
  mode: "chain" | "time" | "graph";
  inferred: number;
  frame: number;
  verifyAt: number;
}) {
  const color = SOURCE_COLOR[e.source];
  const v = rise(frame, verifyAt, 220, 16);
  return (
    <div
      style={{
        position: "absolute",
        inset: 0,
        display: "flex",
        flexDirection: "column",
        justifyContent: "center",
        gap: 6,
        padding: "0 20px",
        borderRadius: 20,
        overflow: "hidden",
        background: gap ? "rgb(18 18 20 / 0.7)" : "rgb(20 20 24 / 0.97)",
        border: gap
          ? "2px dashed rgb(150 152 165 / 0.6)"
          : `1.5px solid ${inferred > 0.5 ? "rgb(169 156 255 / 0.8)" : sealed ? "rgb(240 163 94 / 0.55)" : "var(--af-color-border-strong)"}`,
        borderLeft: gap ? undefined : `5px solid ${color}`,
        boxShadow: gap
          ? undefined
          : `0 24px 50px -20px rgb(0 0 0 / 0.9), 0 0 ${sealed ? 30 : 0}px -12px ${AMBER}`,
      }}
    >
      <span style={{ display: "flex", alignItems: "center", gap: 10, ...mono, fontSize: 18 }}>
        <span style={{ color: gap ? "var(--af-color-text-subtle)" : color }}>
          {gap ? "GAP" : e.id}
        </span>
        <span style={{ color: "var(--af-color-text-subtle)" }}>
          {mode === "chain" ? evidenceSources[e.source].label : e.time.slice(7)}
        </span>
        <span style={{ marginLeft: "auto", display: "flex", alignItems: "center", gap: 8 }}>
          {verified ? (
            <span
              style={{
                display: "flex",
                alignItems: "center",
                gap: 6,
                color: "var(--af-color-success)",
                opacity: Math.min(1, v * 1.4),
              }}
            >
              <FileCheck2 size={18} /> verified
            </span>
          ) : null}
          {sealed && !gap && !verified ? <Lock size={18} color={AMBER} /> : null}
          {!gap ? <span style={{ color: "var(--af-color-text-subtle)" }}>{e.hash}</span> : null}
        </span>
      </span>
      <span
        style={{
          fontSize: 23,
          fontWeight: 560,
          lineHeight: 1.2,
          color: gap ? "var(--af-color-text-muted)" : "var(--af-color-text)",
          display: "-webkit-box",
          WebkitLineClamp: 2,
          WebkitBoxOrient: "vertical",
          overflow: "hidden",
        }}
      >
        {e.event}
      </span>
      <Sweep p={prog(frame, verifyAt - 4, 14)} color="rgb(95 212 155 / 0.22)" />
    </div>
  );
}

function Report({ frame, at, readyAt }: { frame: number; at: number; readyAt: number }) {
  const counts = Object.entries(caseReport.counts) as Array<[EvidenceLink, number]>;
  const stamp = rise(frame, readyAt, 200, 14);
  return (
    <div
      style={{
        position: "absolute",
        inset: 0,
        display: "flex",
        flexDirection: "column",
        gap: 22,
        padding: 40,
        borderRadius: 32,
        background: "linear-gradient(180deg, rgb(24 22 19 / 0.99), rgb(13 13 15 / 0.99))",
        border: "1.5px solid rgb(240 163 94 / 0.55)",
        boxShadow: "0 60px 120px -40px rgb(0 0 0 / 0.95), 0 0 100px -30px rgb(240 163 94 / 0.6)",
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
        <Boxes size={40} color={AMBER} />
        <b style={{ ...mono, fontSize: 28, fontWeight: 500, color: AMBER }}>{caseReport.id}</b>
        <span style={{ fontSize: 23, color: "var(--af-color-text-muted)" }}>
          · {incident.case.id}
        </span>
        <SyntheticTag size={15} style={{ marginLeft: "auto" }} />
      </div>
      <b style={{ fontSize: 44, fontWeight: 640, letterSpacing: "-0.03em", lineHeight: 1.12 }}>
        {incident.case.title}
      </b>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 14 }}>
        {counts.map(([k, n], i) => (
          <div
            key={k}
            style={{
              padding: "16px 18px",
              borderRadius: 18,
              background: "var(--af-color-surface-2)",
              border: `1px solid color-mix(in srgb, ${LINK_COLOR[k]} 45%, transparent)`,
              opacity: prog(frame, at + 10 + i * 5, 10),
            }}
          >
            <span style={{ display: "flex", alignItems: "center", gap: 10, fontSize: 22 }}>
              <LinkSwatch link={k} />
            </span>
            <b
              style={{
                display: "block",
                marginTop: 10,
                fontSize: 48,
                fontWeight: 660,
                color: LINK_COLOR[k],
              }}
            >
              {n}
            </b>
            <span style={{ fontSize: 21, color: "var(--af-color-text-muted)" }}>
              {evidenceLinkLabel[k]}
            </span>
          </div>
        ))}
      </div>
      <span style={{ fontSize: 23, color: "var(--af-color-text-muted)" }}>{caseReport.note}</span>
      <div style={{ marginTop: "auto", display: "flex", alignItems: "center", gap: 16 }}>
        <Avatar person="sam" size={58} />
        <span style={{ fontSize: 23 }}>
          <b style={{ fontWeight: 620 }}>Findings by Sam Whitaker</b>
          <span style={{ display: "block", fontSize: 19, color: "var(--af-color-text-subtle)" }}>
            Investigator · assistant suggestions reviewed
          </span>
        </span>
        <span
          style={{
            marginLeft: "auto",
            display: "flex",
            alignItems: "center",
            gap: 12,
            padding: "14px 22px",
            borderRadius: 16,
            fontSize: 27,
            fontWeight: 640,
            color: "var(--af-color-success)",
            background: "var(--af-color-success-soft)",
            border: "2px solid rgb(95 212 155 / 0.7)",
            opacity: frame < readyAt ? 0 : Math.min(1, stamp * 1.5),
            transform: `scale(${frame < readyAt ? 1 : lerp(1.4, 1, Math.min(1, stamp))}) rotate(-2deg)`,
          }}
        >
          <Check size={28} /> {caseReport.status}
        </span>
      </div>
    </div>
  );
}
