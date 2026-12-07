import { Bot, Check, Fingerprint, LockKeyhole, UserRound } from "lucide-react";
import type { ReactNode } from "react";
import { useCurrentFrame } from "remotion";
import { IdeMock } from "../components/IdeMock";
import { Pill } from "../components/Pill";
import { Beam, Bokeh, Dust, Floor, Glow } from "../components/Light";
import { Desk, Laptop, Monitor, Phone } from "../components/Devices";
import { AgentDot, Avatar } from "../components/People";
import { SceneShell } from "../components/SceneShell";
import { Plane, Stage, camPath, sway } from "../components/Stage";
import { Window } from "../components/Window";
import type { SceneProps } from "../Explainer";
import { WebScreen } from "@/components/demos/DeviceShowcase";
import { easeInOut, lerp, prog, rise } from "../lib/motion";
import { cue } from "../timeline";
import { Terminal, VsCode } from "./SurfaceParts";

/**
 * Surfaces and identity. Four ways into the same work stand on one desk and switch on as they
 * are named; then ForgeIdentity rises above them and threads one identity, with role-scoped
 * access, to every surface for a person and for an agent.
 */
const DESK_Y = 380;

interface Surface {
  name: string;
  detail: string;
  /** World x of the device centre. */
  x: number;
  /** Point the identity beam lands on. */
  anchor: [number, number, number];
}

const SURFACES: Surface[] = [
  { name: "Forge IDE", detail: "desktop editor", x: -1600, anchor: [-1600, -60, -40] },
  { name: "Forge Extension", detail: "in your editor", x: -420, anchor: [-420, -330, 0] },
  { name: "Forge CLI", detail: "terminal and automation", x: 640, anchor: [640, -40, 60] },
  { name: "Forge Web", detail: "browser and phone", x: 1640, anchor: [1640, -230, 0] },
];

const HUB: [number, number, number] = [0, -980, -120];

interface Scope {
  label: string;
  allowed: boolean;
}

const IDENTITIES: Array<{
  kind: "person" | "agent";
  name: string;
  role: string;
  id: string;
  x: number;
  scopes: Scope[];
}> = [
  {
    kind: "person",
    name: "Marco Ruiz",
    role: "Software engineer · person",
    id: "user:marco.ruiz",
    x: -1010,
    scopes: [
      { label: "Read repository", allowed: true },
      { label: "Run tests", allowed: true },
      { label: "Approve pull request", allowed: true },
      { label: "Promote to production", allowed: false },
      { label: "Read evidence", allowed: false },
    ],
  },
  {
    kind: "agent",
    name: "Engineer agent",
    role: "Service identity · agent",
    id: "agent:engineer · run-0192",
    x: 1010,
    scopes: [
      { label: "Read repository", allowed: true },
      { label: "Run tests", allowed: true },
      { label: "Open pull request", allowed: true },
      { label: "Promote to production", allowed: false },
      { label: "Read evidence", allowed: false },
    ],
  },
];

