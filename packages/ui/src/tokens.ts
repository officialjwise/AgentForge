/**
 * Typed mirror of every custom property in tokens.css (FR-BRD-002, FR-BRD-004).
 *
 * tokens.css is the source of truth for browsers. This file repeats each declaration, name for
 * name and value for value, for contexts that cannot read CSS custom properties (build-time
 * social images, tests, future Forge Web, extension and IDE code). test/tokens.test.ts fails if a
 * name or value drifts, if the two themes stop defining the same roles, if a motion token lacks a
 * reduced-motion equivalent, or if a contrast target is missed.
 */
export const themes = ["dark", "light"] as const;
export type ThemeName = (typeof themes)[number];

/** Theme-scoped tokens: color roles, syntax and diff colors, shadows. Both themes define every name. */
const darkTokens = {
  "--af-color-bg": "#08090b",
  "--af-color-bg-raised": "#0d0e11",
  "--af-color-surface-1": "#111216",
  "--af-color-surface-2": "#16171c",
  "--af-color-surface-3": "#1c1d23",
  "--af-color-surface-inverse": "#ededf0",
  "--af-color-border": "rgb(255 255 255 / 0.075)",
  "--af-color-border-strong": "rgb(255 255 255 / 0.13)",
  "--af-color-border-focus": "#9d90ff",
  "--af-color-text": "#ededf0",
  "--af-color-text-muted": "#a3a3ad",
  "--af-color-text-subtle": "#84848f",
  "--af-color-text-inverse": "#0b0b0d",
  "--af-color-accent": "#8f80ff",
  "--af-color-accent-strong": "#a99eff",
  "--af-color-accent-soft": "rgb(143 128 255 / 0.14)",
  "--af-color-accent-line": "rgb(143 128 255 / 0.4)",
  "--af-color-on-accent": "#0b0b0d",
  "--af-color-ember": "#f0a35e",
  "--af-color-ember-soft": "rgb(240 163 94 / 0.14)",
  "--af-color-success": "#5fd49b",
  "--af-color-success-soft": "rgb(95 212 155 / 0.13)",
  "--af-color-warning": "#f2c063",
  "--af-color-warning-soft": "rgb(242 192 99 / 0.13)",
  "--af-color-danger": "#f47b7b",
  "--af-color-danger-soft": "rgb(244 123 123 / 0.13)",
  "--af-color-info": "#7fb0ff",
  "--af-color-info-soft": "rgb(127 176 255 / 0.13)",
  "--af-color-source-agent": "#9b8cff",
  "--af-color-source-sensor": "#4fc3e0",
  "--af-color-source-git": "#5fcf8f",
  "--af-color-source-ci": "#e0b25a",
  "--af-color-source-cloud": "#ef86ae",
  "--af-syntax-keyword": "#b8a9ff",
  "--af-syntax-string": "#9ad6a5",
  "--af-syntax-function": "#7fb0ff",
  "--af-syntax-type": "#f0c27a",
  "--af-syntax-comment": "#8b8c97",
  "--af-syntax-number": "#f0a35e",
  "--af-diff-add-bg": "rgb(95 212 155 / 0.09)",
  "--af-diff-add-line": "#5fd49b",
  "--af-diff-remove-bg": "rgb(244 123 123 / 0.09)",
  "--af-diff-remove-line": "#f47b7b",
  "--af-shadow-sm": "0 1px 2px rgb(0 0 0 / 0.4)",
  "--af-shadow-md": "0 8px 24px -8px rgb(0 0 0 / 0.6), 0 2px 6px rgb(0 0 0 / 0.3)",
  "--af-shadow-lg": "0 32px 80px -24px rgb(0 0 0 / 0.75), 0 8px 24px -8px rgb(0 0 0 / 0.5)",
  "--af-glow-accent": "0 0 0 1px rgb(143 128 255 / 0.35), 0 0 32px -6px rgb(143 128 255 / 0.45)",
} as const;

export type ThemeTokenName = keyof typeof darkTokens;

