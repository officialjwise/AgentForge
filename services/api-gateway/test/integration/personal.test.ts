// Personal workspaces: what one person can do alone, what nobody can, and what becomes of their cases
// when other people join. The evidence store is synthetic, as it is in evidence.test.ts.
import assert from "node:assert/strict";
import test from "node:test";
import type { Operation } from "../../src/api/operation";
import { operations } from "../../src/app.module";
import { external, internal, uuid } from "../../src/common/ids";
import { scoped } from "../../src/db/transaction";
import { StoreFailure } from "../../src/modules/evidence/store";
import { authority, conditional, serviceMay } from "../authority";
import { service } from "../fixtures";
import { account, issuer } from "../issuer";
import { Browser } from "./browser";
import {
  cfg,
  meanwhile,
  parties,
  setup,
  type Answer,
  type Asker,
  type Person,
  type Setup,
} from "./setup";
import { source, syntheticStore, type SyntheticStore } from "./synthetic-evidence";
import { send, unknownId } from "./world";
const HOME = "/api/v1/me/personal-workspace",
  MINE = "/api/v1/me/organizations";
const said = (a: Answer) => [a.status, a.code];
const why = (a: Answer) => [a.status, a.code, a.json?.reason];
const missing = [404, "resource.not_found"],
  silent = [503, "evidence.store_unavailable"],
  forbidden = [403, "auth.forbidden"],
  stepUp = [401, "auth.step_up_required"],
  alone = [403, "policy.denied", "personal_workspace"];
const conflict = (reason: string) => [409, "resource.conflict", reason];
const scope = { purpose: "exercise", source_ids: [source] };
const together = conditional["managed organization"]!;
const isHandover = (action: string) => action.startsWith("case.handover.");
// Nobody else is there who could agree to a step, so nobody is ever asked to.
const isApproval = (action: string) => action.startsWith("approval.");
const all: readonly Operation[] = operations;
const named = (id: string) => all.find((op) => op.id === id)!;
const ok = (a: Answer, status = 200) => {
  assert.equal(a.status, status, JSON.stringify(a.json));
  return a.json;
};
interface Place {
  readonly id: string;
  readonly tenant_id: string;
  readonly uuid: string;
  readonly tenant: string;
  readonly url: string;
}
const place = (json: { id: string; tenant_id: string }): Place => ({
  id: json.id,
  tenant_id: json.tenant_id,
  uuid: internal("org", json.id)!,
  tenant: internal("tnt", json.tenant_id)!,
  url: "/api/v1/orgs/" + json.id,
});
const at = (org: Place, case_id: string) => `${org.url}/cases/${case_id}`;
const old = (org: Place, case_id: string) => `${org.url}/historical-cases/${case_id}`;
// Every way to ask the evidence store something.
const questions = (url: string, id: string): readonly (readonly [string, string, string])[] => [
  ["evidence.list", "GET", url + "/evidence"],
  ["evidence.get", "GET", `${url}/evidence/${id}`],
  ["evidence.timeline", "GET", url + "/timeline"],
  ["custody.history", "GET", url + "/custody"],
  ["evidence.verify", "POST", url + "/verifications"],
];

// The digest of an address that nobody else has.
const digest = () => Buffer.alloc(32, uuid());
// A time the way the evidence contract writes it: without zeros at the end.
const moment = (at = new Date()) => at.toISOString().replace(/\.?0+Z$/, "Z");

function tools(f: Setup, store: SyntheticStore) {
  const workspace = async (who: Person) => place(ok(await who.as("PUT", HOME)));
  const open = async (who: Person, org: Place, changes: object = {}) =>
    ok(
      await who.as("POST", org.url + "/cases", {
        body: { title: "Unexpected sign-ins", scope: { ...scope, ...changes } },
      }),
      201,
    );
  // The evidence store has confirmed the scope and has found every source among those of the tenant.
  // In the application the relay asks it for both (scopes.test.ts).
  const ready = (case_id: string) =>
    f.beyond(
      `UPDATE control.cases SET registered_revision=scope_revision,
 sources_verified_revision=scope_revision WHERE id=$1`,
      [internal("case", case_id)],
    );
  // A record that arrives now. The database says when that is, as it does for the moments that a scope
  // and a workspace begin and end: two clocks never agree.
  const arrive = async (org: Place, changes: object = {}) => {
    const { rows } = await f.db.query<{ now: Date }>("SELECT clock_timestamp() AS now");
    return store.add(org.tenant_id, { ingest_time_utc: moment(rows[0]!.now), ...changes })
      .evidence_id;
  };
  // A workspace with a case and a record that belongs to it.
  async function working(name = "Ama Mensah") {
    const who = await f.person(name),
      org = await workspace(who),
      { id } = await open(who, org);
    await ready(id);
    return { who, org, case_id: id as string, url: at(org, id), evidence_id: await arrive(org) };
  }
  const convert = async (who: Person, org: Place) =>
    ok(await who.as("POST", org.url + "/convert")).governance;
  // Since when and until when it was a personal workspace. The application cannot read every column.
  const times = async ({ tenant }: Place) => {
    const [row] = await f.beyond("SELECT * FROM control.personal_workspaces WHERE tenant_id=$1", [
      tenant,
    ]);
    return row as { provisioned_at: Date; ended_at: Date };
  };
  const join = async (org: Place, role: string, name = role) =>
    f.join(org, await f.person(name), role);
  const rows = (org: Place, table: string, order: string) =>
    scoped(f.db, cfg, { tenant: org.tenant }, async (tx) => {
      const { rows } = await tx.query<Record<string, any>>(
        `SELECT * FROM control.${table} WHERE tenant_id=$1 ORDER BY ${order}`,
        [org.tenant],
      );
      return rows;
    });
  // How the latest request for evidence ended, as the record of it says.
  const outcome = async (org: Place) => {
    const [asked, ended] = await Promise.all([
      rows(org, "evidence_access_records", "requested_at,access_id"),
      rows(org, "evidence_access_outcomes", "access_id"),
    ]);
    const last = asked.at(-1)!,
      o = ended.find((e) => e.access_id === last.access_id)!;
    return {
      of: last.operation,
      outcome: o.outcome,
      code: o.code,
      n: o.record_count,
      ...custody(o),
    };
  };
  const custody = (o: Record<string, any>) => ({ custody: o.custody_id !== null });
  // Ends the only role that somebody has in an organization.
  const leave = (org: Place, who: Person) =>
    f.beyond(
      `UPDATE control.role_grants SET revoked_at=now() WHERE organization_id=$1 AND principal_id=$2
 AND revoked_at IS NULL`,
      [org.uuid, who.id],
    );
  const status = (who: Person, to: string) =>
    f.beyond("UPDATE control.users SET status=$2 WHERE id=$1", [who.id, to]);
  return {
    ...{ workspace, open, ready, arrive, working, convert, times },
    ...{ join, rows, outcome, leave, status },
  };
}

