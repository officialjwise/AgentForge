import { Ban, Cpu, EyeOff, FileText, Network, Radar, Zap } from "lucide-react";
import type { ReactNode } from "react";
import { useCurrentFrame } from "remotion";
import { incident, release } from "@/content/story";
import { MaskWords } from "../components/Kinetic";
import { Beam, Bokeh, Dust, Glow } from "../components/Light";
import { Pill, SyntheticTag } from "../components/Pill";
import { SceneShell } from "../components/SceneShell";
import { Plane, Stage, camPath, nearFade, sway } from "../components/Stage";
import type { SceneProps } from "../Explainer";
import { easeInOut, lerp, prog, rise } from "../lib/motion";
import { cue } from "../timeline";

/**
 * ForgeSensor. The running service as a core in space with what is observed around it:
 * processes, files, connections and a stream of runtime events. One connection attempt to an
 * unexpected address is blocked and turns red. Then the collection status says plainly what was
 * covered and where there is a gap. Cyan is the colour of observation.
 */
const CYAN = "rgb(79 195 224)";
const RED = "rgb(244 123 123)";
const CORE: [number, number, number] = [0, -40, 0];
const mono = { fontFamily: "var(--font-mono)" } as const;

const PROCS = [
  { depth: 0, text: "node server.js", pid: 4120 },
  { depth: 1, text: "node worker.js", pid: 4131 },
  { depth: 1, text: "sh -c curl …", pid: 4182, late: true },
  { depth: 2, text: "curl", pid: 4183, late: true },
];
const FILES = [
  { op: "read", path: "/app/config/production.json" },
  { op: "write", path: "/var/log/inventory/app.log" },
  { op: "read", path: "/app/node_modules/example-parser/…" },
];
const ENDPOINTS = [
  { label: "database", addr: "10.0.2.15:5432", pos: [980, -330, -120] as const, ok: true },
  { label: "cache", addr: "10.0.2.21:6379", pos: [1060, -20, -60] as const, ok: true },
  { label: "unexpected", addr: incident.address, pos: [960, 300, 40] as const, ok: false },
];
const EVENTS = [
  "exec node worker.js · pid 4131",
  "open /app/config/production.json",
  "connect 10.0.2.15:5432 · allowed",
  "write /var/log/inventory/app.log",
  "exec sh -c · pid 4182 · parent 4120",
  "exec curl · pid 4183 · parent 4182",
  `connect ${incident.address} · blocked`,
  "heartbeat · collector prod-03",
];

