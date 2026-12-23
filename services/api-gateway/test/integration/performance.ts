// Measures what the requirements put a number on: checking a token, deciding, and listing evidence.
// The evidence comes from the synthetic store of these tests, so the last figure is the share of
// this service alone: two transactions with the access record, its outcome, the audit entry and the
// event, and 100 records turned into an answer. A real store adds its own time to it.
import assert from "node:assert/strict";
import { cpus } from "node:os";
import type { JSONWebKeySet } from "jose";
import { authorize, matrix, roleNames, type Facts } from "../../src/authz/engine";
import { KeySet } from "../../src/identity/keys";
import { Tokens } from "../../src/identity/tokens";
import { account, issuer } from "../issuer";
import { parties, setup } from "./setup";
import { source, syntheticStore } from "./synthetic-evidence";
const results: { what: string; n: number; p50: number; p95: number; p99: number; limit: number }[] =
  [];
async function measure(what: string, limit: number, n: number, once: (i: number) => unknown) {
  // The first calls pay for compiling the code, which later ones do not.
  for (let i = 0; i < Math.min(200, n); i++) await once(i);
  const samples = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const start = performance.now();
    await once(i);
    samples[i] = performance.now() - start;
  }
  samples.sort();
  const at = (q: number) => Number(samples[Math.ceil(q * n) - 1]!.toPrecision(3));
  results.push({ what, n, p50: at(0.5), p95: at(0.95), p99: at(0.99), limit });
}
async function tokens() {
  const idp = await issuer(parties);
  try {
    const realm = { issuer: idp.url, audience: parties.api.id, webClient: parties.web.id };
    // Keycloak signs for customers with RS256 and for staff with ES256.
    for (const alg of ["RS256", "ES256"]) {
      await idp.rotate({ alg });
      const keys = new KeySet(async () => idp.keys() as JSONWebKeySet, idp.clock.now),
        checked = new Tokens(realm, keys, idp.clock.now);
      const session = idp.session(account(), { second: true });
      const signed = await Promise.all(Array.from({ length: 100 }, () => idp.access(session)));
      await measure("check a token, " + alg, 5, 10_000, (i) => checked.access(signed[i % 100]!));
    }
  } finally {
    await idp.close();
  }
}
async function decisions() {
  const now = 1_800_000_000,
    all = Object.values(roleNames).flat(),
    actions = Object.keys(matrix.actions);
  const seen = new Set<string>();
  await measure("decide", 2, 10_000, (i) => {
    const role = all[i % all.length]!;
    const facts: Facts = {
      now,
      principal: { type: "user", id: "asker" },
      tenant_active: true,
      governance: role === "case_personal" ? "personal" : "managed",
      grants: ["member", role].map((r) => ({ role: r, valid_from: 0, valid_until: null })),
      mfa_at: now - (i % 2) * 1000,
      mfa_required: "privileged_roles",
      mfa_max_age: 900,
      project: { visibility: "organization" },
      requested_by: "somebody",
      target: { principal_id: "somebody", roles: ["member"] },
    };
    seen.add(authorize(matrix, actions[i % actions.length]!, facts).reason_code);
  });
  assert.ok(seen.has("allowed") && seen.size > 3, "Not only one kind of decision was measured");
}
async function lists() {
  const store = syntheticStore(),
    f = await setup({ store });
  try {
    const org = await f.seeded(await f.person()),
      admin = await f.join(org, await f.person(), "security_admin"),
      lead = await f.join(org, await f.person(), "member");
    const body = {
      title: "Ten thousand records",
      scope: { purpose: "exercise", source_ids: [source] },
    };
    const made = await admin.as("POST", org.url + "/cases", { body });
    assert.equal(made.status, 201, JSON.stringify(made.json));
    const url = org.url + "/cases/" + made.json.id;
    const given = await admin.as("PUT", url + "/members/" + lead.wire, {
      body: { role: "case_lead" },
    });
    assert.equal(given.status, 200, JSON.stringify(given.json));
    await f.confirm(made.json.id as string);
    for (let i = 0; i < 10_000; i++) store.add(org.tenant_id);
    const list = async (query: string) => {
      const r = await lead.as("GET", url + "/evidence?limit=100" + query);
      assert.equal(r.status, 200, JSON.stringify(r.json));
      assert.equal(r.json.data.length, 100);
      return r.json.page.next_cursor as string;
    };
    let cursor = await list("");
    await measure("list evidence, first page of 100", 200, 300, () => list(""));
    await measure("list evidence, page after page", 200, 90, async (i) => {
      const next = await list("&cursor=" + (i % 90 ? cursor : await list("")));
      cursor = next;
    });
    await measure("list evidence, one event type", 200, 300, () => list("&event_type=sensor.file"));
    // Every one of these answers has left an entry behind, and the chain still holds.
    const entries = (await f.trail(org)).filter((e) => e.action === "evidence.accessed");
    assert.equal(entries.length, store.asked.length);
  } finally {
    await f.close();
  }
}
async function main() {
  await tokens();
  await decisions();
  await lists();
  console.log("Node " + process.version + ", " + cpus()[0]?.model + ", milliseconds");
  console.table(results);
  const over = results.filter((r) => r.p95 >= r.limit);
  if (over.length) throw Error("Over the limit: " + over.map((r) => r.what).join("; "));
}
void main();
