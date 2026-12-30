import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import reserved from "@agentforge/contracts/addresses/reserved.v1.json";
import { matrix, permissions } from "../../src/authz/engine";
import { external, internal, uuid } from "../../src/common/ids";
import { scoped } from "../../src/db/transaction";
import { now } from "../fixtures";
import { cfg, id, meanwhile, setup, type Person, type Setup } from "./setup";
const missing = (prefix: "usr" | "team" | "prj" | "env") => external(prefix);
// One organization with someone in every role.
async function staffed(f: Setup) {
  const people = {
    owner: await f.person("Ama Mensah"),
    admin: await f.person("Kofi Boateng"),
    security: await f.person("Yaw Darko"),
    billing: await f.person("Efua Owusu"),
    auditor: await f.person("Abena Sarpong"),
    member: await f.person("Kwesi Appiah"),
  };
  const org = await f.organization(people.owner);
  for (const [who, role] of [
    [people.admin, "org_admin"],
    [people.security, "security_admin"],
    [people.billing, "billing_admin"],
    [people.auditor, "auditor"],
    [people.member, "member"],
  ] as const)
    await f.join(org, who, role);
  return { ...people, org };
}
const statuses = (answers: { status: number }[]) => answers.map((a) => a.status).sort();

test("organizations", async (t) => {
  const f = await setup();
  t.after(f.close);
  await t.test("creating one creates everything it needs, exactly once", async () => {
    const ama = await f.person();
    const key = randomUUID(),
      body = { name: "Northwind Labs", slug: "northwind-" + key };
    const made = await ama.as("POST", "/api/v1/orgs", { body, key });
    assert.equal(made.status, 201);
    assert.equal(made.headers.location, "/api/v1/orgs/" + made.json.id);
    assert.equal(made.headers.etag, '"1"');
    assert.equal(made.json.role, "org_owner");
    assert.equal(made.json.policy_version, matrix.policy_version);
    assert.equal(made.json.governance, "managed");
    const ordinary = { governance: "managed", personal_owner: undefined } as const;
    assert.deepEqual(made.json.permissions, permissions(matrix, ["org_owner"], ordinary));
    const again = await ama.as("POST", "/api/v1/orgs", { body, key });
    assert.equal(again.headers["idempotent-replayed"], "true");
    assert.deepEqual(again.json, made.json);
    const changed = await ama.as("POST", "/api/v1/orgs", { body: { ...body, name: "X" }, key });
    assert.equal(changed.code, "idempotency.key_reused");
    assert.equal((await ama.as("POST", "/api/v1/orgs", { body })).code, "resource.conflict");
    // The same key from someone else is another request.
    const kofi = await f.person();
    assert.equal((await kofi.as("POST", "/api/v1/orgs", { body, key })).code, "resource.conflict");

    const { json: mine } = await ama.as("GET", "/api/v1/me/organizations");
    assert.deepEqual(
      mine.data.map((o: { id: string }) => o.id),
      [made.json.id],
    );
    const tenants = await ama.as("GET", "/api/v1/tenants");
    assert.equal(tenants.json.data[0].id, made.json.tenant_id);
    const org = { tenant: internal("tnt", made.json.tenant_id)! };
    const trail = await f.trail(org);
    assert.deepEqual(
      trail.map((e) => [e.action, e.actor_id, e.target]),
      [["organization.created", ama.wire, made.json.id]],
    );
    assert.equal(trail[0].session_ref, ama.principal.sessionRef);
    const events = await f.events(org);
    assert.deepEqual(events.map((e) => e.event_type).sort(), [
      "entitlement.changed",
      "membership.granted",
      "organization.created",
      "tenant.created",
    ]);
    assert.deepEqual(
      events
        .filter((e) => e.subject.id === made.json.id)
        .map((e) => [e.aggregate_sequence, e.event_type])
        .sort(),
      [
        ["1", "organization.created"],
        ["2", "membership.granted"],
      ],
    );
  });
  await t.test("two requests for one address: one organization", async () => {
    const people = [await f.person(), await f.person()];
    const body = { name: "Race", slug: "race-" + randomUUID() };
    const answers = await Promise.all(people.map((p) => p.as("POST", "/api/v1/orgs", { body })));
    assert.deepEqual(statuses(answers), [201, 409]);
  });
  await t.test("one key sent twice at the same moment creates one organization", async () => {
    const ama = await f.person(),
      key = randomUUID(),
      body = { name: "Twice", slug: "twice-" + key };
    const answers = await Promise.all(
      Array.from({ length: 4 }, () => ama.as("POST", "/api/v1/orgs", { body, key })),
    );
    for (const a of answers)
      assert.ok(a.status === 201 || a.code === "idempotency.in_progress", a.code);
    assert.equal(new Set(answers.flatMap((a) => (a.json.id ? [a.json.id] : []))).size, 1);
    assert.equal((await ama.as("GET", "/api/v1/me/organizations")).json.data.length, 1);
  });
  // The audit trail, the plan and the usage are the tenant's, so a neighbour would see them.
  await t.test("an organization has its tenant to itself", async () => {
    const org = await f.organization(await f.person());
    await assert.rejects(
      f.beyond(
        "INSERT INTO control.organizations (id,tenant_id,slug,name) VALUES ($1,$2,$3,'Neighbour')",
        [uuid(), internal("tnt", org.tenant_id), "org-" + randomUUID()],
      ),
      { code: "23505", constraint: "one_organization_per_tenant" },
    );
  });
  // Prepared only (docs/architecture/identity-federation.md). Until people can sign in through their
  // company's own provider, no row may come from the application.
  await t.test("a planned sign-in of a company can be read and never written", async () => {
    const [org, other] = [
      await f.organization(await f.person()),
      await f.organization(await f.person()),
    ];
    const plan = `INSERT INTO control.organization_identity_providers
 (id,tenant_id,organization_id,type,issuer,domain)
 VALUES ($1,$2,$3,'oidc','https://idp.test','northwind.test')`;
    for (const o of [org, other]) await f.beyond(plan + " RETURNING 1", [uuid(), o.tenant, o.uuid]);
    const inside = (sql: string, values: unknown[] = []) =>
      scoped(f.db, cfg, { tenant: org.tenant }, (tx) => tx.query(sql, values));
    const { rows } = await inside(
      "SELECT organization_id,status FROM control.organization_identity_providers",
    );
    assert.deepEqual(rows, [{ organization_id: org.uuid, status: "planned" }]);
    // Row-level security lets each of these through, so the missing right is what refuses it.
    for (const [sql, values] of [
      [plan, [uuid(), org.tenant, org.uuid]],
      ["UPDATE control.organization_identity_providers SET domain_state='verified'", []],
      ["DELETE FROM control.organization_identity_providers", []],
    ] as const)
      await assert.rejects(
        inside(sql, [...values]),
        { code: "42501", message: /^permission denied for table/ },
        sql,
      );
  });
  await t.test("a person owns at most 20", async () => {
    const ama = await f.person();
    for (let i = 0; i < 20; i++) await f.organization(ama);
    const r = await ama.as("POST", "/api/v1/orgs", {
      body: { name: "One more", slug: "more-" + randomUUID() },
    });
    assert.equal(r.status, 429);
    assert.equal(r.code, "quota.exceeded");
  });
  await t.test(
    "an address of the app's own pages is refused, and whoever has one keeps it",
    async () => {
      const owner = await f.person(),
        org = await f.organization(owner);
      const mine = async () => (await owner.as("GET", "/api/v1/me/organizations")).json.data.length;
      for (const slug of reserved.organization) {
        const body = { name: "Lookalike", slug };
        const created = await owner.as("POST", "/api/v1/orgs", { body });
        const moved = await owner.as("PATCH", org.url, { body: { slug }, revision: 1 });
        for (const r of [created, moved]) {
          assert.equal(r.status, 409, slug);
          assert.equal(r.code, "resource.conflict");
          assert.equal(r.json.reason, "address_reserved");
        }
      }
      assert.equal(await mine(), 1);
      assert.equal((await owner.as("GET", org.url)).json.slug, org.slug);
      // The list is about whole addresses. One that only begins like an entry is free.
      const near = "api-" + randomUUID();
      assert.equal(
        (await owner.as("POST", "/api/v1/orgs", { body: { name: "Near", slug: near } })).status,
        201,
      );
      // An organization from before the list keeps its address and can be renamed, also by a client
      // that sends the address along.
      const [early, another] = reserved.organization as [string, string];
      await f.beyond("UPDATE control.organizations SET slug=$2 WHERE id=$1", [org.uuid, early]);
      const same = { name: "Same address", slug: early };
      const renamed = await owner.as("PATCH", org.url, { body: same, revision: 1 });
      assert.equal(renamed.status, 200, JSON.stringify(renamed.json));
      assert.equal(renamed.json.slug, early);
      const swapped = await owner.as("PATCH", org.url, { body: { slug: another }, revision: 2 });
      assert.equal(swapped.json.reason, "address_reserved");
      const left = await owner.as("PATCH", org.url, { body: { slug: org.slug }, revision: 2 });
      assert.equal(left.status, 200);
      const back = await owner.as("PATCH", org.url, { body: { slug: early }, revision: 3 });
      assert.equal(back.json.reason, "address_reserved");
    },
  );
  await t.test("changes need the current version, the role and a second factor", async () => {
    const { org, admin, member, owner } = await staffed(f);
    const body = { name: "Northwind" };
    assert.equal((await admin.as("PATCH", org.url, { body })).code, "precondition.required");
    const renamed = await admin.as("PATCH", org.url, { body, revision: 1 });
    assert.equal(renamed.status, 200);
    assert.equal(renamed.json.name, "Northwind");
    assert.equal(renamed.headers.etag, '"2"');
    assert.equal(
      (await admin.as("PATCH", org.url, { body, revision: 1 })).code,
      "precondition.failed",
    );
    assert.equal((await member.as("PATCH", org.url, { body, revision: 2 })).code, "auth.forbidden");
    // The address of another organization is taken, and nothing else about it is said.
    const other = await f.organization(await f.person());
    const taken = await owner.as("PATCH", org.url, { body: { slug: other.slug }, revision: 2 });
    assert.equal(taken.code, "resource.conflict");
    assert.ok(!JSON.stringify(taken.json).includes(other.slug));
    const passwordOnly = admin.session({ mfaAt: undefined });
    const stepUp = await passwordOnly("PATCH", org.url, { body, revision: 2 });
    assert.equal(stepUp.status, 401);
    assert.equal(stepUp.code, "auth.step_up_required");
    assert.match(
      String(stepUp.headers["www-authenticate"]),
      /^Bearer error="insufficient_user_authentication", acr_values="mfa", max_age="900"$/,
    );
    // Reading stays possible without one.
    assert.equal((await passwordOnly("GET", org.url)).status, 200);
    const trail = await f.trail(org);
    assert.deepEqual(
      trail.slice(1).map((e) => [e.action, e.outcome, e.reason_code]),
      [
        ["organization.updated", "allowed", "allowed"],
        ["access.denied", "denied", "role_not_permitted"],
        ["access.denied", "denied", "mfa_required"],
      ],
    );
    assert.ok(trail.slice(1).every((e) => e.policy_version && e.decision_id.startsWith("pdc_")));
  });
  await t.test(
    "a suspended organization is closed to its own members and to nobody else",
    async () => {
      for (const state of [{ status: "suspended" }, { tenantStatus: "suspended" }]) {
        const ama = await f.person();
        const org = await f.seeded(ama, state);
        const r = await ama.as("GET", org.url);
        assert.equal(r.status, 403);
        assert.equal(r.code, "tenant.suspended");
        assert.equal((await (await f.person()).as("GET", org.url)).status, 404);
        const { json } = await ama.as("GET", "/api/v1/me/organizations");
        assert.equal(json.data[0].status, "suspended");
      }
    },
  );
  await t.test(
    "someone outside leaves a trace in their own trail and none in the other",
    async () => {
      const { org } = await staffed(f);
      const before = (await f.trail(org)).length;
      const stranger = await f.person();
      const outside = await stranger.as("GET", org.url);
      const unknown = external("org");
      const nothing = await stranger.as("GET", "/api/v1/orgs/" + unknown);
      assert.equal(outside.status, 404);
      for (const r of [outside, nothing]) delete r.json.correlation_id;
      assert.deepEqual(outside.json, nothing.json);
      assert.equal((await f.trail(org)).length, before);
      assert.deepEqual(
        (await f.account(stranger)).map((r) => [r.action, r.target, r.details]),
        [
          ["access.outside_organization", org.id, { operation: "getOrganization" }],
          ["access.outside_organization", unknown, { operation: "getOrganization" }],
        ],
      );
    },
  );
});

