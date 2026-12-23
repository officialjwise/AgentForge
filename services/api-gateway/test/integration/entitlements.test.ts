// What a plan includes and how much of it is used. The page shows the counts that new members,
// projects and programs are checked against, so the two can never disagree.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { uuid } from "../../src/common/ids";
import { scoped } from "../../src/db/transaction";
import { service } from "../fixtures";
import { cfg, setup, type Asker, type Place } from "./setup";
const said = (a: { status: number; code: string }) => [a.status, a.code];
const done = [200, undefined];
interface Item {
  key: string;
  used: number | null;
  limit: number | null;
  limit_kind: string;
  [k: string]: unknown;
}

test("entitlements", async (t) => {
  const f = await setup();
  t.after(() => f.close());
  const read = async (as: Asker, org: { url: string }) => {
    const r = await as("GET", org.url + "/entitlements");
    assert.equal(r.status, 200, JSON.stringify(r.json));
    const items = Object.fromEntries((r.json.items as Item[]).map((i) => [i.key, i]));
    return { ...r.json, items } as { plan_code: string | null; items: Record<string, Item> } & {
      [k: string]: unknown;
    };
  };
  const numbers = ({ used, limit, limit_kind }: Item) => [used, limit, limit_kind];
  const project = (as: Asker, org: { url: string }) =>
    as("POST", org.url + "/projects", { body: { name: "Atlas", slug: "p-" + randomUUID() } });

  // The application cannot change a plan. 14C's billing will.
  const expire = (org: Place) =>
    f.beyond("UPDATE control.tenant_entitlements SET valid_until=now() WHERE tenant_id=$1", [
      org.tenant,
    ]);
  await t.test("the development plan, counted from the first member on", async () => {
    const owner = await f.person(),
      org = await f.organization(owner);
    const e = await read(owner.as, org);
    assert.deepEqual([e.plan_code, e.source, e.valid_until], ["dev_unpriced", "manual_dev", null]);
    assert.ok(Math.abs(Date.parse(String(e.valid_from)) - Date.now()) < 60000);
    assert.deepEqual(numbers(e.items.seats!), [1, 25, "limited"]);
    // Nothing used is a measured zero, and a plan without a number has none, which is not zero.
    assert.deepEqual(numbers(e.items.projects!), [0, null, "not_configured"]);
    assert.deepEqual(
      { ...e.items.service_identities },
      {
        key: "service_identities",
        kind: "allowance",
        reading: "measured",
        used: 0,
        limit_kind: "not_configured",
        limit: null,
        unit: "service identities",
        period: null,
      },
    );
  });
  await t.test("the count is the one that is enforced", async () => {
    const owner = await f.person(),
      org = await f.seeded(owner, { seats: 3, quotas: { projects: 2 } });
    await f.join(org, await f.person(), "member");
    const invite = () =>
      owner.as("POST", org.url + "/invitations", {
        body: { email: randomUUID() + "@example.test", role: "member" },
      });
    const first = await invite();
    assert.equal(first.status, 201);
    // Two members and an open invitation: every seat is taken.
    assert.deepEqual(numbers((await read(owner.as, org)).items.seats!), [3, 3, "limited"]);
    assert.deepEqual(said(await invite()), [403, "entitlement.limit_reached"]);
    const url = org.url + "/invitations/" + first.json.id;
    const withdrawn = await owner.as("DELETE", url);
    assert.ok(withdrawn.status < 300, JSON.stringify(withdrawn.json));
    assert.equal((await read(owner.as, org)).items.seats!.used, 2);

    const one = await project(owner.as, org);
    assert.equal((await project(owner.as, org)).status, 201);
    assert.deepEqual(numbers((await read(owner.as, org)).items.projects!), [2, 2, "limited"]);
    assert.deepEqual(said(await project(owner.as, org)), [403, "entitlement.limit_reached"]);
    // An archived project no longer counts.
    const archived = await owner.as("POST", `${org.url}/projects/${one.json.id}/archive`, {
      revision: 1,
    });
    assert.equal(archived.status, 200, JSON.stringify(archived.json));
    assert.equal((await read(owner.as, org)).items.projects!.used, 1);
    // So one that comes back needs room like a new one.
    const move = async (id: string, to: "archive" | "restore") =>
      said(await owner.as("POST", `${org.url}/projects/${id}/${to}`));
    const other = (await project(owner.as, org)).json.id as string;
    assert.deepEqual(await move(one.json.id, "restore"), [403, "entitlement.limit_reached"]);
    assert.equal((await read(owner.as, org)).items.projects!.used, 2);
    // Restoring what is in use changes nothing and takes no room.
    assert.deepEqual(await move(other, "restore"), done);
    assert.deepEqual(await move(other, "archive"), done);
    assert.deepEqual(await move(one.json.id, "restore"), done);
    assert.deepEqual(await move(other, "restore"), [403, "entitlement.limit_reached"]);
    await expire(org);
    assert.deepEqual(await move(other, "restore"), [403, "entitlement.required"]);
  });
  await t.test("a case that opens again needs room as well", async () => {
    const owner = await f.person(),
      org = await f.seeded(owner, { features: ["cases"], quotas: { cases: 1 } }),
      guard = await f.join(org, await f.person(), "security_admin"),
      lead = await f.join(org, await f.person(), "member");
    const open = () =>
      guard.as("POST", org.url + "/cases", {
        body: { title: "Sign-ins", scope: { purpose: "exercise", source_ids: ["collector-1"] } },
      });
    const lay = async (id: string) => {
      const url = `${org.url}/cases/${id}`;
      const added = await guard.as("PUT", `${url}/members/${lead.wire}`, {
        body: { role: "case_lead" },
      });
      assert.equal(added.status, 200, JSON.stringify(added.json));
      return async (to: "close" | "reopen") =>
        said(await lead.as("POST", `${url}/${to}`, { body: { reason: "Exercise" } }));
    };
    const used = async () => (await read(owner.as, org)).items.cases!.used;
    const one = await lay((await open()).json.id);
    assert.deepEqual(said(await open()), [403, "entitlement.limit_reached"]);
    assert.deepEqual([await one("close"), await used()], [done, 0]);
    const two = await lay((await open()).json.id);
    assert.deepEqual([await one("reopen"), await used()], [[403, "entitlement.limit_reached"], 1]);
    // Two at once, with room for one: the second waits for the first and finds none left.
    assert.deepEqual(await two("close"), done);
    const both = await Promise.all([one("reopen"), two("reopen")]);
    assert.deepEqual(both.map(([status]) => status).sort(), [200, 403]);
    assert.equal(await used(), 1);
  });
  await t.test("not included, unlimited and no plan at all are three things", async () => {
    const owner = await f.person();
    const some = await f.seeded(owner, { features: ["projects"], quotas: { projects: 0 } });
    const e = await read(owner.as, some);
    assert.deepEqual(numbers(e.items.seats!), [1, null, "unlimited"]);
    // A limit of zero is a limit.
    assert.deepEqual(numbers(e.items.projects!), [0, 0, "limited"]);
    assert.deepEqual(numbers(e.items.service_identities!), [0, null, "not_included"]);
    const none = await f.seeded(owner);
    await expire(none);
    const ended = await read(owner.as, none);
    assert.deepEqual(
      [ended.plan_code, ended.source, ended.valid_from, ended.valid_until],
      [null, null, null, null],
    );
    for (const i of Object.values(ended.items)) {
      assert.deepEqual([i.limit, i.limit_kind], [null, "not_included"], i.key);
      assert.equal(i.reading, "measured");
    }
    assert.equal(ended.items.seats!.used, 1);
    assert.deepEqual(said(await project(owner.as, none)), [403, "entitlement.required"]);
  });
  await t.test("a program reads it only when it was allowed to", async () => {
    const owner = await f.person(),
      org = await f.seeded(owner);
    const program = async (allowed_actions: string[]) => {
      const id = uuid();
      await scoped(f.db, cfg, { tenant: org.tenant }, (tx) =>
        tx.query(
          `INSERT INTO control.service_identities (id,tenant_id,organization_id,name,kind,status,
 idp_client_id,registration,secret_issued_at,allowed_actions,created_by)
 VALUES ($1,$2,$3,$4,'automation','active',$4,$5,now(),$6,$7)`,
          [id, org.tenant, org.uuid, "svc " + id, Buffer.alloc(40), allowed_actions, owner.id],
        ),
      );
      f.known.set(id, service({ id }));
      return (method: string, url: string, a?: object) => f.ask(id, method, url, a);
    };
    const reader = await program(["entitlement.read"]);
    assert.equal((await read(reader, org)).items.service_identities!.used, 1);
    const other = await program(["project.read"]);
    const refused = await other("GET", org.url + "/entitlements");
    assert.deepEqual(said(refused), [403, "auth.forbidden"]);
    assert.equal((await read(owner.as, org)).items.service_identities!.used, 2);
  });
});