export function Sensor({ duration, enter, exit }: SceneProps) {
  const frame = useCurrentFrame();
  const c = (line: number, phrase?: string, off = 0) =>
    cue("sensor", `sensor-${line}`, phrase, off);

  const sensorAt = c(1, "ForgeSensor", -4);
  const procAt = c(2, undefined, -4);
  const fileAt = c(2, "files", -4);
  const netAt = c(2, "network connections", -4);
  const evAt = c(2, "runtime events", -4);
  const blockAt = c(2, "observed at the system level", -2);
  const statusAt = c(3, undefined, -14);
  const gapAt = c(3, "cannot see", -8);

  const cam = camPath(frame, [
    { f: 0, x: 0, y: -40, z: 260, rx: 2, ry: -4 },
    { f: sensorAt + 10, x: 0, y: -40, z: -200, rx: 3, ry: -2 },
    { f: procAt + 6, x: -100, y: -30, z: -1250, rx: 4, ry: 6 },
    { f: blockAt - 6, x: 160, y: 10, z: -1300, rx: 4, ry: -6 },
    { f: blockAt + 20, x: 380, y: 80, z: -1150, rx: 4, ry: -10 },
    { f: statusAt + 24, x: 150, y: 40, z: -640, rx: 2, ry: -2 },
    { f: duration + 18, x: 170, y: 40, z: -580, rx: 2, ry: -1 },
  ]);
  const drift = sway(frame, 0.7, 41);
  const core = rise(frame, 4, 120, 20);
  const watch = prog(frame, sensorAt, 20);
  const blocked = frame >= blockAt;
  const statusP = rise(frame, statusAt, 150, 19);

  return (
    <SceneShell duration={duration} enter={enter} exit={exit}>
      <Stage cam={{ ...cam, x: cam.x + drift.x, y: cam.y + drift.y, ry: cam.ry + drift.ry }}>
        <Bokeh
          frame={frame}
          seed="sensor"
          z={-3600}
          w={9000}
          h={4000}
          count={34}
          opacity={0.6}
          colors={[CYAN, "rgb(127 176 255)", "rgb(143 128 255)"]}
        />
        <Glow z={-900} w={4600} h={2800} color="rgb(79 195 224 / 0.14)" />

        {/* The running service. */}
        <Glow
          x={CORE[0]}
          y={CORE[1]}
          z={-40}
          w={1300}
          h={1300}
          color={blocked ? "rgb(244 123 123 / 0.22)" : "rgb(79 195 224 / 0.35)"}
          opacity={core}
        />
        {[0, 1].map((i) => (
          <Plane
            key={i}
            x={CORE[0]}
            y={CORE[1]}
            z={CORE[2]}
            rx={68 + i * 14}
            ry={i * 30}
            rz={frame * (0.5 + i * 0.25) * (i ? -1 : 1)}
            w={620 + i * 180}
            h={620 + i * 180}
            opacity={watch * 0.7}
            style={{
              borderRadius: "50%",
              border: `2px solid ${CYAN}`,
              borderTopColor: "transparent",
              borderBottomColor: "rgb(79 195 224 / 0.25)",
              boxShadow: `0 0 30px -6px ${CYAN}`,
            }}
          />
        ))}
        <Plane
          x={CORE[0]}
          y={CORE[1]}
          z={CORE[2] + 10}
          w={300}
          h={300}
          s={lerp(0.7, 1, Math.min(1, core))}
          opacity={Math.min(1, core * 1.4)}
        >
          <div
            style={{
              position: "absolute",
              inset: 0,
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              justifyContent: "center",
              gap: 12,
              borderRadius: 64,
              background: "radial-gradient(circle at 50% 35%, #1c3d47, #0d1418 72%)",
              border: `2px solid ${blocked ? "rgb(244 123 123 / 0.7)" : "rgb(79 195 224 / 0.7)"}`,
              boxShadow: `0 0 90px -10px ${blocked ? RED : CYAN}, inset 0 0 40px rgb(79 195 224 / 0.25)`,
            }}
          >
            <Cpu size={84} color={CYAN} />
            <b style={{ fontSize: 30, fontWeight: 640 }}>inventory-service</b>
            <span style={{ ...mono, fontSize: 20, color: "var(--af-color-text-subtle)" }}>
              {release.version} · production
            </span>
          </div>
        </Plane>
        <Plane x={CORE[0]} y={CORE[1] - 290} z={20} w={560} h={70} opacity={watch}>
          <div style={{ display: "flex", justifyContent: "center" }}>
            <Pill tone="sensor" size={24} icon={<Radar size={24} />}>
              ForgeSensor · observing
            </Pill>
          </div>
        </Plane>

        {/* Processes. */}
        <Floating
          x={-960}
          y={-280}
          z={-80}
          ry={18}
          at={procAt}
          frame={frame}
          icon={<Cpu size={30} />}
          title="Processes"
        >
          {PROCS.map((p) => {
            const show = !p.late || frame >= blockAt - 18;
            const q = rise(frame, p.late ? blockAt - 18 : procAt + 8 + p.depth * 4, 200, 18);
            return (
              <div
                key={p.pid}
                style={{
                  ...mono,
                  display: "flex",
                  gap: 14,
                  fontSize: 23,
                  paddingLeft: p.depth * 34,
                  color: p.late ? "var(--af-color-danger)" : "var(--af-color-text)",
                  opacity: show ? Math.min(1, q * 1.5) : 0,
                }}
              >
                <span style={{ color: "var(--af-color-text-subtle)" }}>{p.depth ? "└" : "●"}</span>
                <span style={{ flex: 1 }}>{p.text}</span>
                <span style={{ color: "var(--af-color-text-subtle)" }}>{p.pid}</span>
              </div>
            );
          })}
        </Floating>

        {/* Files. */}
        <Floating
          x={-960}
          y={300}
          z={60}
          ry={18}
          at={fileAt}
          frame={frame}
          icon={<FileText size={30} />}
          title="Files"
        >
          {FILES.map((f, i) => (
            <div
              key={f.path}
              style={{
                ...mono,
                display: "flex",
                gap: 14,
                fontSize: 21,
                opacity: prog(frame, fileAt + 6 + i * 6, 10),
                whiteSpace: "nowrap",
              }}
            >
              <span style={{ width: 70, color: CYAN }}>{f.op}</span>
              <span style={{ color: "var(--af-color-text-muted)" }}>{f.path}</span>
            </div>
          ))}
        </Floating>

        {/* Connections. */}
        {ENDPOINTS.map((e, i) => {
          const at = netAt + i * 6;
          const bad = !e.ok;
          const red = bad && blocked;
          const p = rise(frame, bad ? blockAt - 12 : at, 200, 18);
          if (frame < (bad ? blockAt - 12 : at)) return null;
          return <Endpoint key={e.addr} e={e} p={p} red={red} frame={frame} />;
        })}

        {/* Runtime events streaming toward the lens. */}
        {EVENTS.map((ev, i) => {
          const start = evAt + i * 9;
          const t = frame - start;
          if (t < 0) return null;
          const z = 40 + t * 22;
          const zView = z - cam.z;
          const o =
            Math.min(1, t / 6) *
            nearFade(-zView, 2000, 0.05, 0.45) *
            (1 - prog(frame, statusAt, 12));
          const bad = ev.includes("blocked") || ev.includes("curl") || ev.includes("sh -c");
          return (
            <Plane
              key={ev}
              x={-260 + (i % 3) * 260}
              y={170 + (i % 2) * 60}
              z={z}
              w={620}
              h={52}
              opacity={o}
            >
              <span
                style={{
                  ...mono,
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 10,
                  padding: "8px 16px",
                  borderRadius: 12,
                  fontSize: 22,
                  whiteSpace: "nowrap",
                  background: "rgb(12 22 26 / 0.92)",
                  border: `1px solid ${bad ? "rgb(244 123 123 / 0.6)" : "rgb(79 195 224 / 0.45)"}`,
                  color: bad ? "var(--af-color-danger)" : "var(--af-color-text-muted)",
                }}
              >
                <Zap size={18} color={bad ? RED : CYAN} /> {ev}
              </span>
            </Plane>
          );
        })}

        {/* Collection status: what was covered, and the gap. */}
        <Plane
          x={-200}
          y={20}
          z={420}
          w={1300}
          h={470}
          s={lerp(0.9, 1, Math.min(1, statusP))}
          opacity={frame < statusAt ? 0 : Math.min(1, statusP * 1.4)}
        >
          <div
            style={{
              position: "absolute",
              inset: 0,
              display: "flex",
              flexDirection: "column",
              gap: 20,
              padding: 36,
              borderRadius: 30,
              background: "linear-gradient(180deg, rgb(15 22 26 / 0.98), rgb(10 12 15 / 0.98))",
              border: "1.5px solid rgb(79 195 224 / 0.5)",
              boxShadow:
                "0 50px 100px -30px rgb(0 0 0 / 0.95), 0 0 80px -20px rgb(79 195 224 / 0.6)",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
              <Radar size={38} color={CYAN} />
              <b style={{ fontSize: 40, fontWeight: 640, letterSpacing: "-0.02em" }}>
                Collection status
              </b>
              <span style={{ ...mono, fontSize: 20, color: "var(--af-color-text-subtle)" }}>
                collector prod-03 · inventory-service
              </span>
              <SyntheticTag size={15} style={{ marginLeft: "auto" }} />
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 14 }}>
              {[
                ["Processes", "start, exit, parent", true],
                ["Files", "selected paths, metadata only", true],
                ["Network connections", "attempts and outcomes", true],
                ["Payload contents", "not collected by design", false],
              ].map(([k, v, ok], i) => (
                <div
                  key={k as string}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 14,
                    padding: "14px 18px",
                    borderRadius: 16,
                    background: "var(--af-color-surface-2)",
                    border: `1px solid ${ok ? "rgb(79 195 224 / 0.35)" : "var(--af-color-border-strong)"}`,
                    opacity: prog(frame, statusAt + 10 + i * 5, 10),
                  }}
                >
                  {ok ? (
                    <Network size={26} color={CYAN} />
                  ) : (
                    <EyeOff size={26} color="var(--af-color-text-subtle)" />
                  )}
                  <b style={{ fontSize: 25, fontWeight: 600 }}>{k}</b>
                  <span
                    style={{
                      fontSize: 20,
                      color: "var(--af-color-text-muted)",
                      marginLeft: "auto",
                    }}
                  >
                    {v}
                  </span>
                </div>
              ))}
            </div>
            <div style={{ display: "grid", gap: 10 }}>
              <span
                style={{
                  ...mono,
                  fontSize: 18,
                  color: "var(--af-color-text-subtle)",
                  display: "flex",
                }}
              >
                <span>14:09:20</span>
                <span style={{ marginLeft: "auto" }}>14:10:10 UTC</span>
              </span>
              <div
                style={{
                  position: "relative",
                  height: 46,
                  borderRadius: 12,
                  background: "rgb(79 195 224 / 0.22)",
                  overflow: "hidden",
                }}
              >
                <div
                  style={{
                    position: "absolute",
                    left: "40%",
                    width: `${28 * prog(frame, gapAt, 18, easeInOut)}%`,
                    top: 0,
                    bottom: 0,
                    background:
                      "repeating-linear-gradient(135deg, rgb(242 192 99 / 0.55) 0 10px, rgb(242 192 99 / 0.12) 10px 20px)",
                    borderLeft: "2px solid var(--af-color-warning)",
                    borderRight: "2px solid var(--af-color-warning)",
                  }}
                />
              </div>
              <span
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 12,
                  fontSize: 28,
                  fontWeight: 620,
                  color: "var(--af-color-warning)",
                  opacity: prog(frame, gapAt + 8, 12),
                }}
              >
                <EyeOff size={30} /> Not observed: 14 seconds · no sensor heartbeat
              </span>
            </div>
          </div>
        </Plane>

        <Dust
          frame={frame}
          seed="sensor"
          count={40}
          spread={[4400, 2200, 2600]}
          color="rgb(170 230 245)"
          opacity={0.8}
        />
      </Stage>

      <div style={{ position: "absolute", left: 0, right: 0, top: 850, textAlign: "center" }}>
        <MaskWords
          text="What is actually happening."
          at={c(1, "what is actually", -6)}
          out={procAt - 2}
          stagger={2.6}
          gradient
          accent={["actually"]}
          accentColor={CYAN}
          style={{ fontSize: 76, fontWeight: 620, letterSpacing: "-0.04em" }}
        />
      </div>
    </SceneShell>
  );
}

