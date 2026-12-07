import {
  Archive,
  Box,
  Check,
  CircleX,
  FileCode2,
  Globe,
  Lock,
  Repeat,
  Save,
  Search,
  ShieldCheck,
  WifiOff,
} from "lucide-react";
import type { ReactNode } from "react";
import { useCurrentFrame } from "remotion";
import type { AgentState } from "@/components/agent/AgentCore";
import { RESERVE_CHARS, RESERVE_CODE } from "@/components/demos/forge-ide/script";
import { caretLine, IdeMock, type TermLine } from "../components/IdeMock";
import { Typed } from "../components/Kinetic";
import { Bokeh, Dust, Floor, Glow } from "../components/Light";
import { Bars, Panel } from "../components/Mini";
import { AgentDot, Avatar, Cursor } from "../components/People";
import { SceneShell } from "../components/SceneShell";
import { Plane, Stage, camPath, sway } from "../components/Stage";
import type { SceneProps } from "../Explainer";
import { easeInOut, lerp, prog, rise } from "../lib/motion";
import { cue } from "../timeline";

/**
 * Build and verify. The IDE (the website's Forge IDE concept) stays at the centre while nine
 * modules dock beside it, each for the moment it is named, doing its one job on the same task.
 */
const RUN1: TermLine[] = [
  { text: "  workspace ws-7f3a · isolated · egress denied", tone: "muted" },
  { text: "  ✓ reserves stock within ttl             12ms", tone: "success" },
  { text: "  ✓ rejects oversell under concurrency    48ms", tone: "success" },
  { text: "  ✓ releases stock on cancel               9ms", tone: "success" },
  { text: "  ✗ expires reservation after ttl          7ms", tone: "danger" },
  { text: '    expected "released", received "active"', tone: "muted" },
  { text: "  ✓ keeps unexpired reservations           6ms", tone: "success" },
  { text: "  Tests  1 failed | 5 passed (6)   exit 1", tone: "danger" },
];
const RUN2: TermLine[] = [
  { text: "  ✓ 6 tests in src/reservations/reserve.test.ts", tone: "success" },
  { text: "  Tests  6 passed (6)   1.42s   exit 0", tone: "success" },
];
const TESTS = [
  "reserves stock within ttl",
  "rejects oversell under concurrency",
  "releases stock on cancel",
  "expires reservation after ttl",
  "keeps unexpired reservations",
  "returns stock to the right warehouse",
];
const STEPS = [
  "Read the task and its requirement",
  "Find the reservation code",
  "Write the expiry job",
  "Run the tests and fix what fails",
  "Open a pull request for review",
];
const toneColor: Record<string, string> = {
  muted: "#8b8f9b",
  success: "#5fd49b",
  danger: "#f47b7b",
  fg: "#e9ebf0",
  accent: "#a99cff",
  warning: "#f2c063",
};

interface Dock {
  side: -1 | 1 | 0;
  name: string;
  role: string;
  from: number;
  to: number;
  tone: string;
  body: ReactNode;
}

function Row({ children, on = 1, tone }: { children: ReactNode; on?: number; tone?: string }) {
  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        gap: 14,
        padding: "13px 16px",
        borderRadius: 12,
        fontSize: 23,
        lineHeight: 1.25,
        background: "var(--af-color-surface-2)",
        border: `1px solid ${tone ?? "var(--af-color-border)"}`,
        opacity: Math.min(1, on * 1.4),
        transform: `translateX(${(1 - Math.min(1, on)) * 30}px)`,
      }}
    >
      {children}
    </div>
  );
}

const mono = { fontFamily: "var(--font-mono)" } as const;

