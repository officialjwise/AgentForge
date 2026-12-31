// Every operation, seen from another organization. The cases are generated from the list of
// operations, so an operation without a case fails the run instead of going unnoticed.
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import test from "node:test";
import type { Call } from "../../src/api/http";
import type { Operation } from "../../src/api/operation";
import { position } from "../../src/api/paging";
import { delegatedOperations, operations } from "../../src/app.module";
import { sha256 } from "../../src/common/crypto";
import { internal, type Prefix } from "../../src/common/ids";
import { scoped } from "../../src/db/transaction";
import { service } from "../fixtures";
import { issuer } from "../issuer";
import { cfg, parties, setup, type Answer, type Asker, type Person, type Setup } from "./setup";
import { syntheticStore } from "./synthetic-evidence";
import { bodyOf, isId, send, ticketFor, unknownId, world, type World } from "./world";
// What support reads with a ticket has a contract of its own, and the same process answers it.
const all: readonly Operation[] = [...operations, ...delegatedOperations];
const inside = all.filter((op) => op.path.includes("{org_id}"));
const outside = all.filter((op) => !op.path.includes("{org_id}"));
const counted = new Map<string, number>();
const count = (op: Operation) => counted.set(op.id, (counted.get(op.id) ?? 0) + 1);
const unknown = (op: Operation) =>
  Object.fromEntries(Object.entries(op.params ?? {}).map(([k, s]) => [k, unknownId(s)]));
const comparable = ({ status, json }: Answer) => ({ status, ...json, correlation_id: "" });
// Nothing of the other organization may appear in an answer, whatever its status.
function silent(op: Operation, a: Answer, w: World) {
  const text = JSON.stringify([a.json ?? null, a.headers.location ?? null]);
  const { setting_key: _, ...ids } = w.ids;
  for (const secret of [...Object.values(ids), w.slug, w.owner.wire, w.owner.email])
    assert.ok(!text.includes(secret), `${op.id} shows ${secret}`);
}
// The answer to a request that names something of another organization is the answer to a request
// that names nothing at all.
async function hidden(op: Operation, w: World, real: Answer, absent: Answer) {
  count(op);
  assert.equal(real.status, 404, op.id + " " + JSON.stringify(real.json));
  assert.deepEqual(comparable(real), comparable(absent), op.id);
}
// Every row that belongs to a tenant, as one digest per table.
async function rows(f: Setup, w: World) {
  const { rows: tables } = await f.admin.query<{ name: string }>(
    `SELECT n.nspname||'.'||c.relname AS name FROM pg_class c JOIN pg_attribute a ON a.attrelid=c.oid
 JOIN pg_namespace n ON n.oid=c.relnamespace
 WHERE n.nspname IN ('control','policy') AND c.relkind='r' AND a.attname='tenant_id' ORDER BY 1`,
  );
  const out: Record<string, unknown> = {};
  // Read past every policy and grant, so that a change shows wherever it is.
  for (const { name } of tables)
    [out[name]] = await f.beyond(
      "SELECT count(*)::int AS n,md5(string_agg(t::text,'|' ORDER BY t::text)) AS digest FROM " +
        name +
        " t WHERE tenant_id=$1",
      [w.tenant],
    );
  return out;
}

