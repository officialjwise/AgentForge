import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  breakpoints,
  colors,
  contrastRatio,
  globalTokens,
  motion,
  reducedMotionTokens,
  themeTokens,
  themes,
  type ColorTokens,
} from "../src/tokens";

const css = readFileSync(fileURLToPath(new URL("../src/tokens.css", import.meta.url)), "utf8");

/** Returns the text of the block that starts at `marker`, up to the given closing sequence. */
function block(marker: string, close = "\n}"): string {
  const start = css.indexOf(marker);
  expect(start, `block "${marker}" exists in tokens.css`).toBeGreaterThanOrEqual(0);
  return css.slice(start, css.indexOf(close, start));
}

/** Every `--af-*` declaration in a block, with whitespace normalized. */
function declarations(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [, name, value] of text.matchAll(/(--af-[a-z0-9-]+):\s*([^;]+);/g)) {
    expect(out[name!], `${name} declared once`).toBeUndefined();
    out[name!] = value!.replace(/\s+/g, " ").trim();
  }
  return out;
}

const cssBlocks = {
  dark: declarations(block(':root,\n[data-theme="dark"] {')),
  light: declarations(block('[data-theme="light"] {')),
  global: declarations(block("\n:root {")),
  reduced: declarations(block("@media (prefers-reduced-motion: reduce) {", "\n  }")),
};

describe("tokens.css and tokens.ts define the same names and values (FR-BRD-002)", () => {
  for (const theme of themes) {
    it(`${theme} theme`, () => {
      expect(themeTokens[theme]).toEqual(cssBlocks[theme]);
    });
  }

  it("global tokens (typography, spacing, radius, layout, breakpoints, motion, layering)", () => {
    expect(globalTokens).toEqual(cssBlocks.global);
  });

  it("reduced-motion overrides", () => {
    expect(reducedMotionTokens).toEqual(cssBlocks.reduced);
  });

  it("tokens.css declares nothing outside the four mirrored blocks", () => {
    const mirrored =
      Object.keys(cssBlocks.dark).length +
      Object.keys(cssBlocks.light).length +
      Object.keys(cssBlocks.global).length +
      Object.keys(cssBlocks.reduced).length;
    expect([...css.matchAll(/(--af-[a-z0-9-]+):/g)].length).toBe(mirrored);
  });

  it("both themes define every semantic role", () => {
    expect(Object.keys(themeTokens.light).sort()).toEqual(Object.keys(themeTokens.dark).sort());
    for (const role of ["surface", "text", "accent", "border", "border-focus", "success"]) {
      expect(
        Object.keys(themeTokens.dark).some((name) => name.startsWith(`--af-color-${role}`)),
        role,
      ).toBe(true);
    }
  });

  it("covers every required token family", () => {
    for (const prefix of [
      "--af-font-",
      "--af-text-",
      "--af-space-",
      "--af-radius-",
      "--af-breakpoint-",
      "--af-ease-",
      "--af-duration-",
    ]) {
      expect(
        Object.keys(globalTokens).some((name) => name.startsWith(prefix)),
        prefix,
      ).toBe(true);
    }
    for (const prefix of ["--af-color-", "--af-shadow-"]) {
      expect(
        Object.keys(themeTokens.dark).some((name) => name.startsWith(prefix)),
        prefix,
      ).toBe(true);
    }
  });

  it("breakpoints equal the Tailwind CSS 4 defaults the website uses", () => {
    expect(breakpoints).toEqual({
      sm: "40rem",
      md: "48rem",
      lg: "64rem",
      xl: "80rem",
      "2xl": "96rem",
    });
  });
});

describe("reduced-motion equivalents (FR-BRD-004)", () => {
  const motionNames = Object.keys(globalTokens).filter(
    (name) => name.startsWith("--af-ease-") || name.startsWith("--af-duration-"),
  );

  it("every motion token has a reduced-motion value", () => {
    expect(motionNames.length).toBeGreaterThan(0);
    expect(Object.keys(reducedMotionTokens).sort()).toEqual(motionNames.sort());
  });

  it("reduced durations are zero and reduced easing is linear", () => {
    for (const value of Object.values(motion.reduced)) {
      expect(["0ms", "linear"]).toContain(value);
    }
  });
});

describe("WCAG 2.2 AA contrast targets (NFR-WEB-002, NFR-BRD-001)", () => {
  const textSurfaces: (keyof ColorTokens)[] = ["bg", "bgRaised", "surface1", "surface2"];
  const allSurfaces: (keyof ColorTokens)[] = [...textSurfaces, "surface3"];
  for (const theme of themes) {
    const c = colors[theme];
    for (const surface of textSurfaces) {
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
    it(`${theme}: evidence-source colors >= 3:1 against every surface (non-text, SC 1.4.11)`, () => {
      const sources = Object.entries(themeTokens[theme]).filter(([name]) =>
        name.startsWith("--af-color-source-"),
      );
      expect(sources.length).toBe(5);
      for (const [name, value] of sources) {
        for (const surface of allSurfaces) {
          expect(contrastRatio(value, c[surface]), `${name} on ${surface}`).toBeGreaterThanOrEqual(
            3,
          );
        }
      }
    });
    it(`${theme}: focus ring >= 3:1 against every surface (FR-BRD-004)`, () => {
      for (const surface of allSurfaces) {
        expect(contrastRatio(c.borderFocus, c[surface]), surface).toBeGreaterThanOrEqual(3);
      }
    });
  }

  it("contrastRatio matches known reference values", () => {
    expect(contrastRatio("#000000", "#ffffff")).toBeCloseTo(21, 5);
    expect(contrastRatio("#777777", "#ffffff")).toBeCloseTo(4.48, 2);
  });

  it("rejects malformed colors", () => {
    expect(() => contrastRatio("red", "#ffffff")).toThrow();
  });
});
