/**
 * Typed mirror of the color tokens in tokens.css, for contexts that cannot read CSS custom
 * properties (for example build-time social images). tokens.css is the source of truth;
 * test/tokens.test.ts fails if the two drift apart or if a text pairing drops below its
 * WCAG 2.2 contrast target.
 */
export const themes = ["dark", "light"] as const;
export type ThemeName = (typeof themes)[number];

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
  ember: string;
  success: string;
  warning: string;
  danger: string;
  info: string;
}

export const colors: Record<ThemeName, ColorTokens> = {
  dark: {
    bg: "#08090b",
    bgRaised: "#0d0e11",
    surface1: "#111216",
    surface2: "#16171c",
    surface3: "#1c1d23",
    text: "#ededf0",
    textMuted: "#a3a3ad",
    textSubtle: "#84848f",
    accent: "#8f80ff",
    accentStrong: "#a99eff",
    ember: "#f0a35e",
    success: "#5fd49b",
    warning: "#f2c063",
    danger: "#f47b7b",
    info: "#7fb0ff",
  },
  light: {
    bg: "#f8f7f4",
    bgRaised: "#fcfbf9",
    surface1: "#ffffff",
    surface2: "#f2f0ec",
    surface3: "#e9e6e0",
    text: "#18171b",
    textMuted: "#55525b",
    textSubtle: "#6b6872",
    accent: "#5a46db",
    accentStrong: "#4532c4",
    ember: "#9a4b0b",
    success: "#176c45",
    warning: "#8f5f00",
    danger: "#b4302f",
    info: "#2a5fb8",
  },
};

/** Maps ColorTokens keys to the CSS custom property names in tokens.css. */
export const cssVarNames: Record<keyof ColorTokens, string> = {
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
  ember: "--af-color-ember",
  success: "--af-color-success",
  warning: "--af-color-warning",
  danger: "--af-color-danger",
  info: "--af-color-info",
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

export const motion = {
  easeOut: "cubic-bezier(0.16, 1, 0.3, 1)",
  durationFast: 120,
  durationBase: 200,
  durationSlow: 360,
} as const;
