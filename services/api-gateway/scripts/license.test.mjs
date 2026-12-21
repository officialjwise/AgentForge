import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { checkApproval } from "./nats-license.mjs";
const policy = JSON.parse(readFileSync("../../scripts/license-policy.json", "utf8"));
const chain = ["@agentforge/api-gateway", "@nats-io/transport-node", "@nats-io/nkeys", "tweetnacl"];
const metadata = {
  name: "tweetnacl",
  version: "1.0.3",
  license: "Unlicense",
  main: "nacl-fast.js",
};
test("ADR-0009 approval is scoped to one exact unmodified NATS dependency", () => {
  checkApproval(metadata, "1.0.3", chain, policy);
  assert.throws(() => checkApproval({ ...metadata, version: "1.0.4" }, "1.0.4", chain, policy));
  assert.throws(() => checkApproval({ ...metadata, license: "MIT" }, "1.0.3", chain, policy));
  assert.throws(() => checkApproval(metadata, "1.0.3", [chain[0], "tweetnacl"], policy));
  assert.throws(() => checkApproval(metadata, "1.0.3", ["another", ...chain.slice(1)], policy));
  assert.throws(() =>
    checkApproval(metadata, "1.0.3", chain, {
      ...policy,
      allowed: [...policy.allowed, "Unlicense"],
    }),
  );
});
