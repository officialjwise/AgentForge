import type { CSSProperties, ReactNode } from "react";
import { random } from "remotion";

/**
 * Small interface pieces for windows seen at a distance or out of focus: enough structure to
 * read as real work, cheap enough to draw many of.
 */

interface PanelProps {
  title?: ReactNode;
  icon?: ReactNode;
  right?: ReactNode;
  children?: ReactNode;
  style?: CSSProperties;
  /** Accent colour of the frame when the panel is the subject. */
  tone?: string;
  /** 0..1 highlight strength. */
  lit?: number;
  pad?: number;
  titleSize?: number;
}

/** A floating product panel: graphite, hairline border, deep shadow, optional lit edge. */
export function Panel({
  title,
  icon,
  right,
  children,
  style,
  tone = "rgb(143 128 255)",
  lit = 0,
  pad = 22,
  titleSize = 20,
}: PanelProps) {
  return (
    <div
      style={{
        position: "absolute",
        inset: 0,
        display: "flex",
        flexDirection: "column",
        borderRadius: 18,
        background: "linear-gradient(180deg, rgb(21 22 28 / 0.97), rgb(13 14 18 / 0.97))",
        border: `1px solid color-mix(in srgb, ${tone} ${Math.round(lit * 62)}%, var(--af-color-border-strong))`,
        boxShadow: `0 40px 90px -30px rgb(0 0 0 / 0.85), 0 0 ${60 * lit}px -8px color-mix(in srgb, ${tone} ${Math.round(lit * 70)}%, transparent), inset 0 1px 0 rgb(255 255 255 / 0.05)`,
        overflow: "hidden",
        ...style,
      }}
    >
      {title !== undefined ? (
        <div
          style={{
            flex: "none",
            display: "flex",
            alignItems: "center",
            gap: 12,
            padding: `${pad * 0.62}px ${pad}px`,
            borderBottom: "1px solid var(--af-color-border)",
            fontSize: titleSize,
            fontWeight: 560,
            letterSpacing: "-0.01em",
            color: "var(--af-color-text)",
          }}
        >
          {icon}
          <span style={{ flex: 1, minWidth: 0, whiteSpace: "nowrap" }}>{title}</span>
          {right}
        </div>
      ) : null}
      <div style={{ flex: 1, minHeight: 0, position: "relative", padding: pad }}>{children}</div>
    </div>
  );
}

/** Placeholder text rows. Widths are deterministic per seed. */
export function Bars({
  seed,
  rows = 4,
  h = 10,
  gap = 12,
  color = "var(--af-color-surface-3)",
  min = 0.35,
}: {
  seed: string;
  rows?: number;
  h?: number;
  gap?: number;
  color?: string;
  min?: number;
}) {
  return (
    <div style={{ display: "grid", gap }}>
      {Array.from({ length: rows }, (_, i) => (
        <span
          key={i}
          style={{
            height: h,
            width: `${Math.round((min + random(`${seed}-${i}`) * (1 - min)) * 100)}%`,
            borderRadius: h,
            background: color,
          }}
        />
      ))}
    </div>
  );
}

const CODE_TONES = ["#8f80ff", "#7fb0ff", "#5fd49b", "#f0a35e", "#a6a8b3", "#a6a8b3"];

/** Syntax-coloured code as bars: reads as an editor from across a room. */
export function MiniCode({ seed, rows = 12, h = 9 }: { seed: string; rows?: number; h?: number }) {
  return (
    <div style={{ display: "grid", gap: h * 1.05 }}>
      {Array.from({ length: rows }, (_, i) => {
        const indent = Math.floor(random(`${seed}-in-${i}`) * 4) * 22;
        const parts = 1 + Math.floor(random(`${seed}-n-${i}`) * 4);
        return (
          <span key={i} style={{ display: "flex", gap: h * 0.8, paddingLeft: indent }}>
            {Array.from({ length: parts }, (_, j) => (
              <span
                key={j}
                style={{
                  height: h,
                  width: 26 + random(`${seed}-w-${i}-${j}`) * 110,
                  borderRadius: h,
                  background:
                    CODE_TONES[Math.floor(random(`${seed}-c-${i}-${j}`) * CODE_TONES.length)],
                  opacity: 0.5 + random(`${seed}-o-${i}-${j}`) * 0.35,
                }}
              />
            ))}
          </span>
        );
      })}
    </div>
  );
}

