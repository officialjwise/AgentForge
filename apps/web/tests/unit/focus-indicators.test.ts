import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Every control that hides its own focus outline must get a replacement indicator drawn in a colour
 * that reaches 3:1 against the surface (WCAG 2.2 AA, 1.4.11). The translucent accent tokens
 * (accent-line, accent-soft) do not: the palette field and the composer used accent-line, which
 * measured 1.75:1 to 1.94:1.
 */
const css = readFileSync(join(process.cwd(), "src/app/globals.css"), "utf8").replace(
  /\/\*[\s\S]*?\*\//g,
  "",
);
const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({
  selector: m[1]!.trim().replace(/\s+/g, " "),
  body: m[2]!,
}));
const SOLID =
  /var\(--af-color-border-focus\)|var\(--af-color-focus, var\(--af-color-accent\)\)|var\(--af-color-accent\)/;

/** The control that hides its outline, and the rule that draws its indicator instead. */
const REPLACEMENT: Record<string, string> = {
  ".more-link:focus-visible": ".more-tile:has(.more-link:focus-visible)",
  ".palette-input input:focus-visible": ".palette-input:focus-within",
  ".composer-input:focus-visible": ".composer-card:focus-within",
  ".talk-control:focus-visible": ".talk-control:focus-visible > svg",
};

describe("focus indicators", () => {
  it("finds the stylesheet's rules (the checks below depend on it)", () => {
    expect(rules.length).toBeGreaterThan(200);
  });

  it("every control that hides its outline on focus has a known replacement indicator", () => {
    const hidden = rules
      .filter((r) => /:focus(-visible)?\b/.test(r.selector) && /outline:\s*none/.test(r.body))
      .map((r) => r.selector);
    expect(hidden.length).toBeGreaterThan(0);
    for (const s of hidden) expect(Object.keys(REPLACEMENT), s).toContain(s);
  });

  it("each replacement draws its indicator in a colour that reaches 3:1", () => {
    for (const [control, replacement] of Object.entries(REPLACEMENT)) {
      const r = rules.filter(
        (x) => x.selector === replacement && /(border-color|outline):/.test(x.body),
      );
      expect(r.length, `${control} -> ${replacement}`).toBeGreaterThan(0);
      for (const x of r)
        expect(x.body.match(/(?:border-color|outline):[^;]+/g)!.join(" "), replacement).toMatch(
          SOLID,
        );
    }
  });

  it("the default focus outline, which every other control keeps, is solid", () => {
    const base = rules.find((r) => r.selector === ":focus-visible");
    expect(base?.body).toMatch(/outline:\s*2px solid var\(--af-color-border-focus\)/);
  });
});