test("a personal workspace", async (t) => {
  const store = syntheticStore();
  const f = await setup({ store });
  t.after(() => f.close());
  t.afterEach(() => {
    store.state.during = undefined;
  });
  const { workspace, open, ready, arrive, working, times, rows, outcome, status, join } = tools(
    f,
    store,
  );

  await t.test("the first request creates it and every other one returns it", async () => {
    const ama = await f.person();
    // Three windows at the same moment.
    const answers = await Promise.all([1, 2, 3].map(() => ama.as("PUT", HOME)));
    const made = ok(answers[0]!);
    for (const a of answers) assert.deepEqual(ok(a), made);
    const org = place(made);
    const { id: _, tenant_id, created_at, updated_at, permissions, policy_version, ...rest } = made;
    assert.deepEqual(rest, {
      name: "Personal workspace",
      slug: "personal-" + org.id.slice(4),
      status: "active",
      governance: "personal",
      role: "org_owner",
      revision: 1,
    });
    // An owner's rights without those that take other people, and with a way to their own cases.
    const own = [...authority.org_owner!].filter(
      (a) => !together.includes(a) && !isHandover(a) && !isApproval(a),
    );
    assert.deepEqual(permissions, [...own, "case.read"].sort());
    assert.deepEqual(ok(await ama.as("GET", org.url)), made);
    const { data } = ok(await ama.as("GET", MINE));
    assert.equal(data.length, 1);
    const { joined_at, ...listed } = data[0];
    assert.deepEqual(listed, made);
    const [entry, ...more] = await f.trail(org);
    assert.deepEqual([entry!.action, entry!.actor_id], ["organization.created", ama.wire]);
    assert.deepEqual([entry!.details.governance, more], ["personal", []]);
    const [event] = await f.events(org, "organization.created");
    assert.deepEqual(event!.data, {
      organization_id: org.id,
      governance: "personal",
      created_by: ama.wire,
    });
  });
  await t.test("nothing that a client sends decides that it is one", async () => {
    const ama = await f.person();
    const org = await f.organization(ama);
    const ask = [
      ["POST", "/api/v1/orgs", { name: "Mine", slug: "org-" + uuid(), governance: "personal" }],
      ["PATCH", org.url, { name: "Mine", governance: "personal" }],
      ["PUT", HOME, { governance: "managed" }],
      ["PUT", HOME, { organization_id: org.id }],
    ] as const;
    for (const [method, url, body] of ask)
      assert.deepEqual(
        said(await ama.as(method, url, { body, revision: 1 })),
        [422, "request.validation_failed"],
        method + JSON.stringify(body),
      );
    assert.equal(ok(await ama.as("GET", org.url)).governance, "managed");
    // An organization with a single member is as managed as any other.
    assert.equal(ok(await ama.as("GET", org.url + "/members")).data.length, 1);
    const [r] = await rows(org, "role_grants", "id");
    assert.equal(r!.role, "org_owner");
    const [row] = await f.beyond(
      "SELECT count(*)::int AS n FROM control.personal_workspaces WHERE tenant_id=$1",
      [org.tenant],
    );
    assert.equal(row!.n, 0);
  });
  await t.test("one for each account and each confirmed address", async () => {
    const email = `Ama.${uuid()}@Example.test`;
    const unsure = await f.person("Ama Mensah", { email, verified: false });
    assert.deepEqual(why(await unsure.as("PUT", HOME)), [
      403,
      "auth.forbidden",
      "email_unverified",
    ]);
    const {
      who: ama,
      org,
      case_id,
      evidence_id,
    } = await (async () => {
      const who = await f.person("Ama Mensah", { email }),
        org = await workspace(who),
        { id } = await open(who, org);
      await ready(id);
      return { who, org, case_id: id as string, evidence_id: await arrive(org) };
    })();
    // The same address in another account. It might be the same person after deleting the first one.
    const again = await f.person("Ama Mensah", { email: email.toLowerCase() });
    const refused = conflict("personal_workspace_exists");
    const without = async () => {
      assert.deepEqual(why(await again.as("PUT", HOME)), refused);
      // Nothing is left of the attempt, and nothing of the first account comes with the address.
      assert.deepEqual(ok(await again.as("GET", MINE)).data, []);
      for (const url of [org.url, at(org, case_id), at(org, case_id) + "/evidence/" + evidence_id])
        assert.deepEqual(said(await again.as("GET", url)), missing, url);
    };
    await without();
    await status(ama, "disabled");
    await without();
    await status(ama, "active");
    // Another address for the first account changes nothing about its workspace.
    await f.beyond("UPDATE control.users SET email=$2 WHERE id=$1", [
      ama.id,
      uuid() + "@example.test",
    ]);
    assert.equal(ok(await ama.as("PUT", HOME)).id, org.id);
    await without();
  });
  await t.test("it counts among the organizations that somebody may own", async () => {
    const ama = await f.person();
    await f.beyond(
      `WITH t AS (INSERT INTO control.tenants (id,slug,display_name)
  SELECT gen_random_uuid(),'tnt-'||gen_random_uuid(),'Synthetic' FROM generate_series(1,20) RETURNING id),
 o AS (INSERT INTO control.organizations (id,tenant_id,slug,name)
  SELECT gen_random_uuid(),id,'org-'||gen_random_uuid(),'Synthetic' FROM t RETURNING id,tenant_id)
 INSERT INTO control.role_grants
  (id,tenant_id,organization_id,principal_id,role,scope_type,scope_id,granted_by)
 SELECT gen_random_uuid(),tenant_id,id,$1,'org_owner','organization',id,$1 FROM o`,
      [ama.id],
    );
    assert.deepEqual(said(await ama.as("PUT", HOME)), [429, "quota.exceeded"]);
  });
  await t.test("nobody can be let in", async () => {
    const { who, org, case_id } = await working();
    const project = ok(
      await who.as("POST", org.url + "/projects", {
        body: { name: "Tracker", slug: "tracker", visibility: "private" },
      }),
      201,
    );
    const other = await f.person("Kofi Boateng");
    const ids = { org_id: org.id, case_id, project_id: project.id, user_id: other.wire };
    const inviting = all.filter((op) => op.action && together.includes(op.action));
    assert.ok(inviting.length >= 9);
    for (const op of inviting) {
      const known: Record<string, string> = { ...ids };
      const params = Object.entries(op.params ?? {}).map(([k, s]) => [k, known[k] ?? unknownId(s)]);
      const a = await send(op, who.as, Object.fromEntries(params));
      assert.deepEqual(why(a), alone, op.id);
      const last = (await f.trail(org)).at(-1)!;
      assert.deepEqual(
        [last.action, last.outcome, last.reason_code],
        ["access.denied", "denied", "personal_workspace"],
        op.id,
      );
    }
    // Neither can the only person in it leave.
    assert.deepEqual(why(await who.as("POST", org.url + "/leave")), [
      403,
      "policy.denied",
      "last_owner",
    ]);
    const grants = await rows(org, "role_grants", "id");
    assert.deepEqual([...new Set(grants.map((g) => g.principal_id))], [who.id]);
    assert.deepEqual(await rows(org, "invitations", "id"), []);
  });
  await t.test("a service identity gets nowhere near a case", async () => {
    const { who, org, case_id, evidence_id } = await working();
    const id = uuid();
    await scoped(f.db, cfg, { tenant: org.tenant }, (tx) =>
      tx.query(
        `INSERT INTO control.service_identities
 (id,tenant_id,organization_id,name,kind,status,idp_client_id,registration,secret_issued_at,
  allowed_actions,created_by)
 VALUES ($1,$2,$3,'Everything','automation','active',$4,$5,now(),$6,$7)`,
        [id, org.tenant, org.uuid, "client-" + id, Buffer.alloc(40), serviceMay, who.id],
      ),
    );
    f.known.set(id, service({ id }));
    const program: Asker = (method, url, a) => f.ask(id, method, url, a);
    assert.equal(ok(await program("GET", org.url)).governance, "personal");
    const ids: Record<string, string> = { org_id: org.id, case_id, evidence_id };
    const closed = all.filter((op) => /\/(historical-)?cases\b|\/convert$/.test(op.path));
    assert.ok(closed.length > 30);
    for (const op of [...closed, named("ensurePersonalWorkspace")]) {
      const params = Object.entries(op.params ?? {}).map(([k, s]) => [k, ids[k] ?? unknownId(s)]);
      const a = await send(op, program, Object.fromEntries(params));
      assert.ok([401, 403, 404].includes(a.status), `${op.id}: ${a.status}`);
    }
  });

  await t.test(
    "opening a case gives its owner a limited role, and the system says so",
    async () => {
      const ama = await f.person(),
        org = await workspace(ama);
      // Nothing is there yet, which is no reason to refuse.
      assert.deepEqual(ok(await ama.as("GET", org.url + "/cases")).data, []);
      const key = "case-" + org.uuid,
        body = { title: "Unexpected sign-ins", scope };
      const ask = () => ama.as("POST", org.url + "/cases", { body, key });
      const [a, b] = await Promise.all([ask(), ask()]);
      const made = ok(a, 201);
      assert.deepEqual(ok(b, 201), made);
      assert.deepEqual(
        [made.role, made.member_count, made.awaiting_handover, made.scope_confirmed],
        ["case_personal", 1, false, false],
      );
      assert.deepEqual(made.permissions, [...authority.case_personal!].sort());
      for (const never of ["case.update", "evidence.read_raw", "evidence.export.approve"])
        assert.ok(!made.permissions.includes(never), never);
      // It begins with the workspace.
      const { provisioned_at } = await times(org);
      assert.equal(made.scope.ingested_from, provisioned_at.toISOString());
      assert.deepEqual(ok(await ama.as("GET", at(org, made.id))), made);
      const listed = ok(await ama.as("GET", org.url + "/cases")).data;
      assert.deepEqual(
        listed.map((c: { id: string; role: string }) => [c.id, c.role]),
        [[made.id, "case_personal"]],
      );
      const members = ok(await ama.as("GET", at(org, made.id) + "/members")).data;
      assert.deepEqual(
        members.map((m: { user_id: string; role: string }) => [m.user_id, m.role]),
        [[ama.wire, "case_personal"]],
      );
      // Once in the trail, once as a role and once as an event, although it was asked for twice.
      const trail = await f.trail(org);
      const [created, provisioned, ...more] = trail.filter((e) =>
        /^case\.(cr|mem.*_p)/.test(e.action),
      );
      assert.deepEqual(more, []);
      assert.deepEqual(
        [created!.action, created!.actor_type, created!.actor_id],
        ["case.created", "user", ama.wire],
      );
      assert.deepEqual(
        [provisioned!.action, provisioned!.actor_type, provisioned!.actor_id, provisioned!.target],
        ["case.member_provisioned", "system", "personal-workspace", made.id],
      );
      assert.deepEqual(provisioned!.details, { user_id: ama.wire, to: "case_personal" });
      for (const k of ["decision_id", "policy_version", "correlation_id"])
        assert.equal(provisioned![k], created![k], k);
      const grants = (await rows(org, "role_grants", "id")).filter((g) => g.scope_type === "case");
      assert.deepEqual(
        grants.map((g) => [g.role, g.granted_by, g.principal_id]),
        [["case_personal", null, ama.id]],
      );
      const [event, ...others] = await f.events(org, "case.member.added");
      assert.deepEqual(others, []);
      assert.deepEqual([event!.data.role, event!.data.added_by], ["case_personal", null]);
    },
  );
  await t.test("a case reaches neither further back nor to single records", async () => {
    const { who, org } = await working();
    const { provisioned_at } = await times(org);
    const before = new Date(provisioned_at.getTime() - 1).toISOString(),
      evidence = external("evd");
    for (const [changes, pointer] of [
      [{ ingested_from: before }, "/scope/ingested_from"],
      [{ ingested_from: "2020-01-01T00:00:00Z" }, "/scope/ingested_from"],
      [{ ingested_until: before }, "/scope/ingested_until"],
      [
        { evidence_ranges: [{ first_evidence_id: evidence, last_evidence_id: evidence }] },
        "/scope/evidence_ranges",
      ],
    ] as const) {
      const a = await who.as("POST", org.url + "/cases", {
        body: { title: "Too much", scope: { ...scope, ...changes } },
      });
      assert.deepEqual(said(a), [422, "request.validation_failed"], JSON.stringify(changes));
      assert.equal(a.json.errors[0].pointer, pointer);
    }
    assert.equal((await rows(org, "cases", "id")).length, 1);
    const exact = await open(who, org, { ingested_from: provisioned_at.toISOString() });
    assert.equal(exact.scope.ingested_from, provisioned_at.toISOString());
  });
  await t.test("no evidence before somebody else has looked at the sources", async () => {
    const ama = await f.person(),
      org = await workspace(ama),
      { id } = await open(ama, org),
      url = at(org, id),
      evidence_id = await arrive(org);
    const refusedFor = async (code: string) => {
      const n = store.asked.length;
      for (const [operation, method, where] of questions(url, evidence_id)) {
        assert.deepEqual(
          said(await ama.as(method, where, method === "POST" ? { body: {} } : {})),
          silent,
        );
        assert.deepEqual(await outcome(org), {
          of: operation,
          outcome: "refused",
          code,
          n: 0,
          custody: false,
        });
      }
      // The store was not asked, so it released nothing.
      assert.equal(store.asked.length, n);
    };
    await refusedFor("scope_unconfirmed");
    await f.confirm(id);
    await refusedFor("sources_unverified");
    await ready(id);
    assert.equal(
      ok(await ama.as("GET", `${url}/evidence/${evidence_id}`)).evidence_id,
      evidence_id,
    );
  });
  await t.test("their own evidence, on record and without the raw part", async () => {
    const { who, org, url, evidence_id } = await working();
    // What arrived before the workspace, from another source or for somebody else is not theirs.
    const elsewhere = [
      await arrive(org, { ingest_time_utc: "2020-01-01T00:00:00Z" }),
      await arrive(org, { source_id: "synthetic-collector-0002" }),
      await arrive((await working()).org),
    ];
    const listed = ok(await who.as("GET", url + "/evidence")).data;
    assert.deepEqual(
      listed.map((e: { evidence_id: string }) => e.evidence_id),
      [evidence_id],
    );
    for (const id of elsewhere)
      assert.deepEqual(said(await who.as("GET", `${url}/evidence/${id}`)), missing);
    for (const [operation, method, where] of questions(url, evidence_id)) {
      const a = await who.as(method, where, method === "POST" ? { body: {} } : {});
      assert.ok(a.status < 300, operation + JSON.stringify(a.json));
      assert.deepEqual(
        [(await outcome(org)).of, (await outcome(org)).outcome],
        [operation, "completed"],
      );
      const last = (await f.trail(org)).at(-1)!;
      assert.deepEqual(
        [last.action, last.actor_id, last.details.governance, last.details.outcome],
        ["evidence.accessed", who.wire, "personal", "completed"],
      );
    }
    // Owning the workspace is no permission for the raw part, however recent the second factor is.
    const raw = `${url}/evidence/${evidence_id}/raw`,
      stale = Math.floor(Date.now() / 1000) - 901,
      n = store.asked.length;
    for (const as of [who.as, who.session({ mfaAt: stale })])
      assert.deepEqual(said(await as("GET", raw)), forbidden);
    // Without any second factor the case itself is out of sight.
    assert.deepEqual(said(await who.session({ mfaAt: undefined })("GET", raw)), missing);
    assert.equal(store.asked.length, n);
  });
  await t.test("without a second factor there is no way to a case", async () => {
    const { who, org, url, evidence_id } = await working(),
      once = who.session({ mfaAt: undefined });
    for (const [method, where, body] of [
      ["POST", org.url + "/cases", { title: "Mine", scope }],
      ["GET", url, undefined],
      ["GET", url + "/evidence", undefined],
      ["GET", `${url}/evidence/${evidence_id}`, undefined],
      ["POST", url + "/exports", { evidence_ids: null, reason: "Mine" }],
    ] as const)
      assert.deepEqual(said(await once(method, where, body ? { body } : {})), stepUp, where);
  });
  await t.test("they may ask for a copy, and nobody can approve it", async () => {
    const { who, org, url } = await working();
    const made = ok(
      await who.as("POST", url + "/exports", { body: { evidence_ids: null, reason: "Mine" } }),
      201,
    );
    assert.deepEqual(
      [made.status, made.approver_available, made.bundle_status],
      ["pending_approval", false, "unavailable"],
    );
    const one = `${url}/exports/${made.id}`;
    for (const [verb, body] of [
      ["approve", undefined],
      ["reject", { reason: "No" }],
    ] as const)
      assert.deepEqual(
        said(await who.as("POST", `${one}/${verb}`, body ? { body } : {})),
        forbidden,
      );
    assert.deepEqual(ok(await who.as("GET", one)), made);
    // Not even the database takes an approval by the person who asked.
    await assert.rejects(
      scoped(f.db, cfg, { tenant: org.tenant, actor: who.id }, (tx) =>
        tx.query(
          `UPDATE control.evidence_export_requests SET status='approved',decided_by=$2,
 decided_at=now(),approval_id=$3 WHERE id=$1`,
          [internal("exp", made.id), who.id, uuid()],
        ),
      ),
      /violates check constraint/,
    );
    assert.equal(ok(await who.as("POST", one + "/cancel")).status, "cancelled");
  });
  await t.test(
    "and cannot change, close or widen a case, or give anybody a part in it",
    async () => {
      const { who, url } = await working();
      const change = { ...scope, reason: "More", source_ids: [source, "other"] };
      for (const [method, where, body] of [
        ["PATCH", url, { title: "Other" }],
        ["POST", url + "/close", { reason: "Done" }],
        ["PUT", url + "/scope", change],
      ] as const)
        assert.deepEqual(
          said(await who.as(method, where, { body, revision: 1 })),
          forbidden,
          where,
        );
      const role = { role: "case_lead" };
      for (const user of [who.wire, (await f.person()).wire])
        assert.deepEqual(why(await who.as("PUT", `${url}/members/${user}`, { body: role })), alone);
      // The role is not one that a request can name.
      const own = { role: "case_personal" };
      assert.deepEqual(said(await who.as("PUT", `${url}/members/${who.wire}`, { body: own })), [
        422,
        "request.validation_failed",
      ]);
    },
  );
  await t.test("a part in a case ends like any other", async () => {
    const { who, org, case_id, url, evidence_id } = await working();
    const until = (interval: string | null) =>
      f.beyond(
        `UPDATE control.role_grants SET valid_from=now()-interval '2 hours',
 valid_until=now()+$2::interval WHERE scope_id=$1`,
        [internal("case", case_id), interval],
      );
    await until("-1 minute");
    assert.deepEqual(said(await who.as("GET", url)), missing);
    assert.deepEqual(said(await who.as("GET", `${url}/evidence/${evidence_id}`)), missing);
    // Asking for the workspace again does not bring it back.
    assert.equal(ok(await who.as("PUT", HOME)).id, org.id);
    assert.deepEqual(said(await who.as("GET", url)), missing);
    await until(null);
    assert.equal(ok(await who.as("GET", url)).role, "case_personal");
  });
  await t.test("a suspended workspace or tenant opens nothing", async () => {
    const { who, org, url, evidence_id } = await working();
    const every = [org.url + "/cases", url, `${url}/evidence/${evidence_id}`];
    for (const table of ["organizations", "tenants"]) {
      const to = (state: string) =>
        f.beyond(`UPDATE control.${table} SET status=$2 WHERE id=$1`, [
          table === "tenants" ? org.tenant : org.uuid,
          state,
        ]);
      await to("suspended");
      for (const where of every)
        assert.deepEqual(said(await who.as("GET", where)), [403, "tenant.suspended"], where);
      // It is still theirs, and there is no second one instead of it.
      const again = ok(await who.as("PUT", HOME));
      assert.deepEqual([again.id, again.status], [org.id, "suspended"]);
      await to("active");
    }
    for (const where of every) ok(await who.as("GET", where));
  });
  await t.test(
    "the store that fails, or whose answer cannot be recorded, shows nothing",
    async () => {
      const { who, org, url, evidence_id } = await working();
      const one = `${url}/evidence/${evidence_id}`;
      store.state.during = () => {
        throw new StoreFailure("custody_unavailable", "failed");
      };
      const a = await who.as("GET", one);
      assert.deepEqual([...said(a), a.json.retryable], [...silent, true]);
      assert.deepEqual(await outcome(org), {
        of: "evidence.get",
        outcome: "failed",
        code: "custody_unavailable",
        n: 0,
        custody: false,
      });
      // The store has released the record, and somebody has closed the attempt meanwhile.
      store.state.during = () =>
        f.beyond("DELETE FROM control.evidence_access_open WHERE tenant_id=$1", [org.tenant]);
      const b = await who.as("GET", one);
      assert.deepEqual(said(b), silent);
      assert.ok(!JSON.stringify(b.json).includes(evidence_id));
    },
  );

  await t.test("the database holds these rules on its own", async () => {
    const { who, org, case_id } = await working();
    const other = await f.person("Kofi Boateng"),
      managed = await f.organization(who),
      theirs = await f.organization(other);
    const as = (tenant: string, actor: string, statement: string, values: unknown[]) =>
      scoped(f.db, cfg, { tenant, actor }, (tx) => tx.query(statement, values));
    const refuses = async (
      what: string,
      tried: Promise<unknown>,
      by = /row-level security policy/,
    ) => assert.rejects(tried, by, what);
    const personal = `INSERT INTO control.personal_workspaces
 (organization_id,tenant_id,owner_id,address_hash) VALUES ($1,$2,$3,$4)`;
    await refuses(
      "an organization that exists becomes personal",
      as(theirs.tenant, other.id, personal, [theirs.uuid, theirs.tenant, other.id, digest()]),
    );
    // Not even once nobody has a role in it any more.
    await f.beyond("UPDATE control.role_grants SET revoked_at=now() WHERE organization_id=$1", [
      theirs.uuid,
    ]);
    await refuses(
      "one that everybody has left",
      as(theirs.tenant, other.id, personal, [theirs.uuid, theirs.tenant, other.id, digest()]),
    );
    const fresh = async () => {
      const [tenant, id] = [uuid(), uuid()];
      await as(
        tenant,
        other.id,
        "INSERT INTO control.tenants (id,slug,display_name) VALUES ($1,$2,'S')",
        [tenant, "tnt-" + uuid()],
      );
      await as(
        tenant,
        other.id,
        "INSERT INTO control.organizations (id,tenant_id,slug,name) VALUES ($1,$2,$3,'S')",
        [id, tenant, "org-" + uuid()],
      );
      return { tenant, id };
    };
    const { tenant, id } = await fresh();
    await refuses(
      "a workspace for somebody else",
      as(tenant, who.id, personal, [id, tenant, other.id, digest()]),
    );
    await assert.rejects(
      as(tenant, who.id, personal, [id, tenant, who.id, digest()]),
      { code: "resource.conflict" },
      "a second one",
    );
    const grant = `INSERT INTO control.role_grants
 (id,tenant_id,organization_id,principal_id,role,scope_type,scope_id,granted_by,revision)
 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,9)`;
    const give = (
      { tenant, uuid: org }: Pick<Place, "tenant" | "uuid">,
      whom: Person,
      role: string,
      [type, at]: readonly [string, string],
    ) => as(tenant, who.id, grant, [uuid(), tenant, org, whom.id, role, type, at, who.id]);
    const inCase = ["case", internal("case", case_id)!] as const,
      inOrg = ["organization", org.uuid] as const;
    await refuses("a second member", give(org, other, "member", inOrg));
    await refuses("a second owner", give(org, other, "org_owner", inOrg));
    await refuses("another role for the owner", give(org, who, "security_admin", inOrg));
    await refuses("somebody else in the case", give(org, other, "case_personal", inCase));
    await refuses("more than the limited role", give(org, who, "case_lead", inCase));
    const inquiry = uuid();
    await as(
      managed.tenant,
      who.id,
      "INSERT INTO control.cases (id,tenant_id,organization_id,title,created_by) VALUES ($1,$2,$3,'C',$4)",
      [inquiry, managed.tenant, managed.uuid, who.id],
    );
    await refuses(
      "the limited role in a managed organization",
      give(managed, who, "case_personal", ["case", inquiry]),
    );
    await refuses(
      "an invitation",
      as(
        org.tenant,
        who.id,
        `INSERT INTO control.invitations
 (id,tenant_id,organization_id,email,role,token_hash,expires_at,created_by)
 VALUES ($1,$2,$3,'kofi@example.test','member',$4,now()+interval '1 day',$5)`,
        [uuid(), org.tenant, org.uuid, digest(), who.id],
      ),
    );
    const widen = (from: string | null, ranges: string | null) =>
      as(
        org.tenant,
        who.id,
        `INSERT INTO control.case_scopes (tenant_id,case_id,revision,status,purpose,source_ids,
 ingested_from,evidence_ranges,reason,changed_by,decision_id,policy_version)
 VALUES ($1,$2,2,'open','exercise',$3,$4,$5,'More',$6,'pdc_x','authz-fixture')`,
        [org.tenant, inCase[1], [source], from, ranges, who.id],
      );
    await refuses("a scope without a beginning", widen(null, null));
    await refuses("a scope from before the workspace", widen("2020-01-01T00:00:00Z", null));
    const evidence = external("evd");
    await refuses(
      "single records",
      widen(
        "2100-01-01T00:00:00Z",
        JSON.stringify([{ first_evidence_id: evidence, last_evidence_id: evidence }]),
      ),
    );
    // The application may not say that the store has looked at the sources.
    await refuses(
      "sources that nobody has checked",
      as(
        org.tenant,
        who.id,
        "UPDATE control.cases SET sources_verified_revision=scope_revision WHERE id=$1",
        [inCase[1]],
      ),
      /permission denied/,
    );
    const end = (statement: string, actor = who) =>
      as(org.tenant, actor.id, "UPDATE control.personal_workspaces SET " + statement, []);
    await refuses("somebody else's hand", end(`ended_at=now(),ended_by='${who.id}'`, other));
    await refuses("the end in the past", end(`ended_at=provisioned_at,ended_by='${who.id}'`));
    await refuses("another owner", end(`owner_id='${other.id}'`), /permission denied/);
    // A role that has ended stays ended.
    await join(managed, "member", "Efua Sarpong");
    await refuses(
      "a role that comes back",
      as(
        theirs.tenant,
        other.id,
        "UPDATE control.role_grants SET revoked_at=NULL WHERE organization_id=$1",
        [theirs.uuid],
      ),
    );
  });
});