const lightTokens = {
  "--af-color-bg": "#f8f7f4",
  "--af-color-bg-raised": "#fcfbf9",
  "--af-color-surface-1": "#ffffff",
  "--af-color-surface-2": "#f2f0ec",
  "--af-color-surface-3": "#e9e6e0",
  "--af-color-surface-inverse": "#17161a",
  "--af-color-border": "rgb(23 20 15 / 0.09)",
  "--af-color-border-strong": "rgb(23 20 15 / 0.16)",
  "--af-color-border-focus": "#5a46db",
  "--af-color-text": "#18171b",
  "--af-color-text-muted": "#55525b",
  "--af-color-text-subtle": "#6b6872",
  "--af-color-text-inverse": "#f8f7f4",
  "--af-color-accent": "#5a46db",
  "--af-color-accent-strong": "#4532c4",
  "--af-color-accent-soft": "rgb(90 70 219 / 0.09)",
  "--af-color-accent-line": "rgb(90 70 219 / 0.35)",
  "--af-color-on-accent": "#ffffff",
  "--af-color-ember": "#9a4b0b",
  "--af-color-ember-soft": "rgb(154 75 11 / 0.1)",
  "--af-color-success": "#176c45",
  "--af-color-success-soft": "rgb(23 108 69 / 0.1)",
  "--af-color-warning": "#8f5f00",
  "--af-color-warning-soft": "rgb(143 95 0 / 0.1)",
  "--af-color-danger": "#b4302f",
  "--af-color-danger-soft": "rgb(180 48 47 / 0.09)",
  "--af-color-info": "#2a5fb8",
  "--af-color-info-soft": "rgb(42 95 184 / 0.09)",
  "--af-color-source-agent": "#6a5ae0",
  "--af-color-source-sensor": "#0e7c93",
  "--af-color-source-git": "#1f8048",
  "--af-color-source-ci": "#9a6400",
  "--af-color-source-cloud": "#c03b74",
  "--af-syntax-keyword": "#5a46db",
  "--af-syntax-string": "#176c45",
  "--af-syntax-function": "#2a5fb8",
  "--af-syntax-type": "#8f5f00",
  "--af-syntax-comment": "#75727c",
  "--af-syntax-number": "#9a4b0b",
  "--af-diff-add-bg": "rgb(23 108 69 / 0.08)",
  "--af-diff-add-line": "#176c45",
  "--af-diff-remove-bg": "rgb(180 48 47 / 0.07)",
  "--af-diff-remove-line": "#b4302f",
  "--af-shadow-sm": "0 1px 2px rgb(23 20 15 / 0.06)",
  "--af-shadow-md": "0 8px 24px -10px rgb(23 20 15 / 0.16), 0 2px 6px rgb(23 20 15 / 0.05)",
  "--af-shadow-lg": "0 32px 80px -28px rgb(23 20 15 / 0.22), 0 8px 24px -10px rgb(23 20 15 / 0.1)",
  "--af-glow-accent": "0 0 0 1px rgb(90 70 219 / 0.25), 0 0 28px -8px rgb(90 70 219 / 0.3)",
} as const satisfies Record<ThemeTokenName, string>;

export const themeTokens: Record<ThemeName, Readonly<Record<ThemeTokenName, string>>> = {
  dark: darkTokens,
  light: lightTokens,
};

/** Theme-independent tokens: typography, spacing, radius, layout, breakpoints, motion, layering. */
export const globalTokens = {
  "--af-font-sans":
    '"Inter Variable", ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif',
  "--af-font-mono": '"JetBrains Mono Variable", ui-monospace, "SFMono-Regular", Menlo, monospace',
  "--af-text-2xs": "0.6875rem",
  "--af-text-xs": "0.75rem",
  "--af-text-sm": "0.875rem",
  "--af-text-base": "1rem",
  "--af-text-lg": "1.125rem",
  "--af-text-xl": "1.25rem",
  "--af-text-2xl": "1.5rem",
  "--af-text-3xl": "2rem",
  "--af-text-4xl": "2.5rem",
  "--af-text-5xl": "3.25rem",
  "--af-text-6xl": "4.25rem",
  "--af-leading-tight": "1.08",
  "--af-leading-snug": "1.25",
  "--af-leading-normal": "1.55",
  "--af-leading-relaxed": "1.7",
  "--af-tracking-display": "-0.035em",
  "--af-tracking-heading": "-0.022em",
  "--af-tracking-body": "-0.006em",
  "--af-tracking-caps": "0.08em",
  "--af-weight-regular": "400",
  "--af-weight-medium": "510",
  "--af-weight-semibold": "590",
  "--af-space-1": "0.25rem",
  "--af-space-2": "0.5rem",
  "--af-space-3": "0.75rem",
  "--af-space-4": "1rem",
  "--af-space-5": "1.25rem",
  "--af-space-6": "1.5rem",
  "--af-space-8": "2rem",
  "--af-space-10": "2.5rem",
  "--af-space-12": "3rem",
  "--af-space-16": "4rem",
  "--af-space-20": "5rem",
  "--af-space-24": "6rem",
  "--af-space-32": "8rem",
  "--af-radius-xs": "4px",
  "--af-radius-sm": "6px",
  "--af-radius-md": "8px",
  "--af-radius-lg": "12px",
  "--af-radius-xl": "16px",
  "--af-radius-2xl": "22px",
  "--af-radius-full": "9999px",
  "--af-container": "1200px",
  "--af-container-wide": "1320px",
  "--af-container-prose": "720px",
  "--af-breakpoint-sm": "40rem",
  "--af-breakpoint-md": "48rem",
  "--af-breakpoint-lg": "64rem",
  "--af-breakpoint-xl": "80rem",
  "--af-breakpoint-2xl": "96rem",
  "--af-ease-out": "cubic-bezier(0.16, 1, 0.3, 1)",
  "--af-ease-in-out": "cubic-bezier(0.65, 0, 0.35, 1)",
  "--af-duration-fast": "120ms",
  "--af-duration-base": "200ms",
  "--af-duration-slow": "360ms",
  "--af-duration-slower": "640ms",
  "--af-z-header": "50",
  "--af-z-overlay": "80",
  "--af-z-toast": "90",
} as const;