// The database and this process can be on two machines, and two clocks never agree exactly. An hour
// is far more than they differ, so a slow computer cannot make up for it.
test("a role counts by the clock that wrote when it begins and ends", async (t) => {
  const real = Date.now;
  for (const [title, hours] of [
    ["behind", -1],
    ["ahead", 1],
  ] as const)
    await t.test(`this process is an hour ${title}`, async (t) => {
      t.mock.method(Date, "now", () => real() + hours * 3600000);
      const f = await setup();
      t.after(f.close);
      const fresh = { mfaAt: Math.floor(real() / 1000) };
      const olivia = await f.person("Olivia Owner", fresh);
      const org = await f.organization(olivia);
      assert.equal((await olivia.as("GET", org.url)).status, 200, "Its owner at once");

      const guest = await f.join(org, await f.person("Ben Boateng", fresh), "member");
      const until = (at: string) =>
        f.beyond(`UPDATE control.role_grants SET valid_until=${at} WHERE principal_id=$1`, [
          guest.id,
        ]);
      const look = async () => (await guest.as("GET", org.url)).status;
      await until("now()+interval '30 minutes'");
      assert.equal(await look(), 200, "A role that has not ended");
      await until("now()-interval '1 second'");
      assert.equal(await look(), 404, "A role that has ended");

      const url = org.url + "/invitations";
      const email = uuid() + "@example.test";
      const made = await olivia.as("POST", url, { body: { email, role: "member" } });
      assert.equal(made.status, 201, JSON.stringify(made.json));
      const again = await olivia.as("POST", `${url}/${made.json.id}/resend`);
      const wait = Number(again.headers["retry-after"]);
      assert.equal(again.status, 429, "A minute between two messages");
      assert.ok(wait > 0 && wait <= 60, String(wait));
    });
});

