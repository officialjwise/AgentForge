/**
 * AgentForge e-mail design tokens, revision 0.1 (provisional, pending owner brand approval).
 *
 * Handoff file: the e-mail package commits this as packages/email/src/tokens.ts, with its own
 * drift test against packages/ui/src/tokens.css. Until then this copy is checked by
 * packages/notification-design/test/email-tokens.test.ts.
 *
 * E-mail clients cannot read CSS custom properties and several ignore alpha colours, so every
 * value here is resolved: a solid colour is copied from tokens.css, and a translucent one
 * ("-soft" fills, borders) is blended over the e-mail card surface and written as solid hex. The
 * comment beside each value names its source. Body text reaches 7:1 against the card, and every
 * tone colour reaches 4.5:1 against both the card and its own fill, in both themes.
 *
 * Light is the inline base. Dark applies only where a client honours
 * `@media (prefers-color-scheme: dark)`; clients that recolour messages themselves are outside
 * our control, and no client compatibility is claimed until it has been tested.
 *
 * No remote fonts, images that carry meaning, tracking pixels or scripts.
 */

export const emailTokensVersion = "0.1.0";

export interface EmailPalette {
  /** Page background behind the card. */
  canvas: string;
  /** The message card. */
  card: string;
  /** Inset panels: facts, code, tables. */
  inset: string;
  border: string;
  borderStrong: string;
  text: string;
  textMuted: string;
  textSubtle: string;
  link: string;
  /** Primary button. */
  buttonBg: string;
  buttonText: string;
  /** Secondary button: card background, strong border. */
  secondaryText: string;
  secondaryBorder: string;
  /** Brand mark square in the header. */
  brand: string;
}

export const palette: Record<"light" | "dark", EmailPalette> = {
  light: {
    canvas: "#f8f7f4", // --af-color-bg
    card: "#ffffff", // --af-color-surface-1
    inset: "#f2f0ec", // --af-color-surface-2
    border: "#eaeae9", // --af-color-border over card
    borderStrong: "#dad9d9", // --af-color-border-strong over card
    text: "#18171b", // --af-color-text
    textMuted: "#55525b", // --af-color-text-muted
    textSubtle: "#6b6872", // --af-color-text-subtle
    link: "#4532c4", // --af-color-accent-strong
    buttonBg: "#5a46db", // --af-color-accent
    buttonText: "#ffffff", // --af-color-on-accent
    secondaryText: "#18171b", // --af-color-text
    secondaryBorder: "#dad9d9", // --af-color-border-strong over card
    brand: "#5a46db", // --af-color-accent
  },
  dark: {
    canvas: "#08090b", // --af-color-bg
    card: "#111216", // --af-color-surface-1
    inset: "#16171c", // --af-color-surface-2
    border: "#232427", // --af-color-border over card
    borderStrong: "#303134", // --af-color-border-strong over card
    text: "#ededf0", // --af-color-text
    textMuted: "#a3a3ad", // --af-color-text-muted
    textSubtle: "#84848f", // --af-color-text-subtle
    link: "#a99eff", // --af-color-accent-strong
    buttonBg: "#8f80ff", // --af-color-accent
    buttonText: "#0b0b0d", // --af-color-on-accent
    secondaryText: "#ededf0", // --af-color-text
    secondaryBorder: "#303134", // --af-color-border-strong over card
    brand: "#8f80ff", // --af-color-accent
  },
};

/**
 * Semantic tones. A tone is never shown by colour alone: every use carries a text label, and a
 * status adds the glyph, which is decorative (aria-hidden) and repeats what the label says.
 */
export const toneNames = [
  "neutral",
  "brand",
  "info",
  "success",
  "warning",
  "danger",
  "security",
  "critical",
  "pending",
  "financial",
] as const;
export type ToneName = (typeof toneNames)[number];

export interface ToneSpec {
  /** Text and glyph colour on the card and on the tone's fill. */
  fg: string;
  /**
   * Background of a notice or status chip. Body text may sit on every fill except critical's:
   * the critical banner is solid and carries only its own label, in `fg`.
   */
  fill: string;
  /** Left rule of a notice. */
  rule: string;
}

export const tones: Record<"light" | "dark", Record<ToneName, ToneSpec>> = {
  light: {
    neutral: { fg: "#55525b", fill: "#f2f0ec", rule: "#dad9d9" }, // text-muted, surface-2, border-strong
    brand: { fg: "#5a46db", fill: "#f0eefc", rule: "#5a46db" }, // accent, accent-soft over card
    info: { fg: "#2a5fb8", fill: "#ecf1f9", rule: "#2a5fb8" }, // info, info-soft over card
    success: { fg: "#176c45", fill: "#e8f0ec", rule: "#176c45" }, // success, success-soft over card
    warning: { fg: "#8f5f00", fill: "#f4efe6", rule: "#8f5f00" }, // warning, warning-soft over card
    danger: { fg: "#b4302f", fill: "#f8ecec", rule: "#b4302f" }, // danger, danger-soft over card
    security: { fg: "#4532c4", fill: "#f0eefc", rule: "#4532c4" }, // accent-strong, accent-soft over card
    critical: { fg: "#ffffff", fill: "#b4302f", rule: "#b4302f" }, // solid danger banner, white label
    pending: { fg: "#8f5f00", fill: "#f4efe6", rule: "#8f5f00" }, // warning tone: waiting on a person
    financial: { fg: "#18171b", fill: "#f2f0ec", rule: "#dad9d9" }, // neutral: amounts carry no colour meaning
  },
  dark: {
    neutral: { fg: "#a3a3ad", fill: "#16171c", rule: "#303134" },
    brand: { fg: "#8f80ff", fill: "#232137", rule: "#8f80ff" },
    info: { fg: "#7fb0ff", fill: "#1f2734", rule: "#7fb0ff" },
    success: { fg: "#5fd49b", fill: "#1b2b27", rule: "#5fd49b" },
    warning: { fg: "#f2c063", fill: "#2e2920", rule: "#f2c063" },
    danger: { fg: "#f47b7b", fill: "#2f2023", rule: "#f47b7b" },
    security: { fg: "#a99eff", fill: "#232137", rule: "#a99eff" },
    critical: { fg: "#0b0b0d", fill: "#f47b7b", rule: "#f47b7b" },
    pending: { fg: "#f2c063", fill: "#2e2920", rule: "#f2c063" },
    financial: { fg: "#ededf0", fill: "#16171c", rule: "#303134" },
  },
};

