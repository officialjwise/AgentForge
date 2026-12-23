// Fails when an operation of the published contract has no cross-tenant test. The isolation suite
// writes the report; this compares it with the contract that clients see.
import { readFileSync } from "node:fs";
const read = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8"));
const contract = read("../../../packages/contracts/openapi/control-plane.v1.json");
const report = read("../coverage/isolation.json");
const published = Object.values(contract.paths)
  .flatMap((path) => Object.values(path))
  .map((op) => op.operationId)
  .filter(Boolean);
const missing = published.filter((id) => !(report[id] > 0));
const unpublished = Object.keys(report).filter((id) => !published.includes(id));
for (const id of missing) console.error("No cross-tenant test for " + id);
for (const id of unpublished) console.error("Tested and not in the contract: " + id);
const cases = Object.values(report).reduce((a, b) => a + b, 0);
console.log(
  `${published.length} operations, ${cases} cross-tenant cases, ${missing.length} without`,
);
if (missing.length || unpublished.length || !published.length) process.exit(1);
