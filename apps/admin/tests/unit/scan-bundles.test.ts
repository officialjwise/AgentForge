// @vitest-environment node
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const SCRIPT = fileURLToPath(new URL("../../scripts/scan-bundles.mjs", import.meta.url));
const LABEL = "Isolated fixture preview";
const NEXT = "../node_modules/next/dist/esm/server/server-utils.js";
const PRIMITIVES = "../../packages/ui/src/react/primitives.tsx";

let app: string;
beforeEach(() => {
  app = mkdtempSync(join(tmpdir(), "scan-bundles-"));
  for (const dir of [".next-integrated", ".next-preview"])
    for (const part of ["static", "server"]) {
      mkdirSync(join(app, dir, part), { recursive: true });
      writeFileSync(join(app, dir, part, "app.js"), dir === ".next-preview" ? "Lumen Grid" : "ok");
    }
});
afterEach(() => rmSync(app, { recursive: true, force: true }));

/** The scan's exit code with one more file in the integrated server. */
function scan(name: string, text: string) {
  writeFileSync(join(app, ".next-integrated", "server", name), text);
  return spawnSync(process.execPath, [SCRIPT], { cwd: app }).status;
}
const map = (files: Record<string, string>) =>
  JSON.stringify({ sources: Object.keys(files), sourcesContent: Object.values(files) });

describe("scan-bundles", () => {
  it("passes a clean build and the two known texts in their own source maps", () => {
    expect(scan("a.js", "ok")).toBe(0);
    expect(scan("a.js.map", map({ [NEXT]: "Simulate a match", [PRIMITIVES]: LABEL }))).toBe(0);
    const sections = { sections: [{ map: JSON.parse(map({ [NEXT]: "Simulate a match" })) }] };
    expect(scan("a.js.map", JSON.stringify(sections))).toBe(0);
  });

  it.each([
    ["the same text in code that runs", "a.js", "Simulate a match"],
    ["the same text from another file", "a.js.map", map({ "src/preview/x.ts": "Simulate it" })],
    ["a second file beside a known one", "a.js.map", map({ [PRIMITIVES]: LABEL, "z.tsx": LABEL })],
    ["the other text in a known file", "a.js.map", map({ [PRIMITIVES]: "Simulate it" })],
    ["sample data in a known file", "a.js.map", map({ [PRIMITIVES]: "Northwind Labs" })],
    ["a source map that cannot be read", "a.js.map", "not JSON: Simulate it"],
  ])("still refuses %s", (_, name, text) => {
    expect(scan(name, text)).toBe(1);
  });
});
