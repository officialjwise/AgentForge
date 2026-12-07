import { Check, Link2, Radar } from "lucide-react";
import { AbsoluteFill } from "remotion";
import { Mark } from "@/components/brand/Logo";
import { Backdrop } from "./components/Backdrop";
import { IdeMock, type TermLine } from "./components/IdeMock";
import { Pill, PreviewTag } from "./components/Pill";
import { DURATION, FPS } from "./timeline";

const TERMINAL: TermLine[] = [
  { text: "~/inventory-service  (feat/reservations)", tone: "muted" },
  { text: "$ pnpm test reservations", tone: "fg" },
  { text: "  ✓ 6 tests in src/reservations/reserve.test.ts", tone: "success" },
  { text: "  Tests  6 passed (6)   1.42s   exit 0", tone: "success" },
];

const gradient = {
  background:
    "linear-gradient(180deg, var(--af-color-text) 35%, color-mix(in srgb, var(--af-color-text-muted) 85%, transparent) 100%)",
  WebkitBackgroundClip: "text",
  backgroundClip: "text",
  color: "transparent",
} as const;

function runtime() {
  const s = Math.round(DURATION / FPS);
  return `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, "0")} s`;
}

/** Poster frame for the website player: the film's promise and its product, at a glance. */
export function Poster() {
  return (
    <AbsoluteFill className="af-film" data-theme="dark" style={{ color: "var(--af-color-text)" }}>
      <Backdrop />
      <div style={{ position: "absolute", left: 980, top: 150, perspective: 2200 }}>
        <div style={{ transform: "rotateY(-16deg) rotateX(4deg)", transformOrigin: "0% 50%" }}>
          <IdeMock
            width={1260}
            height={760}
            label="Concept preview"
            state={{
              typed: Infinity,
              bug: "fixed",
              terminal: TERMINAL,
              planAt: 5,
              agent: "done",
              scroll: 0,
            }}
          />
        </div>
      </div>
      <div style={{ position: "absolute", left: 1000, top: 972, display: "flex", gap: 12 }}>
        <Pill tone="success" size={19} icon={<Check size={19} />}>
          Approved by Marco Ruiz · person
        </Pill>
        <Pill tone="sensor" size={19} icon={<Radar size={19} />}>
          observed, inferred, unknown kept apart
        </Pill>
        <Pill tone="ember" size={19} icon={<Link2 size={19} />}>
          CASE-0207 · evidence preserved
        </Pill>
      </div>

      <div style={{ position: "absolute", left: 120, top: 250, width: 820 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
          <Mark className="size-[56px]" />
          <span style={{ fontSize: 42, fontWeight: 600, letterSpacing: "-0.03em" }}>
            AgentForge
          </span>
        </div>
        <p
          style={{
            marginTop: 48,
            fontFamily: "var(--font-mono)",
            fontSize: 20,
            letterSpacing: "0.12em",
            textTransform: "uppercase",
            color: "var(--af-color-accent-strong)",
          }}
        >
          Product film · {runtime()}
        </p>
        <h1
          style={{
            marginTop: 18,
            fontSize: 84,
            fontWeight: 600,
            letterSpacing: "-0.045em",
            lineHeight: 1.04,
            ...gradient,
          }}
        >
          Build intelligently. Deliver securely. Investigate confidently.
        </h1>
        <p
          style={{
            marginTop: 26,
            fontSize: 34,
            letterSpacing: "-0.02em",
            color: "var(--af-color-text-muted)",
          }}
        >
          Developed by <span style={{ color: "var(--af-color-text)" }}>J-Wise Tech Solutions</span>
        </p>
        <div style={{ marginTop: 44, display: "flex", alignItems: "center", gap: 14 }}>
          <PreviewTag size={17}>Concept preview</PreviewTag>
          <span
            style={{
              fontFamily: "var(--font-mono)",
              fontSize: 17,
              letterSpacing: "0.06em",
              textTransform: "uppercase",
              color: "var(--af-color-text-subtle)",
            }}
          >
            Platform in development
          </span>
        </div>
      </div>
    </AbsoluteFill>
  );
}
