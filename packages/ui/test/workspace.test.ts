import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { contrastRatio, themeTokens } from "../src/tokens";

/**
 * The workspace surface (src/workspace.css) is an opt-in override of the dark theme for authenticated
 * products. This test reads the CSS itself, so a value edit cannot silently drop below the contrast
 * targets that tokens.test.ts enforces for the brand themes (primary text 7:1, secondary and status
 * text 4.5:1, focus ring 3:1) on every workspace surface.
 */
const css = readFileSync(new URL("../src/workspace.css", import.meta.url), "utf8");

function block(selector: string): Record<string, string> {
  const start = css.indexOf(selector);
  expect(start, `selector ${selector} present`).toBeGreaterThanOrEqual(0);
  const body = css.slice(css.indexOf("{", start) + 1, css.indexOf("}", start));
  const out: Record<string, string> = {};
  for (const match of body.matchAll(/(--af-[a-z0-9-]+):\s*([^;]+);/g))
    out[match[1]!] = match[2]!.trim();
  return out;
}

const dark = block('html[data-surface="workspace"][data-theme="dark"]');
const light = block('html[data-surface="workspace"][data-theme="light"]');
const isHex = (v: string | undefined): v is string => /^#[0-9a-f]{6}$/i.test(v ?? "");

const surfaces = [
  "--af-color-bg",
  "--af-color-bg-raised",
  "--af-color-surface-1",
  "--af-color-surface-2",
  "--af-color-surface-3",
] as const;

describe("workspace dark surface", () => {
  it("only overrides roles that tokens.css defines, plus the documented accent fill", () => {
    const known = new Set(Object.keys(themeTokens.dark));
    for (const name of Object.keys(dark)) {
      expect(known.has(name) || name === "--af-color-accent-fill", `${name} is a known role`).toBe(
        true,
      );
    }
  });

  it("is lighter than the near-black marketing theme (a semi-dark canvas, not a black expanse)", () => {
    expect(isHex(dark["--af-color-bg"])).toBe(true);
    const lum = (hex: string) => contrastRatio(hex, "#000000");
    expect(lum(dark["--af-color-bg"]!)).toBeGreaterThan(lum(themeTokens.dark["--af-color-bg"]!));
  });

  it.each(surfaces)("keeps text at 7:1 and secondary text at 4.5:1 on %s", (surface) => {
    const bg = dark[surface]!;
    expect(isHex(bg)).toBe(true);
    expect(contrastRatio(dark["--af-color-text"]!, bg)).toBeGreaterThanOrEqual(7);
    expect(contrastRatio(dark["--af-color-text-muted"]!, bg)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(dark["--af-color-text-subtle"]!, bg)).toBeGreaterThanOrEqual(4.5);
  });

  it.each(surfaces)(
    "keeps accent, status and ember colors at 4.5:1 and the focus ring at 3:1 on %s",
    (surface) => {
      const bg = dark[surface]!;
      for (const role of [
        "accent",
        "accent-strong",
        "success",
        "warning",
        "danger",
        "info",
        "ember",
      ]) {
        const value =
          dark[`--af-color-${role}`] ??
          themeTokens.dark[`--af-color-${role}` as keyof typeof themeTokens.dark];
        expect(contrastRatio(String(value), bg), `${role} on ${surface}`).toBeGreaterThanOrEqual(
          4.5,
        );
      }
      expect(contrastRatio(dark["--af-color-border-focus"]!, bg)).toBeGreaterThanOrEqual(3);
    },
  );

  it("keeps the primary action readable: on-accent text on the accent fill at 4.5:1", () => {
    expect(
      contrastRatio(dark["--af-color-on-accent"]!, dark["--af-color-accent-fill"]!),
    ).toBeGreaterThanOrEqual(4.5);
    expect(
      contrastRatio(dark["--af-color-on-accent"]!, dark["--af-color-accent-strong"]!),
    ).toBeGreaterThanOrEqual(4.5);
  });
});

describe("workspace light surface", () => {
  it("fills the primary action with a color white text can sit on at 4.5:1", () => {
    expect(
      contrastRatio(
        String(themeTokens.light["--af-color-on-accent"]),
        light["--af-color-accent-fill"]!,
      ),
    ).toBeGreaterThanOrEqual(4.5);
  });
});

describe("workspace geometry and density", () => {
  it("defines comfortable and compact density with a smaller compact row", () => {
    const base = block('html[data-surface="workspace"] {');
    const compact = block('html[data-surface="workspace"][data-density="compact"]');
    const rem = (v: string) => Number.parseFloat(v);
    expect(rem(compact["--af-row-height"]!)).toBeLessThan(rem(base["--af-row-height"]!));
    expect(rem(compact["--af-control-height"]!)).toBeLessThan(rem(base["--af-control-height"]!));
    expect(rem(compact["--af-panel-padding"]!)).toBeLessThan(rem(base["--af-panel-padding"]!));
  });
});
