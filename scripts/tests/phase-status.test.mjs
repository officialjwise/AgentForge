// Tests of scripts/phase-status.mjs: a planted difference in each record must be reported.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { check, parentOf, write } from "../phase-status.mjs";

const STATUSES = {
  Planned: "not started",
  "In progress": "started",
  Built: "merged",
  "Accepted for development": "accepted",
};
const phase = (id, status) => ({ id, line: `Phase ${id}`, status, details: "details.md" });

let root;
const put = (file, text) => {
  mkdirSync(dirname(join(root, file)), { recursive: true });
  writeFileSync(join(root, file), text);
};
const change = (file, from, to) => {
  const text = readFileSync(join(root, file), "utf8");
  assert.ok(text.includes(from), `${file} does not contain "${from}"`);
  put(file, text.replace(from, to));
};
const source = (phases, statuses = STATUSES) =>
  put("docs/planning/phase-status.json", JSON.stringify({ statuses, phases }));
const PHASES = [
  phase("0A", "Built"),
  phase("1", "In progress"),
  phase("1A", "Accepted for development"),
  phase("1D-P", "In progress"),
  phase("2", "Planned"),
  phase("5", "In progress"),
  phase("5A.1", "Built"),
];

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "phase-status-"));
  put("details.md", "");
  source(PHASES);
  put(
    "README.md",
    "before\n<!-- roadmap: written by scripts/phase-status.mjs, do not edit by hand -->\n<!-- /roadmap -->\nafter\n",
  );
  const records = [
    "| Phase | Prompt | Status |",
    "|---|---|---|",
    "| 0A | a | **Implemented** (merged) |",
    "| 1 | b | Verified in part, 1D-P In progress |",
    "| 1A | c | Implemented |",
    "| 1D-P | d | In progress |",
    "| 2 | e | Planned |",
    "| 2A | f | Planned |",
    "| 5 | g | In progress (5A.1 only) |",
    "| 5A | h | In progress (5A.1 only) |",
    "| DF-1 | i | Planned |",
    "",
  ].join("\n");
  put("prompts/PHASE-INDEX.md", records);
  put("ROADMAP.md", records);
  put(
    "docs/planning/current.md",
    [
      "## Status matrix",
      "",
      "| Phase | Local | Pushed | Merged | Accepted |",
      "|---|---|---|---|---|",
      "| 0A website | | | PR #1 | Not recorded as accepted |",
      "| 1A core | | | PR #2 | Yes, 2026-12-07 |",
      "| 1D-P speed | | | | No |",
      "| 5A.1 rules | | | PR #3 | No |",
      "",
      "## Next",
      "",
    ].join("\n"),
  );
  write(root);
});
afterEach(() => rmSync(root, { recursive: true }));

const reports = (pattern) => {
  const problems = check(root);
  assert.ok(
    problems.some((problem) => pattern.test(problem)),
    `nothing matches ${pattern}: ${JSON.stringify(problems)}`,
  );
};

test("records that agree give no problem, and the text around the table stays", () => {
  assert.deepEqual(check(root), []);
  const readme = readFileSync(join(root, "README.md"), "utf8");
  assert.ok(readme.startsWith("before\n") && readme.endsWith("after\n"));
  assert.match(readme, /\| \*\*1\*\* \| Phase 1 \| In progress \|/);
  assert.match(readme, /\| 1D-P \| Phase 1D-P \| In progress \|/);
  write(root);
  assert.equal(readFileSync(join(root, "README.md"), "utf8"), readme);
});

test("a status changed by hand in the README is reported", () => {
  change("README.md", "| Phase 2 | Planned |", "| Phase 2 | Built |");
  reports(/^README\.md: not in .*Phase 2 \| Built/);
});

test("a status changed only in the status file is reported for the README and the records", () => {
  source(PHASES.map((entry) => (entry.id === "2" ? phase("2", "In progress") : entry)));
  reports(/^README\.md: missing: .*Phase 2 \| In progress/);
  reports(/^ROADMAP\.md: phase 2 says "Planned"/);
  reports(/^prompts\/PHASE-INDEX\.md: phase 2 says "Planned"/);
});

