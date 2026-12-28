import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { fixtureValues } from "../fixture-values";

/**
 * Fixture and production isolation, checked statically. The integrated build aliases
 * `@/preview/runtime` to `src/preview/disabled.ts` (next.config.ts); that only keeps fixtures out of
 * the bundle if no other path reaches them. The built bundle itself is checked by
 * e2e/integrated.spec.ts.
 */
// Vitest runs with the package (apps/admin) as its working directory.
const ROOT = resolve(process.cwd());
const SRC = join(ROOT, "src");

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? files(path) : /\.(ts|tsx)$/.test(name) ? [path] : [];
  });
}

const sources = files(SRC).map((path) => ({
  path: relative(SRC, path),
  text: readFileSync(path, "utf8"),
}));

describe("fixture isolation", () => {
  it("reaches preview code from outside src/preview only through @/preview/runtime", () => {
    const offenders = sources
      .filter((f) => !f.path.startsWith("preview/"))
      .flatMap((f) =>
        [...f.text.matchAll(/from\s+["']([^"']+)["']/g)]
          .map((m) => m[1]!)
          .filter(
            (spec) => /(^@\/preview\/|\/preview\/)/.test(spec) && spec !== "@/preview/runtime",
          )
          .map((spec) => `${f.path}: ${spec}`),
      );
    expect(offenders).toEqual([]);
  });

  it("keeps the domain rules free of preview data", () => {
    const domain = sources.filter((f) => f.path.startsWith("domain/"));
    expect(domain.length).toBeGreaterThan(0);
    for (const f of domain) expect(f.text, f.path).not.toMatch(/from\s+["'][^"']*preview/);
  });

  it("aliases the runtime and the screens to stubs in every build that is not the fixture preview", () => {
    const config = readFileSync(join(ROOT, "next.config.ts"), "utf8");
    expect(config).toMatch(/AF_ADMIN_FIXTURE_PREVIEW === "1"/);
    expect(config).toMatch(
      /resolveAlias:\s*\{\s*"@\/preview\/runtime":\s*"\.\/src\/preview\/disabled\.ts",\s*"@\/screens":\s*"\.\/src\/screens-disabled\.ts",?\s*\}/,
    );
    const stub = readFileSync(join(SRC, "screens-disabled.ts"), "utf8");
    expect([...stub.matchAll(/^import\s+(type\s+)?/gm)].every((m) => m[1])).toBe(true);
  });

  it("gives the stub only type imports, so it carries no fixture module", () => {
    const stub = readFileSync(join(SRC, "preview/disabled.ts"), "utf8");
    const imports = [...stub.matchAll(/^import\s+(type\s+)?/gm)];
    expect(imports.length).toBeGreaterThan(0);
    for (const m of imports)
      expect(m[1], "every import in disabled.ts is a type import").toBeTruthy();
    expect(stub).not.toMatch(/export\s+\*\s+from/);
  });

  it("stubs every export of the runtime", async () => {
    const real = await import("@/preview/runtime");
    const stub = await import("@/preview/disabled");
    expect(Object.keys(stub).sort()).toEqual(Object.keys(real).sort());
  });

  it("returns nothing from the stub and refuses every action", async () => {
    const stub = await import("@/preview/disabled");
    expect(stub.PREVIEW_ENABLED).toBe(false);
    expect(stub.PERSONAS).toEqual([]);
    expect(stub.WORKERS).toEqual([]);
    expect(stub.FIXTURE_SNAPSHOT).toBe("");
    expect(stub.usePreviewState()).toBeNull();
    expect(() =>
      (stub.actions.approve as (id: string, r: string) => unknown)("APR-1", "reason"),
    ).toThrow(/not part of the integrated build/);
  });

  it("renders the live console before any preview screen when the build is not the fixture preview", () => {
    for (const [file, live] of [
      ["components/shell/ConsoleRoot.tsx", "LiveConsole"],
      ["components/auth/AuthGate.tsx", "LiveAuth"],
    ] as const) {
      const text = sources.find((f) => f.path === file)!.text;
      const gate = text.search(
        new RegExp(
          `if \\(ADMIN_MODE !== "fixture-preview" \\|\\| !PREVIEW_ENABLED\\)\\s*return <${live}[ >]`,
        ),
      );
      expect(gate, file).toBeGreaterThan(-1);
      expect(text.search(/return <(PreviewConsole|AuthFlow)\b/), file).toBeGreaterThan(gate);
    }
  });

  it("keeps the live console free of the preview, the screens and the simulated decisions", () => {
    const live = sources.filter(
      (f) =>
        f.path.startsWith("components/live/") ||
        f.path.startsWith("api/") ||
        f.path === "components/shell/Frame.tsx",
    );
    expect(live.length).toBeGreaterThan(8);
    for (const f of live)
      expect(f.text, f.path).not.toMatch(
        /from\s+["'][^"']*(preview|screens|domain\/decide|shell\/Shell)["'/]/,
      );
  });

  it("keeps the persona selector and the preview's labels in src/preview, out of the integrated build", () => {
    // The integrated build replaces ./runtime with ./disabled, so text that lives only in
    // src/preview (other than the stub) cannot reach its bundle; scripts/scan-bundles.mjs and
    // e2e/integrated.spec.ts check the built output.
    for (const label of [
      "Preview tools",
      "Preview persona",
      "Isolated fixture preview",
      "Synthetic preview data",
    ]) {
      const holders = sources.filter((f) => f.text.includes(label)).map((f) => f.path);
      expect(holders.length, label).toBeGreaterThan(0);
      for (const path of holders) {
        expect(
          path.startsWith("preview/") && path !== "preview/disabled.ts",
          `${label} in ${path}`,
        ).toBe(true);
      }
    }
  });

  it("imports screens, the shell and the walkthroughs only through @/screens", () => {
    // The integrated build aliases @/screens to a stub, so a direct import would put a screen, and
    // the preview's copy in it, back into that bundle.
    const direct =
      /from\s+["'](@\/components\/screens\/|@\/components\/shell\/Shell|@\/components\/auth\/AuthFlow|\.\/AuthFlow|\.\/Shell)["']/;
    const offenders = sources
      .filter(
        (f) =>
          f.path.startsWith("app/") ||
          ["components/auth/AuthGate.tsx", "components/shell/ConsoleRoot.tsx"].includes(f.path),
      )
      .filter((f) => direct.test(f.text))
      .map((f) => f.path);
    expect(offenders).toEqual([]);
  });

  it("writes no value of the synthetic dataset into code outside src/preview", () => {
    // A literal copied from a fixture into a screen would reach the integrated bundle even though
    // the runtime is stubbed. This catches it without a build; e2e/integrated.spec.ts checks the
    // built output itself, with the same list.
    const values = fixtureValues();
    expect(values.length).toBeGreaterThan(100);
    const offenders = sources
      .filter((s) => !s.path.startsWith("preview/"))
      .flatMap((s) => values.filter((v) => s.text.includes(v)).map((v) => `${s.path}: ${v}`));
    expect(offenders).toEqual([]);
  });
});
