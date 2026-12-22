// The audit trail as its readers see it: complete, searchable, and able to show that nobody
// rewrote it.
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import test from "node:test";
import type { PoolClient } from "pg";
import { external, uuid } from "../../src/common/ids";
import { append, digest, type Entry } from "../../src/db/audit";
import { scoped } from "../../src/db/transaction";
import { service } from "../fixtures";
import { cfg, fact, setup, type Asker, type Place } from "./setup";
const said = (a: { status: number; code: string }) => [a.status, a.code];
interface Event {
  sequence: string;
  action: string;
  outcome: string;
  actor: { type: string | null; id: string; name: string | null };
  target: { type: string; id: string };
  [k: string]: any;
}

test("audit trail", async (t) => {
  const f = await setup();
  t.after(() => f.close());
  const events = async (as: Asker, org: { url: string }, query = "") => {
    const r = await as("GET", org.url + "/audit-events?limit=100" + query);
    assert.equal(r.status, 200, JSON.stringify(r.json));
    return r.json.data as Event[];
  };
  const check = async (as: Asker, org: { url: string }, query = "") => {
    const r = await as("GET", org.url + "/audit-events/verification" + query);
    assert.equal(r.status, 200, JSON.stringify(r.json));
    return r.json;
  };
  const inside = <T>(org: Place, fn: (tx: PoolClient) => Promise<T>) =>
    scoped(f.db, cfg, { tenant: org.tenant }, fn);
  // An organization in which a few things happened.
  async function busy() {
    const owner = await f.person("Ama Mensah"),
      org = await f.seeded(owner),
      member = await f.join(org, await f.person("Kofi Boateng"), "member");
    const made = await owner.as("POST", org.url + "/projects", {
      body: { name: "Atlas", slug: "p-" + randomUUID() },
    });
    assert.equal(made.status, 201);
    assert.equal((await member.as("GET", org.url + "/audit-events")).status, 403);
    const url = `${org.url}/projects/${made.json.id}`;
    assert.equal((await owner.as("POST", url + "/archive", { revision: 1 })).status, 200);
    return { owner, org, member, project: made.json.id as string };
  }

  await t.test("every entry says who did what to what, and why it was allowed", async () => {
    const { owner, org, member, project } = await busy();
    const [archived, refused, created, ...more] = await events(owner.as, org);
    assert.equal(more.length, 0);
    assert.deepEqual(
      [archived, refused, created].map((e) => [e!.sequence, e!.action, e!.outcome, e!.actor]),
      [
        ["3", "project.archived", "allowed", { type: "user", id: owner.wire, name: "Ama Mensah" }],
        ["2", "access.denied", "denied", { type: "user", id: member.wire, name: "Kofi Boateng" }],
        ["1", "project.created", "allowed", { type: "user", id: owner.wire, name: "Ama Mensah" }],
      ],
    );
    assert.deepEqual(created!.target, { type: "project", id: project });
    assert.deepEqual(refused!.target, { type: "operation", id: "listAuditEvents" });
    assert.deepEqual(refused!.details, { action: "audit.read" });
    assert.equal(refused!.reason_code, "role_not_permitted");
    for (const e of [archived!, refused!, created!]) {
      assert.match(e.decision_id, /^pdc_/);
      assert.match(e.policy_version, /^authz-/);
      assert.match(e.correlation_id, /^req_/);
      assert.equal(e.client_id, "forge-web");
      assert.match(e.session_ref, /^sid_/);
    }
    // Each entry carries the hash of the one before it.
    assert.deepEqual(
      [archived!.previous_hash, refused!.previous_hash, created!.previous_hash],
      [refused!.entry_hash, created!.entry_hash, null],
    );
  });
  await t.test("filters, alone and together", async () => {
    const { owner, org, member, project } = await busy();
    const found = async (query: string) =>
      (await events(owner.as, org, query)).map((e) => Number(e.sequence));
    const all = await events(owner.as, org);
    const second = encodeURIComponent(all[1]!.occurred_at);
    for (const [query, expected] of [
      ["&outcome=denied", [2]],
      ["&outcome=allowed", [3, 1]],
      ["&action=project", [3, 1]],
      ["&action=project.created", [1]],
      // Only whole words before the dot.
      ["&action=proj", []],
      ["&action=access_denied", []],
      ["&actor_id=" + member.wire, [2]],
      ["&actor_id=" + owner.wire, [3, 1]],
      ["&actor_id=" + external("usr"), []],
      ["&target_id=" + project, [3, 1]],
      [`&target_id=${project}&action=project.archived&outcome=allowed`, [3]],
      [`&target_id=${project}&outcome=denied`, []],
      ["&from=2100-01-01T00:00:00Z", []],
      ["&to=2100-01-01T00:00:00Z", [3, 2, 1]],
      ["&to=2000-01-01T00:00:00Z", []],
      ["&from=0000-01-01T00:00:00Z", [3, 2, 1]],
    ] as const)
      assert.deepEqual(await found(query), expected, query);
    // from is included, to is not.
    assert.ok((await found("&from=" + second)).includes(2));
    assert.ok(!(await found("&to=" + second)).includes(2));
    for (const bad of [
      "action=Project",
      "action=project.",
      "actor_id=" + owner.id,
      "from=yesterday",
      "from=2026-02-30T00:00:00Z",
      "to=2026-12-31T23:59:60Z",
      "outcome=maybe",
    ])
      assert.equal((await owner.as("GET", org.url + "/audit-events?" + bad)).status, 422, bad);
  });
  await t.test("pages follow each other while the trail grows", async () => {
    const { owner, org } = await busy();
    for (let i = 0; i < 5; i++) await inside(org, (tx) => append(tx, org.tenant, fact("fixture")));
    const seen: string[] = [];
    let cursor = "";
    for (;;) {
      const r = await owner.as("GET", `${org.url}/audit-events?limit=3${cursor}`);
      seen.push(...(r.json.data as Event[]).map((e) => e.sequence));
      await inside(org, (tx) => append(tx, org.tenant, fact("fixture")));
      if (!r.json.page.has_more) break;
      cursor = "&cursor=" + r.json.page.next_cursor;
    }
    assert.deepEqual(seen, ["8", "7", "6", "5", "4", "3", "2", "1"]);
  });
  await t.test(
    "a program appears under its own name, a former colleague keeps theirs",
    async () => {
      const { owner, org, member } = await busy();
      const id = uuid();
      await inside(org, (tx) =>
        tx.query(
          `INSERT INTO control.service_identities (id,tenant_id,organization_id,name,kind,status,
 idp_client_id,registration,secret_issued_at,allowed_actions,created_by)
 VALUES ($1,$2,$3,'Release robot','automation','active',$4,$5,now(),$6,$7)`,
          [
            id,
            org.tenant,
            org.uuid,
            "client-" + id,
            randomBytes(40),
            ["project.create", "audit.read"],
            owner.id,
          ],
        ),
      );
      f.known.set("robot", service({ id, client: "client-" + id }));
      const robot: Asker = (method, url, a) => f.ask("robot", method, url, a);
      const body = { name: "Built", slug: "p-" + randomUUID() };
      assert.equal((await robot("POST", org.url + "/projects", { body })).status, 201);
      const gone = await owner.as("DELETE", `${org.url}/members/${member.wire}`);
      assert.ok(gone.status < 300, JSON.stringify(gone.json));
      const all = await events(robot, org);
      const made = all.find((e) => e.target.type === "project" && e.actor.type === "service")!;
      assert.deepEqual(made.actor, {
        type: "service",
        id: external("svc", id),
        name: "Release robot",
      });
      assert.deepEqual([made.client_id, made.session_ref], ["client-" + id, null]);
      assert.equal(all.find((e) => e.outcome === "denied")!.actor.name, "Kofi Boateng");
    },
  );
  await t.test("the first format stays readable and verifiable", async () => {
    const owner = await f.person(),
      org = await f.seeded(owner);
    const old: Entry = {
      tenant_id: org.tenant,
      seq: "1",
      actor_id: "svc-dev-provisioner",
      action: "tenant.created",
      target_id: org.tenant,
      correlation_id: external("req"),
      occurred_at: new Date(),
      prev_hash: null,
    };
    await inside(org, (tx) =>
      tx.query(
        `INSERT INTO control.audit_events
 (tenant_id,seq,actor_id,action,target_id,correlation_id,occurred_at,prev_hash,entry_hash)
 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
        [...Object.values(old), digest(old)],
      ),
    );
    await inside(org, (tx) => append(tx, org.tenant, fact("fixture")));
    const first = (await events(owner.as, org)).at(-1)!;
    assert.deepEqual(
      [first.action, first.outcome, first.actor, first.target, first.details, first.decision_id],
      [
        "tenant.created",
        "allowed",
        { type: null, id: "svc-dev-provisioner", name: null },
        { type: "tenant", id: org.tenant_id },
        {},
        null,
      ],
    );
    assert.equal((await events(owner.as, org, "&outcome=allowed")).length, 2);
    assert.equal((await events(owner.as, org, "&outcome=denied")).length, 0);
    const v = await check(owner.as, org);
    assert.deepEqual([v.valid, v.checked, v.complete], [true, 2, true]);
  });
  await t.test("a whole trail verifies, at once or in steps", async () => {
    const { owner, org } = await busy();
    for (let i = 0; i < 4; i++) await inside(org, (tx) => append(tx, org.tenant, fact("fixture")));
    const whole = await check(owner.as, org);
    const [newest] = await events(owner.as, org);
    const head = { sequence: "7", entry_hash: newest!.entry_hash };
    assert.deepEqual(whole, {
      valid: true,
      checked: 7,
      last: head,
      first_invalid_sequence: null,
      complete: true,
      head,
    });
    let at = "",
      checked = 0,
      steps = 0;
    for (;;) {
      const v = await check(owner.as, org, "?limit=3" + at);
      steps++;
      checked += v.checked;
      assert.equal(v.valid, true);
      if (v.complete) break;
      at = `&after=${v.last.sequence}&after_hash=${v.last.entry_hash}`;
    }
    assert.deepEqual([steps, checked], [3, 7]);
    // From the head on there is nothing new, and that is complete as well.
    const since = `?after=7&after_hash=${head.entry_hash}`;
    const again = await check(owner.as, org, since);
    assert.deepEqual([again.valid, again.checked, again.complete], [true, 0, true]);
    assert.deepEqual(again.last, head);
    await inside(org, (tx) => append(tx, org.tenant, fact("fixture")));
    const later = await check(owner.as, org, since);
    assert.deepEqual([later.valid, later.checked, later.last.sequence], [true, 1, "8"]);
  });
  await t.test("an empty trail is whole", async () => {
    const owner = await f.person(),
      org = await f.seeded(owner);
    assert.deepEqual(await check(owner.as, org), {
      valid: true,
      checked: 0,
      last: null,
      first_invalid_sequence: null,
      complete: true,
      head: null,
    });
  });
  await t.test("half an anchor is no anchor", async () => {
    const { owner, org } = await busy();
    const url = org.url + "/audit-events/verification";
    for (const [query, pointer] of [
      ["?after=1", "/after_hash"],
      ["?after_hash=sha256:" + "0".repeat(64), "/after"],
    ] as const) {
      const r = await owner.as("GET", url + query);
      assert.deepEqual(said(r), [422, "request.validation_failed"]);
      assert.deepEqual(r.json.errors, [{ pointer, code: "required" }]);
    }
    for (const query of ["?after=0", "?after=" + "9".repeat(19), "?limit=0", "?limit=1001"])
      assert.equal((await owner.as("GET", url + query)).status, 422, query);
  });
  // The owner of the database can do what the application cannot. This is what the chain is for.
  async function rewrite(org: Place, statement: string, values: unknown[] = []) {
    const tx = await f.admin.connect();
    try {
      await tx.query("BEGIN");
      await tx.query("ALTER TABLE control.audit_events NO FORCE ROW LEVEL SECURITY");
      const { rowCount } = await tx.query(statement + " AND tenant_id=$1", [org.tenant, ...values]);
      assert.ok(rowCount, statement);
      await tx.query("ALTER TABLE control.audit_events FORCE ROW LEVEL SECURITY");
      await tx.query("COMMIT");
    } finally {
      tx.release();
    }
  }
  await t.test("a rewritten, removed or cut trail is found out", async () => {
    for (const [statement, invalid, checked] of [
      ["UPDATE control.audit_events SET outcome='allowed' WHERE seq=2", "2", 1],
      [`UPDATE control.audit_events SET details='{"action":"project.read"}' WHERE seq=2`, "2", 1],
      [
        "UPDATE control.audit_events SET occurred_at=occurred_at-interval '1 day' WHERE seq=3",
        "3",
        2,
      ],
      ["DELETE FROM control.audit_events WHERE seq=2", "3", 1],
      ["DELETE FROM control.audit_events WHERE seq=1", "2", 0],
    ] as const) {
      const { owner, org } = await busy();
      f.lines.length = 0;
      await rewrite(org, statement);
      const v = await check(owner.as, org);
      assert.deepEqual(
        [v.valid, v.first_invalid_sequence, v.checked, v.complete],
        [false, invalid, checked, false],
        statement,
      );
      assert.equal(v.last?.sequence ?? null, checked ? String(checked) : null);
      const alarm = f.lines.find((l) => l.includes("security.audit_chain_broken"));
      assert.ok(alarm?.includes(org.id), "nobody was told");
    }
  });
  await t.test("a new hash for the rewritten entry breaks the link to the next one", async () => {
    const { owner, org } = await busy();
    const entry = (await f.trail(org))[1]!;
    assert.equal(entry.outcome, "denied");
    const hash = digest({ ...entry, outcome: "allowed" });
    await rewrite(
      org,
      "UPDATE control.audit_events SET outcome='allowed',entry_hash=$2 WHERE seq=2",
      [hash],
    );
    const v = await check(owner.as, org);
    assert.deepEqual([v.valid, v.first_invalid_sequence, v.checked], [false, "3", 2]);
  });
  await t.test("a trail that was cut or replaced lacks the head someone kept", async () => {
    const { owner, org } = await busy();
    const { head } = await check(owner.as, org);
    await rewrite(org, "DELETE FROM control.audit_events WHERE seq=3");
    // On its own the shorter trail looks whole. Only the kept head shows what is missing.
    assert.equal((await check(owner.as, org)).valid, true);
    const query = `?after=${head.sequence}&after_hash=${head.entry_hash}`;
    const lost = await check(owner.as, org, query);
    assert.deepEqual(
      [lost.valid, lost.first_invalid_sequence, lost.checked, lost.last, lost.complete],
      [false, "3", 0, null, false],
    );
    // The same number with another content is no better.
    await inside(org, (tx) => append(tx, org.tenant, fact("fixture.replacement")));
    const replaced = await check(owner.as, org, query);
    assert.deepEqual([replaced.valid, replaced.first_invalid_sequence], [false, "3"]);
  });
});
