import { strict as assert } from "node:assert";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

export function checkApproval(metadata, version, chain, policy) {
  const client = chain[1];
  assert.equal(chain[0], "@agentforge/api-gateway");
  assert.ok(["@nats-io/jetstream", "@nats-io/transport-node"].includes(client));
  assert.deepEqual(chain.slice(-2), ["@nats-io/nkeys", "tweetnacl"]);
  assert.ok(chain.length === 4 || (chain.length === 5 && chain[2] === "@nats-io/nats-core"));
  assert.equal(metadata.name, "tweetnacl");
  assert.equal(metadata.version, "1.0.3");
  assert.equal(version, metadata.version);
  assert.equal(metadata.license, "Unlicense");
  assert.equal(metadata.main, "nacl-fast.js");
  assert.ok(!policy.allowed.includes("Unlicense"));
  const approval = policy.exceptions.find((e) => e.packages.includes(metadata.name));
  assert.deepEqual(approval?.packages, ["tweetnacl"]);
  assert.deepEqual(approval.versions, [metadata.version]);
  assert.equal(approval.license, metadata.license);
  assert.equal(approval.status, "approved");
}
export function checkInstalled(projects, policy) {
  const hash = (file) => createHash("sha256").update(readFileSync(file)).digest("hex");
  const notice = "88d9b4eb60579c191ec391ca04c16130572d7eedc4a86daa58bf28c6e14c9bcd";
  assert.equal(hash("notices/tweetnacl-1.0.3.LICENSE"), notice);
  let found = 0;
  function visit(node, chain) {
    for (const group of ["dependencies", "devDependencies", "optionalDependencies"]) {
      for (const [name, dep] of Object.entries(node[group] ?? {})) {
        const path = [...chain, name];
        if (name === "tweetnacl" || dep.from === "tweetnacl") {
          const metadata = JSON.parse(readFileSync(join(dep.path, "package.json"), "utf8"));
          checkApproval(metadata, dep.version, path, policy);
          assert.equal(hash(join(dep.path, "LICENSE")), notice);
          assert.equal(
            hash(join(dep.path, metadata.main)),
            "6bcd37a3b20dce913f82d4b23e4e2b661058b4b953df8a3f8c45d56ac4f72447",
          );
          found++;
        } else visit(dep, path);
      }
    }
  }
  for (const project of projects) visit(project, [project.name]);
  assert.ok(
    found > 0,
    "Expected NATS dependency is missing. Review and retire the exception if unused.",
  );
}