test("people", async (t) => {
  const f = await setup();
  t.after(f.close);
  await t.test("listing, filtering and paging", async () => {
    const { org, member, owner, auditor } = await staffed(f);
    const url = org.url + "/members";
    const all = await member.as("GET", url);
    assert.equal(all.json.data.length, 6);
    assert.deepEqual(
      all.json.data.map((m: { is_you: boolean; user_id: string }) => m.is_you),
      all.json.data.map((m: { user_id: string }) => m.user_id === member.wire),
    );
    const names = async (query: string) =>
      (await owner.as("GET", url + query)).json.data.map((m: { name: string }) => m.name);
    assert.deepEqual(await names("?role=auditor"), [auditor.name]);
    assert.deepEqual(await names("?q=MENSAH"), [owner.name]);
    // The wildcards of a LIKE pattern are ordinary characters in a search.
    for (const q of ["%25", "_", "%5C"]) assert.deepEqual(await names("?q=" + q), []);
    const seen: string[] = [];
    let cursor = "";
    do {
      const page: { data: { user_id: string }[]; page: { next_cursor: string | null } } = (
        await owner.as("GET", url + "?limit=4" + cursor)
      ).json;
      seen.push(...page.data.map((m) => m.user_id));
      cursor = page.page.next_cursor ? "&cursor=" + page.page.next_cursor : "";
      // A cursor belongs to its page size.
      if (cursor) assert.equal((await owner.as("GET", url + "?limit=5" + cursor)).status, 422);
    } while (cursor);
    assert.deepEqual(
      seen,
      all.json.data.map((m: { user_id: string }) => m.user_id),
    );
    // And to its address: the same person cannot take it to another organization.
    const { next_cursor } = (await owner.as("GET", url + "?limit=4")).json.page;
    const elsewhere = (await f.organization(owner)).url + "/members?limit=4";
    assert.equal((await owner.as("GET", elsewhere)).status, 200);
    const moved = await owner.as("GET", elsewhere + "&cursor=" + next_cursor);
    assert.deepEqual([moved.status, moved.json.errors[0].pointer], [422, "/cursor"]);
  });
  await t.test("who may change whose role", async () => {
    const { org, owner, admin, security, member, auditor } = await staffed(f);
    const at = (who: Person) => org.url + "/members/" + who.wire;
    const set = (by: Person["as"], who: Person, role: string, revision = 1) =>
      by("PATCH", at(who), { body: { role }, revision });
    const refused = async (r: ReturnType<Person["as"]>, code: string) =>
      assert.equal((await r).code, code);
    await refused(set(member.as, auditor, "member"), "auth.forbidden");
    await refused(set(security.as, auditor, "member"), "auth.forbidden");
    await refused(set(admin.as, member, "org_owner"), "policy.self_elevation");
    await refused(set(admin.as, member, "billing_admin"), "policy.self_elevation");
    await refused(set(admin.as, owner, "member"), "policy.self_elevation");
    await refused(set(admin.as, admin, "member"), "policy.self_elevation");
    await refused(set(owner.as, owner, "member"), "policy.self_elevation");
    // Giving a privileged role needs a recent second factor, giving an ordinary one does not.
    const stale = admin.session({ mfaAt: now() - 901 });
    await refused(set(stale, member, "org_admin"), "auth.step_up_required");
    const changed = await set(stale, member, "auditor");
    assert.equal(changed.json.role, "auditor");
    assert.equal(changed.json.revision, 2);
    await refused(set(admin.as, member, "member", 1), "precondition.failed");
    const same = await set(admin.as, member, "auditor", 2);
    assert.equal(same.json.revision, 2);
    assert.equal((await set(admin.as, member, "org_admin", 2)).json.role, "org_admin");
    const unknown = org.url + "/members/" + missing("usr");
    assert.equal(
      (await admin.as("PATCH", unknown, { body: { role: "member" }, revision: 1 })).status,
      404,
    );
    // Someone who may not manage people does not learn who exists.
    assert.equal(
      (await auditor.as("PATCH", unknown, { body: { role: "member" }, revision: 1 })).status,
      403,
    );
    const roles = (await f.events(org)).filter((e) => e.event_type.startsWith("role."));
    assert.deepEqual(roles.map((e) => [e.event_type, e.data.role]).sort(), [
      ["role.granted", "auditor"],
      ["role.granted", "org_admin"],
      ["role.revoked", "auditor"],
      ["role.revoked", "member"],
    ]);
  });
  await t.test("the last owner stays", async () => {
    const { org, owner, admin } = await staffed(f);
    const last = await owner.as("POST", org.url + "/leave");
    assert.equal(last.code, "policy.denied");
    assert.equal(last.json.reason, "last_owner");
    const promote = await owner.as("PATCH", org.url + "/members/" + admin.wire, {
      body: { role: "org_owner" },
      revision: 1,
    });
    assert.equal(promote.json.role, "org_owner");
    const answers = await Promise.all([owner, admin].map((p) => p.as("POST", org.url + "/leave")));
    assert.deepEqual(statuses(answers), [204, 403]);
  });
  await t.test("two owners who demote each other: the first one wins", async () => {
    const { org, owner, admin } = await staffed(f);
    await owner.as("PATCH", org.url + "/members/" + admin.wire, {
      body: { role: "org_owner" },
      revision: 1,
    });
    const answers = await Promise.all([
      owner.as("PATCH", org.url + "/members/" + admin.wire, {
        body: { role: "member" },
        revision: 2,
      }),
      admin.as("PATCH", org.url + "/members/" + owner.wire, {
        body: { role: "member" },
        revision: 1,
      }),
    ]);
    // The second one waited, and by its turn its sender was no longer an owner.
    assert.deepEqual(statuses(answers), [200, 403]);
    assert.equal(answers.find((a) => a.status === 403)!.code, "auth.forbidden");
  });
  await t.test("a request that waited is decided with the roles of its turn", async () => {
    const { org, owner, admin } = await staffed(f);
    const target = await f.person();
    await f.join(org, target, "member");
    const late = await meanwhile(
      f,
      org,
      () =>
        admin.as("PATCH", org.url + "/members/" + target.wire, {
          body: { role: "org_admin" },
          revision: 1,
        }),
      (tx) =>
        tx.query(
          "UPDATE control.role_grants SET revoked_at=now(),revoked_by=$2 WHERE principal_id=$1 AND organization_id=$3",
          [admin.id, owner.id, org.uuid],
        ),
    );
    assert.equal(late.status, 404);
    const { json } = await owner.as("GET", org.url + "/members/" + target.wire);
    assert.equal(json.role, "member");
  });
  await t.test("leaving ends every role, team and open invitation", async () => {
    const { org, owner, admin } = await staffed(f);
    const team = await owner.as("POST", org.url + "/teams", { body: { name: "Platform" } });
    const inTeam = org.url + "/teams/" + team.json.id + "/members/" + admin.wire;
    assert.equal((await owner.as("PUT", inTeam)).status, 204);
    const project = await admin.as("POST", org.url + "/projects", {
      body: { name: "Atlas", slug: "atlas" },
    });
    assert.equal(project.json.role, "project_admin");
    const invited = await admin.as("POST", org.url + "/invitations", {
      body: { email: "guest-" + uuid() + "@example.test", role: "member" },
    });
    assert.equal(invited.status, 201);
    const url = org.url + "/members/" + admin.wire;
    assert.equal((await owner.as("DELETE", url)).status, 204);
    assert.equal((await owner.as("DELETE", url)).status, 404);
    assert.equal((await admin.as("GET", org.url)).status, 404);
    const entry = (await f.trail(org)).at(-1);
    assert.equal(entry.action, "member.removed");
    assert.deepEqual(entry.details, {
      role: "org_admin",
      teams: 1,
      projects: 1,
      cases: 0,
      invitations_withdrawn: 1,
    });
    const { json } = await owner.as("GET", org.url + "/invitations?status=revoked");
    assert.equal(json.data[0].id, invited.json.id);
  });
});