test("tenant isolation", async (t) => {
  // Service identities get their credentials from a provider.
  const idp = await issuer(parties);
  const f = await setup({ issuer: idp, named: true, store: syntheticStore() });
  t.after(() => f.close());
  const pair = async (state: Parameters<typeof world>[1] = {}) => ({
    theirs: await world(f, state),
    mine: await world(f, state),
  });
  const usual = await pair(),
    former = await pair({ converted: true }),
    helped = await pair({ agreed: true });
  // The two organizations between which an operation has something to find.
  const sides = (op: Operation) =>
    op.access === "ticket" ? helped : op.historical ? former : usual;
  const state = async () => {
    const out = [];
    for (const { theirs } of [usual, former, helped]) out.push(await rows(f, theirs));
    return out;
  };
  const before = await state();
  const robot = service({ client: "svc-" + usual.mine.uuid });
  f.known.set("robot", robot);

  await t.test("someone else's organization looks like none, for every operation", async () => {
    for (const op of inside) {
      const { theirs, mine } = sides(op),
        me = mine.owner.as;
      for (const [ids, body] of [
        [theirs.at(op), bodyOf(op)],
        // Also while naming people and things of one's own.
        [{ ...mine.at(op), org_id: theirs.id }, bodyOf(op)],
      ] as const)
        await hidden(
          op,
          theirs,
          await send(op, me, ids, body),
          await send(op, me, { ...unknown(op) }, body),
        );
    }
  });
  await t.test("their things cannot be reached through one's own organization", async () => {
    for (const op of inside)
      for (const [name, schema] of Object.entries(op.params ?? {})) {
        if (name === "org_id" || !isId(schema)) continue;
        const { theirs, mine } = sides(op),
          me = mine.owner.as;
        const body = bodyOf(op),
          ids = mine.at(op);
        const real = await send(op, me, { ...ids, [name]: theirs.at(op)[name]! }, body);
        const absent = await send(op, me, { ...ids, [name]: unknown(op)[name]! }, body);
        await hidden(op, theirs, real, absent);
      }
  });
  await t.test("lists and records of one's own organization show nothing of theirs", async () => {
    for (const op of inside.filter((o) => o.method === "GET")) {
      const { theirs, mine } = sides(op);
      const a = await send(op, mine.owner.as, mine.at(op));
      assert.equal(a.status, 200, op.id + " " + JSON.stringify(a.json));
      silent(op, a, theirs);
      count(op);
    }
  });
  await t.test("a service of one organization is nobody in another", async () => {
    const ask = (method: string, url: string, a?: object) => f.ask("robot", method, url, a);
    for (const op of inside) {
      const { theirs } = sides(op);
      const real = await send(op, ask, theirs.at(op));
      count(op);
      if (op.access === "user") assert.deepEqual([real.status, real.code], [403, "auth.forbidden"]);
      else await hidden(op, theirs, real, await send(op, ask, unknown(op)));
    }
  });
  await t.test("no operation answers without a credential unless it is public", async () => {
    const nobody = (method: string, url: string, a?: object) => f.ask(undefined, method, url, a);
    for (const op of all) {
      if (op.access === "public") continue;
      const a = await send(op, nobody, sides(op).theirs.at(op));
      assert.deepEqual([a.status, a.code], [401, "auth.unauthenticated"], op.id);
      count(op);
    }
  });
  await t.test("operations outside an organization", async () => {
    const stranger = await f.person();
    for (const op of outside) {
      const check = elsewhere[op.id];
      assert.ok(check, `${op.id} needs a case in elsewhere, in isolation.test.ts`);
      await check({ op, f, ...sides(op), stranger });
      count(op);
    }
    assert.deepEqual(Object.keys(elsewhere).sort(), outside.map((op) => op.id).sort());
  });
  await t.test("none of this changed a single row of theirs", async () => {
    assert.deepEqual(await state(), before);
  });
  await t.test("a suspended organization answers nobody, not even its owner", async () => {
    const closed = await world(f, { status: "suspended" });
    for (const op of inside) {
      const a = await send(op, closed.owner.as, closed.at(op));
      assert.deepEqual([a.status, a.code], [403, "tenant.suspended"], op.id);
      count(op);
    }
  });
  const without = all.filter((op) => !counted.get(op.id)).map((op) => op.id);
  assert.deepEqual(without, [], "operations without a case");
  // scripts/isolation.mjs compares this report with the published contracts.
  mkdirSync("coverage", { recursive: true });
  writeFileSync("coverage/isolation.json", JSON.stringify(Object.fromEntries(counted), null, 2));
  t.diagnostic(
    `${counted.size} operations, ${[...counted.values()].reduce((a, b) => a + b)} cases`,
  );
});