/** Status glyphs: plain Unicode that system fonts carry, never emoji or images. */
export const glyph: Record<ToneName, string> = {
  neutral: "\u2013", // en dash
  brand: "\u25CF", // black circle
  info: "i",
  success: "\u2713", // check mark
  warning: "!",
  danger: "\u2715", // multiplication x
  security: "\u25C6", // black diamond
  critical: "!",
  pending: "\u2026", // ellipsis: waiting
  financial: "\u25CF",
};

/**
 * Agent execution states (CLAUDE.md section 5) and the tone and label each one uses. The label is
 * the words the reader sees; the tone only reinforces it.
 */
export const agentStates = {
  queued: { tone: "neutral", label: "Queued" },
  planning: { tone: "info", label: "Planning" },
  awaiting_approval: { tone: "pending", label: "Awaiting approval" },
  running: { tone: "info", label: "Running" },
  verifying: { tone: "info", label: "Verifying" },
  completed: { tone: "success", label: "Completed" },
  paused: { tone: "neutral", label: "Paused" },
  failed: { tone: "danger", label: "Failed" },
  cancelled: { tone: "neutral", label: "Cancelled" },
  needs_attention: { tone: "warning", label: "Needs attention" },
} as const satisfies Record<string, { tone: ToneName; label: string }>;

/**
 * Type. "Inter" is used only where it is already installed; nothing is downloaded. Weights are
 * 400 and 600 because many clients cannot render the web app's variable weights (510, 590).
 */
export const font = {
  sans: 'Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif',
  mono: 'ui-monospace, SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace',
  weightRegular: 400,
  weightStrong: 600,
} as const;

/** Sizes in px (clients handle px more consistently than rem). Line heights are px too. */
export const text = {
  heading: { size: 24, line: 30 },
  headingCompact: { size: 20, line: 26 },
  body: { size: 15, line: 24 },
  small: { size: 13, line: 20 },
  caption: { size: 12, line: 18 },
  code: { size: 13, line: 20 },
  amount: { size: 28, line: 34 },
  button: { size: 15, line: 20 },
} as const;

/** 4 px base, from --af-space-*. */
export const space = { 1: 4, 2: 8, 3: 12, 4: 16, 5: 20, 6: 24, 8: 32, 10: 40 } as const;

/** From --af-radius-*. Clients that ignore radius draw square corners, which is acceptable. */
export const radius = { chip: 6, button: 8, inset: 8, card: 12 } as const;

export const layout = {
  /** Card width on wide screens. */
  width: 600,
  /** Inner padding of the card. */
  gutter: 32,
  /** Inner padding below the mobile breakpoint. */
  gutterMobile: 20,
  /** Below this viewport width the card goes full width with gutterMobile. */
  mobileBreakpoint: 480,
} as const;

/** Buttons are bulletproof links (a padded <a> in a table cell), never images. Minimum target 44 px. */
export const button = {
  minHeight: 44,
  paddingX: 20,
  paddingY: 12,
  radius: radius.button,
  /** One primary action per message; a second action is a secondary button or a text link. */
  maxPrimary: 1,
} as const;

/**
 * The six layout families and the hierarchy each one uses. `bar` is the tone of the thin rule
 * at the top of the card; `heading` the heading size; `lead` what follows the heading.
 */
export const families = {
  authentication: {
    bar: "brand",
    heading: "heading",
    lead: "one sentence, then the action and its expiry",
    facts: false,
  },
  welcome: {
    bar: "brand",
    heading: "heading",
    lead: "short paragraph, up to three steps",
    facts: false,
  },
  security_alert: {
    bar: "security",
    heading: "heading",
    lead: "what happened, when, then what to do if it wasn't you",
    facts: true,
  },
  activity: {
    bar: "neutral",
    heading: "headingCompact",
    lead: "status chip, one sentence, facts",
    facts: true,
  },
  billing: {
    bar: "neutral",
    heading: "headingCompact",
    lead: "amount block, then facts; prices only from the billing service",
    facts: true,
  },
  approval_forensic: {
    bar: "pending",
    heading: "headingCompact",
    lead: "what is waiting and who decides; the decision is made in the app",
    facts: true,
  },
} as const satisfies Record<
  string,
  { bar: ToneName; heading: keyof typeof text; lead: string; facts: boolean }
>;