test("an answer is compared before anybody sees it", async (t) => {
  const store = syntheticStore();
  const f = await setup({ store });
  t.after(() => f.close());
  t.afterEach(() => {
    store.state.during = undefined;
  });
  const { open, ready, arrive, working, convert, join, rows, outcome, status, leave } = tools(
    f,
    store,
  );
  // The same in both kinds of organization. In a managed one the lead asks.
  async function managed() {
    const owner = await f.person("Ama Mensah"),
      org = place(await f.organization(owner)),
      guard = await join(org, "security_admin", "Yaw Darko"),
      lead = await join(org, "member", "Efua Sarpong"),
      { id } = await open(guard, org);
    ok(
      await guard.as("PUT", `${at(org, id)}/members/${lead.wire}`, { body: { role: "case_lead" } }),
    );
    await ready(id);
    return {
      ...{ who: lead, owner, guard, org, case_id: id as string },
      ...{ url: at(org, id), evidence_id: await arrive(org) },
    };
  }
  const kinds = { personal: working, managed } as const;

  for (const [kind, make] of Object.entries(kinds))
    await t.test(`what does not belong to the case is not shown: ${kind}`, async () => {
      const { who, org, case_id, url, evidence_id } = await make();
      // The store of a tenant is asked with the scope of the case. This one ignores both.
      const release = (value: object, ids: readonly string[]) => {
        store.state.during = undefined;
        const { get } = store;
        store.get = async () => ({
          custody_id: "cus_" + external("evd").slice(4),
          evidence_ids: [...ids],
          value: value as never,
        });
        return () => (store.get = get);
      };
      const right = {
        ...store.add(org.tenant_id, { ingest_time_utc: moment() }),
        evidence_id,
      };
      const wrong: readonly (readonly [string, object, readonly string[]])[] = [
        ["another tenant", { ...right, tenant_id: external("tnt") }, [evidence_id]],
        ["another source", { ...right, source_id: "synthetic-collector-0002" }, [evidence_id]],
        [
          "before the scope begins",
          { ...right, ingest_time_utc: "2020-01-01T00:00:00Z" },
          [evidence_id],
        ],
        ["another record than the one asked for", { ...right, evidence_id: external("evd") }, []],
        ["more than was asked for", right, [evidence_id, external("evd")]],
        ["a release that the store did not record", right, []],
      ];
      if (kind === "managed") {
        // A beginning is not required there, so the case gets one.
        const body = { ...scope, ingested_from: new Date(Date.now() - 60000).toISOString() };
        ok(
          await who.as("PUT", url + "/scope", { body: { ...body, reason: "Later" }, revision: 1 }),
        );
        await ready(case_id);
      }
      for (const [what, value, ids] of wrong) {
        const back = release(value, ids);
        f.lines.length = 0;
        const a = await who.as("GET", `${url}/evidence/${evidence_id}`);
        back();
        assert.deepEqual(said(a), silent, what);
        assert.deepEqual(await outcome(org), {
          of: "evidence.get",
          outcome: "failed",
          code: "outside_case",
          n: 0,
          custody: true,
        });
        const line = f.lines.map((l) => JSON.parse(l)).find((l) => /outside_case/.test(l.event));
        assert.deepEqual([line?.event, line?.case_id], ["security.evidence_outside_case", case_id]);
        // From here on nothing more is asked under this scope, by any of the operations.
        const n = store.asked.length;
        for (const [, method, where] of questions(url, evidence_id)) {
          assert.deepEqual(
            said(await who.as(method, where, method === "POST" ? { body: {} } : {})),
            silent,
          );
          assert.equal((await outcome(org)).code, "scope_distrusted");
        }
        assert.equal(store.asked.length, n);
        // It ends with a scope that is confirmed anew.
        await f.beyond(
          "DELETE FROM control.evidence_access_outcomes WHERE code='outside_case' AND tenant_id=$1",
          [org.tenant],
        );
      }
      const back = release(right, [evidence_id]);
      assert.equal(
        ok(await who.as("GET", `${url}/evidence/${evidence_id}`)).evidence_id,
        evidence_id,
      );
      back();
    });
  await t.test("a new scope ends the distrust", async () => {
    const { who, org, case_id, url, evidence_id } = await managed();
    const { get } = store;
    store.get = async () => ({ custody_id: "cus_x", evidence_ids: [], value: {} as never });
    assert.deepEqual(said(await who.as("GET", `${url}/evidence/${evidence_id}`)), silent);
    store.get = get;
    assert.deepEqual(said(await who.as("GET", `${url}/evidence/${evidence_id}`)), silent);
    assert.equal((await outcome(org)).code, "scope_distrusted");
    const body = { ...scope, source_ids: [source, "synthetic-collector-0002"], reason: "Checked" };
    ok(await who.as("PUT", url + "/scope", { body, revision: 1 }));
    await ready(case_id);
    ok(await who.as("GET", `${url}/evidence/${evidence_id}`));
  });

  // Somebody loses the right to see the answer while the store is still answering.
  interface Working {
    readonly who: Person;
    readonly org: Place;
    readonly case_id: string;
  }
  const inCase = (w: Working, change: string) =>
    f.beyond(`UPDATE control.role_grants SET ${change} WHERE scope_id=$1`, [
      internal("case", w.case_id),
    ]);
  type Losing = Readonly<Record<string, (w: Working) => Promise<unknown>>>;
  const losing: Losing = {
    "the account is disabled": (w) => status(w.who, "disabled"),
    "the organization is suspended": (w) =>
      f.beyond("UPDATE control.organizations SET status='suspended' WHERE id=$1", [w.org.uuid]),
    "the tenant is suspended": (w) =>
      f.beyond("UPDATE control.tenants SET status='suspended' WHERE id=$1", [w.org.tenant]),
    "the part in the case ends": (w) => inCase(w, "revoked_at=now()"),
    "the part in the case expires": (w) =>
      inCase(w, "valid_from=now()-interval '2 hours',valid_until=now()-interval '1 second'"),
    "the membership ends": (w) => leave(w.org, w.who),
  };
  // The change to a managed organization ends the limited role, makes it count for nothing and closes
  // the case. The last two are enough by themselves.
  const single: Readonly<Record<string, Losing>> = {
    personal: {
      "the limited role counts for nothing": (w) =>
        f.beyond(
          "UPDATE control.personal_workspaces SET ended_at=provisioned_at,ended_by=owner_id WHERE tenant_id=$1",
          [w.org.tenant],
        ),
    },
    managed: {
      "the case is one from a personal time": (w) =>
        f.beyond(
          `INSERT INTO control.personal_workspaces
 (organization_id,tenant_id,owner_id,address_hash,ended_at,ended_by) VALUES ($1,$2,$3,$4,now(),$3)`,
          [w.org.uuid, w.org.tenant, w.who.id, digest()],
        ),
    },
  };
  for (const [kind, make] of Object.entries(kinds))
    for (const [what, lose] of Object.entries({ ...losing, ...single[kind] }))
      await t.test(`${what} while the store answers: ${kind}`, async () => {
        const { who, org, case_id, url, evidence_id } = await make();
        store.state.during = () => lose({ who, org, case_id });
        const a = await who.as("GET", `${url}/evidence/${evidence_id}`);
        assert.deepEqual(said(a), missing);
        assert.ok(!JSON.stringify(a.json).includes(evidence_id));
        // The store's own record of the release stays, and ours says that nobody saw it.
        assert.deepEqual(await outcome(org), {
          of: "evidence.get",
          outcome: "refused",
          code: "access_ended",
          n: 0,
          custody: true,
        });
      });
  await t.test("the case is closed or changed while the store answers", async () => {
    const { who, guard, org, case_id, url, evidence_id } = await managed();
    const one = () => who.as("GET", `${url}/evidence/${evidence_id}`);
    const body = { ...scope, source_ids: [source, "other"], reason: "More" };
    store.state.during = async () => {
      store.state.during = undefined;
      ok(await guard.as("PUT", url + "/scope", { body, revision: 1 }));
    };
    assert.deepEqual(said(await one()), silent);
    assert.deepEqual(
      [(await outcome(org)).outcome, (await outcome(org)).code],
      ["refused", "scope_changed"],
    );
    await ready(case_id);
    store.state.during = async () => {
      store.state.during = undefined;
      ok(await guard.as("POST", url + "/close", { body: { reason: "Done" } }));
    };
    assert.deepEqual(why(await one()), conflict("case_closed"));
    assert.deepEqual(
      [(await outcome(org)).code, (await outcome(org)).custody],
      ["case_closed", true],
    );
    // How the evidence was handled can still be read.
    store.state.during = undefined;
    await ready(case_id);
    ok(await who.as("GET", url + "/custody"));
  });
  await t.test("the workspace becomes a managed organization while the store answers", async () => {
    const { who, org, url, evidence_id } = await working();
    store.state.during = async () => {
      store.state.during = undefined;
      assert.equal(await convert(who, org), "managed");
    };
    const a = await who.as("GET", `${url}/evidence/${evidence_id}`);
    assert.deepEqual(said(a), missing);
    assert.ok(!JSON.stringify(a.json).includes(evidence_id));
    const { outcome: end, code, custody } = await outcome(org);
    assert.deepEqual([end, code, custody], ["refused", "access_ended", true]);
    assert.equal((await rows(org, "evidence_access_open", "access_id")).length, 0);
  });
});