interface Case {
  readonly op: Operation;
  readonly f: Setup;
  readonly mine: World;
  readonly theirs: World;
  readonly stranger: Person;
}
// Operations that name no organization. Each one says how another tenant could show through it.
const nothing = async ({ op, f, theirs }: Case) => {
  const a = await f.ask(undefined, op.method, op.path);
  assert.equal(a.status, 200);
  silent(op, a, theirs);
};
const empty = async ({ op, theirs, stranger }: Case) => {
  const a = await stranger.as(op.method, op.path + "?limit=100");
  assert.deepEqual(a.json.data, []);
  silent(op, a, theirs);
};
const guessed = async ({ op, theirs, stranger }: Case) => {
  const ask = (invitation_id: string) =>
    stranger.as(op.method, op.path, { body: { invitation_id } });
  const real = await ask(theirs.ids.invitation_id!);
  const absent = await ask(sampleInvitation());
  assert.equal(real.status, 404);
  assert.deepEqual(comparable(real), comparable(absent));
};
// What a stranger reads about themselves is about themselves.
const own = async ({ op, theirs, stranger }: Case) => {
  const a = await stranger.as(op.method, op.path);
  assert.equal(a.status, 200);
  silent(op, a, theirs);
};
// The way to the sign-in page and back knows nobody yet, so it can only send the browser away.
const redirect = async ({ op, f, theirs }: Case) => {
  const a = await f.ask(undefined, op.method, op.path);
  assert.equal(a.status, 302);
  silent(op, a, theirs);
};
// A ticket opens one organization, whatever the request names. The other one has agreed to an access as
// well and has something behind every address.
const reads =
  (seen: (json: any) => string[], own: (w: World) => string[]) =>
  async ({ op, f, mine, theirs }: Case) => {
    const ticket = await ticketFor(f, mine),
      other = await ticketFor(f, theirs);
    const visit =
      (more = ""): Asker =>
      (method, url, a) =>
        f.ask(ticket, method, url + more, a);
    const a = await send(op, visit(), mine.ids);
    assert.equal(a.status, 200, op.id + " " + JSON.stringify(a.json));
    assert.deepEqual(seen(a.json), own(mine), op.id);
    silent(op, a, theirs);
    if (op.params) {
      const real = await send(op, visit(), theirs.ids);
      await hidden(op, theirs, real, await send(op, visit(), unknown(op)));
    }
    if (op.paged) {
      // A place in a list as this API gives it out. It belongs to the ticket that read the list.
      const from = (pass: string, id: string) => {
        const call = { op, ticket: sha256(pass), params: {}, query: { limit: 1 } };
        const key = internal(id.split("_")[0] as Prefix, id)!;
        return visit("?limit=1&cursor=" + position(cfg, call as unknown as Call).encode(key));
      };
      const next = await send(op, from(ticket, own(mine)[0]!), {});
      assert.deepEqual(next.json.data, [], op.id);
      const strange = await send(op, from(other, own(theirs)[0]!), {});
      assert.deepEqual(
        [strange.status, strange.json.errors],
        [422, [{ pointer: "/cursor", code: "invalid" }]],
        op.id,
      );
    }
    // There is no way to name an organization.
    const named = await send(op, visit("?organization_id=" + theirs.id), mine.ids);
    assert.deepEqual([named.status, named.code], [400, "request.malformed"], op.id);
    // The read stands in the trail of the organization it was about, and the other trail is empty.
    const [entry] = (await f.trail(mine)).filter((e) => e.details.operation === op.id);
    assert.equal(entry?.outcome, "allowed", op.id);
    assert.deepEqual(await f.trail(theirs), [], op.id);
  };
