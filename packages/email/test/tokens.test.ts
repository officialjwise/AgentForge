// The email tokens are resolved copies of the product's design tokens: a solid colour equals its
// source, and a translucent one equals that source blended over the email card.
import assert from "node:assert/strict";
import { test } from "node:test";
import { contrastRatio, themeTokens, type ThemeTokenName } from "../../ui/src/tokens.ts";
import { agentStates, families, glyph, palette, text, toneNames, tones } from "../src/tokens.ts";

const themes = ["light", "dark"] as const;
type Theme = (typeof themes)[number];
const token = (t: Theme, n: ThemeTokenName) => themeTokens[t][n];
const parts = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
function over(colour: string, ground: string) {
  const m = /^rgb\((\d+) (\d+) (\d+) \/ ([\d.]+)\)$/.exec(colour);
  assert.ok(m, "not a translucent token: " + colour);
  const share = Number(m[4]);
  return (
    "#" +
    parts(ground)
      .map((g, i) => Math.round(share * Number(m[i + 1]) + (1 - share) * g))
      .map((n) => n.toString(16).padStart(2, "0"))
      .join("")
  );
}
for (const t of themes) {
  const card = token(t, "--af-color-surface-1");
  test(t + ": the palette comes from the product's tokens", () => {
    assert.deepEqual(palette[t], {
      canvas: token(t, "--af-color-bg"),
      card,
      inset: token(t, "--af-color-surface-2"),
      border: over(token(t, "--af-color-border"), card),
      borderStrong: over(token(t, "--af-color-border-strong"), card),
      text: token(t, "--af-color-text"),
      textMuted: token(t, "--af-color-text-muted"),
      textSubtle: token(t, "--af-color-text-subtle"),
      link: token(t, "--af-color-accent-strong"),
      buttonBg: token(t, "--af-color-accent"),
      buttonText: token(t, "--af-color-on-accent"),
      secondaryText: token(t, "--af-color-text"),
      secondaryBorder: over(token(t, "--af-color-border-strong"), card),
      brand: token(t, "--af-color-accent"),
    });
  });
  test(t + ": each tone comes from its token", () => {
    for (const n of ["info", "success", "warning", "danger"] as const)
      assert.deepEqual(tones[t][n], {
        fg: token(t, `--af-color-${n}`),
        fill: over(token(t, `--af-color-${n}-soft`), card),
        rule: token(t, `--af-color-${n}`),
      });
    assert.equal(tones[t].brand.fill, over(token(t, "--af-color-accent-soft"), card));
    assert.equal(tones[t].security.fg, token(t, "--af-color-accent-strong"));
    assert.equal(tones[t].critical.fill, token(t, "--af-color-danger"));
    assert.deepEqual(tones[t].pending, tones[t].warning);
  });
  test(t + ": text can be read on every ground (WCAG 2.2 AA, body text 7:1)", () => {
    const p = palette[t];
    const least = (a: string, b: string, ratio: number, what: string) =>
      assert.ok(contrastRatio(a, b) >= ratio, `${what}: ${contrastRatio(a, b)}`);
    for (const ground of [p.card, p.canvas, p.inset]) {
      least(p.text, ground, 7, "text");
      least(p.textMuted, ground, 4.5, "muted text");
      least(p.textSubtle, ground, 4.5, "subtle text");
    }
    least(p.link, p.card, 4.5, "link");
    least(p.link, p.inset, 4.5, "link on an inset");
    least(p.buttonText, p.buttonBg, 4.5, "button");
    for (const n of toneNames) {
      const { fg, fill } = tones[t][n];
      least(fg, fill, 4.5, n);
      if (n !== "critical") least(p.text, fill, 7, "body text on " + n);
    }
  });
}
test("a tone never relies on colour alone", () => {
  for (const n of toneNames) assert.match(glyph[n], /^[^\p{Extended_Pictographic}]+$/u, n);
  for (const s of Object.values(agentStates)) assert.match(s.label, /^[A-Z][a-z ]+$/);
  for (const f of Object.values(families)) {
    assert.ok(toneNames.includes(f.bar));
    assert.ok(f.heading in text);
  }
});