export function Surfaces({ duration, enter, exit }: SceneProps) {
  const frame = useCurrentFrame();
  const s1 = (phrase?: string, off = 0) => cue("surfaces", "surfaces-1", phrase, off);
  const s2 = (phrase?: string, off = 0) => cue("surfaces", "surfaces-2", phrase, off);
  const onAt = [
    s1("Forge IDE", -4),
    s1("the Forge Extension"),
    s1("the Forge CLI"),
    s1("Forge Web"),
  ];
  const idAt = s2(undefined, -4);
  const personAt = s2("every person", -4);
  const agentAt = s2("every agent", -4);
  const oneAt = s2("one identity", -4);
  const scopeAt = s2("with only the access", -6);

  const cam = camPath(frame, [
    { f: 0, x: -1060, y: 0, z: -1250, rx: 5, ry: 9 },
    { f: onAt[1]! + 6, x: -930, y: -10, z: -1060, rx: 4, ry: 6 },
    { f: onAt[2]! + 4, x: 1050, y: -20, z: -1120, rx: 4, ry: -6 },
    { f: onAt[3]! + 14, x: 1160, y: -30, z: -1020, rx: 4, ry: -8 },
    { f: idAt + 24, x: 60, y: -300, z: -2700, rx: 10, ry: 0 },
    { f: agentAt + 6, x: 20, y: -760, z: -1560, rx: 3, ry: -1 },
    { f: duration + 18, x: -30, y: -800, z: -1400, rx: 3, ry: -3 },
  ]);
  const drift = sway(frame, 0.7, 11);

  const hub = rise(frame, idAt, 150, 18);
  const ide = {
    typed: Infinity,
    bug: "fixed" as const,
    terminal: [
      { text: "~/inventory-service  (feat/reservations)", tone: "muted" as const },
      { text: "  Tests  6 passed (6)   1.42s   exit 0", tone: "success" as const },
    ],
    planAt: 4,
    agent: "awaiting" as const,
    scroll: 3 + Math.sin(frame / 60) * 0.6,
  };

  return (
    <SceneShell duration={duration} enter={enter} exit={exit}>
      <Stage cam={{ ...cam, x: cam.x + drift.x, y: cam.y + drift.y, ry: cam.ry + drift.ry }}>
        <Bokeh
          frame={frame}
          seed="surfaces"
          z={-3600}
          y={-500}
          w={9600}
          h={3600}
          count={32}
          opacity={0.65}
        />
        <Glow z={-1400} y={-300} w={5600} h={2600} color="rgb(143 128 255 / 0.18)" />
        <Floor y={DESK_Y + 260} z={-200} w={8000} d={5000} color="rgb(143 128 255 / 0.12)" />
        <Desk y={DESK_Y} z={260} w={5600} d={1500} />

        {/* Forge IDE on a laptop. */}
        <Laptop
          x={SURFACES[0]!.x}
          y={DESK_Y}
          w={920}
          sw={1600}
          sh={1000}
          ry={10}
          on={lerp(0.14, 1, prog(frame, onAt[0]!, 16))}
        >
          <IdeMock width={1600} height={1000} state={ide} />
        </Laptop>

        {/* The Forge Extension inside a code editor on a display. */}
        <Monitor
          x={SURFACES[1]!.x}
          y={DESK_Y}
          z={-120}
          w={1120}
          sw={1290}
          sh={540}
          stand={130}
          ry={3}
          on={lerp(0.14, 1, prog(frame, onAt[1]!, 16))}
        >
          <VsCode frame={frame} at={onAt[1]! + 6} />
        </Monitor>

        {/* The Forge CLI as a floating terminal. */}
        <Plane
          x={SURFACES[2]!.x}
          y={-40}
          z={60}
          ry={-4}
          w={860}
          h={330}
          s={0.96}
          opacity={lerp(0.18, 1, prog(frame, onAt[2]! - 4, 14))}
          style={{
            boxShadow: `0 50px 90px -30px rgb(0 0 0 / 0.9), 0 0 ${70 * prog(frame, onAt[2]!, 20)}px -18px rgb(143 128 255 / 0.7)`,
            borderRadius: 14,
            overflow: "hidden",
            border: "1px solid var(--af-color-border-strong)",
          }}
        >
          <Terminal frame={frame} at={onAt[2]! + 4} />
        </Plane>
        <Glow
          x={SURFACES[2]!.x}
          y={DESK_Y - 4}
          z={160}
          w={1200}
          h={420}
          rx={90}
          color="rgb(143 128 255 / 0.18)"
          opacity={prog(frame, onAt[2]!, 20)}
        />

        {/* Forge Web in a browser on a display, and on a phone beside it. */}
        <Monitor
          x={SURFACES[3]!.x}
          y={DESK_Y}
          z={-60}
          w={860}
          sw={860}
          sh={500}
          stand={120}
          ry={-6}
          glow="rgb(127 176 255)"
          on={lerp(0.14, 1, prog(frame, onAt[3]!, 16))}
        >
          <WebWindow step={frame >= onAt[3]! + 40 ? 2 : 1} />
        </Monitor>
        <Phone
          x={SURFACES[3]!.x + 610}
          y={DESK_Y - 210}
          z={160}
          ry={-16}
          rx={-4}
          w={190}
          glow="rgb(127 176 255)"
          on={lerp(0.14, 1, prog(frame, onAt[3]! + 8, 16))}
        >
          <PhoneApproval approved={frame >= onAt[3]! + 40} />
        </Phone>

        {/* Name plates in front of each surface. */}
        {SURFACES.map((s, i) => {
          const p = rise(frame, onAt[i]! + 2, 170, 20);
          return (
            <Plane
              key={s.name}
              x={s.x + (i === 3 ? 160 : 0)}
              y={DESK_Y + 70}
              z={520}
              rx={-6}
              w={620}
              h={120}
              s={lerp(0.9, 1, Math.min(1, p))}
              opacity={Math.min(1, p * 1.4)}
            >
              <div
                style={{
                  position: "absolute",
                  inset: 0,
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: 6,
                }}
              >
                <b style={{ fontSize: 50, fontWeight: 640, letterSpacing: "-0.03em" }}>{s.name}</b>
                <span
                  style={{
                    fontFamily: "var(--font-mono)",
                    fontSize: 22,
                    letterSpacing: "0.08em",
                    textTransform: "uppercase",
                    color: "var(--af-color-text-subtle)",
                  }}
                >
                  {s.detail}
                </span>
              </div>
            </Plane>
          );
        })}

        {/* ForgeIdentity: one identity threaded to every surface. */}
        {SURFACES.map((s, i) => (
          <Beam
            key={s.name}
            a={HUB}
            b={s.anchor}
            p={prog(frame, idAt + 10 + i * 4, 22, easeInOut)}
            pulse={((frame - idAt - 30 - i * 9) % 60) / 60}
            width={3}
            opacity={0.85}
          />
        ))}
        <Beam
          a={HUB}
          b={[SURFACES[3]!.x + 610, DESK_Y - 210, 160]}
          p={prog(frame, idAt + 26, 22, easeInOut)}
          pulse={((frame - idAt - 50) % 60) / 60}
          width={2.4}
          opacity={0.7}
          color="rgb(127 176 255)"
        />
        <Glow
          x={HUB[0]}
          y={HUB[1]}
          z={HUB[2] - 20}
          w={1400}
          h={700}
          color="rgb(143 128 255 / 0.32)"
          opacity={hub}
        />
        <Plane
          x={HUB[0]}
          y={HUB[1]}
          z={HUB[2]}
          w={760}
          h={190}
          s={lerp(0.8, 1, Math.min(1, hub))}
          opacity={Math.min(1, hub * 1.4)}
        >
          <div
            style={{
              position: "absolute",
              inset: 0,
              display: "flex",
              alignItems: "center",
              gap: 26,
              padding: "0 36px",
              borderRadius: 34,
              background: "linear-gradient(180deg, rgb(28 26 46 / 0.97), rgb(15 15 22 / 0.97))",
              border: "2px solid var(--af-color-accent-line)",
              boxShadow:
                "0 40px 90px -30px rgb(0 0 0 / 0.9), 0 0 90px -14px rgb(143 128 255 / 0.75)",
            }}
          >
            <span
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                width: 104,
                height: 104,
                borderRadius: 30,
                background: "var(--af-color-accent-soft)",
                color: "var(--af-color-accent-strong)",
              }}
            >
              <Fingerprint size={62} />
            </span>
            <span style={{ display: "grid", gap: 6 }}>
              <b style={{ fontSize: 58, fontWeight: 660, letterSpacing: "-0.035em" }}>
                ForgeIdentity
              </b>
              <span style={{ fontSize: 26, color: "var(--af-color-text-muted)" }}>
                One identity per person and per agent
              </span>
            </span>
          </div>
        </Plane>

        {IDENTITIES.map((idn, i) => {
          const at = i === 0 ? personAt : agentAt;
          const p = rise(frame, at, 160, 19);
          const linked = prog(frame, oneAt + i * 4, 18, easeInOut);
          const y = HUB[1] + 60;
          return (
            <IdentityCard
              key={idn.id}
              y={y}
              p={p}
              linked={linked}
              frame={frame}
              scopeAt={scopeAt + i * 6}
              {...idn}
            />
          );
        })}

        <Dust
          frame={frame}
          seed="surfaces"
          count={38}
          spread={[5200, 2200, 2600]}
          zOffset={-100}
          opacity={0.8}
        />
      </Stage>
    </SceneShell>
  );
}