test("rows in another order, and a missing mark, are reported", () => {
  const readme = readFileSync(join(root, "README.md"), "utf8");
  const lines = readme.split("\n");
  const at = lines.findIndex((line) => line.startsWith("| 1A "));
  [lines[at], lines[at + 1]] = [lines[at + 1], lines[at]];
  put("README.md", lines.join("\n"));
  reports(/another order/);
  put("README.md", readme.replace("<!-- /roadmap -->", ""));
  reports(/two roadmap marks/);
  assert.throws(() => write(root), /two roadmap marks/);
});

test("a difference in each of the other records is reported", () => {
  change("prompts/PHASE-INDEX.md", "| 1D-P | d | In progress |", "| 1D-P | d | Planned |");
  reports(/^prompts\/PHASE-INDEX\.md: phase 1D-P says "Planned"/);
  change("ROADMAP.md", "| 0A | a | **Implemented** (merged) |", "| 0A | a | In progress |");
  reports(/^ROADMAP\.md: phase 0A says "In progress"/);
  change("docs/planning/current.md", "Yes, 2026-12-07", "Not yet");
  reports(/^docs\/planning\/current\.md: phase 1A is not accepted/);
  change("docs/planning/current.md", "Not recorded as accepted", "Development only, 2026-12-28");
  reports(/^docs\/planning\/current\.md: phase 0A is accepted/);
});

test("a part that has started and is missing in the status file is reported", () => {
  change("prompts/PHASE-INDEX.md", "| 2A | f | Planned |", "| 2A | f | In progress |");
  reports(/^prompts\/PHASE-INDEX\.md: phase 2A says "In progress", and .* does not have it/);
  change("ROADMAP.md", "| 5A | h | In progress (5A.1 only) |", "| 5A | h | Implemented |");
  reports(/^ROADMAP\.md: phase 5A says "Implemented", but .* has only 5A\.1/);
});

test("a phase with parts is compared as well, except the gate of Phase 1", () => {
  change("ROADMAP.md", "| 5 | g | In progress (5A.1 only) |", "| 5 | g | Implemented |");
  reports(/^ROADMAP\.md: phase 5 says "Implemented"/);
  assert.equal(check(root).length, 1);
});

test("a row that is missing or there twice is reported", () => {
  change("prompts/PHASE-INDEX.md", "| 1A | c | Implemented |\n", "");
  reports(/^prompts\/PHASE-INDEX\.md: phase 1A has no row/);
  change("ROADMAP.md", "| 2 | e | Planned |\n", "| 2 | e | Planned |\n| 2 | e | Planned |\n");
  reports(/^ROADMAP\.md: phase 2 is there twice/);
});

test("a changed meaning of a status in the README is reported", () => {
  change("README.md", "| Built | merged |", "| Built | ready for everybody |");
  reports(/^README\.md: not in .*ready for everybody/);
});

test("a started phase without a row in the matrix, and records without a status, are reported", () => {
  change("docs/planning/current.md", "| 1A core |", "| Something |");
  reports(/phase 1A is "Accepted for development" in .* has no row/);
  change("docs/planning/current.md", "| 1D-P speed |", "| Something else |");
  reports(/phase 1D-P is "In progress" in .* has no row/);
  put("ROADMAP.md", "no table\n");
  reports(/^ROADMAP\.md: phase 2 has no row/);
  put("docs/planning/current.md", "nothing\n");
  reports(/status matrix was not found/);
});

test("mistakes in the status file itself are reported", () => {
  source([...PHASES, phase("2", "Planned")]);
  reports(/phase 2 is there twice/);
  source([{ ...phase("0A", "Finished"), details: "nowhere.md", line: "a | b" }]);
  reports(/unknown status "Finished"/);
  reports(/"nowhere\.md", which does not exist/);
  reports(/needs one line without/);
  source(PHASES, { Planned: "x" });
  reports(/"statuses" must explain exactly/);
});

test("a phase says no more than its parts", () => {
  for (const status of ["Planned", "Built", "Accepted for development"]) {
    source(PHASES.map((entry) => (entry.id === "1" ? phase("1", status) : entry)));
    reports(/phase 1 is ".*", but its parts allow only: In progress/);
  }
});

test("a part belongs to the phase with its number", () => {
  const ids = ["1", "1D-P", "10", "5", "5A.1", "0A"];
  assert.equal(parentOf("1D-P", ids), "1");
  assert.equal(parentOf("5A.1", ids), "5");
  assert.equal(parentOf("10", ids), null);
  assert.equal(parentOf("0A", ids), null);
});
