// Keeps the roadmap in README.md equal to docs/planning/phase-status.json, the one source for the
// status of each phase, and compares that file with the other planning records.
//
//   node scripts/phase-status.mjs            checks; exit 1 and one line per difference
//   node scripts/phase-status.mjs --write    writes the table into README.md, then checks
//   --root <directory>                       another checkout (used by the tests)
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import process from "node:process";
import { pathToFileURL } from "node:url";

const SOURCE = "docs/planning/phase-status.json";
const START = "<!-- roadmap: written by scripts/phase-status.mjs, do not edit by hand -->";
const END = "<!-- /roadmap -->";
const STATUSES = ["Planned", "In progress", "Built", "Accepted for development"];

// The other records use the words of SESSION-PROTOCOL.md section 9.1.
const SAME = {
  Planned: ["Planned"],
  "In progress": ["In progress"],
  Built: ["Implemented"],
  "Accepted for development": ["Implemented", "Verified"],
};
// The records give Phase 1 the result of its baseline gate, "Verified", while later parts are open.
const OWN_GATE = ["1"];
// Parts that a record describes only in other words. The matrix of current.md has a row for each.
const INDEX_WITHOUT = ["3D", "3E", "5A.1", "5A.2"];
const ROADMAP_WITHOUT = ["1D-P", ...INDEX_WITHOUT];
const ACCEPTED =
  /^(Yes\b|Development only\b|Accepted for development only\b|Engineering acceptance\b)/;

const cells = (line) =>
  line
    .split(/(?<!\\)\|/)
    .slice(1, -1)
    .map((cell) => cell.replaceAll("**", "").trim());
const rows = (text) =>
  text
    .split("\n")
    .filter((line) => line.startsWith("|"))
    .map(cells);

/** The phase a sub-phase belongs to: "5A.1" and "1D-P" give "5" and "1"; a phase gives null. */
export function parentOf(id, ids) {
  const number = id.match(/^\d+/)?.[0];
  return number !== undefined && number !== id && ids.includes(number) ? number : null;
}

export function table(source) {
  const ids = source.phases.map((phase) => phase.id);
  const lines = source.phases.map(({ id, line, status, details }) => {
    const name = parentOf(id, ids) === null ? `**${id}**` : id;
    return `| ${name} | ${line} | ${status} | [details](${details}) |`;
  });
  const meanings = Object.entries(source.statuses).map(([name, text]) => `| ${name} | ${text} |`);
  return [
    ...["| Status | Meaning |", "|---|---|", ...meanings, ""],
    ...["| Phase | What it is | Status | More |", "|---|---|---|---|", ...lines],
  ].join("\n");
}

function readmeTable(readme) {
  const start = readme.indexOf(START);
  const end = readme.indexOf(END);
  if (start < 0 || end < start) return null;
  if (readme.indexOf(START, start + 1) >= 0 || readme.indexOf(END, end + 1) >= 0) return null;
  return { start: start + START.length, end, text: readme.slice(start + START.length, end).trim() };
}

function sourceProblems(source, root) {
  const problems = [];
  const ids = source.phases.map((phase) => phase.id);
  if (JSON.stringify(Object.keys(source.statuses)) !== JSON.stringify(STATUSES))
    problems.push(`${SOURCE}: "statuses" must explain exactly: ${STATUSES.join(", ")}`);
  for (const id of new Set(ids.filter((id, at) => ids.indexOf(id) !== at)))
    problems.push(`${SOURCE}: phase ${id} is there twice`);
  for (const { id, line, status, details } of source.phases) {
    if (!STATUSES.includes(status))
      problems.push(`${SOURCE}: phase ${id} has the unknown status "${status}"`);
    if (!line || /[|\n]/.test(line))
      problems.push(`${SOURCE}: phase ${id} needs one line without "|"`);
    if (!details || !existsSync(join(root, details)))
      problems.push(`${SOURCE}: phase ${id} links to "${details}", which does not exist`);
    // A phase says no more than its parts do.
    const parts = source.phases.filter((phase) => parentOf(phase.id, ids) === id);
    if (parts.length === 0) continue;
    const allowed = parts.every((part) => part.status === "Planned")
      ? ["Planned"]
      : parts.every((part) => part.status === "Accepted for development")
        ? ["In progress", "Accepted for development"]
        : ["In progress"];
    if (!allowed.includes(status))
      problems.push(
        `${SOURCE}: phase ${id} is "${status}", but its parts allow only: ${allowed.join(" or ")}`,
      );
  }
  return problems;
}

/** The rows of every table that has a column "Status", as [first cell, status]. */
function statusRows(text) {
  const found = [];
  let column = -1;
  let inTable = false;
  for (const line of text.split("\n")) {
    if (!line.startsWith("|")) {
      inTable = false;
      continue;
    }
    const row = cells(line);
    if (!inTable) {
      inTable = true;
      column = row.indexOf("Status");
    } else if (column >= 0 && row.length > column) found.push([row[0], row[column]]);
  }
  return found;
}