function IdentityCard({
  kind,
  name,
  role,
  id,
  x,
  y,
  p,
  linked,
  frame,
  scopeAt,
  scopes,
}: {
  kind: "person" | "agent";
  name: string;
  role: string;
  id: string;
  x: number;
  y: number;
  p: number;
  linked: number;
  frame: number;
  scopeAt: number;
  scopes: Scope[];
}) {
  if (p <= 0.001) return null;
  const side = Math.sign(x);
  const W = 900;
  const H = 540;
  return (
    <>
      <Beam
        a={[x - side * (W / 2 - 10), y - 40, 0]}
        b={[HUB[0] + side * 370, HUB[1], HUB[2]]}
        p={linked}
        pulse={linked >= 1 ? ((frame - scopeAt) % 50) / 50 : undefined}
        width={3}
        color={kind === "person" ? "rgb(242 192 99)" : "rgb(169 156 255)"}
      />
      <Plane
        x={x}
        y={y}
        z={0}
        ry={-side * 10}
        w={W}
        h={H}
        s={lerp(0.86, 1, Math.min(1, p))}
        opacity={Math.min(1, p * 1.4)}
      >
        <div
          style={{
            position: "absolute",
            inset: 0,
            display: "flex",
            flexDirection: "column",
            gap: 22,
            padding: 30,
            borderRadius: 28,
            background: "linear-gradient(180deg, rgb(22 23 30 / 0.97), rgb(13 14 18 / 0.97))",
            border: `1.5px solid ${kind === "person" ? "rgb(242 192 99 / 0.45)" : "var(--af-color-accent-line)"}`,
            boxShadow: `0 40px 90px -30px rgb(0 0 0 / 0.9), 0 0 ${60 * linked}px -14px ${kind === "person" ? "rgb(242 192 99 / 0.6)" : "rgb(143 128 255 / 0.7)"}`,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 20 }}>
            {kind === "person" ? <Avatar person="marco" size={78} /> : <AgentDot size={78} />}
            <div style={{ flex: 1, minWidth: 0 }}>
              <b
                style={{
                  display: "block",
                  fontSize: 46,
                  fontWeight: 640,
                  letterSpacing: "-0.02em",
                }}
              >
                {name}
              </b>
              <span style={{ fontSize: 27, color: "var(--af-color-text-muted)" }}>{role}</span>
            </div>
            <span style={{ color: "var(--af-color-text-subtle)", display: "flex" }}>
              {kind === "person" ? <UserRound size={34} /> : <Bot size={34} />}
            </span>
          </div>
          <span
            style={{
              fontFamily: "var(--font-mono)",
              fontSize: 24,
              color: "var(--af-color-text-subtle)",
              padding: "8px 14px",
              borderRadius: 10,
              background: "var(--af-color-surface-2)",
              alignSelf: "flex-start",
            }}
          >
            {id}
          </span>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 12 }}>
            {scopes.map((sc, i) => {
              const q = rise(frame, scopeAt + i * 4, 200, 18);
              return (
                <span
                  key={sc.label}
                  style={{
                    opacity: Math.min(1, q * 1.5),
                    transform: `scale(${lerp(0.8, 1, Math.min(1, q))})`,
                  }}
                >
                  <Pill
                    tone={sc.allowed ? "success" : "neutral"}
                    size={27}
                    mono={false}
                    icon={sc.allowed ? <Check size={24} /> : <LockKeyhole size={22} />}
                    style={
                      sc.allowed
                        ? undefined
                        : {
                            textDecoration: "line-through",
                            textDecorationColor: "rgb(255 255 255 / 0.3)",
                          }
                    }
                  >
                    {sc.label}
                  </Pill>
                </span>
              );
            })}
          </div>
        </div>
      </Plane>
    </>
  );
}

