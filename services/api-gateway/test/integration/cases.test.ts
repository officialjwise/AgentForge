// Cases: who may open one, who gets in, what it may look at, and the trail each change leaves.
import assert from "node:assert/strict";
import test from "node:test";
import { external, internal, uuid } from "../../src/common/ids";
import { scoped } from "../../src/db/transaction";
import { cfg, setup, type Answer, type Person, type Place } from "./setup";
import { source } from "./synthetic-evidence";
const said = (a: Answer) => [a.status, a.code];
const field = (a: Answer) => [a.status, a.json.errors?.map((e: { pointer: string }) => e.pointer)];
const scope = { purpose: "exercise", source_ids: [source] };

test("cases", async (t) => {
  const f = await setup();
  t.after(() => f.close());
  // An organization with a security administrator, who opened a case, and some people for it.
  async function office() {
    const owner = await f.person("Ama Mensah"),
      org = await f.seeded(owner),
      admin = await f.join(org, await f.person("Yaw Darko"), "security_admin"),
      lead = await f.join(org, await f.person("Efua Owusu"), "member"),
      other = await f.join(org, await f.person("Kofi Boateng"), "member");
    const made = await admin.as("POST", org.url + "/cases", {
      body: { title: "Unexpected sign-ins", description: "Since Monday.", scope },
    });
    assert.equal(made.status, 201, JSON.stringify(made.json));
    const case_id = made.json.id as string,
      url = `${org.url}/cases/${case_id}`;
    const role = (by: Person, who: Person, name: string) =>
      by.as("PUT", `${url}/members/${who.wire}`, { body: { role: name } });
    return { owner, org, admin, lead, other, made: made.json, case_id, url, role };
  }
  const inside = <T>(org: Place, statement: string, values: unknown[]) =>
    scoped(f.db, cfg, { tenant: org.tenant }, async (tx) => {
      const { rows } = await tx.query(statement, values);
      return rows as T[];
    });
  const actions = async (org: Place, prefix = "case.") =>
    (await f.trail(org)).filter((e) => e.action.startsWith(prefix) && e.action !== "case.read");

  await t.test("a case starts open, with its first scope, and without members", async () => {
    const { org, admin, made, case_id, url } = await office();
    assert.deepEqual(
      { ...made, id: "", scope: "", created_at: "", updated_at: "", permissions: "" },
      {
        id: "",
        title: "Unexpected sign-ins",
        description: "Since Monday.",
        status: "open",
        purpose: "exercise",
        revision: 1,
        role: null,
        permissions: "",
        policy_version: made.policy_version,
        member_count: 0,
        // Only the evidence store can confirm a scope.
        scope_confirmed: false,
        awaiting_handover: false,
        created_by: { user_id: admin.wire, name: "Yaw Darko" },
        created_at: "",
        updated_at: "",
        closed_at: null,
        scope: "",
      },
    );
    assert.deepEqual(
      { ...made.scope, changed_at: "" },
      {
        revision: 1,
        status: "open",
        purpose: "exercise",
        source_ids: [source],
        ingested_from: null,
        ingested_until: null,
        evidence_ranges: null,
        reason: null,
        changed_by: { user_id: admin.wire, name: "Yaw Darko" },
        changed_at: "",
      },
    );
    // Whoever opened the case manages it and does not see the evidence.
    assert.deepEqual(made.permissions, [
      "case.member.manage",
      "case.member.read",
      "case.read",
      "case.scope.update",
      "case.update",
      "evidence.export.approve",
      "evidence.export.read",
    ]);
    assert.deepEqual((await admin.as("GET", url)).json, made);
    assert.deepEqual((await admin.as("GET", url + "/members")).json.data, []);
    const [created] = await actions(org);
    assert.deepEqual([created!.action, created!.target], ["case.created", case_id]);
    const [event] = await f.events(org, "case.created");
    assert.equal(event!.subject.id, case_id);
  });
  await t.test("an owner may open a case and is told nothing about it afterwards", async () => {
    const { owner, org } = await office();
    const made = await owner.as("POST", org.url + "/cases", { body: { title: "Mine", scope } });
    assert.equal(made.status, 201);
    assert.deepEqual([made.json.role, made.json.permissions], [null, []]);
    assert.deepEqual(said(await owner.as("GET", `${org.url}/cases/${made.json.id}`)), [
      404,
      "resource.not_found",
    ]);
    assert.deepEqual(said(await owner.as("GET", org.url + "/cases")), [403, "auth.forbidden"]);
  });
  await t.test("the same request twice opens one case", async () => {
    const { admin, org } = await office();
    const ask = () =>
      admin.as("POST", org.url + "/cases", {
        body: { title: "Again", scope },
        key: "case-" + org.uuid,
      });
    const [a, b] = [await ask(), await ask()];
    assert.deepEqual([a.status, b.status, b.json], [201, 201, a.json]);
    assert.equal((await admin.as("GET", org.url + "/cases?q=Again")).json.data.length, 1);
  });
  await t.test("a scope is checked, and written in one way", async () => {
    const { admin, org } = await office();
    const open = (more: object) =>
      admin.as("POST", org.url + "/cases", {
        body: { title: "Scope", scope: { ...scope, ...more } },
      });
    const [a, b, c, d] = Array.from({ length: 4 }, () => external("evd")).sort();
    const range = (first_evidence_id: string, last_evidence_id: string) => ({
      first_evidence_id,
      last_evidence_id,
    });
    const good = await open({
      source_ids: ["zeta", "Alpha", "beta:1"],
      ingested_from: "2026-01-01T01:00:00.5+01:00",
      ingested_until: "2026-01-02T00:00:00Z",
      evidence_ranges: [range(c!, d!), range(a!, a!)],
    });
    assert.equal(good.status, 201, JSON.stringify(good.json));
    assert.deepEqual(
      [
        good.json.scope.source_ids,
        good.json.scope.ingested_from,
        good.json.scope.ingested_until,
        good.json.scope.evidence_ranges,
      ],
      [
        ["Alpha", "beta:1", "zeta"],
        "2026-01-01T00:00:00.500Z",
        "2026-01-02T00:00:00.000Z",
        [range(a!, a!), range(c!, d!)],
      ],
    );
    for (const [wrong, pointer] of [
      [{ purpose: "curiosity" }, "/scope/purpose"],
      [{ source_ids: [] }, "/scope/source_ids"],
      [{ source_ids: ["a", "a"] }, "/scope/source_ids"],
      [{ source_ids: ["with space"] }, "/scope/source_ids/0"],
      [{ source_ids: Array.from({ length: 101 }, (_, i) => "s" + i) }, "/scope/source_ids"],
      // A digit that would be lost could move a record in or out.
      [{ ingested_from: "2026-01-01T00:00:00.1234Z" }, "/scope/ingested_from"],
      [{ ingested_from: "2026-02-30T00:00:00Z" }, "/scope/ingested_from"],
      [
        { ingested_from: "2026-01-02T00:00:00Z", ingested_until: "2026-01-02T00:00:00Z" },
        "/scope/ingested_until",
      ],
      [{ evidence_ranges: [] }, "/scope/evidence_ranges"],
      [{ evidence_ranges: [range(b!, a!)] }, "/scope/evidence_ranges/0/last_evidence_id"],
      // Ranges that touch or overlap would make the same scope look like two.
      [{ evidence_ranges: [range(a!, b!), range(b!, c!)] }, "/scope/evidence_ranges"],
      [{ evidence_ranges: [range(a!, c!), range(b!, b!)] }, "/scope/evidence_ranges"],
      [
        { evidence_ranges: Array.from({ length: 65 }, () => range(a!, a!)) },
        "/scope/evidence_ranges",
      ],
      [{ workload_ids: ["x"] }, "/scope/workload_ids"],
    ] as const)
      assert.deepEqual(field(await open(wrong)), [422, [pointer]], JSON.stringify(wrong));
  });
  await t.test("the plan decides whether there are cases and how many are open", async () => {
    const owner = await f.person();
    const open = (org: { url: string }) =>
      owner.as("POST", org.url + "/cases", { body: { title: "One more", scope } });
    const without = await f.seeded(owner, { features: ["projects"] });
    assert.deepEqual(said(await open(without)), [403, "entitlement.required"]);
    const small = await f.seeded(owner, { quotas: { cases: 1 } });
    const admin = await f.join(small, await f.person(), "security_admin");
    const first = await open(small);
    assert.equal(first.status, 201);
    assert.deepEqual(said(await open(small)), [403, "entitlement.limit_reached"]);
    const used = async () =>
      (await owner.as("GET", small.url + "/entitlements")).json.items.find(
        (i: { key: string }) => i.key === "cases",
      );
    assert.deepEqual([(await used()).used, (await used()).limit], [1, 1]);
    const done = await admin.as("POST", `${small.url}/cases/${first.json.id}/close`, {
      body: { reason: "Finished" },
    });
    assert.equal(done.status, 200, JSON.stringify(done.json));
    assert.equal((await used()).used, 0);
    assert.equal((await open(small)).status, 201);
    // Whatever the plan says, there is an end, closed cases included.
    const large = await f.seeded(owner);
    await inside(
      large,
      `INSERT INTO control.cases (id,tenant_id,organization_id,title,created_by)
 SELECT gen_random_uuid(),$1,$2,'One of many',$3 FROM generate_series(1,999)`,
      [large.tenant, large.uuid, owner.id],
    );
    assert.equal((await open(large)).status, 201);
    assert.deepEqual(said(await open(large)), [429, "quota.exceeded"]);
  });
  await t.test("people see the cases they work on, a security administrator all", async () => {
    const { owner, org, admin, lead, other, url, role, case_id } = await office();
    const second = await admin.as("POST", org.url + "/cases", {
      body: { title: "50% of a_plan", scope: { ...scope, purpose: "policy_review" } },
    });
    const list = async (who: Person, query = "") => {
      const a = await who.as("GET", org.url + "/cases" + query);
      assert.equal(a.status, 200, JSON.stringify(a.json));
      return a.json.data as { id: string; role: string | null; permissions: string[] }[];
    };
    // Without a role in any case there is nothing to ask for.
    assert.deepEqual(said(await lead.as("GET", org.url + "/cases")), [403, "auth.forbidden"]);
    const permitted = async (who: Person) => {
      const own = (await who.as("GET", "/api/v1/me/organizations")).json.data[0].permissions;
      const whole = (await who.as("GET", org.url)).json.permissions;
      assert.deepEqual(own, whole);
      return whole.includes("case.read");
    };
    assert.equal(await permitted(lead), false);
    assert.equal((await role(admin, lead, "case_lead")).status, 200);
    assert.equal(await permitted(lead), true);
    assert.equal(await permitted(other), false);
    const mine = await list(lead);
    assert.deepEqual(
      mine.map((c) => [c.id, c.role]),
      [[case_id, "case_lead"]],
    );
    assert.ok(mine[0]!.permissions.includes("evidence.read_raw"));
    assert.deepEqual(said(await other.as("GET", url)), [404, "resource.not_found"]);
    assert.deepEqual(
      (await list(admin)).map((c) => [c.id, c.role]),
      [
        [case_id, null],
        [second.json.id, null],
      ],
    );
    for (const [query, ids] of [
      ["?q=sign", [case_id]],
      // What looks like a pattern is text.
      ["?q=" + encodeURIComponent("50%"), [second.json.id]],
      ["?q=a_plan", [second.json.id]],
      ["?q=" + encodeURIComponent("%"), [second.json.id]],
      ["?status=closed", []],
      ["?status=open&q=UNEXPECTED", [case_id]],
    ] as const)
      assert.deepEqual(
        (await list(admin, query)).map((c) => c.id),
        ids,
        query,
      );
    const page = await admin.as("GET", org.url + "/cases?limit=1");
    assert.equal(page.json.page.has_more, true);
    const next = await list(admin, "?limit=1&cursor=" + page.json.page.next_cursor);
    assert.deepEqual(
      next.map((c) => c.id),
      [second.json.id],
    );
    // What somebody may do in one case says nothing about another one.
    const there = `${org.url}/cases/${second.json.id}/members/${lead.wire}`;
    assert.equal((await admin.as("PUT", there, { body: { role: "case_viewer" } })).status, 200);
    const both = await list(lead);
    assert.deepEqual(
      both.map((c) => [c.id, c.role, c.permissions.includes("case.update")]),
      [
        [case_id, "case_lead", true],
        [second.json.id, "case_viewer", false],
      ],
    );
    // Neither does a role in a project.
    const project = await owner.as("POST", org.url + "/projects", {
      body: { name: "Atlas", slug: "atlas" },
    });
    const inProject = `${org.url}/projects/${project.json.id}/members/${lead.wire}`;
    const made = await owner.as("PUT", inProject, { body: { role: "project_admin" } });
    assert.equal(made.status, 200, JSON.stringify(made.json));
    assert.deepEqual(await list(lead), both);
    // A role that ended is gone from the list, and with the last one the list itself.
    assert.equal((await admin.as("DELETE", `${url}/members/${lead.wire}`)).status, 204);
    assert.deepEqual(
      (await list(lead)).map((c) => c.id),
      [second.json.id],
    );
    assert.equal((await admin.as("DELETE", there)).status, 204);
    assert.deepEqual(said(await lead.as("GET", org.url + "/cases")), [403, "auth.forbidden"]);
    // So does one whose time is over.
    assert.equal((await role(admin, lead, "case_lead")).status, 200);
    assert.equal(await permitted(lead), true);
    await f.beyond(
      `UPDATE control.role_grants SET valid_until=now()
 WHERE principal_id=$1 AND scope_type='case' AND revoked_at IS NULL`,
      [lead.id],
    );
    assert.equal(await permitted(lead), false);
    assert.deepEqual(said(await lead.as("GET", org.url + "/cases")), [403, "auth.forbidden"]);
    assert.deepEqual(said(await lead.as("GET", url)), [404, "resource.not_found"]);
  });
  await t.test("title and description", async () => {
    const { org, admin, url } = await office();
    const change = (body: object, revision?: number) =>
      admin.as("PATCH", url, { body, ...(revision ? { revision } : {}) });
    assert.deepEqual(said(await change({ title: "New" })), [428, "precondition.required"]);
    const changed = await change({ title: "Sign-ins from a new country" }, 1);
    assert.deepEqual(
      [changed.status, changed.json.title, changed.json.description, changed.json.revision],
      [200, "Sign-ins from a new country", "Since Monday.", 2],
    );
    assert.deepEqual(said(await change({ title: "Late" }, 1)), [412, "precondition.failed"]);
    assert.equal((await change({ description: "" }, 2)).json.description, "");
    assert.equal((await change({}, 3)).status, 422);
    const last = (await actions(org)).at(-1)!;
    assert.deepEqual([last.action, last.details], ["case.updated", { changed: ["description"] }]);
  });
  await t.test("closing and reopening are revisions of the scope", async () => {
    const { org, admin, url, lead, role } = await office();
    assert.equal((await role(admin, lead, "case_lead")).status, 200);
    const move = (to: "close" | "reopen", as = lead.as) =>
      as("POST", url + "/" + to, { body: { reason: "Nothing left to do" } });
    const closed = await move("close");
    assert.deepEqual(
      [closed.status, closed.json.status, closed.json.revision, closed.json.scope.revision],
      [200, "closed", 2, 2],
    );
    assert.deepEqual(
      [closed.json.scope.status, closed.json.scope.reason, closed.json.scope.source_ids],
      ["closed", "Nothing left to do", [source]],
    );
    assert.ok(closed.json.closed_at);
    // What is left can be read, and somebody can still be let in to read it or open it again.
    assert.deepEqual(closed.json.permissions, [
      "case.member.manage",
      "case.member.read",
      "case.read",
      "case.scope.update",
      "evidence.export.read",
      "evidence.read_metadata",
    ]);
    const again = await move("close");
    assert.deepEqual([again.status, again.json.revision], [200, 2]);
    for (const [method, path, more] of [
      ["PATCH", "", { body: { title: "Later" }, revision: 2 }],
      ["PUT", "/scope", { body: { ...scope, reason: "More" }, revision: 2 }],
    ] as const) {
      const a = await lead.as(method, url + path, more);
      assert.deepEqual([...said(a), a.json.reason], [409, "resource.conflict", "case_closed"]);
    }
    // Evidence opens up again, so this needs a recent second factor.
    const old = lead.session({ mfaAt: Math.floor(Date.now() / 1000) - 901 });
    assert.deepEqual(said(await move("reopen", old)), [401, "auth.step_up_required"]);
    assert.equal((await move("close", old)).status, 200);
    const opened = await move("reopen");
    assert.deepEqual(
      [opened.json.status, opened.json.revision, opened.json.scope.revision],
      ["open", 3, 3],
    );
    assert.equal(opened.json.closed_at, null);
    const trail = await actions(org);
    assert.deepEqual(
      trail
        .filter((e) => /closed|reopened/.test(e.action) && e.outcome === "allowed")
        .map((e) => [e.action, e.details]),
      [
        ["case.closed", { changed: true, scope_revision: 2 }],
        ["case.closed", { changed: false, scope_revision: 2 }],
        ["case.closed", { changed: false, scope_revision: 2 }],
        ["case.reopened", { changed: true, scope_revision: 3 }],
      ],
    );
  });
  await t.test("a new scope is a new revision, and the old ones stay", async () => {
    const { org, admin, url, lead, role, case_id } = await office();
    assert.equal((await role(admin, lead, "case_lead")).status, 200);
    await f.confirm(case_id);
    assert.equal((await lead.as("GET", url)).json.scope_confirmed, true);
    const change = (body: object, revision: number | undefined = undefined, as = lead.as) =>
      as("PUT", url + "/scope", { body, ...(revision ? { revision } : {}) });
    const wider = { ...scope, source_ids: ["second", source], reason: "Another machine" };
    assert.deepEqual(said(await change(wider)), [428, "precondition.required"]);
    const old = lead.session({ mfaAt: Math.floor(Date.now() / 1000) - 901 });
    assert.deepEqual(said(await change(wider, 1, old)), [401, "auth.step_up_required"]);
    const changed = await change(wider, 1);
    assert.deepEqual(
      [changed.status, changed.json.revision, changed.json.source_ids, changed.json.reason],
      [200, 2, ["second", source], "Another machine"],
    );
    // The evidence store has not confirmed this one yet.
    const now = (await lead.as("GET", url)).json;
    assert.deepEqual([now.scope_confirmed, now.revision, now.scope], [false, 2, changed.json]);
    assert.deepEqual(said(await change(wider, 1)), [412, "precondition.failed"]);
    // The same scope in another order is no change.
    const same = await change({ ...wider, source_ids: [source, "second"] }, 2);
    assert.deepEqual([same.status, same.json], [200, changed.json]);
    const list = await lead.as("GET", url + "/scope/revisions?limit=1");
    assert.deepEqual([list.json.data[0], list.json.page.has_more], [changed.json, true]);
    const rest = await lead.as(
      "GET",
      url + "/scope/revisions?limit=1&cursor=" + list.json.page.next_cursor,
    );
    assert.deepEqual(
      rest.json.data.map((r: { revision: number; reason: string | null }) => [
        r.revision,
        r.reason,
      ]),
      [[1, null]],
    );
    assert.deepEqual(
      (await actions(org, "case.scope")).map((e) => [e.outcome, e.details]),
      [
        ["allowed", { changed: ["source_ids"], scope_revision: 2 }],
        ["allowed", { changed: [], scope_revision: 2 }],
      ],
    );
  });
  await t.test("two changes at once: the second one has to look again", async () => {
    const { admin, url } = await office();
    const change = (id: string) =>
      admin.as("PUT", url + "/scope", {
        body: { ...scope, source_ids: [id], reason: "Race" },
        revision: 1,
      });
    const answers = await Promise.all(["a", "b", "c", "d"].map(change));
    assert.deepEqual(
      answers.map((a) => a.status).sort(),
      [200, 412, 412, 412],
      JSON.stringify(answers.map((a) => a.json)),
    );
    assert.equal((await admin.as("GET", url)).json.scope.revision, 2);
  });
  await t.test("members come from the organization, and nobody lets themselves in", async () => {
    const { org, owner, admin, lead, other, url, role, case_id } = await office();
    const stranger = await f.person();
    const added = await role(admin, lead, "case_lead");
    assert.deepEqual(
      [added.status, { ...added.json, granted_at: "" }],
      [
        200,
        {
          user_id: lead.wire,
          name: "Efua Owusu",
          email: lead.email,
          role: "case_lead",
          granted_at: "",
          revision: 1,
        },
      ],
    );
    // Neither the administrator nor the lead can change what they are in the case themselves.
    assert.deepEqual(said(await role(admin, admin, "case_lead")), [403, "policy.self_elevation"]);
    assert.deepEqual(said(await role(lead, lead, "case_viewer")), [403, "policy.self_elevation"]);
    assert.deepEqual(said(await role(admin, stranger, "case_viewer")), [404, "resource.not_found"]);
    assert.deepEqual(said(await role(owner, other, "case_viewer")), [404, "resource.not_found"]);
    assert.equal((await role(lead, other, "case_investigator")).status, 200);
    assert.deepEqual(said(await role(other, owner, "case_viewer")), [403, "auth.forbidden"]);
    const lower = await role(lead, other, "case_viewer");
    assert.deepEqual([lower.json.role, lower.json.revision], ["case_viewer", 2]);
    assert.equal((await role(lead, other, "case_viewer")).json.revision, 2);
    const listed = await other.as("GET", url + "/members");
    assert.deepEqual(
      new Map(listed.json.data.map((m: { user_id: string; role: string }) => [m.user_id, m.role])),
      new Map([
        [lead.wire, "case_lead"],
        [other.wire, "case_viewer"],
      ]),
    );
    assert.equal((await other.as("GET", url)).json.member_count, 2);
    assert.equal((await lead.as("DELETE", `${url}/members/${other.wire}`)).status, 204);
    assert.deepEqual(said(await lead.as("DELETE", `${url}/members/${other.wire}`)), [
      404,
      "resource.not_found",
    ]);
    assert.deepEqual(said(await lead.as("DELETE", `${url}/members/${lead.wire}`)), [
      403,
      "policy.self_elevation",
    ]);
    assert.deepEqual(said(await other.as("GET", url)), [404, "resource.not_found"]);
    const names = async (type: string) => (await f.events(org, type)).map((e) => e.data);
    assert.deepEqual(
      (await names("case.member.added")).map((d) => [d.user_id, d.role]),
      [
        [lead.wire, "case_lead"],
        [other.wire, "case_investigator"],
      ],
    );
    assert.deepEqual(
      (await names("role.granted")).map((d) => [d.user_id, d.role, d.scope_type, d.scope_id]),
      [
        [lead.wire, "case_lead", "case", case_id],
        [other.wire, "case_investigator", "case", case_id],
        [other.wire, "case_viewer", "case", case_id],
      ],
    );
    assert.deepEqual(
      (await names("role.revoked")).map((d) => [d.user_id, d.role, d.scope_id]),
      [
        [other.wire, "case_investigator", case_id],
        [other.wire, "case_viewer", case_id],
      ],
    );
    const trail = (await actions(org, "case.member_")).filter((e) => e.outcome === "allowed");
    assert.deepEqual(
      trail.map((e) => [e.action, e.details]),
      [
        ["case.member_set", { user_id: lead.wire, from: null, to: "case_lead" }],
        ["case.member_set", { user_id: other.wire, from: null, to: "case_investigator" }],
        ["case.member_set", { user_id: other.wire, from: "case_investigator", to: "case_viewer" }],
        ["case.member_set", { user_id: other.wire, from: "case_viewer", to: "case_viewer" }],
        ["case.member_removed", { user_id: other.wire, from: "case_viewer" }],
      ],
    );
  });
  await t.test("whoever leaves the organization leaves its cases", async () => {
    const { org, owner, admin, lead, url, role } = await office();
    assert.equal((await role(admin, lead, "case_lead")).status, 200);
    const gone = await owner.as("DELETE", `${org.url}/members/${lead.wire}`);
    assert.ok(gone.status < 300, JSON.stringify(gone.json));
    assert.deepEqual((await admin.as("GET", url + "/members")).json.data, []);
    await f.join(org, lead, "member");
    assert.deepEqual(said(await lead.as("GET", url)), [404, "resource.not_found"]);
  });
  await t.test("a case holds at most 100 people", async () => {
    const { org, admin, lead, other, url, role, case_id } = await office();
    const crowd = Array.from({ length: 99 }, () => uuid());
    await f.beyond(
      `INSERT INTO control.users (id,issuer,subject,email,email_verified,name)
 SELECT id,'https://issuer.test/realm',id::text,id::text || '@example.test',true,'Crowd'
 FROM unnest($1::uuid[]) id`,
      [crowd],
    );
    await inside(
      org,
      `INSERT INTO control.role_grants
 (id,tenant_id,organization_id,principal_id,role,scope_type,scope_id,granted_by)
 SELECT gen_random_uuid(),$1,$2,id,'case_viewer','case',$3,$4 FROM unnest($5::uuid[]) id`,
      [org.tenant, org.uuid, internal("case", case_id), admin.id, crowd],
    );
    assert.equal((await role(admin, lead, "case_viewer")).status, 200);
    assert.deepEqual(said(await role(admin, other, "case_viewer")), [429, "quota.exceeded"]);
    // Somebody who is in already takes no other place.
    assert.equal((await role(admin, lead, "case_investigator")).status, 200);
    assert.equal((await admin.as("GET", url)).json.member_count, 100);
  });
  await t.test("nothing confidential reaches the audit trail or the events", async () => {
    const { org, admin, lead, url, role } = await office();
    assert.equal((await role(admin, lead, "case_lead")).status, 200);
    const secret = "Acquisition of Volta";
    const asked = [
      await lead.as("PATCH", url, { body: { title: secret, description: secret }, revision: 1 }),
      await lead.as("PUT", url + "/scope", {
        body: { ...scope, purpose: "legal_matter", source_ids: ["volta-laptop"], reason: secret },
        revision: 1,
      }),
      await lead.as("POST", url + "/close", { body: { reason: secret } }),
      await lead.as("POST", url + "/reopen", { body: { reason: secret } }),
    ];
    assert.deepEqual(
      asked.map((a) => a.status),
      [200, 200, 200, 200],
    );
    const recorded = JSON.stringify([await f.trail(org), await f.events(org)]);
    for (const word of ["Volta", "volta-laptop", "legal_matter", "Unexpected", "Monday"])
      assert.ok(!recorded.includes(word), word);
    assert.ok(!f.lines.some((l) => l.includes("Volta")));
  });
  await t.test("the application itself cannot confirm, rewrite or delete", async () => {
    const { org, admin, url, case_id } = await office();
    const id = internal("case", case_id);
    const denied = async (statement: string, values: unknown[]) =>
      assert.rejects(inside(org, statement, values), { code: "42501" }, statement);
    await denied("UPDATE control.cases SET registered_revision=1 WHERE id=$1", [id]);
    await denied(
      `INSERT INTO control.cases (id,tenant_id,organization_id,title,created_by,registered_revision)
 VALUES (gen_random_uuid(),$1,$2,'x',$3,1)`,
      [org.tenant, org.uuid, admin.id],
    );
    await denied("DELETE FROM control.cases WHERE id=$1", [id]);
    await denied("UPDATE control.case_scopes SET purpose='exercise' WHERE case_id=$1", [id]);
    await denied("DELETE FROM control.case_scopes WHERE case_id=$1", [id]);
    assert.equal((await admin.as("GET", url)).json.scope_confirmed, false);
  });
});