export type GlobalTokenName = keyof typeof globalTokens;
export type MotionTokenName = Extract<
  GlobalTokenName,
  `--af-ease-${string}` | `--af-duration-${string}`
>;

/** Values that replace the motion tokens under `prefers-reduced-motion: reduce`. */
export const reducedMotionTokens = {
  "--af-ease-out": "linear",
  "--af-ease-in-out": "linear",
  "--af-duration-fast": "0ms",
  "--af-duration-base": "0ms",
  "--af-duration-slow": "0ms",
  "--af-duration-slower": "0ms",
} as const satisfies Record<MotionTokenName, string>;

type Suffixes<T, P extends string> = {
  [K in keyof T as K extends `${P}${infer S}` ? S : never]: T[K];
};

function group<P extends string>(prefix: P): Suffixes<typeof globalTokens, P> {
  const out: Record<string, string> = {};
  for (const [name, value] of Object.entries(globalTokens)) {
    if (name.startsWith(prefix)) out[name.slice(prefix.length)] = value;
  }
  return out as Suffixes<typeof globalTokens, P>;
}

/** Structured views of the global tokens, keyed by the name after the group prefix. */
export const typography = {
  family: group("--af-font-"),
  size: group("--af-text-"),
  leading: group("--af-leading-"),
  tracking: group("--af-tracking-"),
  weight: group("--af-weight-"),
};
export const spacing = group("--af-space-");
export const radius = group("--af-radius-");
export const breakpoints = group("--af-breakpoint-");
export const zIndex = group("--af-z-");
export const layout = {
  container: globalTokens["--af-container"],
  containerWide: globalTokens["--af-container-wide"],
  containerProse: globalTokens["--af-container-prose"],
};
export const motion = {
  easing: group("--af-ease-"),
  duration: group("--af-duration-"),
  /** Reduced-motion equivalents for every motion token. */
  reduced: reducedMotionTokens,
};
export const shadows: Record<
  ThemeName,
  { sm: string; md: string; lg: string; glowAccent: string }
> = {
  dark: {
    sm: darkTokens["--af-shadow-sm"],
    md: darkTokens["--af-shadow-md"],
    lg: darkTokens["--af-shadow-lg"],
    glowAccent: darkTokens["--af-glow-accent"],
  },
  light: {
    sm: lightTokens["--af-shadow-sm"],
    md: lightTokens["--af-shadow-md"],
    lg: lightTokens["--af-shadow-lg"],
    glowAccent: lightTokens["--af-glow-accent"],
  },
};

/** Opaque color roles used for contrast checks and build-time rendering. */
export interface ColorTokens {
  bg: string;
  bgRaised: string;
  surface1: string;
  surface2: string;
  surface3: string;
  text: string;
  textMuted: string;
  textSubtle: string;
  accent: string;
  accentStrong: string;
  borderFocus: string;
  ember: string;
  success: string;
  warning: string;
  danger: string;
  info: string;
}

/** Maps ColorTokens keys to the CSS custom property names in tokens.css. */
export const cssVarNames = {
  bg: "--af-color-bg",
  bgRaised: "--af-color-bg-raised",
  surface1: "--af-color-surface-1",
  surface2: "--af-color-surface-2",
  surface3: "--af-color-surface-3",
  text: "--af-color-text",
  textMuted: "--af-color-text-muted",
  textSubtle: "--af-color-text-subtle",
  accent: "--af-color-accent",
  accentStrong: "--af-color-accent-strong",
  borderFocus: "--af-color-border-focus",
  ember: "--af-color-ember",
  success: "--af-color-success",
  warning: "--af-color-warning",
  danger: "--af-color-danger",
  info: "--af-color-info",
} as const satisfies Record<keyof ColorTokens, ThemeTokenName>;

function colorRoles(theme: ThemeName): ColorTokens {
  const out = {} as Record<keyof ColorTokens, string>;
  for (const [key, name] of Object.entries(cssVarNames) as Array<
    [keyof ColorTokens, ThemeTokenName]
  >) {
    out[key] = themeTokens[theme][name];
  }
  return out;
}

export const colors: Record<ThemeName, ColorTokens> = {
  dark: colorRoles("dark"),
  light: colorRoles("light"),
};

/** Relative luminance per WCAG 2.2 (sRGB). */
export function relativeLuminance(hex: string): number {
  const value = hex.replace("#", "");
  if (!/^[0-9a-fA-F]{6}$/.test(value)) {
    throw new Error(`Expected a 6-digit hex color, received "${hex}"`);
  }
  const channels = [0, 2, 4].map((i) => parseInt(value.slice(i, i + 2), 16) / 255);
  const [r, g, b] = channels.map((c) =>
    c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4),
  ) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG contrast ratio between two opaque colors, from 1 to 21. */
export function contrastRatio(foreground: string, background: string): number {
  const a = relativeLuminance(foreground);
  const b = relativeLuminance(background);
  const [hi, lo] = a > b ? [a, b] : [b, a];
  return (hi + 0.05) / (lo + 0.05);
}