test("turning it into a managed organization", async (t) => {
  const store = syntheticStore();
  const f = await setup({ store });
  t.after(() => f.close());
  t.afterEach(() => {
    store.state.during = undefined;
  });
  const { workspace, open, working, convert, times, join, rows, leave } = tools(f, store);
  // What a request must never change, as the tables hold it.
  const kept = ["cases", "case_scopes", "evidence_access_records", "evidence_access_outcomes"];
  const keys: Record<string, string> = {
    cases: "id",
    case_scopes: "case_id,revision",
    evidence_access_records: "access_id",
    evidence_access_outcomes: "access_id",
  };
  const everything = (org: Place) =>
    Promise.all(kept.map((table) => rows(org, table, keys[table]!)));

  await t.test("the cases, their evidence and every record of access stay and close", async () => {
    const w = await working();
    const second = (await open(w.who, w.org)).id as string;
    for (const [, method, where] of questions(w.url, w.evidence_id))
      await w.who.as(method, where, method === "POST" ? { body: {} } : {});
    const copy = ok(
      await w.who.as("POST", w.url + "/exports", { body: { evidence_ids: null, reason: "Mine" } }),
      201,
    );
    const before = await everything(w.org),
      trail = await f.trail(w.org),
      n = store.asked.length;
    const a = ok(await w.who.as("POST", w.org.url + "/convert"));
    assert.deepEqual(
      [a.id, a.governance, a.role, a.revision],
      [w.org.id, "managed", "org_owner", 1],
    );
    // From now on an owner's rights, and how to get the old cases back.
    const own = [...authority.org_owner!].filter(
      (x) => x !== "organization.convert" && x !== "case.handover.recover",
    );
    assert.deepEqual(a.permissions, own.sort());
    assert.deepEqual(await everything(w.org), before);
    const after = await f.trail(w.org);
    assert.deepEqual(after.slice(0, trail.length), trail);
    const [entry, ...more] = after.slice(trail.length);
    assert.deepEqual(more, []);
    assert.deepEqual(
      [entry!.action, entry!.actor_id, entry!.target, entry!.details],
      [
        "organization.converted",
        w.who.wire,
        w.org.id,
        { changed: true, case_roles_ended: 2, exports_withdrawn: 1 },
      ],
    );
    const [event] = await f.events(w.org, "organization.converted");
    assert.deepEqual(event!.data, { organization_id: w.org.id, converted_by: w.who.wire });
    const [request] = await rows(w.org, "evidence_export_requests", "id");
    assert.deepEqual([external("exp", request!.id), request!.status], [copy.id, "cancelled"]);
    const inCases = (await rows(w.org, "role_grants", "id")).filter((g) => g.scope_type === "case");
    assert.equal(inCases.length, 2);
    assert.ok(inCases.every((g) => g.revoked_at && g.revoked_by === w.who.id));
    // Closed to the person whose they were, in every way there is to look at a case.
    assert.deepEqual(said(await w.who.as("GET", w.org.url + "/cases")), forbidden);
    for (const id of [w.case_id, second])
      for (const op of all.filter((op) => op.path.includes("/cases/{case_id}"))) {
        const ids: Record<string, string> = { org_id: w.org.id, case_id: id, export_id: copy.id };
        ids.evidence_id = w.evidence_id;
        const params = Object.entries(op.params ?? {}).map(([k, s]) => [k, ids[k] ?? unknownId(s)]);
        assert.deepEqual(
          said(await send(op, w.who.as, Object.fromEntries(params))),
          missing,
          op.id,
        );
      }
    assert.equal(store.asked.length, n);
  });
  await t.test("nobody who joins finds any of it, whatever their role", async () => {
    const w = await working();
    const text = "Unexpected sign-ins";
    await convert(w.who, w.org);
    for (const role of [
      "org_owner",
      "org_admin",
      "security_admin",
      "billing_admin",
      "auditor",
      "member",
    ]) {
      const who = await join(w.org, role);
      const list = await who.as("GET", w.org.url + "/cases");
      if (role === "security_admin") assert.deepEqual(ok(list).data, []);
      else assert.deepEqual(said(list), forbidden);
      for (const [, method, where] of [
        ["", "GET", w.url] as const,
        ...questions(w.url, w.evidence_id),
      ])
        assert.deepEqual(
          said(await who.as(method, where, method === "POST" ? { body: {} } : {})),
          missing,
          `${role} ${where}`,
        );
      // Nobody can be let into the case either, by themselves or by others.
      const body = { role: "case_lead" };
      const a = await who.as("PUT", `${w.url}/members/${who.wire}`, { body });
      assert.deepEqual(said(a), missing, role);
      // Who is responsible learns that a case waits, and not what it is about.
      const waiting = await who.as("GET", w.org.url + "/historical-cases");
      if (["org_owner", "security_admin"].includes(role)) {
        const [c, ...more] = ok(waiting).data;
        assert.deepEqual(more, []);
        assert.deepEqual([c.id, c.title, c.scope, c.handover], [w.case_id, null, null, null]);
      } else assert.deepEqual(said(waiting), forbidden, role);
      if (role === "auditor") {
        const entries = JSON.stringify(
          ok(await who.as("GET", w.org.url + "/audit-events?limit=100")).data,
        );
        assert.ok(entries.includes(w.case_id) && !entries.includes(text));
      }
    }
    // The person whose workspace it was still knows which cases they were.
    const [mine] = ok(await w.who.as("GET", w.org.url + "/historical-cases")).data;
    assert.deepEqual([mine.id, mine.title, mine.scope.source_ids], [w.case_id, text, [source]]);
  });
  await t.test("it happens once, and nothing leads back", async () => {
    const w = await working();
    const key = "convert-" + w.org.uuid;
    const ask = (k?: string) => w.who.as("POST", w.org.url + "/convert", k ? { key: k } : {});
    const [a, b] = await Promise.all([ask(key), ask(key)]);
    assert.deepEqual(ok(a), ok(b));
    assert.equal((await f.events(w.org, "organization.converted")).length, 1);
    // Asked for again it says what is true already.
    assert.equal(ok(await ask()).governance, "managed");
    const said_ = (await f.trail(w.org)).filter((e) => e.action === "organization.converted");
    assert.deepEqual(
      said_.map((e) => e.details.changed),
      [true, false],
    );
    // A new personal workspace is another organization with nothing in it.
    const next = await workspace(w.who);
    assert.notEqual(next.id, w.org.id);
    assert.deepEqual(ok(await w.who.as("GET", next.url + "/cases")).data, []);
    assert.equal(ok(await w.who.as("GET", w.org.url)).governance, "managed");
    // Not in the database either.
    const as = (statement: string) =>
      scoped(f.db, cfg, { tenant: w.org.tenant, actor: w.who.id }, (tx) => tx.query(statement));
    const reopened = await as("UPDATE control.personal_workspaces SET ended_at=NULL,ended_by=NULL");
    assert.equal(reopened.rowCount, 0);
    await assert.rejects(
      as("DELETE FROM control.personal_workspaces"),
      /permission denied for table personal_workspaces/,
    );
  });
  await t.test("an organization that never was one says so and changes nothing", async () => {
    const ama = await f.person(),
      org = place(await f.organization(ama));
    const { governance, permissions } = ok(await ama.as("POST", org.url + "/convert"));
    assert.equal(governance, "managed");
    assert.ok(!permissions.some((p: string) => isHandover(p) || p === "organization.convert"));
    assert.deepEqual((await f.events(org, "organization.converted")).length, 0);
    assert.deepEqual(ok(await ama.as("GET", org.url + "/historical-cases")).data, []);
  });
  await t.test("one member or none of the others left, it stays managed", async () => {
    const ama = await f.person("Ama Mensah"),
      org = place(await f.organization(ama)),
      others = [];
    for (const role of ["org_owner", "org_admin", "security_admin", "member"])
      others.push(await join(org, role));
    const [, , guard] = others as [Person, Person, Person, Person];
    const { id } = await open(guard, org);
    for (const who of others) {
      const { revision } = ok(await ama.as("GET", `${org.url}/members/${who.wire}`));
      ok(await ama.as("DELETE", `${org.url}/members/${who.wire}`, { revision }), 204);
    }
    assert.equal(ok(await ama.as("GET", org.url + "/members")).data.length, 1);
    const seen = ok(await ama.as("GET", org.url));
    assert.equal(seen.governance, "managed");
    // The rules are the ones for many: no part in a case without somebody who gives it.
    assert.deepEqual(said(await ama.as("GET", at(org, id))), missing);
    const mine = await open(ama, org);
    assert.deepEqual([mine.role, mine.member_count, mine.permissions], [null, 0, []]);
    assert.deepEqual(said(await ama.as("GET", at(org, mine.id))), missing);
    const own = await workspace(ama);
    assert.notEqual(own.id, org.id);
  });
  await t.test("requests that were waiting are decided by the new rules", async () => {
    // Everything here waits for the organization while somebody turns it into a managed one.
    const turn =
      (who: Person) =>
      async (tx: { query: (q: string, v?: unknown[]) => Promise<{ rowCount: number | null }> }) => {
        await tx.query("SELECT set_config('app.actor_id',$1,true)", [who.id]);
        const { rowCount } = await tx.query(
          `UPDATE control.personal_workspaces SET ended_at=clock_timestamp()+interval '1 millisecond',
 ended_by=owner_id WHERE ended_at IS NULL`,
        );
        assert.equal(rowCount, 1);
        await tx.query(
          "UPDATE control.role_grants SET revoked_at=now(),revoked_by=$1 WHERE role='case_personal' AND revoked_at IS NULL",
          [who.id],
        );
      };
    {
      const { who, org } = await working();
      const body = { email: uuid() + "@example.test", role: "member" };
      const a = await meanwhile(
        f,
        org,
        () => who.as("POST", org.url + "/invitations", { body }),
        turn(who),
      );
      // Inviting became possible in that moment, and a second factor is there.
      assert.equal(ok(a, 201).status, "pending");
    }
    {
      const { who, org } = await working();
      const a = await meanwhile(
        f,
        org,
        () => who.as("POST", org.url + "/cases", { body: { title: "Late", scope } }),
        turn(who),
      );
      const made = ok(a, 201);
      // An ordinary case of a managed organization: it begins now and takes nobody in.
      assert.deepEqual([made.role, made.member_count, made.awaiting_handover], [null, 0, false]);
      const { ended_at } = await times(org);
      assert.equal(made.scope.ingested_from, ended_at.toISOString());
    }
    {
      const { who, org } = await working();
      const a = await meanwhile(f, org, () => who.as("POST", org.url + "/convert"), turn(who));
      assert.equal(ok(a).governance, "managed");
      assert.equal((await f.events(org, "organization.converted")).length, 0);
    }
  });
  await t.test("whichever comes first, a request and the change never mix", async () => {
    // Both at the same moment, several times. Either order is right, and nothing in between.
    for (let i = 0; i < 4; i++) {
      const { who, org } = await working();
      const [turned, made] = await Promise.all([
        who.as("POST", org.url + "/convert"),
        who.as("POST", org.url + "/cases", { body: { title: "Now", scope } }),
      ]);
      assert.equal(ok(turned).governance, "managed");
      const { id, role } = ok(made, 201);
      const grants = (await rows(org, "role_grants", "id")).filter((g) => g.scope_type === "case");
      assert.ok(grants.every((g) => g.role === "case_personal" && g.revoked_at !== null));
      assert.equal(grants.length, role === "case_personal" ? 2 : 1);
      assert.deepEqual(said(await who.as("GET", at(org, id))), missing);
    }
  });
  await t.test("the first invitation, and what its reader does not get", async () => {
    const w = await working();
    const guest = await f.person("Kofi Boateng");
    const body = { email: guest.email, role: "security_admin" };
    const invite = () => w.who.as("POST", w.org.url + "/invitations", { body });
    assert.deepEqual(why(await invite()), alone);
    await convert(w.who, w.org);
    const { id } = ok(await invite(), 201);
    // They join while the person whose cases they were asks for evidence.
    const [joined, asked] = await Promise.all([
      guest.as("POST", "/api/v1/invitations/accept", { body: { invitation_id: id } }),
      w.who.as("GET", `${w.url}/evidence/${w.evidence_id}`),
    ]);
    assert.equal(ok(joined).governance, "managed");
    assert.deepEqual(said(asked), missing);
    assert.deepEqual(ok(await guest.as("GET", w.org.url + "/cases")).data, []);
    assert.deepEqual(said(await guest.as("GET", w.url)), missing);
  });
  await t.test(
    "another owner gets nothing of it, and neither does somebody who comes back",
    async () => {
      const w = await working();
      await convert(w.who, w.org);
      const next = await join(w.org, "org_owner", "Kofi Boateng");
      const me = `${w.org.url}/members/${w.who.wire}`;
      const { revision } = ok(await next.as("GET", me));
      ok(await next.as("PATCH", me, { body: { role: "member" }, revision }));
      const ways = [w.url, `${w.url}/evidence/${w.evidence_id}`];
      for (const who of [next, w.who])
        for (const url of ways) assert.deepEqual(said(await who.as("GET", url)), missing);
      await leave(w.org, w.who);
      for (const url of [w.org.url, ...ways])
        assert.deepEqual(said(await w.who.as("GET", url)), missing);
      await f.join(w.org, w.who, "org_owner");
      for (const url of ways) assert.deepEqual(said(await w.who.as("GET", url)), missing);
    },
  );
  await t.test(
    "a new case begins with the change, or it waits for a handover as well",
    async () => {
      const w = await working();
      await convert(w.who, w.org);
      const guard = await join(w.org, "security_admin", "Yaw Darko");
      const { provisioned_at, ended_at } = await times(w.org);
      const now = await open(guard, w.org);
      assert.deepEqual(
        [now.scope.ingested_from, now.awaiting_handover],
        [ended_at.toISOString(), false],
      );
      const exact = await open(guard, w.org, { ingested_from: ended_at.toISOString() });
      assert.equal(exact.awaiting_handover, false);
      const earlier = { ...scope, ingested_from: new Date(ended_at.getTime() - 1).toISOString() };
      // An existing case cannot be led back there.
      const moved = await guard.as("PUT", at(w.org, now.id) + "/scope", {
        body: { ...earlier, reason: "Earlier" },
        revision: 1,
      });
      assert.deepEqual(why(moved), conflict("historical_evidence"));
      // A new one can be meant for it. It is closed to the person who opened it, too.
      const closed = await open(guard, w.org, { ingested_from: earlier.ingested_from });
      assert.deepEqual(
        [closed.awaiting_handover, closed.role, closed.permissions, closed.member_count],
        [true, null, [], 0],
      );
      assert.deepEqual(said(await guard.as("GET", at(w.org, closed.id))), missing);
      const [entry] = (await f.trail(w.org)).filter((e) => e.target === closed.id);
      assert.deepEqual(entry!.details, { scope_revision: 1, awaiting_handover: true });
      const seen = ok(await guard.as("GET", w.org.url + "/cases")).data.map(
        (c: { id: string }) => c.id,
      );
      assert.deepEqual(seen, [now.id, exact.id]);
      const waiting = ok(await w.who.as("GET", w.org.url + "/historical-cases")).data;
      assert.deepEqual(
        waiting.map((c: { id: string }) => c.id),
        [w.case_id, closed.id],
      );
      assert.ok(provisioned_at < ended_at);
      // In the database the same rule stands behind the answer.
      const refused = (statement: string, values: unknown[]) =>
        assert.rejects(
          scoped(f.db, cfg, { tenant: w.org.tenant, actor: guard.id }, (tx) =>
            tx.query(statement, values),
          ),
          /row-level security policy/,
        );
      await refused(
        `INSERT INTO control.case_scopes (tenant_id,case_id,revision,status,purpose,source_ids,
 ingested_from,reason,changed_by,decision_id,policy_version)
 VALUES ($1,$2,2,'open','exercise',$3,$4,'Earlier',$5,'pdc_x','authz-fixture')`,
        [w.org.tenant, internal("case", now.id), [source], earlier.ingested_from, guard.id],
      );
      await refused(
        `INSERT INTO control.role_grants
 (id,tenant_id,organization_id,principal_id,role,scope_type,scope_id,granted_by)
 VALUES ($1,$2,$3,$4,'case_lead','case',$5,$4)`,
        [uuid(), w.org.tenant, w.org.uuid, guard.id, internal("case", w.case_id)],
      );
      await refused(
        `INSERT INTO control.evidence_access_records (tenant_id,access_id,attempt,case_id,scope_revision,
 operation,query,query_hash,purpose,actor_type,actor_id,client_id,decision_id,policy_version,correlation_id)
 VALUES ($1,$2,1,$3,1,'evidence.list','{}',$4,'exercise','user',$5,'forge-web','pdc_x','authz-fixture','req_x')`,
        [w.org.tenant, uuid(), internal("case", w.case_id), Buffer.alloc(32), guard.id],
      );
    },
  );
});

