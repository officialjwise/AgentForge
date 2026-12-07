import { Ban, Check, Hourglass, ScrollText, ShieldCheck, Users, X } from "lucide-react";
import { useCurrentFrame } from "remotion";
import type { PersonId } from "@/content/story";
import { MaskWords } from "../components/Kinetic";
import { Beam, Bokeh, Dust, Floor, Glow } from "../components/Light";
import { Pill, SyntheticTag } from "../components/Pill";
import { AgentDot, Avatar } from "../components/People";
import { SceneShell } from "../components/SceneShell";
import { Plane, Stage, camPath, sway } from "../components/Stage";
import type { SceneProps } from "../Explainer";
import { easeInOut, lerp, prog, rise } from "../lib/motion";
import { cue } from "../timeline";

/**
 * Governance. Requests pass a policy gate (allowed, needs approval, refused); a role matrix shows
 * who may approve what; every decision lands in the record, approvals bound to the exact change.
 */
const mono = { fontFamily: "var(--font-mono)" } as const;

const REQUESTS = [
  { tool: "tests.run", who: "agent:engineer", verdict: "Allowed", tone: "success" as const },
  {
    tool: "github.create_pull_request",
    who: "agent:engineer",
    verdict: "Needs approval",
    tone: "warning" as const,
  },
  {
    tool: "deploy.promote production",
    who: "agent:engineer",
    verdict: "Refused",
    tone: "danger" as const,
  },
];
const COLUMNS = ["Approve pull request", "Approve release", "Read evidence"];
const ROLES: Array<{ who: PersonId | "agent"; name: string; can: boolean[] }> = [
  { who: "marco", name: "Marco Ruiz · engineer", can: [true, false, false] },
  { who: "kofi", name: "Kofi Mensah · manager", can: [true, true, false] },
  { who: "sam", name: "Sam Whitaker · investigator", can: [false, false, true] },
  { who: "agent", name: "Engineer agent", can: [false, false, false] },
];
const RECORD = [
  "apr_0912 · Marco Ruiz · PR #214 at 3f9c2e1",
  "apr_0917 · Kofi Mensah · release 1.4.0 sha256:9b1d…e47a",
  "refused · deploy.promote production · agent:engineer",
];