test("teams", async (t) => {
  const f = await setup();
  t.after(f.close);
  const { org, owner, admin, member, auditor } = await staffed(f);
  const url = org.url + "/teams";
  const create = (name: string, by = owner) => by.as("POST", url, { body: { name } });
  await t.test("names are unique whatever their case", async () => {
    const made = await create("Platform");
    assert.equal(made.status, 201);
    assert.equal(made.headers.location, url + "/" + made.json.id);
    assert.equal(made.json.description, "");
    assert.equal(made.json.member_count, 0);
    assert.equal((await create("PLATFORM")).code, "resource.conflict");
    assert.equal((await create("Data", member)).code, "auth.forbidden");
    const design = await create("Design");
    const at = url + "/" + design.json.id;
    const rename = (name: string, revision: number) =>
      admin.as("PATCH", at, { body: { name }, revision });
    assert.equal((await rename("platform", 1)).code, "resource.conflict");
    assert.equal((await rename("Research", 1)).json.revision, 2);
    assert.equal((await rename("Research", 1)).code, "precondition.failed");
    assert.deepEqual(
      (await member.as("GET", url + "?q=SEAR")).json.data.map((x: { name: string }) => x.name),
      ["Research"],
    );
  });
  await t.test(
    "only members of the organization join, and adding twice changes nothing",
    async () => {
      const { json: team } = await create("Runtime");
      const at = (who: Person) => url + "/" + team.id + "/members/" + who.wire;
      const outsider = await f.person();
      assert.equal((await owner.as("PUT", at(outsider))).status, 404);
      for (let i = 0; i < 2; i++) assert.equal((await owner.as("PUT", at(member))).status, 204);
      const listed = await auditor.as("GET", url + "/" + team.id + "/members");
      assert.deepEqual(
        listed.json.data.map((m: { user_id: string }) => m.user_id),
        [member.wire],
      );
      assert.equal((await owner.as("GET", url + "/" + team.id)).json.member_count, 1);
      // One message, although the member was added twice.
      const sent = await f.mails(member.email, "team.member_added");
      assert.deepEqual(
        sent.map((m) => m.values),
        [
          {
            organization: org.name,
            team: "Runtime",
            by: owner.name,
            link: id.webOrigin + "/" + org.slug + "/teams/" + team.id,
          },
        ],
      );
      const { json } = await owner.as("GET", org.url + "/members/" + member.wire);
      assert.deepEqual(json.teams, [{ id: team.id, name: "Runtime" }]);
      assert.equal((await owner.as("DELETE", at(member))).status, 204);
      assert.equal((await owner.as("DELETE", at(member))).status, 404);
    },
  );
  await t.test("deleting a team ends its memberships and nobody's role", async () => {
    const { json: team } = await create("Short-lived");
    const at = url + "/" + team.id;
    await owner.as("PUT", at + "/members/" + member.wire);
    assert.equal((await owner.as("DELETE", at)).status, 204);
    assert.equal((await owner.as("GET", at)).status, 404);
    const { json } = await owner.as("GET", org.url + "/members/" + member.wire);
    assert.deepEqual([json.role, json.teams], ["member", []]);
    const entry = (await f.trail(org)).at(-1);
    assert.deepEqual([entry.action, entry.details], ["team.deleted", { members: 1 }]);
  });
  await t.test("a member removed while being added does not end up in the team", async () => {
    const { json: team } = await create("Raced");
    const guest = await f.person();
    await f.join(org, guest, "member");
    const [added, removed] = await Promise.all([
      owner.as("PUT", url + "/" + team.id + "/members/" + guest.wire),
      admin.as("DELETE", org.url + "/members/" + guest.wire),
    ]);
    assert.equal(removed.status, 204);
    assert.ok([204, 404].includes(added.status));
    assert.equal((await owner.as("GET", url + "/" + team.id)).json.member_count, 0);
  });
});

