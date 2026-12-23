// The example data on an empty database (`pnpm backend:test seed`). It uses the local Keycloak.
import assert from "node:assert/strict";
import test from "node:test";
import { realms } from "../identity/provision.mjs";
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
