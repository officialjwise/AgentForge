// The local Keycloak stops for a moment and comes back (`pnpm identity:start` first). Both APIs say
// what is missing, sign nobody out, let nobody new in, and go on by themselves.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { Console } from "../administration/console";
import { bureau, id as staff } from "../administration/staff";
import { Browser } from "../integration/browser";
import { cfg, id, setup } from "../integration/setup";
import { Clock } from "../issuer";
import { bridge } from "./bridge";
const tool = (name: string) =>
  import(pathToFileURL(resolve("../../infrastructure/identity", name)).href) as Promise<any>;

test("the identity provider goes away and comes back", async (t) => {
  const { Page, arrive, exchange, leave } = await tool("pages.mjs");
  const { base, compose } = await tool("cli.mjs");
  const { reachable } = await tool("provision.mjs");
  const people = await tool("test/people.mjs");
  const keycloak = (what: "stop" | "start") => {
    const { status, stderr } = compose([what, "keycloak"], { stdio: "pipe", encoding: "utf8" });
    assert.equal(status, 0, stderr);
  };
  const clock = new Clock();
  const f = await setup({ clock }),
    // As on a developer's computer, where an authenticator app is enough.
    s = await bureau({ real: true, clock, factor: "second_factor" });
  const bridges = [await bridge(cfg.port), await bridge(staff.port)];
  let away = false;
  t.after(async () => {
    if (away) keycloak("start");
    await reachable(base);
    for (const end of bridges) end();
    await people.remove();
    await Promise.all([f.close(), s.close()]);
  });

  const elsewhere = undefined as never;
  const customer = {
    b: new Browser(f, elsewhere),
    stranger: new Browser(f, elsewhere),
    api: "/api/v1",
    signIn: id.webOrigin + "/auth/sign-in",
    sessions: "control.web_sessions",
    of: people.customer,
    lines: f.lines,
  };
  const colleague = {
    b: new Console(s, elsewhere),
    stranger: new Console(s, elsewhere),
    api: "/admin/v1",
    signIn: staff.webOrigin + "/auth/sign-in",
    sessions: "platform.web_sessions",
    of: people.staff,
    lines: s.lines,
  };
  const both = [customer, colleague];
  type Side = (typeof both)[number];
  const session = ({ b, api }: Side) => b.ask("GET", api + "/auth/session");
  const login = async ({ api }: Side, b: Browser | Console) =>
    String((await b.ask("GET", api + "/auth/login")).headers.location);
  const ready = async () => {
    const all = await Promise.all([f, s].map((x) => x.ask(undefined, "GET", "/readyz")));
    return all.map((a) => [a.status, a.json]);
  };
  const well = [200, { status: "ok" }],
    without = [200, { status: "ok", degraded: ["identity"] }];

  await t.test("both are ready, and somebody is signed in at each", async () => {
    assert.deepEqual(await ready(), [well, well]);
    for (const who of both) {
      const account = await people.account("stays", { client: who.of, app: true });
      const page = await new Page().open(await login(who, who.b));
      await page.submit("kc-form-login", { username: account.email, password: account.password });
      await page.submit("kc-otp-login-form", { otp: people.code() });
      const a = await who.b.ask("GET", page.left.pathname + page.left.search);
      assert.equal(a.headers.location, who.signIn.replace("auth/sign-in", ""));
      const seen = await session(who);
      assert.equal(seen.status, 200);
      who.b.csrf = seen.json.csrf_token;
    }
  });
  // The next request has to renew the tokens, which only the provider can do.
  const renew = (x: Side) =>
    s.root.query(
      `UPDATE ${x.sessions} SET access_expires_at=now()-interval '1 second',refreshing_until=NULL
 WHERE ended_at IS NULL`,
    );
  await t.test("without the provider", async () => {
    away = true;
    keycloak("stop");
    // A health check notices it before a person does.
    clock.pass(31);
    assert.deepEqual(await ready(), [without, without]);
    for (const x of both) {
      // Whoever is here can go on with what they have. Nobody new gets in, and the page says why.
      assert.equal((await session(x)).status, 200, x.api);
      assert.equal(await login(x, x.stranger), x.signIn + "?error=unavailable");
      await renew(x);
      const a = await session(x);
      assert.deepEqual([a.status, a.code], [502, "dependency.unavailable"], x.api);
    }
  });
  await t.test("and with it again", async () => {
    keycloak("start");
    await reachable(base);
    away = false;
    // It is slow at first. A renewal that takes too long can cost somebody the session, and a sign-out
    // that takes too long sends the browser to the provider.
    for (const { of } of both) {
      const page = await people.signIn(
        await people.account("first", { client: of, app: true }),
        of,
      );
      await page.submit("kc-otp-login-form", { otp: people.code() });
      const { refresh_token } = await arrive(of, page);
      const renewed = await exchange(of, { grant_type: "refresh_token", refresh_token });
      await leave(of, renewed.refresh_token);
    }
    clock.pass(31);
    assert.deepEqual(await ready(), [well, well]);
    for (const x of both) {
      assert.ok((await login(x, x.stranger)).startsWith(base), x.api);
      await renew(x);
      assert.equal((await session(x)).status, 200, x.api);
      const key = randomUUID(),
        out = x.api + "/sessions/current/revoke";
      const a = await x.b.ask("POST", out, { key });
      const why = x.lines.filter((line) => line.includes("identity.provider_failed")).at(-1);
      assert.deepEqual([a.status, a.json], [200, { end_session_url: null }], x.api + " " + why);
    }
  });
});
