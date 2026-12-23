import { describe, expect, it } from "vitest";
import { contrastRatio, themeTokens, type ThemeTokenName } from "../../ui/src/tokens";
import {
  agentStates,
  families,
  glyph,
  palette,
  text,
  toneNames,
  tones,
} from "../handoff/email-tokens";

/**
 * The e-mail tokens are resolved copies of packages/ui tokens: a solid value must equal its source
 * token, and a translucent one must equal that token blended over the e-mail card. A change in
 * tokens.css that is not carried here fails this test.
 */
type Theme = "light" | "dark";
const THEMES: Theme[] = ["light", "dark"];
const tok = (t: Theme, n: ThemeTokenName) => themeTokens[t][n];

function hex(h: string): number[] {
  return [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
}
/** Blend `rgb(r g b / a)` over a solid hex background, as a solid hex. */
function over(rgba: string, bg: string): string {
  const m = /^rgb\((\d+) (\d+) (\d+) \/ ([\d.]+)\)$/.exec(rgba);
  if (!m) throw new Error(`not an rgba token: ${rgba}`);
  const a = Number(m[4]);
  const b = hex(bg);
  return `#${[1, 2, 3]
    .map((i, k) =>
      Math.round(a * Number(m[i]) + (1 - a) * b[k]!)
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`;
}

describe("e-mail tokens follow packages/ui", () => {
  for (const t of THEMES) {
    const p = palette[t];
    const card = tok(t, "--af-color-surface-1");
    it(`${t}: the palette resolves from tokens.css`, () => {
      expect(p).toEqual({
        canvas: tok(t, "--af-color-bg"),
        card,
        inset: tok(t, "--af-color-surface-2"),
        border: over(tok(t, "--af-color-border"), card),
        borderStrong: over(tok(t, "--af-color-border-strong"), card),
        text: tok(t, "--af-color-text"),
        textMuted: tok(t, "--af-color-text-muted"),
        textSubtle: tok(t, "--af-color-text-subtle"),
        link: tok(t, "--af-color-accent-strong"),
        buttonBg: tok(t, "--af-color-accent"),
        buttonText: tok(t, "--af-color-on-accent"),
        secondaryText: tok(t, "--af-color-text"),
        secondaryBorder: over(tok(t, "--af-color-border-strong"), card),
        brand: tok(t, "--af-color-accent"),
      });
    });

    it(`${t}: each status tone is its token and that token's soft fill over the card`, () => {
      for (const n of ["info", "success", "warning", "danger"] as const) {
        expect(tones[t][n], n).toEqual({
          fg: tok(t, `--af-color-${n}`),
          fill: over(tok(t, `--af-color-${n}-soft`), card),
          rule: tok(t, `--af-color-${n}`),
        });
      }
      expect(tones[t].brand).toEqual({
        fg: tok(t, "--af-color-accent"),
        fill: over(tok(t, "--af-color-accent-soft"), card),
        rule: tok(t, "--af-color-accent"),
      });
      expect(tones[t].security.fg).toBe(tok(t, "--af-color-accent-strong"));
      expect(tones[t].critical.fill).toBe(tok(t, "--af-color-danger"));
      expect(tones[t].pending).toEqual(tones[t].warning);
    });
  }
});

describe("e-mail contrast (WCAG 2.2 AA; body text 7:1)", () => {
  for (const t of THEMES) {
    const p = palette[t];
    it(`${t}: text on the card, the canvas and inset panels`, () => {
      for (const bg of [p.card, p.canvas, p.inset]) {
        expect(contrastRatio(p.text, bg)).toBeGreaterThanOrEqual(7);
        expect(contrastRatio(p.textMuted, bg)).toBeGreaterThanOrEqual(4.5);
        expect(contrastRatio(p.textSubtle, bg)).toBeGreaterThanOrEqual(4.5);
      }
      expect(contrastRatio(p.link, p.card)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(p.buttonText, p.buttonBg)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(p.secondaryText, p.card)).toBeGreaterThanOrEqual(7);
    });

    it(`${t}: every tone's text on its own fill, and (except the solid banner) on the card`, () => {
      for (const n of toneNames) {
        const s = tones[t][n];
        expect(contrastRatio(s.fg, s.fill), n).toBeGreaterThanOrEqual(4.5);
        if (n !== "critical") expect(contrastRatio(s.fg, p.card), n).toBeGreaterThanOrEqual(4.5);
        // The critical banner is solid and holds only its own label (fg); body text never sits on it.
        if (n !== "critical")
          expect(contrastRatio(p.text, s.fill), `${n} body text`).toBeGreaterThanOrEqual(7);
      }
    });
  }
});

describe("tones never rely on colour alone", () => {
  it("every tone has a glyph, and no glyph is an emoji", () => {
    for (const n of toneNames) {
      expect(glyph[n], n).toBeTruthy();
      expect(glyph[n], n).not.toMatch(/\p{Extended_Pictographic}/u);
    }
  });

  it("every agent state has a label and a defined tone", () => {
    for (const [k, s] of Object.entries(agentStates)) {
      expect(s.label, k).toMatch(/^[A-Z][a-z ]+$/);
      expect(toneNames, k).toContain(s.tone);
    }
    expect(agentStates.failed.tone).toBe("danger");
    expect(agentStates.completed.tone).toBe("success");
  });

  it("every layout family uses a known tone and heading size", () => {
    expect(Object.keys(families).sort()).toEqual([
      "activity",
      "approval_forensic",
      "authentication",
      "billing",
      "security_alert",
      "welcome",
    ]);
    for (const [k, f] of Object.entries(families)) {
      expect(toneNames, k).toContain(f.bar);
      expect(Object.keys(text), k).toContain(f.heading);
    }
  });
});
