// Somebody has changed one stored line of one organization behind the vault's back. Nothing of that
// organization is shown any more, and the other one does not notice.
import assert from "node:assert/strict";
import test from "node:test";
import { run } from "../../src/vault/program";
import { read } from "../../src/vault/document";
import { signed } from "../../src/vault/request";
import type { Terms } from "../../src/vault/scope";
import { internal } from "../../src/common/ids";
import {
  accesses,
  api,
  compared,
  ending,
  facts,
  ledger,
  question,
  registrations,
  started,
  status,
  told,
  tried,
} from "./vault";

test("a vault that was tampered with", { skip: !facts.damaged_tenant }, async (t) => {
  const { f, vault, places, register } = await started(t),
    bad = places.find((w) => w.tenant_id === facts.damaged_tenant)!,
    good = places.find((w) => w !== bad)!;
  await t.test("it says so, and this service knows", async () => {
    assert.equal(await status(), 4);
    await vault.look();
    const { usable, unverified, verified_at } = vault.report();
    assert.deepEqual([usable, unverified, verified_at], [true, 1, null]);
  });
  await t.test("nothing of the organization is shown", async () => {
    const id = bad.held.an_evidence_id;
    for (const path of ["/evidence", "/evidence/" + id, `/evidence/${id}/raw`, "/custody"]) {
      const a = await bad.owner.as("GET", bad.home + path);
      assert.deepEqual([a.status, a.code], [503, "evidence.store_unavailable"]);
      assert.ok(!("data" in a.json) && !JSON.stringify(a.json).includes(id));
      const mine = (await accesses(f, bad)).at(-1)!;
      assert.equal(ending(mine), "failed vault_verification_missing not_started null");
    }
  });
  await t.test("the vault refuses by itself, too", async () => {
    const [scope] = await f.beyond("SELECT * FROM control.case_scopes WHERE case_id=$1", [
        internal("case", bad.case_id),
      ]),
      args = ["call", "--socket", api.socket, "--wait-seconds", "8"],
      n = ledger(bad.tenant_id).filter((e) => e.phase === "release_attempted").length;
    const asked = question(bad, bad.case_id, scope as Terms);
    tried.add(asked.access_id);
    const request = signed(api.vault, api.signer, asked);
    const { exit, output } = await run(api.program, args, request, 8000);
    const answer = read(output) as { readonly error: { readonly code: string } };
    assert.deepEqual([exit, answer.error.code], [4, "vault_unverified"]);
    assert.equal(ledger(bad.tenant_id).filter((e) => e.phase === "release_attempted").length, n);
  });
  await t.test("the other organization reads on", async () => {
    // The relay asks for both. Nothing about the first one is written down by the vault.
    await register(good.case_id);
    const [answer, ...more] = await told(f, bad);
    assert.deepEqual(
      [answer!.result, answer!.code, answer!.custody_id, more],
      ["failed", "vault_unverified", null, []],
    );
    assert.deepEqual(registrations(bad.tenant_id), []);
    const a = await good.owner.as("GET", good.home + "/evidence/" + good.held.an_evidence_id);
    assert.equal(a.status, 200, JSON.stringify(a.json));
    await compared(f, good);
    await compared(f, bad);
  });
});
