import type { CSSProperties } from "react";

const GLYPH = "M13.4 4h5.2l9.4 24h-5.4L16 10.6 9.4 28H4z";

interface MarkProps {
  size: number;
  /** 0..1: the outline draws itself. */
  draw?: number;
  /** 0..1: the glyph fills in. */
  fill?: number;
  /** 0..1: the accent node drops into place (may overshoot past 1). */
  node?: number;
  /** Extra glow on the node, 0..1. */
  glow?: number;
  style?: CSSProperties;
}

/** The AgentForge mark: an "A" glyph with the accent node, the same geometry as the website's. */
export function Mark({ size, draw = 1, fill = 1, node = 1, glow = 0, style }: MarkProps) {
  return (
    <svg viewBox="0 0 32 32" width={size} height={size} style={{ overflow: "visible", ...style }}>
      <path
        d={GLYPH}
        fill="var(--af-color-text)"
        fillOpacity={fill}
        stroke="var(--af-color-text)"
        strokeWidth={0.35}
        strokeLinejoin="round"
        pathLength={1}
        strokeDasharray={1}
        strokeDashoffset={1 - draw}
      />
      <rect
        x={13.75}
        y={18.25 - (1 - node) * 20}
        width={4.5}
        height={4.5}
        rx={1.1}
        fill="var(--af-color-accent)"
        opacity={node <= 0.001 ? 0 : 1}
        style={{ filter: `drop-shadow(0 0 ${0.8 + glow * 2.4}px rgb(143 128 255 / 0.95))` }}
      />
    </svg>
  );
}
