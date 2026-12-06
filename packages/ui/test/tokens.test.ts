import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { colors, contrastRatio, cssVarNames, themes, type ColorTokens } from "../src/tokens";

const css = readFileSync(fileURLToPath(new URL("../src/tokens.css", import.meta.url)), "utf8");

function themeBlock(theme: string): string {
  const selector = theme === "dark" ? ':root,\n[data-theme="dark"]' : '[data-theme="light"]';
  const start = css.indexOf(`${selector} {`);
  expect(start, `theme block for ${theme}`).toBeGreaterThanOrEqual(0);
  return css.slice(start, css.indexOf("\n}", start));
}

describe("tokens.css and tokens.ts stay in sync", () => {
  for (const theme of themes) {
    it(`${theme} theme values match`, () => {
      const block = themeBlock(theme);
      for (const [key, varName] of Object.entries(cssVarNames)) {
        const match = block.match(new RegExp(`${varName}:\\s*(#[0-9a-fA-F]{6});`));
        expect(match, `${varName} in ${theme}`).not.toBeNull();
        expect(match![1]!.toLowerCase()).toBe(colors[theme][key as keyof ColorTokens]);
      }
    });
  }
});

describe("WCAG 2.2 AA contrast targets", () => {
  const surfaces: (keyof ColorTokens)[] = ["bg", "bgRaised", "surface1", "surface2"];
  for (const theme of themes) {
    const c = colors[theme];
    for (const surface of surfaces) {
      it(`${theme}: primary text on ${surface} >= 7:1`, () => {
        expect(contrastRatio(c.text, c[surface])).toBeGreaterThanOrEqual(7);
      });
      it(`${theme}: muted and subtle text on ${surface} >= 4.5:1`, () => {
        expect(contrastRatio(c.textMuted, c[surface])).toBeGreaterThanOrEqual(4.5);
        expect(contrastRatio(c.textSubtle, c[surface])).toBeGreaterThanOrEqual(4.5);
      });
      it(`${theme}: accent and status colors usable as text on ${surface} (>= 4.5:1)`, () => {
        for (const key of ["accent", "ember", "success", "warning", "danger", "info"] as const) {
          expect(contrastRatio(c[key], c[surface]), key).toBeGreaterThanOrEqual(4.5);
        }
      });
    }
  }

  it("contrastRatio matches known reference values", () => {
    expect(contrastRatio("#000000", "#ffffff")).toBeCloseTo(21, 5);
    expect(contrastRatio("#777777", "#ffffff")).toBeCloseTo(4.48, 2);
  });

  it("rejects malformed colors", () => {
    expect(() => contrastRatio("red", "#ffffff")).toThrow();
  });
});
