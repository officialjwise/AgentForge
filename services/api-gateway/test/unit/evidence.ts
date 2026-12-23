// What nobody can do through this API, whoever they are.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { matrix } from "../../src/authz/engine";
import { unavailable } from "../../src/modules/evidence/store";
interface Published {
  readonly operationId: string;
  readonly "x-agentforge-action"?: string;
}
const contract = JSON.parse(
  readFileSync("../../packages/contracts/openapi/control-plane.v1.json", "utf8"),
) as { paths: Record<string, Record<string, Published>> };
const operations = Object.entries(contract.paths).flatMap(([path, methods]) =>
  Object.entries(methods).map(([method, op]) => ({ method, path, ...op })),
);
const about = operations.filter(
  (op) =>
    (/evidence|custody|timeline|verification|export/.test(op.path.replace("audit-events", "")) &&
      !op.path.includes("audit-events")) ||
    op["x-agentforge-action"]?.startsWith("evidence."),
);
test("no published operation changes or deletes evidence", () => {
  assert.equal(about.length, 14);
  // What is not a read asks for a check or for a copy, or decides about a copy.
  assert.deepEqual(
    about.filter((op) => op.method !== "get").map((op) => [op.method, op.operationId]),
    [
      ["post", "requestVerification"],
      ["post", "requestExport"],
      ["post", "approveExport"],
      ["post", "rejectExport"],
      ["post", "cancelExport"],
    ],
  );
  // At the address of the evidence itself there is nothing but reading.
  const records = operations.filter((op) => /\/(evidence|custody|timeline)(\/|$)/.test(op.path));
  assert.deepEqual([...new Set(records.map((op) => op.method))], ["get"]);
});
test("no permission and no way to the evidence store that would change it", () => {
  assert.deepEqual(
    Object.keys(matrix.actions).filter((a) => a.startsWith("evidence.")),
    [
      "evidence.export.approve",
      "evidence.export.read",
      "evidence.export.request",
      "evidence.read_metadata",
      "evidence.read_raw",
      "evidence.verification.request",
    ],
  );
  assert.deepEqual(Object.keys(unavailable).sort(), [
    "custody",
    "get",
    "list",
    "raw",
    "timeline",
    "verify",
  ]);
});