/** Every phase and part of a record against the status file, in both directions. */
function recordProblems(source, file, text, withoutRow) {
  const problems = [];
  const said = new Map();
  for (const [id, status] of statusRows(text)) {
    if (!/^\d+[A-Z]?(\.\d+)?(-P)?$/.test(id)) continue;
    const word = status.match(/\b(Planned|In progress|Implemented|Verified|Blocked)\b/)?.[0];
    if (said.has(id)) problems.push(`${file}: phase ${id} is there twice`);
    said.set(id, word ?? status.slice(0, 60));
  }
  for (const { id, status } of source.phases) {
    if (!said.has(id)) {
      if (!withoutRow.includes(id)) problems.push(`${file}: phase ${id} has no row with a status`);
    } else if (!OWN_GATE.includes(id) && !SAME[status]?.includes(said.get(id)))
      problems.push(`${file}: phase ${id} says "${said.get(id)}", ${SOURCE} says "${status}"`);
  }
  for (const [id, word] of said) {
    if (word === "Planned" || source.phases.some((phase) => phase.id === id)) continue;
    // 5A has started when 5A.1 has.
    const parts = source.phases.filter((phase) => phase.id.startsWith(`${id}.`));
    if (parts.length === 0)
      problems.push(`${file}: phase ${id} says "${word}", and ${SOURCE} does not have it`);
    else if (word !== "In progress")
      problems.push(
        `${file}: phase ${id} says "${word}", but ${SOURCE} has only ${parts.map((p) => p.id).join(", ")}`,
      );
  }
  return problems;
}

/** What the owner accepted is in the status matrix of current.md, in its last column. */
function acceptanceProblems(source, file, text) {
  const matrix = text.split(/^## /m).find((part) => part.startsWith("Status matrix"));
  if (matrix === undefined) return [`${file}: the status matrix was not found`];
  const ids = source.phases.map((phase) => phase.id);
  const problems = [];
  const found = new Set();
  for (const row of rows(matrix).filter((row) => row.length === 5)) {
    const id = row[0].split(" ")[0];
    const phase = source.phases.find((phase) => phase.id === id);
    if (phase === undefined) continue;
    found.add(id);
    const accepted = ACCEPTED.test(row[4]);
    if (accepted !== (phase.status === "Accepted for development"))
      problems.push(
        `${file}: phase ${id} is ${accepted ? "" : "not "}accepted in the status matrix, ${SOURCE} says "${phase.status}"`,
      );
  }
  for (const { id, status } of source.phases)
    if (status !== "Planned" && !found.has(id) && !ids.some((other) => parentOf(other, ids) === id))
      problems.push(
        `${file}: phase ${id} is "${status}" in ${SOURCE}, and the status matrix has no row for it`,
      );
  return problems;
}

export function check(root) {
  const read = (file) => readFileSync(join(root, file), "utf8");
  const source = JSON.parse(read(SOURCE));
  const problems = sourceProblems(source, root);
  const shown = readmeTable(read("README.md"));
  if (shown === null)
    problems.push("README.md: the two roadmap marks must each be there once, in order");
  else if (shown.text !== table(source)) {
    const is = shown.text.split("\n");
    const wanted = table(source).split("\n");
    for (const line of is.filter((line) => !wanted.includes(line)))
      problems.push(`README.md: not in ${SOURCE}: ${line}`);
    for (const line of wanted.filter((line) => !is.includes(line)))
      problems.push(`README.md: missing: ${line}`);
    if (is.length === wanted.length && is.every((line) => wanted.includes(line)))
      problems.push("README.md: the roadmap has another order");
  }
  problems.push(
    ...recordProblems(
      source,
      "prompts/PHASE-INDEX.md",
      read("prompts/PHASE-INDEX.md"),
      INDEX_WITHOUT,
    ),
    ...recordProblems(source, "ROADMAP.md", read("ROADMAP.md"), ROADMAP_WITHOUT),
    ...acceptanceProblems(source, "docs/planning/current.md", read("docs/planning/current.md")),
  );
  return problems;
}

export function write(root) {
  const path = join(root, "README.md");
  const readme = readFileSync(path, "utf8");
  const shown = readmeTable(readme);
  if (shown === null)
    throw new Error("README.md: the two roadmap marks must each be there once, in order");
  const source = JSON.parse(readFileSync(join(root, SOURCE), "utf8"));
  writeFileSync(
    path,
    `${readme.slice(0, shown.start)}\n\n${table(source)}\n\n${readme.slice(shown.end)}`,
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const options = process.argv.slice(2);
  const at = options.indexOf("--root");
  const root = at >= 0 ? resolve(options[at + 1] ?? "") : resolve(import.meta.dirname, "..");
  if (options.includes("--write")) write(root);
  const problems = check(root);
  for (const problem of problems) console.error(problem);
  if (problems.length > 0) {
    console.error(
      `\n${problems.length} difference(s). Correct ${SOURCE} first, then run: node scripts/phase-status.mjs --write`,
    );
    process.exit(1);
  }
  console.log(
    "README.md, ROADMAP.md, PHASE-INDEX.md and the status matrix of current.md agree with the status file.",
  );
}
