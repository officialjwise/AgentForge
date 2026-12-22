import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { MATRIX, participates, verbsFor, verbsOf } from "@/domain/matrix";
import { ROLE_IDS } from "@/domain/roles";

/**
 * The console's matrix is a transcription of docs/security/platform-administration.md section 6,
 * the reviewed source until 3C publishes its versioned matrix file. This test parses the document
 * and fails on any difference, cell by cell, so the two cannot drift silently.
 */
// Vitest runs with the package (apps/admin) as its working directory.
const DOC = resolve(process.cwd(), "../../docs/security/platform-administration.md");
const HEADER = [
  "Owner",
  "Super",
  "Infra",
  "Security",
  "Finance",
  "AI Ops",
  "Release",
  "Support",
  "Auditor",
];

function documentMatrix() {
  const text = readFileSync(DOC, "utf8");
  const start = text.indexOf("## 6. Permission matrix");
  const end = text.indexOf("\n## 7.", start);
  expect(start, "section 6 heading").toBeGreaterThan(-1);
  const section = text.slice(start, end);
  const lines = section.split("\n").filter((l) => l.startsWith("|"));
  const header = lines[0]!
    .split("|")
    .slice(1, -1)
    .map((c) => c.trim());
  const rows = lines
    .filter((l) => /^\|\s*\d+\s*\|/.test(l))
    .map((l) => {
      const cells = l
        .split("|")
        .slice(1, -1)
        .map((c) => c.trim());
      return { row: Number(cells[0]), action: cells[1]!, cls: cells[2]!, cells: cells.slice(3) };
    });
  return { header, rows };
}

describe("permission matrix", () => {
  const doc = documentMatrix();

  it("has the role columns in the console's role order", () => {
    expect(doc.header.slice(3)).toEqual(HEADER);
    expect(ROLE_IDS).toHaveLength(HEADER.length);
  });

  it("has rows 1 to 52, in order, in both the document and the console", () => {
    const numbers = Array.from({ length: 52 }, (_, i) => i + 1);
    expect(doc.rows.map((r) => r.row)).toEqual(numbers);
    expect(MATRIX.map((r) => r.row)).toEqual(numbers);
  });

  it.each(Array.from({ length: 52 }, (_, i) => i + 1))(
    "row %i matches the document cell by cell",
    (n) => {
      const fromDoc = doc.rows.find((r) => r.row === n)!;
      const fromCode = MATRIX.find((r) => r.row === n)!;
      expect(fromCode.action).toBe(fromDoc.action);
      expect(fromCode.cls).toBe(fromDoc.cls);
      expect(ROLE_IDS.map((role) => fromCode.cells[role])).toEqual(fromDoc.cells);
    },
  );
});

describe("cell parsing", () => {
  it("reads combined verbs and drops footnote marks", () => {
    expect([...verbsOf("P, A")].sort()).toEqual(["A", "P"]);
    expect([...verbsOf("R¹")]).toEqual(["R"]);
    expect([...verbsOf("R³")]).toEqual(["R"]);
    expect([...verbsOf("rot")]).toEqual(["rot"]);
    expect(verbsOf("—").size).toBe(0);
  });

  it("treats the bootstrap and recovery ceremony as participation without an API verb", () => {
    expect(verbsOf("section 7, 8").size).toBe(0);
    expect(verbsFor(["platform_owner"], 51).size).toBe(0);
    expect(participates(["platform_owner"], 51)).toBe(true);
    expect(participates(["super_admin"], 51)).toBe(false);
  });

  it("gives no role any verb on the class D rows", () => {
    for (const row of [9, 29, 52]) {
      for (const role of ROLE_IDS)
        expect(verbsFor([role], row).size, `${role} on row ${row}`).toBe(0);
    }
  });

  it("lets no role read signing keys (row 42): only rotation exists", () => {
    for (const role of ROLE_IDS) expect(verbsFor([role], 42).has("R"), role).toBe(false);
    expect([...verbsFor(["security_admin"], 42)]).toEqual(["rot"]);
  });

  it("gives the Platform Auditor no mutating verb on any row", () => {
    for (const m of MATRIX) {
      const verbs = verbsFor(["platform_auditor"], m.row);
      for (const v of ["W", "X", "A", "K", "rot"] as const)
        expect(verbs.has(v), `row ${m.row} ${v}`).toBe(false);
    }
    // Row 50: the Auditor proposes an audit export but never approves one.
    expect([...verbsFor(["platform_auditor"], 50)]).toEqual(["P"]);
  });
});