test("opening a case from the personal time", async (t) => {
  const store = syntheticStore();
  const f = await setup({ store });
  t.after(() => f.close());
  t.afterEach(() => {
    store.state.during = undefined;
  });
  const { open, ready, arrive, working, convert, times, join, rows, outcome, leave, status } =
    tools(f, store);
  // A converted workspace with a guardian, somebody who could lead, and the person whose it was.
  async function converted() {
    const w = await working();
    await convert(w.who, w.org);
    const guard = await join(w.org, "security_admin", "Yaw Darko"),
      lead = await join(w.org, "member", "Efua Sarpong");
    const one = old(w.org, w.case_id);
    const ask = (as: Asker, who: Person = lead, verb = "handovers", reason = "For the audit") =>
      as("POST", `${one}/${verb}`, { body: { lead_id: who.wire, reason } });
    const decide = (as: Asker, id: string, verb = "approve") =>
      as(
        "POST",
        `${one}/handovers/${id}/${verb}`,
        verb === "reject" ? { body: { reason: "No" } } : {},
      );
    return { ...w, guard, lead, one, ask, decide };
  }
  const list = async (as: Asker, org: Place) =>
    ok(await as("GET", org.url + "/historical-cases")).data;

  await t.test("one asks, another agrees, and the lead who was named gets the case", async () => {
    const w = await converted();
    const other = await join(w.org, "org_owner", "Kofi Boateng");
    const made = ok(await w.ask(w.who.as), 201);
    const { id, requested_at, expires_at, ...rest } = made;
    assert.match(id, /^hov_/);
    assert.deepEqual(rest, {
      status: "pending",
      recovery: false,
      lead: { user_id: w.lead.wire, name: "Efua Sarpong" },
      reason: "For the audit",
      requested_by: { user_id: w.who.wire, name: "Ama Mensah" },
      decided_by: null,
      decided_at: null,
      decision_reason: null,
      approver_available: true,
    });
    assert.equal(Math.round((Date.parse(expires_at) - Date.parse(requested_at)) / 86400000), 7);
    // To decide, one has to know what it is about. An owner who is not asked learns that somebody asks.
    const seen = async (who: Person) => (await list(who.as, w.org))[0];
    for (const who of [w.who, w.guard]) {
      const c = await seen(who);
      assert.deepEqual(
        [c.title, c.scope.source_ids, c.handover],
        ["Unexpected sign-ins", [source], made],
      );
    }
    const c = await seen(other);
    assert.deepEqual([c.title, c.scope, c.handover], [null, null, made]);
    // Asking opened nothing.
    for (const who of [w.who, w.guard, w.lead])
      assert.deepEqual(said(await who.as("GET", w.url)), missing);
    const done = ok(await w.decide(w.guard.as, id));
    assert.deepEqual(
      [done.status, done.decided_by, done.approver_available],
      ["approved", { user_id: w.guard.wire, name: "Yaw Darko" }, null],
    );
    // It is an ordinary case now, with the scope it had.
    const mine = ok(await w.lead.as("GET", w.url));
    assert.deepEqual(
      [mine.role, mine.awaiting_handover, mine.member_count, mine.scope.revision],
      ["case_lead", false, 1, 1],
    );
    ok(await w.guard.as("GET", w.url));
    for (const who of [w.who, other]) assert.deepEqual(said(await who.as("GET", w.url)), missing);
    assert.deepEqual(await list(w.who.as, w.org), []);
    // The store had confirmed the scope before, and it still is the one that was approved.
    ok(await w.lead.as("GET", `${w.url}/evidence/${w.evidence_id}`));
    const last = (await f.trail(w.org)).at(-1)!;
    assert.deepEqual([last.actor_id, last.details.governance], [w.lead.wire, "managed"]);
    const entries = (await f.trail(w.org)).filter((e) => /handover_/.test(e.action));
    assert.deepEqual(
      entries.map((e) => [e.action, e.actor_id, e.target, e.details]),
      [
        [
          "case.handover_requested",
          w.who.wire,
          w.case_id,
          {
            handover_id: id,
            recovery: false,
            lead_id: w.lead.wire,
            scope_revision: 1,
            replaced: false,
          },
        ],
        [
          "case.handover_approved",
          w.guard.wire,
          w.case_id,
          {
            handover_id: id,
            recovery: false,
            requested_by: w.who.wire,
            lead_id: w.lead.wire,
            scope_revision: 1,
          },
        ],
      ],
    );
    // Reasons are for the people who decide.
    assert.ok(!JSON.stringify([entries, await f.events(w.org)]).includes("For the audit"));
    const types = (await f.events(w.org)).map((e) => e.event_type);
    for (const type of ["case.handover.requested", "case.handover.approved"])
      assert.equal(types.filter((x) => x === type).length, 1, type);
    const { data } = (await f.events(w.org, "case.member.added")).at(-1)!;
    assert.deepEqual(
      [data.user_id, data.role, data.added_by],
      [w.lead.wire, "case_lead", w.guard.wire],
    );
  });
  await t.test("nobody decides about something of their own", async () => {
    const w = await converted();
    // The person whose workspace it was becomes the only one who could decide.
    const other = await join(w.org, "org_owner", "Kofi Boateng"),
      me = `${w.org.url}/members/${w.who.wire}`;
    ok(await other.as("PATCH", me, { body: { role: "security_admin" }, revision: 1 }));
    await leave(w.org, w.guard);
    const mine = ok(await w.ask(w.who.as), 201);
    assert.equal(mine.approver_available, false);
    for (const verb of ["approve", "reject"])
      assert.deepEqual(said(await w.decide(w.who.as, mine.id, verb)), [
        403,
        "policy.separation_of_duties",
      ]);
    // Neither does the one who would lead the case.
    const guard = await join(w.org, "security_admin", "Yaw Darko");
    const theirs = ok(await w.ask(w.who.as, guard), 201);
    assert.equal(theirs.approver_available, false);
    assert.deepEqual(said(await w.decide(guard.as, theirs.id)), [403, "policy.self_elevation"]);
    // Nor somebody whose role is another one.
    for (const who of [other, w.lead])
      assert.ok([403, 404].includes((await w.decide(who.as, theirs.id)).status));
    assert.deepEqual(said(await w.guard.as("GET", w.url)), missing);
    // In the database the two rules stand on their own.
    for (const by of [w.who.id, guard.id])
      await assert.rejects(
        scoped(f.db, cfg, { tenant: w.org.tenant, actor: by }, (tx) =>
          tx.query(
            `UPDATE control.case_handovers SET status='approved',decided_by=$2,decided_at=now()
 WHERE id=$1`,
            [internal("hov", theirs.id), by],
          ),
        ),
        /violates check constraint/,
      );
    // They can lead it themselves, if somebody else agrees.
    const third = await join(w.org, "security_admin", "Esi Owusu");
    const own = ok(await w.ask(w.who.as, w.who), 201);
    ok(await w.decide(third.as, own.id));
    assert.equal(ok(await w.who.as("GET", w.url)).role, "case_lead");
  });
  await t.test("an owner can ask only once that person is gone", async () => {
    const w = await converted();
    const other = await join(w.org, "org_owner", "Kofi Boateng");
    const present = [403, "policy.denied", "personal_owner_present"];
    const recover = (as = other.as) => w.ask(as, w.lead, "recovery");
    assert.deepEqual(why(await recover()), present);
    assert.deepEqual(said(await w.ask(other.as)), forbidden);
    assert.deepEqual(why(await recover(w.who.as)), present);
    // Away from the organization, or with an account that is switched off.
    for (const [gone, back] of [
      [() => status(w.who, "disabled"), () => status(w.who, "active")],
      [() => leave(w.org, w.who), () => f.join(w.org, w.who, "org_owner")],
    ] as const) {
      await gone();
      const made = ok(await recover(), 201);
      assert.deepEqual([made.recovery, made.requested_by.user_id], [true, other.wire]);
      // Whoever asked cannot agree, and only an owner can ask.
      assert.deepEqual(said(await w.decide(other.as, made.id)), forbidden);
      assert.deepEqual(said(await recover(w.lead.as)), missing);
      // They return before somebody decides, so the case is theirs to give away again.
      await back();
      const late = await w.decide(w.guard.as, made.id);
      assert.deepEqual(why(late), conflict("personal_owner_present"));
      assert.deepEqual(said(await w.guard.as("GET", w.url)), missing);
    }
    await leave(w.org, w.who);
    const made = ok(await recover(), 201);
    assert.equal(ok(await w.decide(w.guard.as, made.id)).status, "approved");
    assert.equal(ok(await w.lead.as("GET", w.url)).role, "case_lead");
    // Coming back as an owner brings nothing back.
    await f.join(w.org, w.who, "org_owner");
    assert.deepEqual(said(await w.who.as("GET", w.url)), missing);
  });
  await t.test("what let somebody ask still has to be true when somebody agrees", async () => {
    const w = await converted();
    const first = ok(await w.ask(w.who.as), 201);
    await leave(w.org, w.lead);
    assert.deepEqual(why(await w.decide(w.guard.as, first.id)), conflict("lead_left"));
    // Somebody who is not there cannot be named.
    const a = await w.ask(w.who.as);
    assert.deepEqual(
      [...said(a), a.json.errors[0].pointer],
      [422, "request.validation_failed", "/lead_id"],
    );
    await f.join(w.org, w.lead, "member");
    const owner = await join(w.org, "org_owner", "Kofi Boateng");
    await leave(w.org, w.who);
    assert.deepEqual(why(await w.decide(w.guard.as, first.id)), conflict("requester_left"));
    // An owner who asked and is an owner no longer.
    const recovery = ok(await w.ask(owner.as, w.lead, "recovery"), 201);
    await leave(w.org, owner);
    await f.join(w.org, owner, "org_admin");
    assert.deepEqual(why(await w.decide(w.guard.as, recovery.id)), conflict("requester_left"));
    await f.join(w.org, w.who, "org_owner");
    const late = ok(await w.ask(w.who.as), 201);
    await f.beyond(
      `UPDATE control.case_handovers SET requested_at=now()-interval '8 days',
 expires_at=now()-interval '1 day' WHERE id=$1`,
      [internal("hov", late.id)],
    );
    assert.deepEqual(why(await w.decide(w.guard.as, late.id)), conflict("request_expired"));
    assert.equal((await list(w.who.as, w.org))[0].handover.status, "expired");
    await assert.rejects(
      scoped(f.db, cfg, { tenant: w.org.tenant, actor: w.guard.id }, (tx) =>
        tx.query(
          "UPDATE control.case_handovers SET status='approved',decided_by=$2,decided_at=now() WHERE id=$1",
          [internal("hov", late.id), w.guard.id],
        ),
      ),
      /row-level security policy/,
    );
    assert.deepEqual(said(await w.lead.as("GET", w.url)), missing);
  });
  await t.test("one request at a time, decided once", async () => {
    const w = await converted();
    const first = ok(await w.ask(w.who.as), 201),
      second = ok(await w.ask(w.who.as, w.lead, "handovers", "Better said"), 201);
    assert.deepEqual(why(await w.decide(w.guard.as, first.id)), conflict("already_decided"));
    const no = ok(await w.decide(w.guard.as, second.id, "reject"));
    assert.deepEqual([no.status, no.decision_reason], ["rejected", "No"]);
    assert.deepEqual(why(await w.decide(w.guard.as, second.id)), conflict("already_decided"));
    assert.deepEqual(said(await w.lead.as("GET", w.url)), missing);
    const third = ok(await w.ask(w.who.as), 201);
    const guard = await join(w.org, "security_admin", "Esi Owusu");
    // Two people at the same moment, with different opinions.
    const both = await Promise.all([
      w.decide(w.guard.as, third.id),
      w.decide(guard.as, third.id, "reject"),
    ]);
    assert.deepEqual(both.map((a) => a.status).sort(), [200, 409]);
    const all = await rows(w.org, "case_handovers", "id");
    assert.deepEqual(
      all.map((h) => h.status),
      ["replaced", "rejected", both[0]!.status === 200 ? "approved" : "rejected"],
    );
  });
  await t.test("asking for a case that is open already", async () => {
    const w = await converted();
    const { id } = ok(await w.ask(w.who.as), 201);
    ok(await w.decide(w.guard.as, id));
    assert.deepEqual(why(await w.ask(w.who.as)), conflict("already_decided"));
    // A case from after the change has nothing to be handed over.
    const later = await open(w.guard, w.org);
    const a = await w.who.as("POST", old(w.org, later.id) + "/handovers", {
      body: { lead_id: w.lead.wire, reason: "Mine" },
    });
    assert.deepEqual(said(a), missing);
  });
  await t.test("what was approved is what can be read", async () => {
    const w = await converted();
    const { id } = ok(await w.ask(w.who.as), 201);
    ok(await w.decide(w.guard.as, id));
    const { scope: approved } = ok(await w.lead.as("GET", w.url));
    const change = (terms: object, revision = approved.revision) =>
      w.lead.as("PUT", w.url + "/scope", {
        body: {
          purpose: approved.purpose,
          source_ids: approved.source_ids,
          ingested_from: approved.ingested_from,
          reason: "Other",
          ...terms,
        },
        revision,
      });
    for (const terms of [
      { source_ids: [source, "other"] },
      { ingested_from: new Date(Date.parse(approved.ingested_from) + 1).toISOString() },
      { ingested_from: "2020-01-01T00:00:00Z" },
      { purpose: "legal_matter" },
      { ingested_until: new Date(Date.now() + 1000).toISOString() },
    ])
      assert.deepEqual(
        why(await change(terms)),
        conflict("historical_evidence"),
        JSON.stringify(terms),
      );
    // The same again is no change.
    assert.equal(ok(await change({})).revision, approved.revision);
    // Closing and opening it again keeps the scope, so it needs no second approval.
    const body = { reason: "Pause" };
    assert.equal(ok(await w.lead.as("POST", w.url + "/close", { body })).status, "closed");
    const again = ok(await w.lead.as("POST", w.url + "/reopen", { body }));
    assert.deepEqual([again.status, again.scope.ingested_from], ["open", approved.ingested_from]);
    await ready(w.case_id);
    ok(await w.lead.as("GET", `${w.url}/evidence/${w.evidence_id}`));
    // Moving it past the change makes it a case like the others.
    const { ended_at } = await times(w.org);
    ok(await change({ ingested_from: ended_at.toISOString() }, again.scope.revision));
    assert.deepEqual(
      why(await change({}, again.scope.revision + 1)),
      conflict("historical_evidence"),
    );
  });
  await t.test("what was recorded then and arrives now stays closed as well", async () => {
    const w = await converted(),
      { ended_at } = await times(w.org);
    // Milliseconds after the change, and how far the source says each time may be off.
    type Known = number | null;
    const from = (event: Known, observed: Known, off: Known = null, offObserved: Known = null) => {
      const time = (ms: Known) => (ms === null ? null : moment(new Date(ended_at.getTime() + ms)));
      return arrive(w.org, {
        event_time_utc: time(event),
        observed_time_utc: time(observed),
        time_uncertainty_ms: off,
        observed_time_uncertainty_ms: offObserved,
      });
    };
    const later = [
      await from(0, 0),
      await from(null, 0),
      await from(0, null),
      await from(5, 5, 5, 5),
    ];
    const early = [
      ...[await from(-1, 0), await from(0, -1), await from(-1, null), await from(null, -1)],
      ...[await from(null, null), await from(5, 5, 6, 5), await from(5, 5, 5, 6)],
      ...[await from(0, 0, 1)],
    ];
    // An ordinary case with nothing said about its beginning, so it begins with the change.
    const { id } = await open(w.guard, w.org),
      url = at(w.org, id);
    ok(await w.guard.as("PUT", `${url}/members/${w.lead.wire}`, { body: { role: "case_lead" } }));
    await ready(id);
    const ids = (page: any) => page.data.map((e: any) => e.evidence_id);
    for (const what of ["/evidence", "/timeline"]) {
      const page = ok(await w.lead.as("GET", url + what));
      if (what === "/evidence") assert.deepEqual([ids(page), page.withheld], [later, early.length]);
      // A timeline knows one time for each record: when it happened, or else when it was noticed.
      else {
        const unseen = [early[1]!, early[6]!];
        assert.deepEqual(new Set(ids(page)), new Set([...later, ...unseen]));
        assert.equal(page.withheld, early.length - unseen.length);
      }
      const [entry] = (await f.trail(w.org)).slice(-1);
      assert.equal(entry!.details.withheld_count, page.withheld);
      assert.equal(entry!.details.record_count, ids(page).length);
    }
    for (const evidence_id of later) ok(await w.lead.as("GET", `${url}/evidence/${evidence_id}`));
    for (const evidence_id of early)
      for (const what of ["", "/raw"]) {
        const a = await w.lead.as("GET", `${url}/evidence/${evidence_id}${what}`);
        assert.deepEqual(said(a), missing);
        assert.deepEqual(await outcome(w.org), {
          of: what ? "evidence.get_raw" : "evidence.get",
          outcome: "refused",
          code: "personal_time",
          n: 0,
          custody: true,
        });
      }
    // A case that was handed over shows all of it.
    ok(await w.decide(w.guard.as, ok(await w.ask(w.who.as), 201).id));
    await ready(w.case_id);
    const page = ok(await w.lead.as("GET", w.url + "/evidence"));
    assert.deepEqual([ids(page), page.withheld], [[w.evidence_id, ...later, ...early], 0]);
  });
  // A bundle would have to leave out the same records, and the evidence store cannot do that yet. It
  // does not know either which organization was a personal workspace. So the refusal is here.
  await t.test("no copy of evidence leaves it, whoever asks and whoever agrees", async () => {
    const w = await converted();
    ok(await w.decide(w.guard.as, ok(await w.ask(w.who.as), 201).id));
    // A case from afterwards as well: a late record can arrive in the time that it covers.
    const later = (await open(w.guard, w.org)).id as string;
    const lead = `${at(w.org, later)}/members/${w.lead.wire}`;
    ok(await w.guard.as("PUT", lead, { body: { role: "case_lead" } }));
    const no = conflict("historical_evidence"),
      ask = { evidence_ids: null, reason: "For the auditor" };
    const inPlace = (who: Person, statement: string, values: unknown[]) =>
      scoped(f.db, cfg, { tenant: w.org.tenant, actor: who.id }, (tx) =>
        tx.query(statement, values),
      );
    for (const case_id of [w.case_id, later]) {
      const url = at(w.org, case_id) + "/exports",
        which = internal("case", case_id);
      const trail = (await f.trail(w.org)).length;
      for (const evidence_ids of [null, [w.evidence_id]])
        assert.deepEqual(why(await w.lead.as("POST", url, { body: { ...ask, evidence_ids } })), no);
      assert.deepEqual(ok(await w.lead.as("GET", url)).data, []);
      assert.equal((await f.events(w.org, "evidence.export.requested")).length, 0);
      const said = (await f.trail(w.org)).slice(trail).map((e) => e.action);
      assert.ok(!said.includes("evidence.export_requested"));
      // The database refuses the request on its own, and the approval of one that is there anyway.
      const asked = `INSERT INTO control.evidence_export_requests (id,tenant_id,case_id,scope_revision,
 redaction_profile,reason,requested_by,expires_at)
 VALUES ($1,$2,$3,1,'standard','Mine',$4,now()+interval '1 day')`;
      const id = uuid(),
        values = [id, w.org.tenant, which, w.lead.id];
      await assert.rejects(inPlace(w.lead, asked, values), /row-level security policy/);
      await f.beyond(asked + " RETURNING id", values);
      const one = `${url}/${external("exp", id)}`;
      assert.deepEqual(why(await w.guard.as("POST", one + "/approve")), no);
      await assert.rejects(
        inPlace(
          w.guard,
          `UPDATE control.evidence_export_requests SET status='approved',decided_by=$2,
 decided_at=now(),approval_id=$3 WHERE id=$1`,
          [id, w.guard.id, uuid()],
        ),
        /row-level security policy/,
      );
      const seen = ok(await w.lead.as("GET", one));
      assert.deepEqual([seen.status, seen.bundle_status], ["pending_approval", "unavailable"]);
      // What nobody can approve can still be refused or taken back.
      if (case_id === later)
        assert.equal(ok(await w.lead.as("POST", one + "/cancel")).status, "cancelled");
      else {
        const refused = await w.guard.as("POST", one + "/reject", { body: { reason: "No" } });
        assert.equal(ok(refused).status, "rejected");
      }
    }
    // An organization that never was a personal workspace is not concerned.
    const org = await f.organization(w.guard);
    const other = place({ id: org.id, tenant_id: external("tnt", org.tenant) });
    const keeper = await join(other, "security_admin"),
      colleague = await join(other, "member", "Kofi Boateng");
    const plain = (await open(keeper, other)).id as string;
    const role = `${at(other, plain)}/members/${colleague.wire}`;
    ok(await keeper.as("PUT", role, { body: { role: "case_investigator" } }));
    const copy = ok(await colleague.as("POST", at(other, plain) + "/exports", { body: ask }), 201);
    assert.equal(copy.status, "pending_approval");
  });
  await t.test("without a recent second factor nobody asks or decides", async () => {
    const w = await converted();
    const stale = { mfaAt: Math.floor(Date.now() / 1000) - 901 };
    assert.deepEqual(said(await w.ask(w.who.session(stale))), stepUp);
    const { id } = ok(await w.ask(w.who.as), 201);
    for (const verb of ["approve", "reject"])
      assert.deepEqual(said(await w.decide(w.guard.session(stale), id, verb)), stepUp);
  });
});