export function Governance({ duration, enter, exit }: SceneProps) {
  const frame = useCurrentFrame();
  const c = (line: number, phrase?: string, off = 0) =>
    cue("governance", `governance-${line}`, phrase, off);
  const policyAt = c(2, undefined, -6);
  const rolesAt = c(2, "Roles define", -6);
  const recordAt = c(2, "And every decision", -6);

  const cam = camPath(frame, [
    { f: 0, x: 0, y: -40, z: -700, rx: 4, ry: 0 },
    { f: policyAt + 4, x: -560, y: -60, z: -1150, rx: 4, ry: 6 },
    { f: rolesAt + 10, x: 520, y: -60, z: -1150, rx: 4, ry: -6 },
    { f: recordAt + 20, x: 0, y: 130, z: -1260, rx: 6, ry: 0 },
    { f: duration + 18, x: 0, y: 130, z: -1190, rx: 6, ry: 2 },
  ]);
  const drift = sway(frame, 0.6, 79);

  return (
    <SceneShell duration={duration} enter={enter} exit={exit}>
      <Stage cam={{ ...cam, x: cam.x + drift.x, y: cam.y + drift.y, ry: cam.ry + drift.ry }}>
        <Bokeh frame={frame} seed="gov" z={-3600} w={9000} h={3600} count={30} opacity={0.6} />
        <Glow z={-1000} w={5200} h={2600} color="rgb(143 128 255 / 0.18)" />
        <Floor y={620} z={-300} w={7000} d={4400} color="rgb(143 128 255 / 0.13)" />

        {/* The policy gate. */}
        <Plane
          x={-760}
          y={-80}
          z={0}
          ry={8}
          w={980}
          h={560}
          opacity={prog(frame, policyAt - 10, 16)}
        >
          <div
            style={{
              position: "absolute",
              inset: 0,
              display: "flex",
              flexDirection: "column",
              gap: 18,
              padding: 32,
              borderRadius: 30,
              background: "linear-gradient(180deg, rgb(26 24 40 / 0.97), rgb(14 14 20 / 0.97))",
              border: "1.5px solid var(--af-color-accent-line)",
              boxShadow: "0 40px 90px -30px rgb(0 0 0 / 0.9)",
            }}
          >
            <span
              style={{
                display: "flex",
                alignItems: "center",
                gap: 14,
                fontSize: 36,
                fontWeight: 640,
              }}
            >
              <ShieldCheck size={38} color="var(--af-color-accent-strong)" /> Policy
              <span
                style={{
                  ...mono,
                  fontSize: 19,
                  color: "var(--af-color-text-subtle)",
                  marginLeft: "auto",
                }}
              >
                decided before every action
              </span>
            </span>
            {REQUESTS.map((r, i) => {
              const at = policyAt + 6 + i * 12;
              const q = rise(frame, at, 200, 17);
              const v = rise(frame, at + 10, 220, 15);
              const Icon = r.tone === "success" ? Check : r.tone === "warning" ? Hourglass : Ban;
              return (
                <div
                  key={r.tool}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 18,
                    padding: "18px 20px",
                    borderRadius: 18,
                    background: "var(--af-color-surface-2)",
                    border: "1px solid var(--af-color-border)",
                    opacity: frame < at ? 0 : Math.min(1, q * 1.4),
                    transform: `translateX(${(1 - Math.min(1, q)) * -40}px)`,
                  }}
                >
                  <span style={{ minWidth: 0, flex: 1 }}>
                    <b style={{ ...mono, display: "block", fontSize: 25, fontWeight: 500 }}>
                      {r.tool}
                    </b>
                    <span style={{ ...mono, fontSize: 18, color: "var(--af-color-text-subtle)" }}>
                      {r.who}
                    </span>
                  </span>
                  <span
                    style={{
                      opacity: frame < at + 10 ? 0 : Math.min(1, v * 1.5),
                      transform: `scale(${lerp(1.3, 1, Math.min(1, v))})`,
                    }}
                  >
                    <Pill tone={r.tone} size={20} icon={<Icon size={20} />}>
                      {r.verdict}
                    </Pill>
                  </span>
                </div>
              );
            })}
          </div>
        </Plane>

        {/* Roles: who may approve what. */}
        <Plane
          x={760}
          y={-80}
          z={-60}
          ry={-8}
          w={1060}
          h={560}
          opacity={prog(frame, rolesAt - 10, 16)}
        >
          <div
            style={{
              position: "absolute",
              inset: 0,
              display: "flex",
              flexDirection: "column",
              gap: 12,
              padding: 32,
              borderRadius: 30,
              background: "linear-gradient(180deg, rgb(22 23 30 / 0.97), rgb(13 14 18 / 0.97))",
              border: "1.5px solid var(--af-color-border-strong)",
              boxShadow: "0 40px 90px -30px rgb(0 0 0 / 0.9)",
            }}
          >
            <span
              style={{
                display: "flex",
                alignItems: "center",
                gap: 14,
                fontSize: 36,
                fontWeight: 640,
              }}
            >
              <Users size={36} color="var(--af-color-info)" /> Roles
            </span>
            <div
              style={{
                display: "grid",
                gridTemplateColumns: "1.5fr repeat(3, 1fr)",
                gap: 10,
                alignItems: "center",
              }}
            >
              <span />
              {COLUMNS.map((h) => (
                <span
                  key={h}
                  style={{
                    ...mono,
                    fontSize: 16,
                    letterSpacing: "0.04em",
                    color: "var(--af-color-text-subtle)",
                    textAlign: "center",
                  }}
                >
                  {h}
                </span>
              ))}
              {ROLES.map((r, i) => {
                const at = rolesAt + 4 + i * 7;
                const o = prog(frame, at, 10);
                return [
                  <span
                    key={`${r.name}-n`}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: 12,
                      fontSize: 22,
                      opacity: o,
                    }}
                  >
                    {r.who === "agent" ? (
                      <AgentDot size={42} />
                    ) : (
                      <Avatar person={r.who} size={42} />
                    )}
                    {r.name}
                  </span>,
                  ...r.can.map((ok, j) => (
                    <span
                      key={`${r.name}-${j}`}
                      style={{ display: "flex", justifyContent: "center", opacity: o }}
                    >
                      <span
                        style={{
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "center",
                          width: 42,
                          height: 42,
                          borderRadius: 12,
                          background: ok
                            ? "var(--af-color-success-soft)"
                            : "var(--af-color-surface-2)",
                          color: ok ? "var(--af-color-success)" : "var(--af-color-text-subtle)",
                        }}
                      >
                        {ok ? <Check size={24} /> : <X size={20} />}
                      </span>
                    </span>
                  )),
                ];
              })}
            </div>
          </div>
        </Plane>

        {/* The record. */}
        <Beam
          a={[-760, 200, 0]}
          b={[-300, 470, 200]}
          p={prog(frame, recordAt, 14, easeInOut)}
          width={3}
          color="rgb(240 163 94)"
        />
        <Beam
          a={[760, 200, -60]}
          b={[300, 470, 200]}
          p={prog(frame, recordAt + 4, 14, easeInOut)}
          width={3}
          color="rgb(240 163 94)"
        />
        <Plane x={0} y={560} z={200} w={1800} h={240} opacity={prog(frame, recordAt, 14)}>
          <div
            style={{
              position: "absolute",
              inset: 0,
              display: "flex",
              flexDirection: "column",
              gap: 10,
              padding: "20px 28px",
              borderRadius: 26,
              background: "rgb(20 18 15 / 0.97)",
              border: "1.5px solid rgb(240 163 94 / 0.5)",
              boxShadow: "0 30px 70px -24px rgb(0 0 0 / 0.9), 0 0 60px -20px rgb(240 163 94 / 0.5)",
            }}
          >
            <span
              style={{
                display: "flex",
                alignItems: "center",
                gap: 12,
                fontSize: 26,
                fontWeight: 620,
              }}
            >
              <ScrollText size={28} color="var(--af-color-ember)" /> On the record
              <SyntheticTag size={14} style={{ marginLeft: "auto" }} />
            </span>
            {RECORD.map((r, i) => {
              const at = recordAt + 8 + i * 8;
              const q = rise(frame, at, 200, 18);
              return (
                <span
                  key={r}
                  style={{
                    ...mono,
                    fontSize: 21,
                    padding: "6px 12px",
                    borderRadius: 10,
                    background: "var(--af-color-surface-2)",
                    borderLeft: "3px solid var(--af-color-ember)",
                    color: "var(--af-color-text-muted)",
                    opacity: frame < at ? 0 : Math.min(1, q * 1.5),
                    transform: `translateY(${(1 - Math.min(1, q)) * -18}px)`,
                  }}
                >
                  {r}
                </span>
              );
            })}
          </div>
        </Plane>

        <Dust frame={frame} seed="gov" count={34} spread={[4600, 2000, 2400]} opacity={0.8} />
      </Stage>

      <div style={{ position: "absolute", left: 0, right: 0, top: 470, textAlign: "center" }}>
        <MaskWords
          text="People stay in control."
          at={c(1, "people stay", -16)}
          out={policyAt - 8}
          stagger={3}
          gradient
          accent={["control."]}
          style={{ fontSize: 104, fontWeight: 640, letterSpacing: "-0.045em" }}
        />
      </div>
    </SceneShell>
  );
}
