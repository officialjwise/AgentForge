// The permission matrix, as a caller meets it: every operation, for every role, over HTTP. The
// expected answers come from the hand-written table, not from the matrix the gateway reads.
import assert from "node:assert/strict";
import test from "node:test";
import type { Operation } from "../../src/api/operation";
import { operations } from "../../src/app.module";
import { matrix, roleNames } from "../../src/authz/engine";
import { authority, consequential } from "../authority";
import { issuer } from "../issuer";
import { parties, setup } from "./setup";
import { send, world } from "./world";
const inside = (operations as readonly Operation[]).filter((op) => op.action);

test("roles over HTTP", async (t) => {
  // Service identities get their credentials from a provider.
  const idp = await issuer(parties);
  const f = await setup({ issuer: idp, named: true });
  t.after(async () => {
    await f.close();
    await idp.close();
  });
  let cases = 0;
  await t.test("every operation lets in exactly the roles that may do it", async () => {
    for (const op of inside)
      for (const role of roleNames.organization) {
        const w = await world(f);
        const who = await f.person();
        await f.join(w, who, role);
        const a = await send(op, who.as, w.ids);
        const at = `${op.id} as ${role}: ${a.status} ${a.code ?? ""}`;
        cases++;
        if (authority[role]!.has(op.action!)) assert.equal(a.status, op.status, at);
        else assert.deepEqual([a.status, a.code], [403, "auth.forbidden"], at);
      }
  });
  await t.test("an owner without a second factor can look and not touch", async () => {
    for (const op of inside) {
      if (!authority.org_owner!.has(op.action!)) continue;
      const w = await world(f);
      const a = await send(op, w.owner.session({ mfaAt: undefined }), w.ids);
      cases++;
      if (consequential(op.action!)) {
        assert.deepEqual([a.status, a.code], [401, "auth.step_up_required"], op.id);
        assert.match(String(a.headers["www-authenticate"]), /acr_values="mfa", max_age="900"$/);
      } else assert.equal(a.status, op.status, op.id);
    }
  });
  await t.test(
    "whatever is always recorded leaves an entry, whatever is not leaves none",
    async () => {
      for (const op of inside) {
        if (!authority.org_owner!.has(op.action!)) continue;
        const w = await world(f);
        // Another owner, so that leaving is possible.
        const who = await f.person();
        await f.join(w, who, "org_owner");
        assert.equal((await send(op, who.as, w.ids)).status, op.status, op.id);
        cases++;
        const trail = await f.trail(w);
        const { record } = matrix.actions[op.action!]!;
        assert.equal(trail.length, record === "always" ? 1 : 0, op.id);
        for (const e of trail) {
          assert.deepEqual([e.actor_id, e.outcome], [who.wire, "allowed"]);
          assert.match(e.decision_id, /^pdc_/);
          assert.equal(e.policy_version, matrix.policy_version);
        }
      }
    },
  );
  t.diagnostic(`${inside.length} operations, ${cases} requests`);
});
