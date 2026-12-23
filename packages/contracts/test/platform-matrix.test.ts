// The matrix of platform roles has two forms: the record that the owner approved, and the file that
// the administration API decides with. This holds the two together, cell by cell.
import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
const read = (path: string) => readFileSync(new URL("../" + path, import.meta.url), "utf8");
interface Matrix {
  roles: Record<string, { title: string; column: string; console_id: string }>;
  elevated_roles: string[];
  exclusions: { roles: string[]; waivable: string }[];
  verbs: Record<string, string>;
  rows: {
    row: number;
    title: string;
    class: string;
    phase: string;
    cells: Record<string, string[]>;
  }[];
  actions: Record<
    string,
    { row?: number; class?: string; cells?: Record<string, string[]>; derived?: string }
  >;
}
const matrix = JSON.parse(read("authz/platform-matrix.v1.json")) as Matrix;
const record = read("../../docs/security/platform-administration.md");
const rows = [...record.matchAll(/^\| (\d+) \| (.+) \|$/gm)].map((m) => [
  m[1]!,
  ...m[2]!.split(" | "),
]);
test("the file holds every row of the record with the same class", () => {
  expect(matrix.rows.map((r) => r.row)).toEqual(Array.from({ length: 52 }, (_, i) => i + 1));
  expect(rows).toHaveLength(52);
  for (const [i, cells] of rows.entries()) {
    const row = matrix.rows[i]!;
    expect([String(row.row), row.title, row.class]).toEqual([
      cells[0],
      cells[1],
      cells[2]!.replace(/[¹²³]/g, ""),
    ]);
  }
});
test("every cell says what the record says", () => {
  const header = record.split("\n").find((l) => l.startsWith("| # | Action | Class |"))!;
  const columns = header
    .split("|")
    .slice(4, -1)
    .map((c) => c.trim());
  const roles = Object.entries(matrix.roles);
  expect(roles.map(([, r]) => r.column)).toEqual(columns);
  const letters = Object.fromEntries(Object.entries(matrix.verbs).map(([k, v]) => [v, k]));
  let checked = 0;
  for (const [i, cells] of rows.entries())
    for (const [c, [role]] of roles.entries()) {
      const text = cells[3 + c]!.replace(/[¹²³]/g, "").trim();
      const expected =
        text === "—"
          ? undefined
          : letters[text]
            ? [letters[text]]
            : text.split(", ").map((x) => letters[x]);
      expect([i + 1, role, matrix.rows[i]!.cells[role]]).toEqual([i + 1, role, expected]);
      checked++;
    }
  expect(checked).toBe(52 * 9);
});
test("an action comes from a row, or it says why it has cells of its own", () => {
  const verbs = Object.keys(matrix.verbs);
  for (const [id, a] of Object.entries(matrix.actions)) {
    expect(id).toMatch(/^[a-z_]+(\.[a-z_]+)*$/);
    if (a.row !== undefined) expect(a.row).toBeGreaterThanOrEqual(1);
    else {
      expect([id, typeof a.derived]).toEqual([id, "string"]);
      expect(Object.keys(matrix.roles)).toEqual(expect.arrayContaining(Object.keys(a.cells!)));
      for (const cell of Object.values(a.cells!))
        expect(verbs).toEqual(expect.arrayContaining(cell));
    }
  }
  // No action covers what row 9, row 29 and row 52 forbid to everybody.
  for (const row of [9, 29, 52]) expect(matrix.rows[row - 1]!.cells).toEqual({});
});
test("the console's names map to the roles one to one", () => {
  const names = Object.values(matrix.roles).map((r) => r.console_id);
  expect(new Set(names).size).toBe(9);
  expect(matrix.elevated_roles.every((r) => r in matrix.roles)).toBe(true);
});
test("an authenticator counts as resistant to phishing only when the list names it", () => {
  const list = JSON.parse(read("authz/staff-authenticators.v1.json")) as {
    phishing_resistant: { acr: string[]; amr: string[] };
  };
  expect(list.phishing_resistant).toEqual({ acr: ["phr"], amr: ["hwk"] });
});