/** Kanban columns with cards, as blocks. */
export function MiniBoard({ seed, cols = 4 }: { seed: string; cols?: number }) {
  return (
    <div
      style={{
        display: "grid",
        gridTemplateColumns: `repeat(${cols}, 1fr)`,
        gap: 12,
        height: "100%",
      }}
    >
      {Array.from({ length: cols }, (_, c) => (
        <div key={c} style={{ display: "grid", gap: 9, alignContent: "start" }}>
          <span
            style={{
              height: 8,
              width: "55%",
              borderRadius: 8,
              background: "var(--af-color-surface-3)",
            }}
          />
          {Array.from({ length: 1 + Math.floor(random(`${seed}-${c}`) * 3) }, (_, i) => (
            <span
              key={i}
              style={{
                height: 34 + random(`${seed}-${c}-${i}`) * 22,
                borderRadius: 8,
                background: "var(--af-color-surface-2)",
                border: "1px solid var(--af-color-border)",
                borderLeft: `3px solid ${CODE_TONES[(c + i) % 4]}`,
              }}
            />
          ))}
        </div>
      ))}
    </div>
  );
}

/** A small bar chart. `t` (0..1) grows the bars. */
export function MiniChart({
  seed,
  bars = 14,
  color = "var(--af-color-accent)",
  t = 1,
}: {
  seed: string;
  bars?: number;
  color?: string;
  t?: number;
}) {
  return (
    <div style={{ display: "flex", alignItems: "flex-end", gap: 6, height: "100%" }}>
      {Array.from({ length: bars }, (_, i) => (
        <span
          key={i}
          style={{
            flex: 1,
            height: `${(18 + random(`${seed}-${i}`) * 78) * t}%`,
            borderRadius: 4,
            background: color,
            opacity: 0.35 + random(`${seed}-o-${i}`) * 0.5,
          }}
        />
      ))}
    </div>
  );
}

/** Log lines as a narrow coloured tick and a bar each. */
export function MiniLogs({ seed, rows = 8 }: { seed: string; rows?: number }) {
  return (
    <div style={{ display: "grid", gap: 9 }}>
      {Array.from({ length: rows }, (_, i) => {
        const r = random(`${seed}-${i}`);
        const tone =
          r > 0.86
            ? "var(--af-color-danger)"
            : r > 0.7
              ? "var(--af-color-warning)"
              : "var(--af-color-surface-3)";
        return (
          <span key={i} style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <span style={{ width: 8, height: 8, borderRadius: 8, background: tone }} />
            <span
              style={{
                height: 8,
                width: `${30 + random(`${seed}-w-${i}`) * 60}%`,
                borderRadius: 8,
                background: "var(--af-color-surface-3)",
              }}
            />
          </span>
        );
      })}
    </div>
  );
}

/** A dark screen for a distant monitor, with a title strip and any mini content. */
export function MiniScreen({ children, tint = "#8f80ff" }: { children: ReactNode; tint?: string }) {
  return (
    <div
      style={{
        position: "absolute",
        inset: 0,
        padding: "70px 80px",
        background: `radial-gradient(ellipse 80% 70% at 50% 0%, color-mix(in srgb, ${tint} 22%, #0d0e12), #0b0c10 75%)`,
      }}
    >
      <div
        style={{
          position: "absolute",
          left: 0,
          right: 0,
          top: 0,
          height: 44,
          borderBottom: "1px solid rgb(255 255 255 / 0.08)",
          background: "rgb(255 255 255 / 0.04)",
        }}
      />
      {children}
    </div>
  );
}
