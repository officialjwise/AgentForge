import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";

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

  it("aliases the runtime to the stub in every build that is not the fixture preview", () => {
    const config = readFileSync(join(ROOT, "next.config.ts"), "utf8");
    expect(config).toMatch(/AF_ADMIN_FIXTURE_PREVIEW === "1"/);
    expect(config).toMatch(
      /resolveAlias:\s*\{\s*"@\/preview\/runtime":\s*"\.\/src\/preview\/disabled\.ts"\s*\}/,
    );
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

  it("renders the unavailable state before any screen when the build is not the fixture preview", () => {
    for (const file of ["components/shell/ConsoleRoot.tsx", "components/auth/AuthGate.tsx"]) {
      const text = sources.find((f) => f.path === file)!.text;
      expect(text, file).toMatch(
        /if \(ADMIN_MODE !== "fixture-preview" \|\| !PREVIEW_ENABLED\) return <IntegratedUnavailable \/>/,
      );
    }
  });

  it("defines the preview tools menu only in the shell, which only the fixture-preview branch renders", () => {
    const withMenu = sources.filter((f) => f.text.includes("Preview tools")).map((f) => f.path);
    expect(withMenu).toEqual(["components/shell/Shell.tsx"]);
    const importers = sources
      .filter((f) =>
        /from\s+["'](\.\/Shell|\.\.\/shell\/Shell|@\/components\/shell\/Shell)["']/.test(f.text),
      )
      .map((f) => f.path);
    expect(importers).toEqual(["components/shell/ConsoleRoot.tsx"]);
  });

  it("writes no value of the synthetic dataset into code outside src/preview", async () => {
    // A literal copied from a fixture into a screen would reach the integrated bundle even though
    // the runtime is stubbed. This catches it without a build; e2e/integrated.spec.ts checks the
    // built output itself.
    const f = await import("../../src/preview/fixtures");
    const ops = await import("../../src/preview/fixtures-ops");
    const values = [
      ...f.STAFF.flatMap((p) => [p.name, p.email]),
      ...f.ORGANIZATIONS.flatMap((o) => [o.id, o.name]),
      ...f.APPROVALS.map((a) => a.id),
      ...f.TICKETS.map((t) => t.id),
      ...ops.WORKERS.map((w) => w.id),
      ...ops.SECURITY_EVENTS.map((e) => e.id),
      ...ops.INVOICES.map((i) => i.id),
    ].filter((v): v is string => typeof v === "string" && v.length >= 6);
    expect(values.length).toBeGreaterThan(20);
    const offenders = sources
      .filter((s) => !s.path.startsWith("preview/"))
      .flatMap((s) => values.filter((v) => s.text.includes(v)).map((v) => `${s.path}: ${v}`));
    expect(offenders).toEqual([]);
  });
});
