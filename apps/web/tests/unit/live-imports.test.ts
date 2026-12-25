import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * The live app must not reach the sample preview (apps/web/CLAUDE.md): no live route, and nothing
 * it imports, may import from `src/preview`, `src/fixtures` or `src/data/preview`. This walks the
 * import graph from every live entry point, so a shared module that starts importing the preview
 * fails here, before the isolation run of the integrated build.
 */

const SRC = resolve(__dirname, "../../src");
const FORBIDDEN = ["preview", "fixtures", "data/preview"].map((p) => join(SRC, p));
const EXTENSIONS = [".ts", ".tsx", ".live.tsx", "/index.ts", "/index.tsx"];

function files(dir: string, keep: (path: string) => boolean): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return files(path, keep);
    return keep(path) ? [path] : [];
  });
}

/** Modules shared by the preview and the live app, which therefore must hold no sample data. */
const SHARED = [
  "lib/settings-sections.ts",
  "components/settings/SettingsFrame.tsx",
  "components/settings/settings-context.tsx",
  "components/settings/layout.tsx",
  "components/settings/links.tsx",
  "components/workspace/controls.tsx",
  "components/workspace/page-parts.tsx",
  "components/shell/ShellFrame.tsx",
  "components/shell/sidebar-parts.tsx",
].map((p) => join(SRC, p));

/** The live entry points: live routes, the shared root files, the live components and SHARED. */
function entryPoints(): string[] {
  return [
    ...files(join(SRC, "app/(live)"), (p) => p.endsWith(".live.tsx")),
    join(SRC, "app/layout.tsx"),
    join(SRC, "app/page.tsx"),
    join(SRC, "app/not-found.tsx"),
    ...files(join(SRC, "components/live"), (p) => /\.tsx?$/.test(p)),
    ...SHARED,
  ];
}

function resolveImport(from: string, specifier: string): string | null {
  let base: string;
  if (specifier.startsWith("@/")) base = join(SRC, specifier.slice(2));
  else if (specifier.startsWith(".")) base = resolve(dirname(from), specifier);
  else return null; // A package: not this app's source.
  if (existsSync(base) && statSync(base).isFile()) return base;
  for (const ext of EXTENSIONS) if (existsSync(base + ext)) return base + ext;
  return null;
}

/** `import … from "x"`, `export … from "x"`, a bare `import "x"`, and `import("x")`. */
const IMPORT =
  /(?:import|export)\s[^;]*?from\s+["']([^"']+)["']|import\s+["']([^"']+)["']|import\(\s*["']([^"']+)["']\s*\)/g;

/** Every app file the entry points reach, with the chain that reached it. */
function reach(entries: readonly string[]): Map<string, string[]> {
  const seen = new Map<string, string[]>();
  const queue: [string, string[]][] = entries.map((e) => [e, [e]]);
  while (queue.length) {
    const [file, chain] = queue.shift()!;
    if (seen.has(file)) continue;
    seen.set(file, chain);
    for (const m of readFileSync(file, "utf8").matchAll(IMPORT)) {
      const next = resolveImport(file, (m[1] ?? m[2] ?? m[3])!);
      if (next && !seen.has(next)) queue.push([next, [...chain, next]]);
    }
  }
  return seen;
}

describe("the live app's imports", () => {
  it("find the live entry points", () => {
    const entries = entryPoints();
    expect(entries.length).toBeGreaterThan(5);
    for (const e of entries) expect(existsSync(e)).toBe(true);
  });

  it("never reach the sample preview, its fixtures or its data", () => {
    const reached = reach(entryPoints());
    const leaks = [...reached.entries()]
      .filter(([file]) => FORBIDDEN.some((f) => file === `${f}.ts` || file.startsWith(`${f}/`)))
      .map(([, chain]) => chain.map((p) => relative(SRC, p)).join(" → "));
    expect(leaks).toEqual([]);
  });

  it("hold none of the sample markers that the isolation run looks for in the build", () => {
    // The same list as e2e/isolation.spec.ts, read from there, so that hosted CI, which runs no
    // isolation build, notices a sample address or label in live source too.
    const spec = readFileSync(resolve(__dirname, "../../e2e/isolation.spec.ts"), "utf8");
    const list = /const needles = \[([^\]]*)\]/.exec(spec)?.[1] ?? "";
    const needles = [...list.matchAll(/"([^"]+)"/g)].map((m) => m[1]!);
    expect(needles.length).toBeGreaterThan(5);
    expect(needles).toContain("example.test");
    const found = [...reach(entryPoints()).keys()].flatMap((file) => {
      const text = readFileSync(file, "utf8");
      return needles.filter((n) => text.includes(n)).map((n) => `${n} in ${relative(SRC, file)}`);
    });
    expect(found).toEqual([]);
  });

  it("would notice an import of the preview", () => {
    // The walker itself: the preview's Settings dialog does reach the preview.
    const reached = reach([join(SRC, "components/settings/SettingsDialog.tsx")]);
    expect([...reached.keys()].some((f) => f.startsWith(join(SRC, "preview") + "/"))).toBe(true);
  });
});
