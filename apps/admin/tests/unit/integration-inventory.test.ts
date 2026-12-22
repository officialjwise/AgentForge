// @vitest-environment node
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * docs/3e-4-integration-inventory.md must name every route, every stand-in export and every preview
 * action, so 3E-4 restores the whole console and nothing is left behind a stand-in.
 */
const APP = resolve(process.cwd());
const SRC = join(APP, "src");
const doc = readFileSync(join(APP, "docs/3e-4-integration-inventory.md"), "utf8");

function pages(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return pages(path);
    return name === "page.tsx" ? [path] : [];
  });
}

const route = (file: string) =>
  `/${relative(join(SRC, "app"), file)}`
    .replace(/\/page\.tsx$/, "")
    .replace(/\/\([^)]+\)/g, "")
    .replace(/^$/, "/") || "/";

const exportsOf = (file: string) =>
  [...readFileSync(join(SRC, file), "utf8").matchAll(/^export const ([A-Za-z_]+)/gm)].map(
    (m) => m[1]!,
  );

describe("3E-4 integration inventory", () => {
  it("lists every route", () => {
    const routes = pages(join(SRC, "app")).map(route);
    expect(routes.length).toBeGreaterThan(15);
    for (const r of routes) expect(doc, r).toContain(`\`${r}\``);
  });

  it("lists every stand-in of the integrated build", () => {
    for (const name of [...exportsOf("screens-disabled.ts"), ...exportsOf("preview/disabled.ts")])
      expect(doc, name).toContain(`\`${name}\``);
  });

  it("lists every action of the preview store", () => {
    const store = readFileSync(join(SRC, "preview/store.ts"), "utf8");
    const fns = [...store.matchAll(/^export function ([A-Za-z]+)/gm)].map((m) => m[1]!);
    expect(fns.length).toBeGreaterThan(30);
    for (const fn of fns) expect(doc, fn).toContain(`\`${fn}\``);
  });

  it("says the integrated build is not a working console", () => {
    expect(doc).toContain("**not a working administration console**");
  });
});
