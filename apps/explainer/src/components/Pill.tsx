import type { CSSProperties, ReactNode } from "react";

export type Tone =
  "accent" | "ember" | "success" | "warning" | "danger" | "info" | "neutral" | "sensor";

const tones: Record<Tone, { fg: string; bg: string; line: string }> = {
  accent: {
    fg: "var(--af-color-accent-strong)",
    bg: "var(--af-color-accent-soft)",
    line: "var(--af-color-accent-line)",
  },
  ember: {
    fg: "var(--af-color-ember)",
    bg: "var(--af-color-ember-soft)",
    line: "rgb(240 163 94 / 0.4)",
  },
  success: {
    fg: "var(--af-color-success)",
    bg: "var(--af-color-success-soft)",
    line: "rgb(95 212 155 / 0.38)",
  },
  warning: {
    fg: "var(--af-color-warning)",
    bg: "var(--af-color-warning-soft)",
    line: "rgb(242 192 99 / 0.4)",
  },
  danger: {
    fg: "var(--af-color-danger)",
    bg: "var(--af-color-danger-soft)",
    line: "rgb(244 123 123 / 0.4)",
  },
  info: {
    fg: "var(--af-color-info)",
    bg: "var(--af-color-info-soft)",
    line: "rgb(127 176 255 / 0.38)",
  },
  sensor: {
    fg: "var(--af-color-source-sensor)",
    bg: "rgb(79 195 224 / 0.12)",
    line: "rgb(79 195 224 / 0.4)",
  },
  neutral: {
    fg: "var(--af-color-text-muted)",
    bg: "var(--af-color-surface-2)",
    line: "var(--af-color-border-strong)",
  },
};

interface PillProps {
  tone?: Tone;
  children: ReactNode;
  icon?: ReactNode;
  size?: number;
  style?: CSSProperties;
  mono?: boolean;
}

/** Status pill in the website's chip style, at film scale. */
export function Pill({
  tone = "neutral",
  children,
  icon,
  size = 18,
  style,
  mono = true,
}: PillProps) {
  const t = tones[tone];
  return (
    <span
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: size * 0.45,
        padding: `${size * 0.28}px ${size * 0.7}px`,
        borderRadius: 999,
        border: `1px solid ${t.line}`,
        background: t.bg,
        color: t.fg,
        fontFamily: mono ? "var(--font-mono)" : "var(--font-sans)",
        fontSize: size,
        letterSpacing: mono ? "0.05em" : "-0.01em",
        textTransform: mono ? "uppercase" : "none",
        whiteSpace: "nowrap",
        lineHeight: 1.25,
        ...style,
      }}
    >
      {icon}
      {children}
    </span>
  );
}

/** Ember "Concept preview" / "Illustrative demo" label, the film-scale twin of PreviewLabel. */
export function PreviewTag({
  children,
  size = 17,
  style,
}: {
  children: ReactNode;
  size?: number;
  style?: CSSProperties;
}) {
  return (
    <Pill
      tone="ember"
      size={size}
      style={{ borderRadius: 8, ...style }}
      icon={<Sparkle size={size * 0.8} />}
    >
      {children}
    </Pill>
  );
}

export function Sparkle({ size = 14 }: { size?: number }) {
  return (
    <svg viewBox="0 0 12 12" width={size} height={size} aria-hidden="true">
      <path d="M6 1.2 7.1 4.9 10.8 6 7.1 7.1 6 10.8 4.9 7.1 1.2 6 4.9 4.9Z" fill="currentColor" />
    </svg>
  );
}

/** Dashed ember tag for invented telemetry or evidence, as the website's SimulatedBadge. */
export function SyntheticTag({
  children = "Synthetic data",
  size = 14,
  style,
}: {
  children?: ReactNode;
  size?: number;
  style?: CSSProperties;
}) {
  return (
    <span
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: size * 0.5,
        padding: `${size * 0.2}px ${size * 0.55}px`,
        borderRadius: 6,
        border: "1px dashed rgb(240 163 94 / 0.6)",
        color: "var(--af-color-ember)",
        fontFamily: "var(--font-mono)",
        fontSize: size,
        letterSpacing: "0.06em",
        textTransform: "uppercase",
        whiteSpace: "nowrap",
        ...style,
      }}
    >
      <span
        style={{
          width: size * 0.4,
          height: size * 0.4,
          borderRadius: 99,
          background: "var(--af-color-ember)",
        }}
      />
      {children}
    </span>
  );
}
