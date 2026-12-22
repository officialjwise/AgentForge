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
        const list = await (await visit(email)).all("/api/v1/me/organizations");
        assert.deepEqual(
          list.map((o) => [o.slug, `${o.role} of ${o.name}`]),
          [[slug, application_role]],
          email,
        );
      }
    }
  });
  await t.test("only the local Keycloak gets to see the passwords", async () => {
    const elsewhere = { ...process.env, OIDC_ISSUER: "http://localhost:58081/realms/other" };
    await assert.rejects(open(elsewhere), /for the local Keycloak/);
  });
});
