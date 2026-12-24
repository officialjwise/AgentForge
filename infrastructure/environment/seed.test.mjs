// The example data on an empty database (`pnpm backend:test seed`). It uses the local Keycloak.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { realms } from "../identity/provision.mjs";
import { root } from "./local.mjs";
import * as office from "./seed-staff.mjs";
import { examples, open, seed } from "./seed.mjs";

test("the example data", async (t) => {
  const world = await open(process.env);
  t.after(world.close);
  const [{ users }] = realms();
  await t.test("a second run finds everything and adds nothing", async () => {
    assert.ok((await seed(world)).length > 20);
    assert.deepEqual(await seed(world), []);
  });
  await t.test("every account has the role that the realm file announces", async () => {
    for (const { name, slug } of examples) {
      const people = users.filter((u) => u.group === name);
      const { visit } = world;
      for (const { email, application_role } of people) {
        const all = await (await visit(email)).all("/api/v1/me/organizations");
        const list = all.filter((o) => o.governance === "managed");
        assert.deepEqual(
          list.map((o) => [o.slug, `${o.role} of ${o.name}`]),
          [[slug, application_role]],
          email,
        );
      }
    }
  });
  await t.test("one of them has a personal workspace with a case of its own", async () => {
    const all = await Promise.all(
      users.map(async ({ email }) => {
        const visitor = await world.visit(email).catch(() => undefined);
        const list = (await visitor?.all("/api/v1/me/organizations")) ?? [];
        return list.filter((o) => o.governance === "personal").map((o) => [visitor, o]);
      }),
    );
    const [[owner, home], ...more] = all.flat();
    assert.deepEqual(more, []);
    const cases = await owner.all(`/api/v1/orgs/${home.id}/cases`);
    assert.deepEqual(
      cases.map((c) => c.role),
      ["case_personal"],
    );
  });
  await t.test("only the local Keycloak gets to see the passwords", async () => {
    const elsewhere = { ...process.env, OIDC_ISSUER: "http://localhost:58081/realms/other" };
    await assert.rejects(open(elsewhere), /for the local Keycloak/);
  });
});
test("the synthetic staff", async (t) => {
  const { appoint, colleagues } = office;
  const env = { ...process.env, STAFF_FACTOR: "second_factor" };
  const world = await office.open(env);
  t.after(world.close);
  const unapproved = ["platform_owner", "platform_owner", "super_administrator"];
  await t.test("a second run finds every role and adds nothing", async () => {
    assert.deepEqual((await appoint(world, env)).sort(), colleagues.map((c) => c.email).sort());
    assert.deepEqual(await appoint(world, env), []);
  });
  await t.test("everybody has the role that the realm file announces, and no other", async () => {
    for (const { email, role } of colleagues) {
      const { json } = await (await world.visit(email)).ask("GET", "/admin/v1/me");
      assert.deepEqual(
        json.roles.map((r) => [r.role, r.origin]),
        [[role, unapproved.includes(role) ? "bootstrap" : "api"]],
        email,
      );
    }
  });
  await t.test("the audit trail names the roles that nobody approved", async () => {
    const auditor = await world.visit(colleagues.find((c) => c.role === "platform_auditor").email);
    const about = "/admin/v1/audit/";
    const { json } = await auditor.ask("GET", about + "entries?action=example_data.appoint");
    assert.deepEqual(json.data.map((e) => e.details.role).sort(), unapproved);
    for (const { actor_type, actor_id } of json.data)
      assert.deepEqual([actor_type, actor_id], ["system", "example-data"]);
    assert.equal((await auditor.ask("GET", about + "verification")).json.valid, true);
  });
  await t.test("only the local Keycloak gets to see the passwords", async () => {
    const elsewhere = { ...env, STAFF_OIDC_ISSUER: "http://localhost:58081/realms/other" };
    await assert.rejects(office.open(elsewhere), /for the local Keycloak/);
  });
  await t.test("an app is not enough where a passkey is needed", async () => {
    const strict = { ...env, STAFF_FACTOR: "phishing_resistant" };
    await assert.rejects(office.open(strict), /STAFF_FACTOR=second_factor/);
  });
  await t.test("nothing is written where real staff work", async () => {
    const deployed = { ...env, NODE_ENV: "production", AF_STAGE: "staging", TEST_AUTH: "" };
    await assert.rejects(office.open(deployed), /for development and tests only/);
    // Another database behind the same port, for example through a tunnel.
    const { Client } = createRequire(root + "services/api-gateway/package.json")("pg");
    const { PG_PORT: port, PG_BOOTSTRAP_PASSWORD: password } = env;
    const db = new Client({ host: "127.0.0.1", port, user: "postgres", password });
    await db.connect();
    try {
      await db.query("ALTER DATABASE agentforge RESET agentforge.local");
      await assert.rejects(office.open(env), /does not say that it is a local one/);
    } finally {
      await db.query("ALTER DATABASE agentforge SET agentforge.local='on'");
      await db.end();
    }
    await (await office.open(env)).close();
  });
});