test("accounts, sessions and the workspace behind them", async (t) => {
  const store = syntheticStore();
  const idp = await issuer(parties);
  const f = await setup({ issuer: idp, store });
  t.after(() => f.close());
  t.afterEach(() => {
    store.state.during = undefined;
  });
  const { ready, arrive } = tools(f, store);
  const browser = () => new Browser(f, idp);
  const enter = async (who = account()) => {
    const b = browser();
    const { session } = await b.signIn(who, {}, { second: true });
    return { b, who, session };
  };
  // A workspace with one case, opened in a browser.
  async function working() {
    const { b, who, session } = await enter();
    const org = place(ok(await b.ask("PUT", HOME)));
    const made = ok(
      await b.ask("POST", org.url + "/cases", { body: { title: "Mine", scope } }),
      201,
    );
    await ready(made.id);
    const evidence_id = await arrive(org);
    return { b, who, session, org, url: at(org, made.id), evidence_id };
  }
  await t.test("the same account finds the same workspace, however it signs in", async () => {
    const { who, org } = await working();
    // Another browser, a token of a program for the same person, and another provider behind the
    // same account: what counts is the account, and that one the provider keeps.
    const { b, session } = await enter(who);
    assert.equal(ok(await b.ask("PUT", HOME)).id, org.id);
    const token = await idp.access(session, undefined, { identity_provider: "github" });
    assert.equal(ok(await f.ask(token, "PUT", HOME)).id, org.id);
    // A new address belongs to the same account.
    who.email = uuid() + "@example.test";
    idp.clock.pass(1);
    const { b: later } = await enter(who);
    assert.equal(ok(await later.ask("PUT", HOME)).id, org.id);
  });
  await t.test("a new account with the address of an old one", async () => {
    const { who, org, url, evidence_id } = await working();
    const { b } = await enter(account({ email: who.email }));
    assert.deepEqual(why(await b.ask("PUT", HOME)), conflict("personal_workspace_exists"));
    for (const where of [org.url, url, `${url}/evidence/${evidence_id}`])
      assert.deepEqual(said(await b.ask("GET", where)), missing);
    assert.deepEqual(ok(await b.ask("GET", MINE)).data, []);
  });
  await t.test("no claim makes an organization personal or its caller an owner", async () => {
    const { org } = await working();
    const { session } = await enter();
    const token = await idp.access(session, undefined, {
      governance: "personal",
      personal_workspace: true,
      organization_id: org.id,
      roles: ["org_owner", "case_personal"],
      realm_access: { roles: ["org_owner"] },
    });
    assert.deepEqual(ok(await f.ask(token, "GET", MINE)).data, []);
    assert.deepEqual(said(await f.ask(token, "GET", org.url)), missing);
  });
  await t.test("a window and a token from before the change follow the new rules", async () => {
    const { b, session, org, url, evidence_id } = await working();
    const token = await idp.access(session),
      other = b.copy();
    ok(await other.ask("GET", `${url}/evidence/${evidence_id}`));
    ok(await f.ask(token, "GET", `${url}/evidence/${evidence_id}`));
    assert.equal(ok(await b.ask("POST", org.url + "/convert")).governance, "managed");
    for (const ask of [other.ask, ((m, u, a) => f.ask(token, m, u, a)) as Asker]) {
      assert.equal(ok(await ask("GET", org.url)).governance, "managed");
      assert.deepEqual(said(await ask("GET", url)), missing);
      assert.deepEqual(said(await ask("GET", `${url}/evidence/${evidence_id}`)), missing);
    }
  });
  await t.test("an account that is switched off opens nothing", async () => {
    const { b, session, org, url, evidence_id } = await working();
    const token = await idp.access(session),
      person = internal("usr", ok(await b.ask("GET", "/api/v1/auth/session")).user.id);
    const turn = (to: string) =>
      f.beyond("UPDATE control.users SET status=$2 WHERE id=$1", [person, to]);
    const off = [401, "auth.session_revoked", "account_disabled"];
    await turn("disabled");
    for (const [method, where] of [
      ["PUT", HOME],
      ["GET", MINE],
      ["GET", url],
      ["GET", `${url}/evidence/${evidence_id}`],
      ["POST", org.url + "/convert"],
    ] as const) {
      // The first refusal takes the cookie away, so every request comes from a window that has it.
      assert.deepEqual(why(await b.copy().ask(method, where)), off, where);
      assert.deepEqual(why(await f.ask(token, method, where)), off, where);
    }
    // Once the account is back, so is everything in it.
    await turn("active");
    assert.equal(ok(await b.ask("PUT", HOME)).id, org.id);
    ok(await f.ask(token, "GET", `${url}/evidence/${evidence_id}`));
  });
  await t.test("signed out while the store answers", async () => {
    const { b, org, url, evidence_id } = await working();
    const other = b.copy();
    store.state.during = async () => {
      store.state.during = undefined;
      assert.ok((await other.ask("POST", "/api/v1/sessions/current/revoke")).status < 300);
    };
    const a = await b.ask("GET", `${url}/evidence/${evidence_id}`);
    assert.deepEqual(said(a), missing);
    assert.ok(!JSON.stringify(a.json).includes(evidence_id));
    const [last] = await f.beyond(
      "SELECT outcome,code,custody_id FROM control.evidence_access_outcomes WHERE tenant_id=$1",
      [org.tenant],
    );
    assert.deepEqual([last!.outcome, last!.code], ["refused", "access_ended"]);
    assert.equal((await b.ask("GET", url)).status, 401);
  });
});
