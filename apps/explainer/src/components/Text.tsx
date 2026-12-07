import type { CSSProperties, ReactNode } from "react";
import { useCurrentFrame } from "remotion";
import { enter, rise } from "../lib/motion";

const gradientText: CSSProperties = {
  background:
    "linear-gradient(180deg, var(--af-color-text) 35%, color-mix(in srgb, var(--af-color-text-muted) 85%, transparent) 100%)",
  WebkitBackgroundClip: "text",
  backgroundClip: "text",
  color: "transparent",
};

interface WordsProps {
  text: string;
  /** Local frame at which the first word starts to appear. */
  at: number;
  /** Frames between words. */
  stagger?: number;
  className?: string;
  style?: CSSProperties;
  gradient?: boolean;
  /** Words (exact match) rendered in the accent color. */
  accent?: string[];
}

/** Headline that reveals word by word: rise, fade and un-blur, as on the website's hero. */
export function Words({
  text,
  at,
  stagger = 2.4,
  className,
  style,
  gradient,
  accent = [],
}: WordsProps) {
  const frame = useCurrentFrame();
  const words = text.split(" ");
  return (
    <span className={className} style={style}>
      {words.map((word, i) => {
        const p = rise(frame, at + i * stagger, 150, 22);
        const isAccent = accent.includes(word.replace(/[.,:;!?]$/, ""));
        return (
          <span
            key={`${word}-${i}`}
            style={{
              display: "inline-block",
              whiteSpace: "pre",
              ...enter(p, 26, 9),
              ...(isAccent
                ? { color: "var(--af-color-accent-strong)" }
                : gradient
                  ? gradientText
                  : null),
            }}
          >
            {word}
            {i < words.length - 1 ? " " : ""}
          </span>
        );
      })}
    </span>
  );
}

/** Block that rises into place at `at`. */
export function Rise({
  at,
  children,
  className,
  style,
  distance = 26,
  blur = 8,
}: {
  at: number;
  children: ReactNode;
  className?: string;
  style?: CSSProperties;
  distance?: number;
  blur?: number;
}) {
  const frame = useCurrentFrame();
  const p = rise(frame, at, 140, 22);
  return (
    <div className={className} style={{ ...style, ...enter(p, distance, blur) }}>
      {children}
    </div>
  );
}

export function Eyebrow({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <p
      className={className}
      style={{
        fontFamily: "var(--font-mono)",
        fontSize: 20,
        letterSpacing: "0.08em",
        textTransform: "uppercase",
        color: "var(--af-color-text-muted)",
      }}
    >
      {children}
    </p>
  );
}
