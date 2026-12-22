// @vitest-environment node
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { MATRIX } from "@/domain/matrix";

/**
 * docs/staff-action-inventory.md is the console's input to 3C. It must name every matrix row once,
 * with the class the record gives it, so the API design starts from the reviewed matrix.
 */
const doc = readFileSync(join(resolve(process.cwd()), "docs/staff-action-inventory.md"), "utf8");
const rows = [...doc.matchAll(/^\| (\d+) \| ([^|]+) \|/gm)].map((m) => ({
  row: Number(m[1]),
  cls: m[2]!.trim(),
}));

/** The record marks "B or C" with a footnote; the inventory spells the footnote out in its row. */
const normal = (cls: string) => cls.replace("²", "").trim();

describe("staff action inventory", () => {
  it("lists every matrix row exactly once, in order", () => {
    expect(rows.map((r) => r.row)).toEqual(MATRIX.map((m) => m.row));
  });

  it("gives each row the class of the record", () => {
    for (const m of MATRIX) {
      const entry = rows.find((r) => r.row === m.row);
      expect(entry?.cls, `row ${m.row}`).toBe(normal(m.cls));
    }
  });

  it("states the retry and step-up rules 3E-4 depends on", () => {
    expect(doc).toContain("Idempotency-Key");
    expect(doc).toContain("auth.step_up_required");
    expect(doc).toMatch(/never decides by itself/);
  });
});