/** Forge Web in a browser window, at a size a display across the desk can carry. */
function WebWindow({ step }: { step: number }) {
  const zoom = 1.6;
  return (
    <Window
      title={
        <span
          style={{
            display: "inline-block",
            padding: "4px 18px",
            borderRadius: 8,
            background: "var(--af-color-bg)",
            border: "1px solid var(--af-color-border)",
          }}
        >
          Forge Web · acme · Runs
        </span>
      }
      style={{ width: 860, height: 500, borderRadius: 0, border: "none" }}
    >
      <div
        className="device-screen"
        style={{
          position: "absolute",
          inset: 0,
          width: 860 / zoom,
          height: 454 / zoom,
          transform: `scale(${zoom})`,
          transformOrigin: "top left",
        }}
      >
        <WebScreen step={step} />
      </div>
    </Window>
  );
}

/** Forge Web on a phone: the same approval, reachable away from the desk. */
function PhoneApproval({ approved }: { approved: boolean }) {
  const row = (children: ReactNode) => (
    <div
      style={{
        padding: "14px 16px",
        borderRadius: 16,
        background: "var(--af-color-surface-2)",
        border: "1px solid var(--af-color-border)",
        fontSize: 19,
        color: "var(--af-color-text-muted)",
      }}
    >
      {children}
    </div>
  );
  return (
    <div
      style={{
        position: "absolute",
        inset: 0,
        display: "flex",
        flexDirection: "column",
        gap: 14,
        padding: "70px 22px 22px",
        background: "radial-gradient(ellipse 90% 50% at 50% 0%, #1a1d2e, #0b0c10 70%)",
      }}
    >
      <b style={{ fontSize: 30, fontWeight: 640 }}>Approvals</b>
      <div
        style={{
          padding: 18,
          borderRadius: 18,
          background: approved ? "var(--af-color-success-soft)" : "var(--af-color-warning-soft)",
          border: `1px solid ${approved ? "rgb(95 212 155 / 0.5)" : "rgb(242 192 99 / 0.45)"}`,
          display: "grid",
          gap: 8,
        }}
      >
        <span
          style={{
            fontFamily: "var(--font-mono)",
            fontSize: 15,
            letterSpacing: "0.06em",
            color: approved ? "var(--af-color-success)" : "var(--af-color-warning)",
          }}
        >
          {approved ? "APPROVED" : "APPROVAL REQUESTED"}
        </span>
        <span style={{ fontSize: 22, fontWeight: 560 }}>Push feat/reservations</span>
        <span style={{ fontSize: 17, color: "var(--af-color-text-muted)" }}>
          run_8d41 · Engineer agent
        </span>
      </div>
      {row("Release 1.4.0 · staging")}
      {row("Evidence · 6 sources")}
    </div>
  );
}
