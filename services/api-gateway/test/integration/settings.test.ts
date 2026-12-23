// The settings of an organization: who may change which, how strict they can get, and that a change
// is in force with the next request.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { scoped } from "../../src/db/transaction";
import { settings } from "../../src/settings/registry";
import { now } from "../fixtures";
import { cfg, setup, type Asker, type Place } from "./setup";
const said = (a: { status: number; code: string }) => [a.status, a.code];
const keys = settings.map((d) => d.key as string);
const security = keys.filter((k) => k.startsWith("auth."));

test("settings", async (t) => {
  const f = await setup();
  t.after(() => f.close());
  async function place() {
    const owner = await f.person("Ama Mensah"),
      org = await f.seeded(owner);
    const url = org.url + "/settings";
    const read = async (as: Asker = owner.as) =>
      Object.fromEntries(
        ((await as("GET", url)).json.data as { key: string; [k: string]: any }[]).map((s) => [
          s.key,
          s,
        ]),
      );
    const change = (as: Asker, key: string, value: unknown, revision = 1, reason?: string) =>
      as("PUT", url + "/" + key, {
        body: { value, ...(reason === undefined ? {} : { reason }) },
        revision,
      });
    return { owner, org, url, read, change };
  }
  const colleague = async (org: Place, role: string) => f.join(org, await f.person(), role);

  await t.test("everyone reads them all, and learns which ones they can change", async () => {
    const { owner, org, url, read } = await place();
    const writable: Record<string, string[]> = {
      org_admin: ["invitation.expiry"],
      security_admin: security,
      billing_admin: [],
      auditor: [],
      member: [],
    };
    assert.deepEqual(Object.keys(await read()), keys);
    for (const s of Object.values(await read())) {
      assert.deepEqual(
        [s.revision, s.source, s.value, s.updated_at, s.updated_by, s.can_write, s.override],
        [1, "default", s.default_value, null, null, true, "restrict_only"],
      );
      // Bounds for numbers, a list for words, never both.
      assert.equal(s.min === null, s.type === "enum");
      assert.equal(s.allowed_values === null, s.type === "integer");
    }
    for (const [role, may] of Object.entries(writable)) {
      const mine = await read((await colleague(org, role)).as);
      assert.deepEqual(
        Object.values(mine)
          .filter((s) => s.can_write)
          .map((s) => s.key),
        may,
        role,
      );
    }
    const page = await owner.as("GET", url);
    assert.deepEqual(page.json.page, { next_cursor: null, has_more: false });
  });
  await t.test("a change is stored with its author and recorded without its reason", async () => {
    const { owner, org, read, change } = await place();
    const r = await change(owner.as, "auth.session.idle_timeout", 10, 1, "Shared desks");
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.equal(r.headers.etag, '"2"');
    const { value, default_value, source, revision, updated_by } = r.json;
    assert.deepEqual(
      { value, default_value, source, revision, updated_by },
      {
        value: 10,
        default_value: 30,
        source: "organization",
        revision: 2,
        updated_by: { user_id: owner.wire, name: "Ama Mensah" },
      },
    );
    assert.deepEqual((await read())["auth.session.idle_timeout"], r.json);
    const [entry, ...more] = await f.trail(org);
    assert.equal(more.length, 0);
    assert.deepEqual(
      [entry!.action, entry!.target_type, entry!.target, entry!.details],
      [
        "setting.changed",
        "setting",
        "auth.session.idle_timeout",
        { from: 30, to: 10, source: "organization" },
      ],
    );
  });
  await t.test("every group has its own permission", async () => {
    const { owner, org, change } = await place();
    const admin = await colleague(org, "org_admin"),
      guard = await colleague(org, "security_admin");
    const old = { mfaAt: now() - 3600, authTime: now() - 3600 };
    // A general setting needs the role and no recent second factor.
    const one = await change(admin.session(old), "invitation.expiry", 3);
    assert.equal(one.status, 200, JSON.stringify(one.json));
    assert.deepEqual(said(await change(guard.as, "invitation.expiry", 2, 2)), [
      403,
      "auth.forbidden",
    ]);
    // A security setting is the other way round.
    assert.deepEqual(said(await change(admin.as, "auth.step_up.max_age", 5)), [
      403,
      "auth.forbidden",
    ]);
    for (const who of [guard, owner]) {
      const late = await change(who.session(old), "auth.step_up.max_age", 5);
      assert.deepEqual(said(late), [401, "auth.step_up_required"]);
    }
    assert.equal((await change(guard.as, "auth.step_up.max_age", 5)).status, 200);
    const denied = (await f.trail(org)).filter((e) => e.outcome === "denied");
    assert.deepEqual(
      denied.map((e) => e.details.action),
      [
        "setting.write.general",
        "setting.write.security",
        "setting.write.security",
        "setting.write.security",
      ],
    );
  });
  await t.test("stricter is possible, looser than the platform is not", async () => {
    const { owner, org, read, change } = await place();
    for (const d of settings) {
      if (d.type === "integer") {
        assert.deepEqual(
          [...said(await change(owner.as, d.key, d.max + 1))],
          [403, "policy.denied"],
        );
        const { json } = await change(owner.as, d.key, d.max + 1);
        assert.equal(json.reason, "exceeds_restriction");
        for (const bad of [d.min - 1, -1, d.min + 0.5, "everyone", String(d.min)]) {
          const a = await change(owner.as, d.key, bad);
          assert.deepEqual(said(a), [422, "request.validation_failed"], d.key + " " + bad);
          assert.equal(a.json.errors[0].pointer, "/value");
        }
      } else
        for (const bad of ["nobody", "", 1, true, ["everyone"], { value: "everyone" }])
          assert.equal((await change(owner.as, d.key, bad)).status, 422, JSON.stringify(bad));
    }
    // None of these left a trace in the settings.
    assert.ok(Object.values(await read()).every((s) => s.revision === 1));
    assert.ok(!(await f.trail(org)).some((e) => e.action === "setting.changed"));
    // The bounds themselves are allowed.
    for (const d of settings)
      if (d.type === "integer")
        for (const [i, value] of [d.max, d.min].entries())
          assert.equal((await change(owner.as, d.key, value, i + 1)).status, 200, d.key);
  });
  await t.test("a change is in force with the next request", async () => {
    const { owner, org, change } = await place();
    const member = await colleague(org, "member");
    const single = member.session({ mfaAt: undefined });
    assert.equal((await single("GET", org.url)).status, 200);
    assert.equal((await change(owner.as, "auth.mfa.requirement", "everyone")).status, 200);
    assert.deepEqual(said(await single("GET", org.url)), [401, "auth.step_up_required"]);
    assert.equal((await member.as("GET", org.url)).status, 200);
    // A second factor from two minutes ago is recent enough, until the limit is one minute.
    const earlier = owner.session({ mfaAt: now() - 120 });
    assert.equal((await change(earlier, "auth.step_up.max_age", 1)).status, 200);
    const refused = await change(earlier, "auth.step_up.max_age", 15, 2);
    assert.deepEqual(said(refused), [401, "auth.step_up_required"]);
    assert.match(String(refused.headers["www-authenticate"]), /max_age="60"$/);
    // Invitations follow the new expiry.
    assert.equal((await change(owner.as, "invitation.expiry", 1)).status, 200);
    const invited = await owner.as("POST", org.url + "/invitations", {
      body: { email: randomUUID() + "@example.test", role: "member" },
    });
    assert.equal(invited.status, 201, JSON.stringify(invited.json));
    const left = Date.parse(invited.json.expires_at) - Date.now();
    assert.ok(left > 86000000 && left <= 86400000, String(left));
  });
  await t.test("only the version one has read can be changed", async () => {
    const { owner, url, read, change } = await place();
    const key = "auth.session.absolute_lifetime";
    const bare = await owner.as("PUT", url + "/" + key, { body: { value: 8 } });
    assert.deepEqual(said(bare), [428, "precondition.required"]);
    const both = await Promise.all([change(owner.as, key, 8), change(owner.as, key, 9)]);
    assert.deepEqual(both.map((a) => a.status).sort(), [200, 412]);
    assert.deepEqual(said(await change(owner.as, key, 7, 1)), [412, "precondition.failed"]);
    assert.deepEqual(said(await change(owner.as, key, 7, 3)), [412, "precondition.failed"]);
    assert.equal((await read())[key]!.revision, 2);
  });
  await t.test("null goes back to the platform's value, and the history keeps all", async () => {
    const { owner, org, url, read, change } = await place();
    const key = "invitation.expiry";
    for (const [i, [value, reason]] of [
      [5, "Shorter\nthan before"],
      [2, ""],
      [null, undefined],
    ].entries())
      assert.equal((await change(owner.as, key, value, i + 1, reason as string)).status, 200);
    const s = (await read())[key]!;
    assert.deepEqual([s.value, s.source, s.revision], [7, "default", 4]);
    const auditor = await colleague(org, "auditor");
    const first = await auditor.as("GET", `${url}/${key}/revisions?limit=2`);
    assert.equal(first.status, 200, JSON.stringify(first.json));
    const second = await auditor.as(
      "GET",
      `${url}/${key}/revisions?limit=2&cursor=${first.json.page.next_cursor}`,
    );
    assert.deepEqual([first.json.page.has_more, second.json.page.has_more], [true, false]);
    assert.deepEqual(
      [...first.json.data, ...second.json.data].map((c) => [c.revision, c.value, c.reason]),
      [
        [4, null, null],
        [3, 2, null],
        [2, 5, "Shorter\nthan before"],
      ],
    );
    assert.deepEqual(first.json.data[0].changed_by, { user_id: owner.wire, name: "Ama Mensah" });
    // A reason can be candid, so only those who may read the audit trail see it.
    const member = await colleague(org, "member");
    assert.equal((await member.as("GET", `${url}/${key}/revisions`)).status, 403);
  });
  await t.test("someone in two organizations sees the settings of each", async () => {
    const one = await place(),
      two = await place();
    await f.join(two.org, one.owner, "org_owner");
    const key = "auth.session.idle_timeout";
    assert.equal((await two.change(one.owner.as, key, 10)).status, 200);
    assert.equal((await one.read())[key]!.value, 30);
    assert.equal((await two.read(one.owner.as))[key]!.value, 10);
    assert.equal((await one.change(one.owner.as, key, 20)).status, 200);
    const { json } = await one.owner.as("GET", `${one.url}/${key}/revisions`);
    assert.deepEqual(
      json.data.map((c: { value: number }) => c.value),
      [20],
    );
  });
  await t.test("what is no setting is not found", async () => {
    const { owner, url, change } = await place();
    for (const key of ["auth.password.length", "invitation.expiry.days", "synthetic.unknown"]) {
      assert.deepEqual(said(await change(owner.as, key, 1)), [404, "resource.not_found"], key);
      assert.equal((await owner.as("GET", `${url}/${key}/revisions`)).status, 404, key);
    }
    for (const key of ["Auth.mfa", "auth", "auth..mfa", "auth.mfa.requirement%20"])
      assert.equal((await change(owner.as, key, 1)).status, 422, key);
  });
  await t.test("a stored value the platform no longer allows does not apply", async () => {
    const { owner, org, read, change } = await place();
    await scoped(f.db, cfg, { tenant: org.tenant }, (tx) =>
      tx.query(
        `INSERT INTO control.setting_revisions (tenant_id,organization_id,key,revision,value,changed_by)
 VALUES ($1,$2,'auth.session.idle_timeout',2,'600',$3)`,
        [org.tenant, org.uuid, owner.id],
      ),
    );
    const s = (await read())["auth.session.idle_timeout"]!;
    assert.deepEqual([s.value, s.source, s.revision], [30, "default", 2]);
    assert.equal((await change(owner.as, s.key, 20, 2)).status, 200);
  });
});
