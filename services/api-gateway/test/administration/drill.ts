// The administration in the drill that restores a backup. What it does before fills its tables, so that
// restoring them proves something. Afterwards it goes on with the restored database.
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, rename, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Decisions } from "../../src/admin/decisions";
import { Anchors } from "../../src/admin/worker/anchors";
import { internal } from "../../src/common/ids";
import { quiet, type Setup } from "../integration/setup";
import type { World } from "../integration/world";
import { bureau, type Colleague } from "./staff";
const reason = "Rehearsal with a restored backup";
export async function administration(f: Setup, w: World) {
  // How long somebody waits before they decide alone. The number belongs to this test.
  const g = await bureau({ decided: { cooling_off: 7 } });
  await g.reset();
  const petra = await g.colleague(["platform_owner"], "Petra Owner"),
    selma = await g.colleague(["security_administrator"], "Selma Security"),
    sam = await g.colleague(["super_administrator"], "Sam Super"),
    sunny = await g.colleague(["customer_support_agent"], "Sunny Support"),
    pavel = await g.colleague(["platform_auditor"], "Pavel Auditor"),
    rene = await g.colleague([], "Rene Release");
  const does = async (who: Colleague, path: string, body: object = {}, more: object = {}) => {
    const url = "/admin/v1" + path;
    const r = await who.as("POST", url, { body: { reason, ...body }, ...more });
    assert.ok(r.status < 300, path + ": " + JSON.stringify(r.json));
    return r.json;
  };
  const agreed = async (asked: { approval_id: string }) => {
    const url = `/admin/v1/approvals/${asked.approval_id}/approve`;
    const r = await petra.as("POST", url, { body: {} });
    assert.equal(r.json.state, "executed", JSON.stringify(r.json));
  };
  const announced = () =>
    does(sam, "/notices", { kind: "announcement", title: "Drill", message: "Nothing changes" });
  const folder = await mkdtemp(join(tmpdir(), "drill-"));
  const file = join(folder, "anchors.jsonl");
  const anchors = new Anchors(f.relayDb, file, quiet);
  // What the relay said about the anchors since the last time that somebody asked.
  const heard = new Set<string>();
  const found = async () => {
    const all = await g.root.query<{ id: string; target: string; problem: string }>(
      `SELECT id,target,details->>'problem' AS problem FROM platform.findings
 WHERE kind='anchor_differs' ORDER BY found_at,id`,
    );
    const news = all.rows.filter((r) => !heard.has(r.id));
    news.forEach((r) => heard.add(r.id));
    return news.map((r) => [r.problem, r.target]);
  };
  let known = 0,
    ahead = 0;
  return {
    async before() {
      await g.app.get(Decisions).announce();
      await does(selma, `/users/${w.member.wire}/sessions/revoke`);
      // One that binds customers, so that it also lies where their API reads it.
      const setting = "/configuration/customer.invitation.expiry";
      const { revision, value } = (await selma.as("GET", "/admin/v1" + setting)).json;
      await does(selma, setting + "/change", { value: value - 1 }, { revision });
      await agreed(await does(sam, `/staff/${rene.wire}/grants`, { role: "release_manager" }));
      await agreed(await does(sunny, "/data-requests", { kind: "export", user_id: w.member.wire }));
      const range = { first_sequence: 1, last_sequence: 1, with_reasons: false };
      await agreed(await does(pavel, "/audit/exports", range));
      await announced();
      // What only a ceremony, the relay or a member of support leaves behind.
      const support = [internal("sup", w.ids.grant_id!)];
      for (const [statement, values] of [
        [
          `INSERT INTO platform.authenticators (id,user_id,provider_ref,kind,added_at,seen_at)
 VALUES (gen_random_uuid(),$1,$2,'passkey',now(),now())`,
          [petra.id, randomUUID()],
        ],
        [
          `INSERT INTO platform.bootstrap_tokens (id,token_hash,person,roles,reason,created_at,expires_at)
 VALUES (gen_random_uuid(),$1,$2,'{platform_owner}',$3,now(),now()+interval '1 hour')`,
          [randomBytes(32), rene.email, reason],
        ],
        [
          `INSERT INTO platform.recovery_settings (revision,anchor,contacts,adopted_at,audit_id)
 SELECT 1,'sha256:drill',$1,now(),id FROM platform.audit_events ORDER BY seq DESC LIMIT 1`,
          [randomBytes(32)],
        ],
        [
          `INSERT INTO platform.recoveries (id,outcome,role,user_id,request_hash,anchor,reason,
 requested_at,effective_at,lapses_at,cancelled_at)
 VALUES (gen_random_uuid(),'owner','platform_owner',$1,$2,'sha256:drill',$3,now(),
 now()+interval '1 hour',now()+interval '2 hours',now())`,
          [rene.id, randomBytes(32), reason],
        ],
        [
          `INSERT INTO platform.findings (id,kind,target,found_at,resolved_at)
 VALUES (gen_random_uuid(),'record_overdue','drill',now(),now())`,
          [],
        ],
        [
          `INSERT INTO platform.support_tickets
 (id,token_hash,grant_id,staff_id,session_id,session_ref,created_at,expires_at)
 SELECT gen_random_uuid(),sha256(id::text::bytea),id,staff_id,id,'ses_drill',now(),now()
 FROM control.support_grants WHERE id=$1`,
          support,
        ],
        [
          `INSERT INTO control.support_reads (id,tenant_id,grant_id,ticket_id,staff_id,session_ref,
 operation,target_type,target,outcome,correlation_id,read_at)
 SELECT gen_random_uuid(),tenant_id,id,id,staff_id,'ses_drill','getDelegatedOrganization',
 'organization','org_drill','allowed','req_drill',now()
 FROM control.support_grants WHERE id=$1`,
          support,
        ],
        ["INSERT INTO control.processes (id,kind) VALUES (gen_random_uuid(),'administration')", []],
      ] as const)
        await g.beyond(statement, [...values]);
      await anchors.anchor();
      known = await g.last();
      await found();
    },
    // Something that the backup knows nothing about, while the anchors do.
    async after() {
      await announced();
      assert.equal(await anchors.anchor(), true);
      ahead = await g.last();
    },
    async restored() {
      assert.equal(await g.last(), known);
      // The file with the anchors is ahead of the trail. Another line would confirm the wrong one.
      assert.equal(await anchors.anchor(), false);
      assert.deepEqual(await found(), [["entry_gone", String(ahead)]]);
      await announced();
      assert.equal(await anchors.anchor(), false);
      // Somebody puts it aside and keeps it. The lines that are missing now are named once.
      await rename(file, file + ".before");
      assert.equal(await anchors.anchor(), true);
      assert.deepEqual(await found(), [["lines_lost", String(known)]]);
      await announced();
      assert.equal(await anchors.anchor(), true);
      assert.deepEqual(await found(), []);
      const me = await petra.as("GET", "/admin/v1/me");
      assert.deepEqual([me.status, me.json.id], [200, petra.wire]);
      assert.ok((await g.trail(known)).length > 1);
    },
    async close() {
      await rm(folder, { recursive: true, force: true });
      await g.reset();
      await g.close();
    },
  };
}