export function Build({ duration, enter, exit }: SceneProps) {
  const frame = useCurrentFrame();
  const c = (line: number, phrase?: string) => cue("build", `build-${line}`, phrase);
  const coreAt = c(2) - 4;
  const harnessAt = c(2, "ForgeHarness") - 6;
  const runtimeAt = c(3) - 4;
  const termAt = c(3, "ForgeTerminal") - 6;
  const indexAt = c(4) - 4;
  const memoryAt = c(4, "ForgeMemory") - 6;
  const testAt = c(5) - 4;
  const browserAt = c(5, "ForgeBrowser") - 6;
  const artAt = c(5, "And ForgeArtifacts") - 2;
  const reviewAt = c(6) - 4;
  const humanAt = c(6, "an engineer") - 6;
  const clickAt = humanAt + 34;

  // The task itself, as the IDE shows it.
  const editAt = 6;
  const runAt = termAt + 14;
  const failAt = runAt + 8 + RUN1.length * 3;
  const fixAt = indexAt + 34;
  const againAt = testAt + 8;
  const passAt = againAt + 14;
  const typedChars = frame < editAt ? 0 : Math.min(RESERVE_CHARS, Math.round((frame - editAt) * 5));
  const cmd = "$ pnpm test reservations";
  const terminal: TermLine[] = [
    { text: "~/inventory-service  (feat/reservations)", tone: "muted" },
  ];
  if (frame >= runAt) {
    terminal.push({ text: cmd.slice(0, Math.min(cmd.length, (frame - runAt) * 3)), tone: "fg" });
    RUN1.forEach((l, i) => frame >= runAt + 8 + i * 3 && terminal.push(l));
  }
  if (frame >= againAt) {
    terminal.push({ text: cmd.slice(0, Math.min(cmd.length, (frame - againAt) * 3)), tone: "fg" });
    if (frame >= againAt + 8) terminal.push(RUN2[0]!);
    if (frame >= passAt) terminal.push(RUN2[1]!);
  }
  const bug =
    frame >= fixAt + 22 ? "fixed" : frame >= fixAt ? "diff" : frame >= failAt ? "problem" : "none";
  const agent: AgentState =
    frame >= humanAt
      ? "awaiting"
      : frame >= reviewAt
        ? "reviewing"
        : frame >= againAt
          ? "testing"
          : frame >= fixAt
            ? "coding"
            : frame >= runAt
              ? "testing"
              : frame >= editAt
                ? "coding"
                : "reading";
  const planAt =
    frame >= humanAt
      ? 5
      : frame >= reviewAt
        ? 4
        : frame >= runAt
          ? 3
          : frame >= editAt + 40
            ? 2
            : frame >= editAt
              ? 1
              : 0;
  const VISIBLE = 16;
  const endScroll = Math.max(0, RESERVE_CODE.length - VISIBLE + 2);
  const scroll =
    typedChars < RESERVE_CHARS
      ? Math.max(0, caretLine(typedChars) - VISIBLE + 3)
      : lerp(endScroll, 0, prog(frame, reviewAt + 2, 18, easeInOut));
  const step =
    frame >= passAt
      ? 5
      : frame >= runAt
        ? 4
        : frame >= editAt + 60
          ? 3
          : frame >= editAt + 20
            ? 2
            : 1;
  const cycle = Math.max(0, frame - harnessAt);
  const phase = Math.floor(cycle / 11) % 4;
  const approved = prog(frame, clickAt + 4, 10);

  const docks: Dock[] = [
    {
      side: -1,
      name: "ForgeCore",
      role: "Plans the task",
      from: coreAt,
      to: runtimeAt,
      tone: "#8f80ff",
      body: (
        <div style={{ display: "grid", gap: 11 }}>
          <p style={{ ...mono, fontSize: 18, color: "var(--af-color-text-subtle)" }}>
            STK-32 · Expire reservations after the TTL
          </p>
          {STEPS.map((s, i) => {
            const done = i + 1 < step;
            const now = i + 1 === step;
            return (
              <Row
                key={s}
                on={rise(frame, coreAt + 8 + i * 5, 170, 20)}
                tone={now ? "var(--af-color-accent-line)" : undefined}
              >
                <span
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    width: 30,
                    height: 30,
                    flex: "none",
                    borderRadius: 30,
                    fontSize: 16,
                    ...mono,
                    background: done
                      ? "var(--af-color-success-soft)"
                      : now
                        ? "var(--af-color-accent-soft)"
                        : "var(--af-color-surface-3)",
                    color: done ? "var(--af-color-success)" : "var(--af-color-text-muted)",
                  }}
                >
                  {done ? <Check size={18} /> : i + 1}
                </span>
                <span
                  style={{ color: done ? "var(--af-color-text-muted)" : "var(--af-color-text)" }}
                >
                  {s}
                </span>
              </Row>
            );
          })}
        </div>
      ),
    },
    {
      side: 1,
      name: "ForgeHarness",
      role: "Carries out each step",
      from: harnessAt,
      to: termAt,
      tone: "#7fb0ff",
      body: (
        <div>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 14 }}>
            {["Agent asks", "Policy checks", "Step runs", "Result recorded"].map((n, i) => (
              <div
                key={n}
                style={{
                  padding: "20px 16px",
                  borderRadius: 14,
                  fontSize: 24,
                  fontWeight: 560,
                  textAlign: "center",
                  background:
                    phase === i
                      ? "color-mix(in srgb, #7fb0ff 20%, #15161c)"
                      : "var(--af-color-surface-2)",
                  border: `1.5px solid ${phase === i ? "#7fb0ff" : "var(--af-color-border)"}`,
                  boxShadow: phase === i ? "0 0 40px -8px rgb(127 176 255 / 0.9)" : undefined,
                  color: phase === i ? "var(--af-color-text)" : "var(--af-color-text-muted)",
                }}
              >
                <span
                  style={{
                    display: "block",
                    ...mono,
                    fontSize: 15,
                    color: "var(--af-color-text-subtle)",
                  }}
                >
                  0{i + 1}
                </span>
                {n}
              </div>
            ))}
          </div>
          <p
            style={{
              marginTop: 20,
              display: "flex",
              alignItems: "center",
              gap: 12,
              fontSize: 23,
              color: "var(--af-color-text-muted)",
            }}
          >
            <Repeat size={24} color="#7fb0ff" /> Step {Math.min(5, 1 + Math.floor(cycle / 44))} of 5
            <span
              style={{
                marginLeft: "auto",
                display: "inline-flex",
                alignItems: "center",
                gap: 8,
                color: "var(--af-color-success)",
              }}
            >
              <ShieldCheck size={24} /> authorized
            </span>
          </p>
        </div>
      ),
    },
    {
      side: -1,
      name: "ForgeRuntime",
      role: "Isolates the work",
      from: runtimeAt,
      to: indexAt,
      tone: "#6fa8ff",
      body: (
        <div style={{ position: "relative", height: "100%" }}>
          <div
            style={{
              position: "absolute",
              inset: 0,
              borderRadius: 20,
              border: "2px dashed rgb(111 168 255 / 0.7)",
              padding: 20,
              background: "rgb(111 168 255 / 0.05)",
            }}
          >
            <p
              style={{
                display: "flex",
                alignItems: "center",
                gap: 10,
                fontSize: 23,
                fontWeight: 580,
              }}
            >
              <Box size={26} color="#6fa8ff" /> Workspace ws-7f3a
            </p>
            <div style={{ marginTop: 16, display: "grid", gap: 10 }}>
              {(
                [
                  [<FileCode2 key="a" size={22} />, "acme/inventory-service · feat/reservations"],
                  [<Lock key="b" size={22} />, "No host access · non-root"],
                  [<WifiOff key="c" size={22} />, "Network: approved destinations only"],
                ] as Array<[ReactNode, string]>
              ).map(([icon, text], i) => (
                <Row key={text} on={rise(frame, runtimeAt + 10 + i * 6, 170, 20)}>
                  <span style={{ color: "#6fa8ff", display: "flex" }}>{icon}</span> {text}
                </Row>
              ))}
            </div>
            <p
              style={{
                position: "absolute",
                left: 20,
                bottom: 16,
                ...mono,
                fontSize: 17,
                color: "var(--af-color-text-subtle)",
              }}
            >
              2 CPU · 2 GB · 30 min limit · removed after the run
            </p>
          </div>
        </div>
      ),
    },
    {
      side: 1,
      name: "ForgeTerminal",
      role: "Runs real commands",
      from: termAt,
      to: memoryAt,
      tone: "#5fd49b",
      body: (
        <div
          style={{
            ...mono,
            fontSize: 19.5,
            lineHeight: 1.62,
            whiteSpace: "pre",
            overflow: "hidden",
            height: "100%",
          }}
        >
          {terminal.slice(-10).map((l, i) => (
            <div key={i} style={{ color: toneColor[l.tone ?? "fg"] }}>
              {l.text}
            </div>
          ))}
        </div>
      ),
    },
    {
      side: -1,
      name: "ForgeIndex",
      role: "Finds the right code",
      from: indexAt,
      to: testAt,
      tone: "#f2c063",
      body: (
        <div style={{ display: "grid", gap: 11 }}>
          <Row tone="rgb(242 192 99 / 0.5)">
            <Search size={22} color="#f2c063" />
            <span style={mono}>
              <Typed text="expire reservation ttl" at={indexAt + 8} cps={40} />
            </span>
          </Row>
          {(
            [
              ["src/reservations/expire.ts", "14", "expireReservations()"],
              ["src/reservations/reserve.ts", "31", "DEFAULT_TTL_SECONDS"],
              ["src/reservations/reserve.test.ts", "48", "expires reservation after ttl"],
            ] as const
          ).map(([file, line, sym], i) => (
            <Row
              key={file}
              on={rise(frame, indexAt + 30 + i * 6, 170, 20)}
              tone={i === 0 ? "rgb(242 192 99 / 0.6)" : undefined}
            >
              <span>
                <span style={{ ...mono, fontSize: 18, color: "var(--af-color-text-subtle)" }}>
                  {file}:{line}
                </span>
                <span style={{ display: "block", ...mono, fontSize: 21 }}>{sym}</span>
              </span>
            </Row>
          ))}
          <p style={{ ...mono, fontSize: 16, color: "var(--af-color-text-subtle)" }}>
            3 matches · revision 3f9c2e1 · secrets excluded
          </p>
        </div>
      ),
    },
    {
      side: 1,
      name: "ForgeMemory",
      role: "Keeps the context",
      from: memoryAt,
      to: browserAt,
      tone: "#c9a2ff",
      body: (
        <div style={{ display: "grid", gap: 11 }}>
          {(
            [
              ["REQ-INV-002", "Reservations last 15 minutes"],
              ["ADR-0004", "Lock the stock row before reserving"],
              ["Review note", "Marco prefers a configurable TTL"],
            ] as const
          ).map(([k, v], i) => (
            <Row key={k} on={rise(frame, memoryAt + 8 + i * 7, 170, 20)}>
              <span>
                <span style={{ ...mono, fontSize: 17, color: "#c9a2ff" }}>{k}</span>
                <span style={{ display: "block" }}>{v}</span>
              </span>
            </Row>
          ))}
          <p
            style={{
              display: "flex",
              alignItems: "center",
              gap: 10,
              fontSize: 21,
              color: "var(--af-color-success)",
              opacity: prog(frame, memoryAt + 36, 12),
            }}
          >
            <Save size={22} /> Checkpoint saved at step 4. The run can resume from here.
          </p>
        </div>
      ),
    },
    {
      side: -1,
      name: "ForgeTest",
      role: "Runs the real tests",
      from: testAt,
      to: reviewAt,
      tone: "#5fd49b",
      body: (
        <div>
          <p
            style={{
              display: "flex",
              alignItems: "baseline",
              gap: 14,
              fontSize: 64,
              fontWeight: 640,
              letterSpacing: "-0.04em",
              color: frame >= passAt ? "var(--af-color-success)" : "var(--af-color-danger)",
            }}
          >
            {frame >= passAt ? 6 : 5} / 6
            <span
              style={{
                fontSize: 23,
                fontWeight: 450,
                letterSpacing: 0,
                color: "var(--af-color-text-muted)",
              }}
            >
              {frame >= passAt ? "passed · exit 0" : "passed · 1 failed · exit 1"}
            </span>
          </p>
          <div style={{ marginTop: 12, display: "grid", gap: 7 }}>
            {TESTS.map((t, i) => {
              const bad = i === 3 && frame < passAt;
              return (
                <p
                  key={t}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 10,
                    fontSize: 20,
                    ...mono,
                    color: bad ? "var(--af-color-danger)" : "var(--af-color-text-muted)",
                  }}
                >
                  {bad ? (
                    <CircleX size={20} />
                  ) : (
                    <Check size={20} color="var(--af-color-success)" />
                  )}{" "}
                  {t}
                </p>
              );
            })}
          </div>
        </div>
      ),
    },
    {
      side: 1,
      name: "ForgeBrowser",
      role: "Checks the running app",
      from: browserAt,
      to: humanAt,
      tone: "#4fc3e0",
      body: (
        <div style={{ position: "relative", height: "100%" }}>
          <div
            style={{
              borderRadius: 14,
              border: "1px solid var(--af-color-border-strong)",
              overflow: "hidden",
              background: "#0e0f14",
            }}
          >
            <p
              style={{
                display: "flex",
                alignItems: "center",
                gap: 10,
                padding: "9px 14px",
                ...mono,
                fontSize: 16,
                color: "var(--af-color-text-subtle)",
                borderBottom: "1px solid var(--af-color-border)",
              }}
            >
              <Globe size={17} /> preview.internal/stock · isolated session
            </p>
            <div style={{ position: "relative", padding: 16, height: 196 }}>
              <p style={{ fontSize: 21, fontWeight: 600 }}>Stockroom · Accra warehouse</p>
              <div style={{ marginTop: 12 }}>
                <Bars seed="browser" rows={4} h={12} gap={13} />
              </div>
              <span
                style={{
                  position: "absolute",
                  right: 18,
                  top: 62,
                  padding: "9px 18px",
                  borderRadius: 10,
                  fontSize: 19,
                  fontWeight: 600,
                  background:
                    frame >= browserAt + 40
                      ? "var(--af-color-success-soft)"
                      : "var(--af-color-accent)",
                  color: frame >= browserAt + 40 ? "var(--af-color-success)" : "#0b0c10",
                }}
              >
                {frame >= browserAt + 40 ? "Reserved · 15:00" : "Reserve 2"}
              </span>
              <Cursor
                x={lerp(120, 372, prog(frame, browserAt + 14, 22, easeInOut))}
                y={lerp(170, 84, prog(frame, browserAt + 14, 22, easeInOut))}
                person="marco"
                label={false}
                size={30}
                press={prog(frame, browserAt + 36, 4) * (1 - prog(frame, browserAt + 40, 5))}
              />
            </div>
          </div>
          <div style={{ marginTop: 14, display: "grid", gap: 8 }}>
            {["Checkout flow passed", "Screenshot captured"].map((t, i) => (
              <p
                key={t}
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 10,
                  fontSize: 22,
                  color: "var(--af-color-text)",
                  opacity: prog(frame, browserAt + 46 + i * 10, 10),
                }}
              >
                <Check size={22} color="var(--af-color-success)" /> {t}
              </p>
            ))}
          </div>
        </div>
      ),
    },
    {
      side: 0,
      name: "ForgeArtifacts",
      role: "Keeps every result",
      from: artAt,
      to: reviewAt + 10,
      tone: "#f0a35e",
      body: (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 14 }}>
          {(
            [
              ["test-report.json", "sha256:41c8…9be2", "6 of 6 passed"],
              ["checkout.png", "sha256:d07a…13f5", "Browser screenshot"],
              ["change.diff", "sha256:8e2b…c4a0", "+42 −6 in 3 files"],
            ] as const
          ).map(([name, hash, what], i) => (
            <Row
              key={name}
              on={rise(frame, artAt + 8 + i * 7, 170, 20)}
              tone="rgb(240 163 94 / 0.45)"
            >
              <Archive size={26} color="#f0a35e" />
              <span>
                <span style={{ display: "block", fontWeight: 580 }}>{name}</span>
                <span
                  style={{
                    display: "block",
                    ...mono,
                    fontSize: 16,
                    color: "var(--af-color-text-subtle)",
                  }}
                >
                  {hash}
                </span>
                <span
                  style={{ display: "block", fontSize: 18, color: "var(--af-color-text-muted)" }}
                >
                  {what}
                </span>
              </span>
            </Row>
          ))}
        </div>
      ),
    },
    {
      side: -1,
      name: "Reviewer agent",
      role: "Checks the change",
      from: reviewAt,
      to: duration + 40,
      tone: "#8f80ff",
      body: (
        <div style={{ display: "grid", gap: 12 }}>
          <p style={{ display: "flex", alignItems: "center", gap: 12, fontSize: 23 }}>
            <AgentDot size={40} /> Reviewed 3 files, +42 −6
          </p>
          {["Tests cover the expiry path", "No secrets or unsafe queries found"].map((t, i) => (
            <Row key={t} on={rise(frame, reviewAt + 14 + i * 7, 170, 20)}>
              <Check size={22} color="var(--af-color-success)" /> {t}
            </Row>
          ))}
          <Row on={rise(frame, reviewAt + 30, 170, 20)} tone="rgb(242 192 99 / 0.5)">
            <span>
              <span style={{ ...mono, fontSize: 16, color: "var(--af-color-warning)" }}>
                Suggestion
              </span>
              <span style={{ display: "block" }}>Make the TTL configurable</span>
            </span>
          </Row>
          <p style={{ fontSize: 18, color: "var(--af-color-text-subtle)" }}>
            A review is advice. It cannot approve its own work.
          </p>
        </div>
      ),
    },
    {
      side: 1,
      name: "Final call",
      role: "A person decides",
      from: humanAt,
      to: duration + 40,
      tone: "#5fd49b",
      body: (
        <div style={{ position: "relative", height: "100%" }}>
          <p style={{ display: "flex", alignItems: "center", gap: 14, fontSize: 24 }}>
            <Avatar person="marco" size={52} ring />
            <span>
              <b style={{ fontWeight: 620 }}>Marco Ruiz</b>
              <span style={{ display: "block", fontSize: 19, color: "var(--af-color-text-muted)" }}>
                Software engineer · required reviewer
              </span>
            </span>
          </p>
          <div style={{ marginTop: 16, display: "grid", gap: 9 }}>
            <Row>
              <span style={mono}>PR #214</span> Tests 6 of 6 · 1 suggestion
            </Row>
          </div>
          <div
            style={{
              marginTop: 18,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              gap: 12,
              height: 74,
              borderRadius: 16,
              fontSize: 27,
              fontWeight: 640,
              background:
                approved > 0.5 ? "var(--af-color-success-soft)" : "var(--af-color-accent)",
              color: approved > 0.5 ? "var(--af-color-success)" : "#0b0c10",
              border: `2px solid ${approved > 0.5 ? "var(--af-color-success)" : "transparent"}`,
              boxShadow:
                approved > 0.5
                  ? "0 0 60px -10px rgb(95 212 155 / 0.9)"
                  : "0 0 40px -10px rgb(143 128 255 / 0.9)",
              transform: `scale(${1 - prog(frame, clickAt, 3) * (1 - prog(frame, clickAt + 3, 6)) * 0.05})`,
            }}
          >
            {approved > 0.5 ? (
              <>
                <Check size={30} /> Approved by Marco Ruiz
              </>
            ) : (
              "Approve change"
            )}
          </div>
          <Cursor
            x={lerp(470, 300, prog(frame, humanAt + 8, 24, easeInOut))}
            y={lerp(40, 250, prog(frame, humanAt + 8, 24, easeInOut))}
            person="marco"
            size={36}
            press={prog(frame, clickAt - 2, 3) * (1 - prog(frame, clickAt + 2, 5))}
            opacity={prog(frame, humanAt + 4, 8)}
          />
        </div>
      ),
    },
  ];

  const L = { x: -800, y: -20, z: 120, ry: -9 };
  const Rt = { x: 800, y: -20, z: 120, ry: 9 };
  const cam = camPath(frame, [
    { f: 0, x: 0, y: 0, z: -330, rx: 5, ry: 0 },
    { f: coreAt - 10, x: 0, y: 0, z: -180, rx: 4, ry: 0 },
    { f: coreAt + 14, ...L },
    { f: harnessAt - 10, ...L },
    { f: harnessAt + 16, ...Rt },
    { f: runtimeAt - 34, ...Rt },
    { f: runtimeAt - 12, x: 0, y: 30, z: 60, ry: 0 },
    { f: runtimeAt + 14, ...L },
    { f: termAt - 10, ...L },
    { f: termAt + 16, ...Rt },
    { f: indexAt - 12, x: 620, y: 20, z: 60, ry: 8 },
    { f: indexAt + 14, ...L },
    { f: memoryAt - 10, ...L },
    { f: memoryAt + 16, ...Rt },
    { f: testAt - 10, ...Rt },
    { f: testAt + 14, ...L },
    { f: browserAt - 10, ...L },
    { f: browserAt + 16, ...Rt },
    { f: artAt - 10, ...Rt },
    { f: artAt + 18, x: 0, y: 300, z: -80, rx: 6, ry: 0 },
    { f: reviewAt - 12, x: 0, y: 300, z: -60, rx: 6, ry: 0 },
    { f: reviewAt + 14, ...L, rx: 4 },
    { f: humanAt - 10, ...L },
    { f: humanAt + 16, ...Rt },
    { f: clickAt + 16, x: 740, y: -20, z: 160, ry: 9 },
    { f: duration + 18, x: 200, y: 0, z: -700, rx: 6, ry: -4 },
  ]);
  const drift = sway(frame, 0.7, 9);

  return (
    <SceneShell duration={duration} enter={enter} exit={exit}>
      <Stage cam={{ ...cam, x: cam.x + drift.x, y: cam.y + drift.y, ry: cam.ry + drift.ry }}>
        <Bokeh
          frame={frame}
          seed="build"
          z={-3400}
          y={-200}
          w={9000}
          h={3200}
          count={30}
          opacity={0.7}
        />
        <Glow z={-900} w={4200} h={2400} color="rgb(127 156 255 / 0.22)" />
        <Floor y={640} z={-300} w={7000} d={4400} color="rgb(127 156 255 / 0.15)" />

        {/* The IDE, the centre of the work. */}
        <Plane w={1600} h={900} s={0.9} z={-80}>
          <IdeMock
            width={1600}
            height={900}
            state={{
              typed: typedChars >= RESERVE_CHARS ? Infinity : typedChars,
              bug,
              terminal,
              planAt,
              agent,
              review:
                frame >= reviewAt + 20
                  ? "reviewer: consider making the TTL configurable"
                  : undefined,
              scroll,
            }}
          />
        </Plane>

        {/* Modules dock beside it while they are named. */}
        {docks.map((d) => {
          const pin = rise(frame, d.from, 150, 19);
          const pout = prog(frame, d.to - 2, 14, easeInOut);
          if (frame < d.from || pout >= 1) return null;
          const o = Math.min(1, pin * 1.5) * (1 - pout);
          const lit = 0.55 + 0.25 * Math.sin((frame - d.from) / 9);
          if (d.side === 0)
            return (
              <Plane
                key={d.name}
                y={610 + (1 - pin) * 120}
                z={240 - pout * 300}
                w={1360}
                h={250}
                opacity={o}
              >
                <Panel
                  title={<Head name={d.name} role={d.role} tone={d.tone} />}
                  tone={d.tone}
                  lit={lit}
                  pad={20}
                  titleSize={26}
                >
                  {d.body}
                </Panel>
              </Plane>
            );
          return (
            <Plane
              key={d.name}
              x={d.side * 1200}
              y={-30}
              z={lerp(520, 160, Math.min(1, pin)) - pout * 420}
              ry={-d.side * 24}
              w={690}
              h={620}
              opacity={o}
            >
              <Panel
                title={<Head name={d.name} role={d.role} tone={d.tone} />}
                tone={d.tone}
                lit={lit}
                pad={22}
                titleSize={26}
              >
                {d.body}
              </Panel>
            </Plane>
          );
        })}

        <Dust
          frame={frame}
          seed="build"
          count={36}
          spread={[4200, 1800, 2200]}
          zOffset={300}
          opacity={0.8}
        />
      </Stage>
    </SceneShell>
  );
}

function Head({ name, role, tone }: { name: string; role: string; tone: string }) {
  return (
    <span style={{ display: "flex", alignItems: "baseline", gap: 14 }}>
      <b style={{ fontSize: 31, fontWeight: 640, letterSpacing: "-0.02em", color: tone }}>{name}</b>
      <span style={{ fontSize: 20, fontWeight: 450, color: "var(--af-color-text-muted)" }}>
        {role}
      </span>
    </span>
  );
}
