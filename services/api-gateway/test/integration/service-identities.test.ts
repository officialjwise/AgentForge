// Programs with their own access: how they get a credential, what it opens and how it ends. People
// and programs use real tokens here, signed by the provider inside this process.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import type { PoolClient } from "pg";
import { external, internal, uuid } from "../../src/common/ids";
import { limits } from "../../src/config/config";
import { scoped } from "../../src/db/transaction";
import { thumbprint } from "../../src/identity/provider";
import { account, issuer } from "../issuer";
import { pair, token as programToken } from "../program";
import { Browser } from "./browser";
import { cfg, parties, setup, type Asker, type Place } from "./setup";
const said = (a: { status: number; code: string }) => [a.status, a.code];

test("service identities", async (t) => {
  const idp = await issuer(parties);
  const f = await setup({ issuer: idp });
  t.after(() => f.close());
  // Someone in a browser, just signed in with a second factor.
  async function person() {
    const b = new Browser(f, idp);
    const { page } = await b.signIn(account(), {}, { second: true });
    return { ask: b.ask as Asker, wire: page.json.user.id as string, b };
  }
  async function organization(by: { ask: Asker }) {
    const r = await by.ask("POST", "/api/v1/orgs", {
      body: { name: "Northwind Labs", slug: "org-" + randomUUID() },
    });
    assert.equal(r.status, 201, JSON.stringify(r.json));
    return {
      id: r.json.id as string,
      uuid: internal("org", r.json.id)!,
      tenant: internal("tnt", r.json.tenant_id)!,
      url: "/api/v1/orgs/" + r.json.id,
      services: `/api/v1/orgs/${r.json.id}/service-identities`,
    };
  }
  async function joined(org: Place, role: string) {
    const p = await person();
    await f.join(org, { id: internal("usr", p.wire)! } as never, role);
    return p;
  }
  const token = (client: string, credential: Parameters<typeof programToken>[2]) =>
    programToken(idp.url, client, credential);
  const as =
    (value: string): Asker =>
    (method, url, a = {}) =>
      f.ask(undefined, method, url, {
        ...a,
        headers: { authorization: "Bearer " + value, ...a.headers },
      });
  const inside = <T>(org: { tenant: string }, fn: (tx: PoolClient) => Promise<T>) =>
    scoped(f.db, cfg, { tenant: org.tenant }, fn);
  const owner = await person(),
    org = await organization(owner);
  const body = (extra: object = {}) => ({
    name: "Builder " + randomUUID().slice(0, 8),
    kind: "automation",
    allowed_actions: ["project.read", "organization.read"],
    ...extra,
  });

  await t.test("a secret is shown once, works, and is stored nowhere", async () => {
    const key = randomUUID(),
      asked = body();
    const made = await owner.ask("POST", org.services, { body: asked, key });
    assert.equal(made.status, 201, JSON.stringify(made.json));
    const { client_id, client_secret, id } = made.json;
    assert.equal(made.headers.location, org.services + "/" + id);
    assert.equal(made.headers.etag, '"1"');
    assert.deepEqual(
      { ...made.json, id: 0, client_id: 0, client_secret: 0 },
      {
        id: 0,
        name: asked.name,
        kind: "automation",
        status: "active",
        client_id: 0,
        client_secret: 0,
        credential: "client_secret",
        credential_issued_at: made.json.created_at,
        allowed_actions: ["organization.read", "project.read"],
        created_by: { user_id: owner.wire, name: "Ama Mensah" },
        issuer: idp.url,
        revision: 1,
        created_at: made.json.created_at,
        updated_at: made.json.created_at,
      },
    );
    // The provider knows the client by our identifier, never by the customer's words.
    assert.equal(idp.programs.get(client_id)!.name, id);
    const again = await owner.ask("POST", org.services, { body: asked, key });
    assert.deepEqual(again.json, { ...made.json, client_secret: null });
    assert.equal(again.headers["idempotent-replayed"], "true");
    const read = await owner.ask("GET", org.services + "/" + id);
    assert.equal(read.status, 200);
    assert.ok(!("client_secret" in read.json) && !("issuer" in read.json));

    const program = as((await token(client_id, client_secret))!);
    assert.equal((await program("GET", org.url)).status, 200);
    const seen = await program("GET", org.url);
    assert.equal(seen.json.role, null);
    assert.deepEqual(seen.json.permissions, ["organization.read", "project.read"]);
    assert.equal((await program("GET", org.url + "/projects")).status, 200);
    // Not on its list, for people only, and somewhere else.
    assert.deepEqual(said(await program("GET", org.url + "/teams")), [403, "auth.forbidden"]);
    assert.deepEqual(said(await program("GET", org.services)), [403, "auth.forbidden"]);
    assert.deepEqual(said(await program("GET", "/api/v1/me")), [403, "auth.forbidden"]);
    const other = await organization(await person());
    assert.deepEqual(said(await program("GET", other.url)), [404, "resource.not_found"]);

    // Neither the secret nor the provider's own token for this client is readable in the database,
    // the audit trail, the events or the log.
    const { ticket } = idp.programs.get(client_id)!;
    const replay = [org.tenant, "user", internal("usr", owner.wire), "createServiceIdentity"];
    const stored = await inside(org, async (tx) => {
      await tx.query("SELECT set_config('app.replay_scope',$1,true)", [JSON.stringify(replay)]);
      return JSON.stringify([
        (await tx.query("SELECT * FROM control.service_identities")).rows,
        (await tx.query("SELECT * FROM control.audit_events")).rows,
        (await tx.query("SELECT response_body FROM control.idempotency_keys")).rows,
      ]);
    });
    assert.match(stored, new RegExp(id));
    assert.match(stored, /"client_secret":null/);
    for (const secret of [client_secret, ticket]) {
      assert.ok(!stored.includes(secret));
      assert.ok(!JSON.stringify(f.lines).includes(secret));
      assert.ok(!JSON.stringify(await f.events(org)).includes(secret));
    }
    const entry = (await f.trail(org)).find((e) => e.action === "service_identity.created")!;
    assert.equal(entry.target, id);
    assert.deepEqual(entry.details, {
      kind: "automation",
      credential: "client_secret",
      allowed_actions: ["organization.read", "project.read"],
    });
    const [event] = await f.events(org, "service_identity.created");
    assert.equal(event!.subject.id, id);
    assert.deepEqual(event!.data, {
      organization_id: org.id,
      service_identity_id: id,
      kind: "automation",
      created_by: owner.wire,
    });
  });
  await t.test("with a key of its own there is no secret to lose", async () => {
    const mine = pair(),
      foreign = pair();
    const made = await owner.ask("POST", org.services, { body: body({ public_key: mine.jwk }) });
    assert.equal(made.status, 201, JSON.stringify(made.json));
    assert.equal(made.json.client_secret, null);
    assert.equal(made.json.credential, "private_key");
    const { key, secret } = idp.programs.get(made.json.client_id)!;
    assert.equal(secret, undefined);
    assert.equal(thumbprint(key!.export({ format: "jwk" })), thumbprint(mine.jwk));
    const program = as((await token(made.json.client_id, mine.privateKey))!);
    assert.equal((await program("GET", org.url)).status, 200);
    assert.equal(await token(made.json.client_id, foreign.privateKey), undefined);
    // It belongs to one tenant, whoever else its organization's people belong to.
    const elsewhere = await organization(owner);
    const { data } = (await program("GET", "/api/v1/tenants")).json;
    assert.deepEqual(
      data.map((x: { id: string }) => internal("tnt", x.id)),
      [org.tenant],
    );
    const at = (tenant: string) => "/api/v1/tenants/" + external("tnt", tenant);
    assert.equal((await program("GET", at(org.tenant))).status, 200);
    assert.deepEqual(said(await program("GET", at(elsewhere.tenant))), [404, "resource.not_found"]);
    // A private key does not belong here, and a point must lie on the curve.
    const full = mine.privateKey.export({ format: "jwk" });
    const off = { ...mine.jwk, y: foreign.jwk.y };
    const before = idp.count.registered;
    for (const [public_key, pointer] of [
      [full, "/public_key/d"],
      [off, "/public_key"],
      [{ ...mine.jwk, crv: "P-384" }, "/public_key/crv"],
    ] as const) {
      const a = await owner.ask("POST", org.services, { body: body({ public_key }) });
      assert.deepEqual(said(a), [422, "request.validation_failed"]);
      assert.equal(a.json.errors[0].pointer, pointer);
      assert.ok(!JSON.stringify(a.json).includes(full.d!));
    }
    assert.equal(idp.count.registered, before);
  });
  await t.test("a new credential ends the former one at once", async () => {
    const made = (await owner.ask("POST", org.services, { body: body() })).json;
    const former = as((await token(made.client_id, made.client_secret))!);
    assert.equal((await former("GET", org.url)).status, 200);
    const at = org.services + "/" + made.id + "/rotate";
    const next = await owner.ask("POST", at, { body: {} });
    assert.equal(next.status, 200, JSON.stringify(next.json));
    assert.notEqual(next.json.client_id, made.client_id);
    assert.notEqual(next.json.client_secret, made.client_secret);
    assert.equal(next.json.revision, 2);
    assert.deepEqual(said(await former("GET", org.url)), [401, "auth.unauthenticated"]);
    assert.equal(await token(made.client_id, made.client_secret), undefined);
    assert.ok(!idp.programs.has(made.client_id));
    const program = as((await token(next.json.client_id, next.json.client_secret))!);
    assert.equal((await program("GET", org.url)).status, 200);
    // From a secret to a key.
    const mine = pair();
    const last = await owner.ask("POST", at, { body: { public_key: mine.jwk } });
    assert.deepEqual([last.json.credential, last.json.client_secret], ["private_key", null]);
    assert.ok(await token(last.json.client_id, mine.privateKey));
    const entries = (await f.trail(org)).filter(
      (e) => e.action === "service_identity.credential_issued" && e.target === made.id,
    );
    assert.deepEqual(
      entries.map((e) => e.details),
      [
        { credential: "client_secret", enabled: false },
        { credential: "private_key", enabled: false },
      ],
    );
  });
  await t.test("disabling ends it at once, and only a new credential brings it back", async () => {
    const made = (await owner.ask("POST", org.services, { body: body() })).json;
    const program = as((await token(made.client_id, made.client_secret))!);
    assert.equal((await program("GET", org.url)).status, 200);
    // A security administrator can stop a program and cannot give it a new credential.
    const guard = await joined(org, "security_admin");
    const at = org.services + "/" + made.id;
    const off = await guard.ask("POST", at + "/disable");
    assert.equal(off.status, 200, JSON.stringify(off.json));
    assert.deepEqual([off.json.status, off.json.revision], ["disabled", 2]);
    assert.deepEqual(said(await program("GET", org.url)), [401, "auth.unauthenticated"]);
    assert.equal(await token(made.client_id, made.client_secret), undefined);
    assert.ok(!idp.programs.has(made.client_id));
    const twice = await guard.ask("POST", at + "/disable");
    assert.deepEqual([twice.status, twice.json.revision], [200, 2]);
    const ended = (await f.events(org, "service_identity.disabled")).filter(
      (e) => e.subject.id === made.id,
    );
    assert.deepEqual(
      ended.map((e) => e.data),
      [{ organization_id: org.id, service_identity_id: made.id, disabled_by: guard.wire }],
    );
    assert.deepEqual(said(await guard.ask("POST", at + "/rotate", { body: {} })), [
      403,
      "auth.forbidden",
    ]);
    const back = await owner.ask("POST", at + "/rotate", { body: {} });
    assert.deepEqual([back.json.status, back.json.revision], ["active", 3]);
    const again = as((await token(back.json.client_id, back.json.client_secret))!);
    assert.equal((await again("GET", org.url)).status, 200);
    const trail = (await f.trail(org)).filter((e) => e.target === made.id);
    assert.deepEqual(
      trail.map((e) => [e.action, e.outcome, e.details.changed ?? e.details.enabled]),
      [
        ["service_identity.created", "allowed", undefined],
        ["service_identity.disabled", "allowed", true],
        ["service_identity.disabled", "allowed", false],
        ["service_identity.credential_issued", "allowed", true],
      ],
    );
  });
  await t.test("a change of name or actions, seen by the next request", async () => {
    const made = (await owner.ask("POST", org.services, { body: body() })).json;
    const program = as((await token(made.client_id, made.client_secret))!);
    assert.equal((await program("GET", org.url + "/teams")).status, 403);
    const at = org.services + "/" + made.id;
    const change = { allowed_actions: ["team.read"], name: "Reporter " + randomUUID() };
    const a = await owner.ask("PATCH", at, { body: change, revision: 1 });
    assert.equal(a.status, 200, JSON.stringify(a.json));
    assert.deepEqual(
      [a.json.name, a.json.allowed_actions, a.json.revision, a.json.client_id],
      [change.name, ["team.read"], 2, made.client_id],
    );
    assert.equal((await program("GET", org.url + "/teams")).status, 200);
    assert.equal((await program("GET", org.url)).status, 403);
    assert.deepEqual(said(await owner.ask("PATCH", at, { body: change, revision: 1 })), [
      412,
      "precondition.failed",
    ]);
    const entry = (await f.trail(org)).filter((e) => e.target === made.id).at(-1)!;
    assert.deepEqual(entry.details, {
      changed: ["allowed_actions", "name"],
      allowed_actions: ["team.read"],
    });
    // Nothing that only people decide, nothing unknown, nothing empty and nothing twice.
    for (const allowed_actions of [
      ["service_identity.manage"],
      ["evidence.read_raw"],
      ["*"],
      [],
      ["team.read", "team.read"],
    ]) {
      const refused = await owner.ask("PATCH", at, { body: { allowed_actions }, revision: 2 });
      assert.deepEqual(said(refused), [422, "request.validation_failed"]);
    }
    for (const kind of ["internal", "person"])
      assert.equal((await owner.ask("POST", org.services, { body: body({ kind }) })).status, 422);
  });
  await t.test("a list that can be searched and filtered", async () => {
    const mine = await organization(owner);
    const made = [];
    for (const name of ["Collector A", "Collector B", "Runner_100%"])
      made.push((await owner.ask("POST", mine.services, { body: body({ name }) })).json);
    await owner.ask("POST", mine.services + "/" + made[1].id + "/disable");
    const names = async (query: string) => {
      const a = await owner.ask("GET", mine.services + query);
      assert.equal(a.status, 200, JSON.stringify(a.json));
      return a.json.data.map((x: { name: string }) => x.name);
    };
    assert.deepEqual(await names(""), ["Collector A", "Collector B", "Runner_100%"]);
    assert.deepEqual(await names("?q=collector"), ["Collector A", "Collector B"]);
    assert.deepEqual(await names("?q=_100%25"), ["Runner_100%"]);
    assert.deepEqual(await names("?status=disabled"), ["Collector B"]);
    const first = await owner.ask("GET", mine.services + "?limit=2");
    assert.equal(first.json.page.has_more, true);
    assert.deepEqual(await names("?limit=2&cursor=" + first.json.page.next_cursor), [
      "Runner_100%",
    ]);
  });
  await t.test("names are unique, plans and technical bounds are kept", async () => {
    const mine = await organization(owner);
    const name = "Release bot";
    assert.equal((await owner.ask("POST", mine.services, { body: body({ name }) })).status, 201);
    const before = idp.count.registered;
    const taken = await owner.ask("POST", mine.services, { body: body({ name: "release BOT" }) });
    assert.deepEqual(said(taken), [409, "resource.conflict"]);
    // The provider never heard of it.
    assert.equal(idp.count.registered, before);
    const them = { id: internal("usr", owner.wire)! } as never;
    const none = await f.seeded(them, { features: ["projects"] }),
      few = await f.seeded(them, { quotas: { service_identities: 1 } }),
      full = await f.seeded(them);
    const at = (o: { url: string }) => o.url + "/service-identities";
    assert.deepEqual(said(await owner.ask("POST", at(none), { body: body() })), [
      403,
      "entitlement.required",
    ]);
    const one = await owner.ask("POST", at(few), { body: body() });
    assert.equal(one.status, 201);
    assert.deepEqual(said(await owner.ask("POST", at(few), { body: body() })), [
      403,
      "entitlement.limit_reached",
    ]);
    // A disabled one makes room, and cannot come back into a full plan.
    await owner.ask("POST", at(few) + "/" + one.json.id + "/disable");
    assert.equal((await owner.ask("POST", at(few), { body: body() })).status, 201);
    assert.deepEqual(
      said(await owner.ask("POST", at(few) + "/" + one.json.id + "/rotate", { body: {} })),
      [403, "entitlement.limit_reached"],
    );
    await inside(full, (tx) =>
      tx.query(
        `INSERT INTO control.service_identities (id,tenant_id,organization_id,name,kind,status,
 idp_client_id,registration,allowed_actions,created_by,secret_issued_at)
 SELECT g,$1,$2,'n'||g,'automation','active','c'||g,'\\x00','{team.read}',$3,now()
 FROM unnest($4::uuid[]) g`,
        [
          full.tenant,
          full.uuid,
          internal("usr", owner.wire),
          Array.from({ length: limits.serviceIdentities }, uuid),
        ],
      ),
    );
    assert.deepEqual(said(await owner.ask("POST", at(full), { body: body() })), [
      429,
      "quota.exceeded",
    ]);
    // Moving an active one to a new credential takes no more room.
    const { data } = (await owner.ask("GET", at(full) + "?limit=1")).json;
    const moved = await owner.ask("POST", at(full) + "/" + data[0].id + "/rotate", { body: {} });
    assert.equal(moved.status, 200, JSON.stringify(moved.json));
  });
  await t.test(
    "without the provider nothing changes, and the request can be repeated",
    async () => {
      const mine = await organization(owner),
        key = randomUUID(),
        asked = body();
      const made = (await owner.ask("POST", mine.services, { body: body() })).json;
      const value = (await token(made.client_id, made.client_secret))!;
      assert.equal((await as(value)("GET", mine.url)).status, 200);
      idp.state.down = true;
      try {
        const a = await owner.ask("POST", mine.services, { body: asked, key });
        assert.deepEqual(said(a), [502, "dependency.unavailable"]);
        const at = mine.services + "/" + made.id;
        assert.equal((await owner.ask("POST", at + "/rotate", { body: {} })).status, 502);
        assert.equal((await as(value)("GET", mine.url)).status, 200);
        // Stopping a program must not depend on the provider.
        assert.equal((await owner.ask("POST", at + "/disable")).status, 200);
      } finally {
        idp.state.down = false;
      }
      assert.deepEqual(said(await as(value)("GET", mine.url)), [401, "auth.unauthenticated"]);
      const list = await owner.ask("GET", mine.services);
      assert.deepEqual(
        list.json.data.map((x: { id: string }) => x.id),
        [made.id],
      );
      const again = await owner.ask("POST", mine.services, { body: asked, key });
      assert.equal(again.status, 201);
      assert.equal(again.headers["idempotent-replayed"], undefined);
    },
  );
  await t.test("a client is taken back when the work around it fails", async () => {
    const mine = await organization(owner);
    const made = (await owner.ask("POST", mine.services, { body: body() })).json;
    const known = new Set(idp.programs.keys());
    // Someone else holds the audit trail of this organization for longer than a request may wait.
    const blocker = await f.db.connect();
    idp.state.registered = async () => {
      await blocker.query("BEGIN");
      await blocker.query("SELECT pg_advisory_xact_lock(hashtextextended($1,1))", [mine.tenant]);
    };
    try {
      const at = mine.services + "/" + made.id + "/rotate";
      const a = await owner.ask("POST", at, { body: {} });
      assert.deepEqual(said(a), [502, "dependency.unavailable"]);
    } finally {
      idp.state.registered = undefined;
      await blocker.query("ROLLBACK");
      blocker.release();
    }
    assert.deepEqual(new Set(idp.programs.keys()), known);
    const program = as((await token(made.client_id, made.client_secret))!);
    assert.equal((await program("GET", mine.url)).status, 200);
  });
  await t.test("two people issuing at the same time leave one working credential", async () => {
    const mine = await organization(owner);
    const made = (await owner.ask("POST", mine.services, { body: body() })).json;
    const admin = await joined(mine, "org_admin");
    const at = mine.services + "/" + made.id;
    const both = await Promise.all(
      [owner, admin].map((p) => p.ask("POST", at + "/rotate", { body: {} })),
    );
    assert.deepEqual(
      both.map((a) => a.status),
      [200, 200],
    );
    const { client_id, revision } = (await owner.ask("GET", at)).json;
    assert.equal(revision, 3);
    const works = await Promise.all(
      both.map(async (a) => !!(await token(a.json.client_id, a.json.client_secret))),
    );
    assert.deepEqual(works.filter(Boolean).length, 1);
    assert.deepEqual(
      [...idp.programs.values()].filter((p) => p.name === made.id).map((p) => p.id),
      [client_id],
    );
  });
  await t.test("a second factor from this morning is not enough", async () => {
    const mine = await organization(owner);
    const made = (await owner.ask("POST", mine.services, { body: body() })).json;
    idp.clock.pass(16 * 60);
    try {
      const at = mine.services + "/" + made.id;
      for (const [method, url, a] of [
        ["POST", mine.services, { body: body() }],
        ["PATCH", at, { body: { name: "Other" }, revision: 1 }],
        ["POST", at + "/rotate", { body: {} }],
      ] as const)
        assert.deepEqual(said(await owner.ask(method, url, a)), [401, "auth.step_up_required"]);
      // Stopping something never waits for a code.
      assert.equal((await owner.ask("POST", at + "/disable")).status, 200);
    } finally {
      idp.clock.pass(-16 * 60);
    }
  });
});