const idsOf = (list: readonly { id: string }[]) => list.map((x) => x.id);
const elsewhere: Readonly<Record<string, (c: Case) => Promise<void>>> = {
  getDelegatedAccess: reads(
    (a) => [a.organization.id, a.id],
    (w) => [w.id, w.ids.grant_id!],
  ),
  getDelegatedOrganization: reads(
    (a) => [a.id],
    (w) => [w.id],
  ),
  listDelegatedTeams: reads(
    (a) => idsOf(a.data),
    (w) => [w.ids.team_id!],
  ),
  listDelegatedProjects: reads(
    (a) => idsOf(a.data),
    (w) => [w.ids.project_id!],
  ),
  getDelegatedProject: reads(
    (a) => [a.id, ...idsOf(a.environments)],
    (w) => [w.ids.project_id!, w.ids.environment_id!],
  ),
  live: nothing,
  health: nothing,
  ready: nothing,
  startSignIn: redirect,
  finishSignIn: redirect,
  listSignInMethods: nothing,
  getSession: own,
  getMe: own,
  // The same for everybody.
  listNotices: own,
  signOut: own,
  listMySessions: empty,
  // A notice without the provider's signature ends nobody's session.
  async receiveLogout({ op, theirs, f }) {
    const a = await f.ask(undefined, op.method, op.path, {
      body: new URLSearchParams({ logout_token: "e30.e30.e30" }).toString(),
      headers: { "content-type": "application/x-www-form-urlencoded" },
    });
    assert.deepEqual([a.status, a.code], [400, "request.malformed"]);
    silent(op, a, theirs);
  },
  // Another tenant's organization is refused like one that does not exist.
  async updateMe({ op, theirs, stranger }) {
    const change = (last_organization_id: string) =>
      stranger.as(op.method, op.path, { body: { last_organization_id }, revision: 1 });
    const real = await change(theirs.id);
    const absent = await change(unknownId({ pattern: "^org_[0-7]" } as never));
    assert.equal(real.status, 422);
    assert.deepEqual(comparable(real), comparable(absent));
  },
  async endMySession({ op, theirs, stranger, f }) {
    const end = (session_id: string) => send(op, stranger.as, { session_id });
    const real = await end(theirs.ids.session_id!);
    assert.equal(real.status, 404);
    assert.deepEqual(comparable(real), comparable(await end(unknown(op).session_id!)));
    const { rowCount } = await scoped(f.db, cfg, { actor: theirs.owner.id }, (tx) =>
      tx.query("SELECT 1 FROM control.auth_sessions WHERE revoked_at IS NULL"),
    );
    assert.equal(rowCount, 1);
  },
  async endOtherSessions({ op, theirs, stranger, f }) {
    assert.equal((await stranger.as(op.method, op.path)).status, 204);
    const { rowCount } = await scoped(f.db, cfg, { actor: theirs.owner.id }, (tx) =>
      tx.query("SELECT 1 FROM control.auth_sessions WHERE revoked_at IS NULL"),
    );
    assert.equal(rowCount, 1);
  },
  ensurePersonalWorkspace: own,
  listTenants: empty,
  listMyOrganizations: empty,
  listMyInvitations: empty,
  acceptInvitation: guessed,
  declineInvitation: guessed,
  async getTenant({ op, theirs, stranger }) {
    const real = await send(op, stranger.as, theirs.ids);
    assert.equal(real.status, 404);
    assert.deepEqual(comparable(real), comparable(await send(op, stranger.as, unknown(op))));
  },
  // Taking an address that exists tells that it exists, as any address does, and nothing else.
  async createTenant({ op, theirs, stranger, f }) {
    const { rows } = await f.db.query("SELECT 1 FROM control.tenants");
    assert.deepEqual(rows, []);
    const body = { slug: "tnt-synthetic", display_name: "Synthetic" };
    const a = await stranger.as(op.method, op.path, { body });
    assert.deepEqual([a.status, a.code], [403, "auth.forbidden"]);
    silent(op, a, theirs);
  },
  async createOrganization({ op, theirs, stranger }) {
    const body = { name: "Synthetic", slug: theirs.slug };
    const a = await stranger.as(op.method, op.path, { body });
    assert.deepEqual([a.status, a.code], [409, "resource.conflict"]);
    silent(op, a, theirs);
  },
  // The link itself is what grants this view. A guess finds nothing.
  async lookupInvitation({ op, theirs, f }) {
    const a = await send(op, (method, url, x) => f.ask(undefined, method, url, x), {});
    assert.deepEqual([a.status, a.code], [404, "resource.not_found"]);
    silent(op, a, theirs);
  },
  async pendingInvitation({ op, theirs, stranger }) {
    const a = await stranger.as(op.method, op.path);
    assert.deepEqual([a.status, a.code], [404, "resource.not_found"]);
    silent(op, a, theirs);
  },
};
const sampleInvitation = () =>
  unknownId({ pattern: "^inv_[0-7]" } as Parameters<typeof unknownId>[0]);
