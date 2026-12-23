// Fails when an operation of a published contract has no cross-tenant test. The isolation suite writes
// the report; this compares it with the contracts that clients see.
import { readdirSync, readFileSync } from "node:fs";
const contracts = new URL("../../../packages/contracts/openapi/", import.meta.url);
const read = (url) => JSON.parse(readFileSync(url, "utf8"));
// The platform's staff work across all organizations. What they can see of one is tested table by table,
// in test/administration/boundary.test.ts. Every other contract counts here, also a new one.
const across = "administration.v1.json";
const report = read(new URL("../coverage/isolation.json", import.meta.url));
const published = readdirSync(contracts)
  .filter((name) => name.endsWith(".json") && name !== across)
  .flatMap((name) => Object.values(read(new URL(name, contracts)).paths))
  .flatMap((path) => Object.values(path))
  .map((op) => op.operationId)
  .filter(Boolean);
const missing = published.filter((id) => !(report[id] > 0));
const unpublished = Object.keys(report).filter((id) => !published.includes(id));
for (const id of missing) console.error("No cross-tenant test for " + id);
for (const id of unpublished) console.error("Tested and not in a contract: " + id);
const cases = Object.values(report).reduce((a, b) => a + b, 0);
console.log(
  `${published.length} operations, ${cases} cross-tenant cases, ${missing.length} without`,
);
if (missing.length || unpublished.length || !published.length) process.exit(1);
