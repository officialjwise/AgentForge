import type { CSSProperties, ReactNode } from "react";
import { useCurrentFrame } from "remotion";
import { easeInOut, easeOut, prog, rise } from "../lib/motion";

const gradientText: CSSProperties = {
  background:
    "linear-gradient(180deg, var(--af-color-text) 30%, color-mix(in srgb, var(--af-color-text-muted) 80%, transparent) 100%)",
  WebkitBackgroundClip: "text",
  backgroundClip: "text",
  color: "transparent",
};

interface MaskWordsProps {
  text: string;
  /** Local frame at which the first word starts. */
  at: number;
  /** Frames between words. */
  stagger?: number;
  /** Local frame at which the line leaves (words slide up and out). */
  out?: number;
  style?: CSSProperties;
  gradient?: boolean;
  /** Words (matched without trailing punctuation) set in the accent colour. */
  accent?: string[];
  accentColor?: string;
}

/**
 * Kinetic headline: each word rises out of its own mask, the way title cards are set in a
 * product film. Leaves the same way when `out` is given.
 */
export function MaskWords({
  text,
  at,
  stagger = 2.2,
  out,
  style,
  gradient,
  accent = [],
  accentColor = "var(--af-color-accent-strong)",
}: MaskWordsProps) {
  const frame = useCurrentFrame();
  const words = text.split(" ");
  return (
    <span style={{ display: "inline-block", ...style }}>
      {words.map((word, i) => {
        const raw = rise(frame, at + i * stagger, 170, 24);
        // Snap to rest: a near-identity transform on gradient-clipped text can fail to paint.
        const pin = Math.abs(1 - raw) < 0.004 ? 1 : raw;
        const pout = out === undefined ? 0 : prog(frame, out + i * 0.8, 12, easeInOut);
        const isAccent = accent.includes(word.replace(/[.,:;!?]+$/, ""));
        const y = (1 - pin) * 108 - pout * 108;
        const still = pin === 1 && pout === 0;
        return (
          <span
            key={`${word}-${i}`}
            style={{
              display: "inline-block",
              overflow: "hidden",
              verticalAlign: "top",
              padding: "0.14em 0 0.2em",
              margin: "-0.14em 0 -0.2em",
              whiteSpace: "pre",
            }}
          >
            <span
              style={{
                display: "inline-block",
                transform: still
                  ? undefined
                  : `translateY(${y.toFixed(3)}%) rotate(${((1 - pin) * 5).toFixed(3)}deg)`,
                transformOrigin: "0% 100%",
                opacity: still ? undefined : Math.min(1, pin * 1.6) * (1 - pout),
              }}
            >
              <span style={isAccent ? { color: accentColor } : gradient ? gradientText : undefined}>
                {word}
                {i < words.length - 1 ? " " : ""}
              </span>
            </span>
          </span>
        );
      })}
    </span>
  );
}

/** Scales and fades a block in with a slight overshoot, and optionally out again. */
export function Pop({
  at,
  out,
  children,
  style,
  from = 0.86,
}: {
  at: number;
  out?: number;
  children: ReactNode;
  style?: CSSProperties;
  from?: number;
}) {
  const frame = useCurrentFrame();
  const p = rise(frame, at, 190, 17);
  const q = out === undefined ? 0 : prog(frame, out, 10, easeInOut);
  if (frame < at || q >= 1) return null;
  return (
    <div
      style={{
        ...style,
        opacity: Math.min(1, p * 1.5) * (1 - q),
        transform: `${style?.transform ?? ""} scale(${from + (1 - from) * p - q * 0.05})`,
      }}
    >
      {children}
    </div>
  );
}

/** Text typed at `cps` characters per second from `at`, with a block caret while typing. */
export function Typed({
  text,
  at,
  cps = 34,
  caret = true,
  style,
}: {
  text: string;
  at: number;
  cps?: number;
  caret?: boolean;
  style?: CSSProperties;
}) {
  const frame = useCurrentFrame();
  const n = Math.max(0, Math.min(text.length, Math.floor(((frame - at) * cps) / 30)));
  const typing = frame >= at && n < text.length;
  const blink = Math.floor(frame / 8) % 2 === 0;
  return (
    <span style={style}>
      {text.slice(0, n)}
      {caret && (typing || (frame >= at && blink)) ? (
        <span
          style={{
            display: "inline-block",
            width: "0.5em",
            height: "1.05em",
            marginLeft: 2,
            verticalAlign: "-0.16em",
            background: "var(--af-color-accent-strong)",
            opacity: typing ? 1 : 0.7,
          }}
        />
      ) : null}
    </span>
  );
}

/** A number that counts from `from` to `to` over `duration` frames. */
export function Count({
  from = 0,
  to,
  at,
  duration = 30,
  suffix = "",
}: {
  from?: number;
  to: number;
  at: number;
  duration?: number;
  suffix?: string;
}) {
  const frame = useCurrentFrame();
  const v = from + (to - from) * prog(frame, at, duration, easeOut);
  return (
    <>
      {Math.round(v)}
      {suffix}
    </>
  );
}
