// Replaces Keycloak's process and then its container. Nobody may notice afterwards: the settings and
// the pages are the same, and whoever was signed in still is. Then a start that fails. Keycloak and
// the mail catcher are away for some seconds, and the inbox is empty afterwards, so this is not one
// of the journeys. Run it with `pnpm identity:verify-restart`.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { base, compose, mail } from "../cli.mjs";
import { start } from "../pages.mjs";
import { reachable, realms, snapshot } from "../provision.mjs";
import { account, customer, kc, remove, signIn, staff } from "./people.mjs";

after(remove);
// The sign-in page of a realm, with every file it loads. The first part of a file's address changes
// with each start.
async function look(client) {
  const { title, html, url } = await start(client);
  const files = [...html.matchAll(/(?:src|href)="([^"]*\/resources\/[^"]+)"/g)].map(
    ([, path]) => new URL(path, url),
  );
  assert.ok(files.some((f) => f.pathname.endsWith(".css")));
  for (const f of files) {
    const r = await fetch(f);
    // A body that nobody reads keeps its connection, and with it this process.
    await r.arrayBuffer();
    assert.equal(r.status, 200, f.pathname);
  }
  return [title, files.map((f) => f.pathname.replace(/^\/resources\/[^/]+/, "") + f.search)];
}
const state = async () => ({
  settings: Object.fromEntries(
    await Promise.all(
      realms().map(async ({ realm }) => [realm, (await snapshot(kc, realm)).parts]),
    ),
  ),
  pages: await Promise.all([customer, staff].map(look)),
});

test("Keycloak comes back as it was", async (t) => {
  const browser = await signIn(await account("restart"));
  assert.ok(browser.left?.searchParams.get("code"), "The sign-in did not work");
  const before = await state();
  for (const [what, ...command] of [
    ["the same container", "restart", "keycloak"],
    ["a new container", "up", "-d", "--no-deps", "--force-recreate", "keycloak"],
  ])
    await t.test(what, async () => {
      for (const args of [command, ["up", "-d", "--wait", "--no-recreate"]])
        assert.equal(compose(args, { stdio: "ignore" }).status, 0, args.join(" "));
      await reachable(base);
      assert.deepEqual(await state(), before);
      // Without a page: the answer is a code only for somebody who is signed in.
      await start(customer, { prompt: "none" }, browser);
      assert.equal(browser.left?.searchParams.get("error"), null);
      assert.ok(browser.left?.searchParams.get("code"));
    });
});

test("the start after one that failed puts everything right", async () => {
  const start = () =>
    spawnSync(process.execPath, [fileURLToPath(new URL("../cli.mjs", import.meta.url)), "start"], {
      stdio: "ignore",
    }).status;
  assert.equal(compose(["stop", "mailpit"], { stdio: "ignore" }).status, 0);
  // Another container holds the ports. An ordinary program on them would do less harm.
  const other = compose(["run", "-d", "--rm", "--no-deps", "--service-ports", "mailpit"], {
    stdio: "pipe",
    encoding: "utf8",
  });
  assert.equal(other.status, 0, other.stderr);
  try {
    assert.equal(start(), 1, "The ports were taken");
  } finally {
    spawnSync("docker", ["stop", other.stdout.trim()]);
  }
  assert.equal(start(), 0);
  assert.equal((await fetch(mail)).status, 200);
});