test("projects and environments", async (t) => {
  const f = await setup();
  t.after(f.close);
  const { org, owner, admin, security, billing, auditor, member } = await staffed(f);
  const other = await f.person("Esi Quaye");
  await f.join(org, other, "member");
  const url = org.url + "/projects";
  const create = async (by: Person, body: object) => {
    const slug = "p-" + randomUUID().slice(0, 8);
    const r = await by.as("POST", url, { body: { name: "Atlas", slug, ...body } });
    assert.equal(r.status, 201, JSON.stringify(r.json));
    return { ...r.json, url: url + "/" + r.json.id } as {
      id: string;
      name: string;
      slug: string;
      url: string;
      permissions: string[];
    };
  };
  await t.test("whoever creates a project administers it", async () => {
    const p = await create(member, {});
    const { json } = await member.as("GET", p.url);
    assert.equal(json.role, "project_admin");
    assert.equal(json.visibility, "organization");
    for (const action of ["project.archive", "project.member.manage", "environment.manage"])
      assert.ok(json.permissions.includes(action), action);
    const seen = (await other.as("GET", p.url)).json;
    assert.equal(seen.role, null);
    assert.deepEqual(seen.permissions, [
      "environment.read",
      "project.create",
      "project.member.read",
      "project.read",
    ]);
    const body = { name: "Atlas two" };
    assert.equal((await other.as("PATCH", p.url, { body, revision: 1 })).code, "auth.forbidden");
    assert.equal((await member.as("PATCH", p.url, { body, revision: 1 })).json.revision, 2);
    for (const who of [billing, auditor, security])
      assert.equal(
        (await who.as("POST", url, { body: { name: "No", slug: "no" } })).code,
        "auth.forbidden",
      );
    // A project's address is unique in its organization and free in every other one.
    const taken = { name: "Atlas", slug: p.slug };
    assert.equal((await owner.as("POST", url, { body: taken })).code, "resource.conflict");
    const elsewhere = await f.organization(other);
    assert.equal(
      (await other.as("POST", elsewhere.url + "/projects", { body: taken })).status,
      201,
    );
    const events = await f.events(org);
    assert.equal(events.filter((e) => e.event_type === "project.created").length, 1);
  });
  await t.test("a project cannot have the address of the page that creates one", async () => {
    const p = await create(owner, {});
    for (const slug of reserved.project) {
      const created = await owner.as("POST", url, { body: { name: "New", slug } });
      const moved = await owner.as("PATCH", p.url, { body: { slug }, revision: 1 });
      for (const r of [created, moved]) {
        assert.equal(r.status, 409, slug);
        assert.equal(r.code, "resource.conflict");
        assert.equal(r.json.reason, "address_reserved");
      }
      // One that already has it keeps it.
      await f.beyond("UPDATE control.projects SET slug=$2 WHERE id=$1", [
        internal("prj", p.id),
        slug,
      ]);
      const same = await owner.as("PATCH", p.url, { body: { name: "Kept", slug }, revision: 1 });
      assert.equal(same.status, 200, JSON.stringify(same.json));
      assert.equal(same.json.slug, slug);
    }
  });
  await t.test("a private project exists only for its people and for oversight roles", async () => {
    const p = await create(member, { visibility: "private" });
    const listed = async (who: Person) =>
      (await who.as("GET", url + "?limit=100")).json.data.some(
        (x: { id: string }) => x.id === p.id,
      );
    for (const who of [member, owner, admin, security, auditor]) {
      assert.equal((await who.as("GET", p.url)).status, 200, who.name);
      assert.ok(await listed(who), who.name);
    }
    const missing = await other.as("GET", url + "/" + external("prj"));
    for (const who of [other, billing]) {
      const hidden = await who.as("GET", p.url);
      assert.deepEqual(
        { ...hidden.json, correlation_id: "" },
        { ...missing.json, correlation_id: "" },
      );
      assert.ok(!(await listed(who)), who.name);
      for (const [method, path, body] of [
        ["GET", "/members", undefined],
        ["GET", "/environments", undefined],
        ["POST", "/archive", undefined],
        ["POST", "/environments", { name: "dev", class: "development" }],
        ["PUT", "/members/" + who.wire, { role: "project_admin" }],
      ] as const)
        assert.equal((await who.as(method, p.url + path, { body })).status, 404, method + path);
    }
    const give = (role: string) =>
      member.as("PUT", p.url + "/members/" + other.wire, { body: { role } });
    assert.equal((await give("project_viewer")).json.role, "project_viewer");
    assert.equal((await other.as("GET", p.url)).json.role, "project_viewer");
    assert.equal((await give("project_developer")).json.revision, 2);
    assert.equal((await give("project_developer")).json.revision, 2);
    const told = await f.mails(other.email, "project.member_added");
    assert.deepEqual(
      told.map((m) => m.values),
      [
        {
          organization: org.name,
          project: p.name,
          role: "project_viewer",
          by: member.name,
          link: id.webOrigin + "/" + org.slug + "/projects/" + p.slug,
        },
      ],
    );
    assert.equal((await member.as("DELETE", p.url + "/members/" + other.wire)).status, 204);
    assert.equal((await other.as("GET", p.url)).status, 404);
    assert.equal((await give("project_viewer")).json.revision, 3);
  });
  await t.test("roles in a project come from someone else and only to members", async () => {
    const p = await create(member, {});
    const at = (who: Person) => p.url + "/members/" + who.wire;
    const body = { role: "project_viewer" };
    assert.equal((await member.as("PUT", at(member), { body })).code, "policy.self_elevation");
    assert.equal((await other.as("PUT", at(other), { body })).code, "auth.forbidden");
    const outsider = await f.person();
    assert.equal((await member.as("PUT", at(outsider), { body })).status, 404);
    assert.equal((await member.as("DELETE", at(other))).status, 404);
  });
  await t.test("an archived project can be read and restored, not changed", async () => {
    const p = await create(member, {});
    const dev = await member.as("POST", p.url + "/environments", {
      body: { name: "dev", class: "development" },
    });
    await member.as("PUT", p.url + "/members/" + other.wire, { body: { role: "project_viewer" } });
    const key = randomUUID();
    const archived = await member.as("POST", p.url + "/archive", { key });
    assert.equal(archived.json.status, "archived");
    assert.deepEqual(archived.json.permissions, [
      "environment.read",
      "project.archive",
      "project.member.read",
      "project.read",
    ]);
    const again = await member.as("POST", p.url + "/archive");
    assert.equal(again.json.revision, archived.json.revision);
    const replay = await member.as("POST", p.url + "/archive", { key });
    assert.equal(replay.headers["idempotent-replayed"], "true");
    for (const [method, path, body] of [
      ["PATCH", "", { name: "Changed" }],
      ["PUT", "/members/" + other.wire, { role: "project_developer" }],
      ["POST", "/environments", { name: "test", class: "test" }],
      ["PATCH", "/environments/" + dev.json.id, { name: "test" }],
      ["DELETE", "/environments/" + dev.json.id, undefined],
    ] as const) {
      const r = await member.as(method, p.url + path, { body, revision: archived.json.revision });
      assert.equal(r.code, "resource.conflict", method + path);
      assert.equal(r.json.reason, "archived");
    }
    // Taking access away is never blocked.
    assert.equal((await member.as("DELETE", p.url + "/members/" + other.wire)).status, 204);
    const count = async (status: string) =>
      (await member.as("GET", url + "?limit=100&status=" + status)).json.data.filter(
        (x: { id: string }) => x.id === p.id,
      ).length;
    assert.deepEqual([await count("active"), await count("archived")], [0, 1]);
    const restored = await owner.as("POST", p.url + "/restore");
    assert.equal(restored.json.status, "active");
    assert.equal(
      (await member.as("PATCH", p.url, { body: { name: "Changed" }, revision: 3 })).status,
      200,
    );
  });
  await t.test("a production environment needs an admin and a recent second factor", async () => {
    const p = await create(member, {});
    const body = (name: string) => ({
      name,
      class: name === "live" ? "production" : "development",
    });
    const add = (by: Person["as"], name: string) =>
      by("POST", p.url + "/environments", { body: body(name) });
    await member.as("PUT", p.url + "/members/" + other.wire, {
      body: { role: "project_maintainer" },
    });
    const dev = await add(other.as, "dev");
    assert.equal(dev.status, 201);
    assert.equal((await add(other.as, "dev")).code, "resource.conflict");
    assert.equal((await add(other.as, "live")).code, "auth.forbidden");
    const stale = member.session({ mfaAt: now() - 901 });
    assert.equal((await add(stale, "live")).code, "auth.step_up_required");
    const live = await add(member.as, "live");
    assert.equal(live.status, 201);
    const at = p.url + "/environments/" + live.json.id;
    const rename = { body: { name: "prod" }, revision: 1 };
    assert.equal((await other.as("PATCH", at, rename)).code, "auth.forbidden");
    assert.equal((await other.as("DELETE", at)).code, "auth.forbidden");
    assert.equal((await stale("PATCH", at, rename)).code, "auth.step_up_required");
    assert.equal((await member.as("PATCH", at, rename)).json.name, "prod");
    // The class is fixed when the environment is made.
    const reclassed = await member.as("PATCH", at, {
      body: { name: "prod", class: "test" },
      revision: 2,
    });
    assert.equal(reclassed.code, "request.validation_failed");
    assert.deepEqual(
      (await other.as("GET", p.url + "/environments")).json.data.map(
        (e: { name: string; class: string }) => [e.name, e.class],
      ),
      [
        ["dev", "development"],
        ["prod", "production"],
      ],
    );
    assert.equal((await member.as("DELETE", at)).status, 204);
    assert.equal((await member.as("DELETE", at)).status, 404);
  });
  await t.test("whatever the plan says, there is an end", async () => {
    const large = await f.seeded(owner);
    const project = { name: "First", slug: "first" };
    const { json: first } = await owner.as("POST", large.url + "/projects", { body: project });
    await scoped(f.db, cfg, { tenant: large.tenant }, async (tx) => {
      await tx.query(
        `INSERT INTO control.projects (id,tenant_id,organization_id,slug,name,created_by)
 SELECT gen_random_uuid(),$1,$2,'p-'||n,'One of many',$3 FROM generate_series(1,998) n`,
        [large.tenant, large.uuid, owner.id],
      );
      await tx.query(
        `INSERT INTO control.project_environments (id,tenant_id,project_id,name,class)
 SELECT gen_random_uuid(),$1,$2,'e-'||n,'test' FROM generate_series(1,49) n`,
        [large.tenant, internal("prj", first.id)],
      );
      await tx.query(
        `INSERT INTO control.teams (id,tenant_id,organization_id,name)
 SELECT gen_random_uuid(),$1,$2,'Team '||n FROM generate_series(1,199) n`,
        [large.tenant, large.uuid],
      );
    });
    for (const [path, body] of [
      ["/projects", { name: "The last", slug: "last" }],
      ["/projects/" + first.id + "/environments", { name: "last", class: "test" }],
      ["/teams", { name: "The last" }],
    ] as const) {
      const add = () => owner.as("POST", large.url + path, { body });
      assert.equal((await add()).status, 201, path);
      const over = await add();
      assert.deepEqual([over.status, over.code], [429, "quota.exceeded"], path);
    }
  });
});
