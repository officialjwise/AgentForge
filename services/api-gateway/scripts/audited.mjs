// Fails when an operation that the platform matrix decides was never seen to leave an entry in the
// audit trail, once when it was done and once when it was refused. The administration suite writes
// down what it saw; this compares it with the contract.
import { existsSync, readFileSync } from "node:fs";
const at = (path) => new URL(path, import.meta.url),
  notes = at("../coverage/audited.ndjson");
if (!existsSync(notes)) {
  console.error("Nothing to compare. Run the administration suite first.");
  process.exit(1);
}
const contract = JSON.parse(
  readFileSync(at("../../../packages/contracts/openapi/administration.v1.json"), "utf8"),
);
const lines = readFileSync(notes, "utf8")
  .split("\n")
  .filter(Boolean)
  .map((line) => JSON.parse(line));
// Only the last run counts. An earlier one can have seen another state of the code.
const seen = lines.filter(({ run }) => run === lines.at(-1).run);
const governed = Object.values(contract.paths)
  .flatMap((path) => Object.entries(path))
  .filter(([, op]) => op["x-agentforge-duty"])
  .map(([method, { operationId }]) => ({ id: operationId, changes: method !== "get" }));
const missing = governed.flatMap(({ id }) =>
  [false, true].flatMap((refused) =>
    seen.some((s) => s.operation === id && s.refused === refused)
      ? []
      : [`Never seen in the audit trail: ${id} ${refused ? "refused" : "done"}`],
  ),
);
for (const line of missing) console.error(line);
const changes = governed.filter((o) => o.changes).length;
console.log(
  `${governed.length} governed operations, ${changes} of them change something, ${seen.length} entries, ${missing.length} missing`,
);
if (missing.length || !changes) process.exit(1);
