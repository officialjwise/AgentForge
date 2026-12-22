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
  // The application cannot change a plan. The owner of the database can, as 14C's billing will.
  async function expire(org: Place) {
    const tx = await f.admin.connect();
    try {
      await tx.query("BEGIN");
      await tx.query("ALTER TABLE control.tenant_entitlements NO FORCE ROW LEVEL SECURITY");
      const { rowCount } = await tx.query(
        "UPDATE control.tenant_entitlements SET valid_until=now() WHERE tenant_id=$1",
        [org.tenant],
      );
      assert.equal(rowCount, 1);
      await tx.query("ALTER TABLE control.tenant_entitlements FORCE ROW LEVEL SECURITY");
      await tx.query("COMMIT");
    } finally {
      tx.release();
    }
  }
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