function Floating({
  x,
  y,
  z,
  ry,
  at,
  frame,
  icon,
  title,
  children,
}: {
  x: number;
  y: number;
  z: number;
  ry: number;
  at: number;
  frame: number;
  icon: ReactNode;
  title: string;
  children: ReactNode;
}) {
  const p = rise(frame, at, 170, 19);
  if (frame < at) return null;
  return (
    <>
      <Beam
        a={[CORE[0] - 160, CORE[1] + (y > 0 ? 80 : -80), 0]}
        b={[x + 330, y, z]}
        p={prog(frame, at, 16, easeInOut)}
        color={CYAN}
        width={2.5}
        opacity={0.6}
        pulse={((frame - at) % 40) / 40}
      />
      <Plane
        x={x}
        y={y}
        z={z}
        ry={ry}
        w={660}
        h={250}
        s={lerp(0.88, 1, Math.min(1, p))}
        opacity={Math.min(1, p * 1.4)}
      >
        <div
          style={{
            position: "absolute",
            inset: 0,
            display: "flex",
            flexDirection: "column",
            gap: 12,
            padding: 24,
            borderRadius: 24,
            background: "rgb(12 18 22 / 0.95)",
            border: "1.5px solid rgb(79 195 224 / 0.4)",
            boxShadow: "0 30px 70px -24px rgb(0 0 0 / 0.9)",
          }}
        >
          <span
            style={{
              display: "flex",
              alignItems: "center",
              gap: 12,
              fontSize: 30,
              fontWeight: 640,
              color: CYAN,
            }}
          >
            {icon} {title}
          </span>
          {children}
        </div>
      </Plane>
    </>
  );
}

function Endpoint({
  e,
  p,
  red,
  frame,
}: {
  e: (typeof ENDPOINTS)[number];
  p: number;
  red: boolean;
  frame: number;
}) {
  const color = red ? RED : CYAN;
  const [x, y, z] = e.pos;
  return (
    <>
      <Beam
        a={[CORE[0] + 160, CORE[1] + y * 0.25, 0]}
        b={[x - 260, y, z]}
        p={Math.min(1, p)}
        color={color}
        width={red ? 4 : 2.5}
        dashed={!e.ok && !red}
        opacity={0.8}
        pulse={red ? undefined : (frame % 45) / 45}
      />
      {red ? (
        <Plane x={x - 330} y={y} z={z} w={70} h={70} s={1 + Math.sin(frame / 4) * 0.08}>
          <Ban size={70} color={RED} />
        </Plane>
      ) : null}
      <Plane
        x={x}
        y={y}
        z={z}
        ry={-16}
        w={500}
        h={110}
        s={lerp(0.88, 1, Math.min(1, p))}
        opacity={Math.min(1, p * 1.4)}
      >
        <div
          style={{
            position: "absolute",
            inset: 0,
            display: "flex",
            alignItems: "center",
            gap: 16,
            padding: "0 22px",
            borderRadius: 20,
            background: red ? "rgb(40 16 18 / 0.96)" : "rgb(12 18 22 / 0.95)",
            border: `1.5px solid ${color.replace(")", " / 0.6)")}`,
            boxShadow: `0 24px 50px -18px rgb(0 0 0 / 0.9), 0 0 ${red ? 70 : 30}px -14px ${color}`,
          }}
        >
          <Network size={30} color={color} />
          <span style={{ minWidth: 0 }}>
            <b style={{ ...mono, display: "block", fontSize: 25, fontWeight: 500 }}>{e.addr}</b>
            <span
              style={{
                fontSize: 20,
                color: red ? "var(--af-color-danger)" : "var(--af-color-text-muted)",
              }}
            >
              {red ? "Connection attempt · blocked" : `${e.label} · allowed`}
            </span>
          </span>
        </div>
      </Plane>
    </>
  );
}
