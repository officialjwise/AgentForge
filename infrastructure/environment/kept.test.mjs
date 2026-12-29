// The evidence vault that stays, with its real programs, the customer API and the part of the relay that
// tells it about cases (`pnpm backend:test kept`). Made-up records only. It has a folder of its own, which is
// gone afterwards; the vault of `pnpm evidence:vault` is not touched.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { generateKeyPairSync } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import { read, root } from "./local.mjs";
import { KeptVault } from "./vault.mjs";

const gateway = root + "services/api-gateway",
  load = createRequire(gateway + "/package.json"),
  { owner, quiet, setup, worker } = load("./coverage/test/integration/setup.js"),
  { database, move } = load("./coverage/test/integration/database.js"),
  { evidence } = load("./coverage/src/config/config.js"),
  { migrate } = load("./coverage/src/db/migrate.js"),
  { pool } = load("./coverage/src/db/transaction.js"),
  { external, internal } = load("./coverage/src/common/ids.js"),
  { raw } = load("./coverage/src/vault/keys.js"),
  { EvidenceVault } = load("./coverage/src/vault/client.js"),
  { Registrations } = load("./coverage/src/vault/registrations.js");
const said = (a) => [a.status, a.code],
  silent = [503, "evidence.store_unavailable"],
  forbidden = [403, "auth.forbidden"];
const ok = (a, status = 200) => {
  assert.equal(a.status, status, JSON.stringify(a.json));
  return a.json;
};
const [server, own, second, late] = [
  "example-build-server",
  "example-own-machine",
  "example-second-machine",
  "example-late-machine",
];

test("an evidence vault that stays", async (t) => {
  // The relay looks at the cases of everybody, so this has a database to itself.
  const { name, drop } = await database();
  move(name);
  const tables = pool(owner);
  await migrate(tables);
  await tables.end();
  const folder = mkdtempSync(join(tmpdir(), "af-kept-")),
    settings = join(folder, "settings"),
    keys = join(folder, "keys");
  writeFileSync(settings, "", { mode: 0o600 });
  const vault = new KeptVault({
    home: join(folder, "kept"),
    native: resolve(root, process.env.VAULT_PROGRAMS || "build/release/native"),
    keys,
    settings,
    say: () => {},
  });
  vault.built();
  const made = spawnSync(process.execPath, ["dist/vault/keys.main.js", "--directory", keys], {
    cwd: gateway,
    encoding: "utf8",
  });
  assert.equal(made.status, 0, made.stderr);
  // The API and the relay, set up from the settings that the tool has written. Called again, it is as if
  // both had been started again.
  const known = new Map();
  let running;
  async function both() {
    const env = { ...process.env, ...read(settings) },
      connection = evidence(env, "relay"),
      f = await setup({ evidence: evidence(env), known }),
      db = pool(worker);
    running = async () => {
      running = undefined;
      await db.end();
      await f.close();
    };
    // Without a vault the API has no connection that could look.
    if (connection) await f.app.get(EvidenceVault).look();
    const store = connection && new EvidenceVault(connection, quiet),
      relay = store && new Registrations(db, worker, store, connection.signer.service, quiet);
    return {
      f,
      metrics: relay?.metrics,
      async settle() {
        await store.look();
        let n = 0;
        while (await relay.step()) assert.ok(++n < 200, "It does not come to an end");
        return n;
      },
    };
  }
  t.after(async () => {
    await running?.();
    if (vault.exists) await vault.remove();
    rmSync(folder, { recursive: true });
    await drop();
  });
  // Every kind of read of a case. Metadata of a record, its raw part and what happened with it.
  const reads = (c, id = c.record) => [
    "/evidence",
    `/evidence/${id}`,
    `/evidence/${id}/raw`,
    "/custody",
    `/custody?evidence_id=${id}`,
  ];
  // The people are the same after a restart. Only who answers them is new.
  let now = await both();
  const get = (c, path) => now.f.ask(c.who.id, "GET", c.url + path);
  const refused = async (c, what = silent) => {
    for (const path of reads(c, c.record ?? "evd_" + "0".repeat(26))) {
      const a = await get(c, path);
      // Whoever may not see the raw part in the first place hears that and nothing about the vault.
      assert.deepEqual(said(a), c.personal && path.endsWith("/raw") ? forbidden : what, path);
      assert.ok(!("data" in a.json), "It does not look like an empty list");
    }
  };
  const history = async (c) => {
    const all = [];
    for (let cursor = ""; ;) {
      const { data, page } = ok(await get(c, `/custody?limit=100${cursor}`));
      all.push(...data);
      if (!page.has_more) return all;
      cursor = "&cursor=" + page.next_cursor;
    }
  };

  // Two cases, opened through the API as people do it.
  const scope = { purpose: "exercise", source_ids: [server] },
    founder = await now.f.person("Ama Mensah"),
    lead = await now.f.person("Efua Owusu"),
    alone = await now.f.person("Akua Asante"),
    org = await now.f.seeded(founder),
    admin = await now.f.join(org, await now.f.person("Yaw Darko"), "security_admin");
  await now.f.join(org, lead, "member");
  const open = async (who, url, more) => {
    const { id } = ok(
      await now.f.ask(who.id, "POST", url + "/cases", {
        body: { title: "An exercise", scope: { ...scope, ...more } },
      }),
      201,
    );
    return `${url}/cases/${id}`;
  };
  const appoint = async (url) =>
    ok(
      await now.f.ask(admin.id, "PUT", `${url}/members/${lead.wire}`, {
        body: { role: "case_lead" },
      }),
    );
  const managed = { who: lead, url: await open(admin, org.url) };
  await appoint(managed.url);
  const home = ok(await alone.as("PUT", "/api/v1/me/personal-workspace")),
    workspace = "/api/v1/orgs/" + home.id,
    personal = {
      who: alone,
      personal: true,
      url: await open(alone, workspace, { source_ids: [own, second] }),
    };
  const confirmed = async (c) => ok(await get(c, "")).scope_confirmed;

  await t.test("without a vault nothing is read, and nothing looks empty", async () => {
    assert.deepEqual(
      [vault.exists, evidence({ ...process.env, ...read(settings) })],
      [false, undefined],
    );
    for (const c of [managed, personal]) await refused(c);
  });
  await t.test("it is made once, for two organizations and two services", async () => {
    await running();
    assert.deepEqual(
      await vault.start(() => [
        { tenant_id: org.tenant_id, name: "Northwind Labs", sources: [server] },
        { tenant_id: home.tenant_id, name: "A workspace", sources: [own] },
      ]),
      { made: true, started: true },
    );
    now = await both();
    // Nobody has told it about the cases yet.
    for (const c of [managed, personal]) await refused(c);
    // A scope and then its sources, for each case.
    assert.equal(await now.settle(), 4);
    assert.deepEqual([now.metrics.failed, now.metrics.late, now.metrics.stopped], [0, 0, 0]);
  });
  await t.test("the managed organization reads a record in every way", async () => {
    assert.equal(await confirmed(managed), true);
    const { data } = ok(await get(managed, "/evidence?limit=100"));
    assert.equal(data.length, 60);
    managed.record = data[7].evidence_id;
    for (const path of reads(managed)) ok(await get(managed, path));
    // Its records say about themselves that they are made up.
    assert.ok(data.every((e) => e.source_type === "synthetic_fixture"));
  });
  await t.test("the workspace shows nothing while one source is not confirmed", async () => {
    assert.equal(await confirmed(personal), false);
    await refused(personal);
    assert.equal(await vault.add(home.tenant_id, "A workspace", second), true);
    // A relay that starts asks again at once.
    await running();
    now = await both();
    await now.settle();
    assert.equal(await confirmed(personal), true);
    const { data } = ok(await get(personal, "/evidence?limit=100"));
    assert.equal(data.length, 100);
    personal.record = data[3].evidence_id;
    for (const path of reads(personal))
      if (path.endsWith("/raw")) assert.deepEqual(said(await get(personal, path)), forbidden);
      else ok(await get(personal, path));
  });
  await t.test("the second question for each case stays within the limits", async () => {
    const urls = [];
    for (let i = 0; i < 20; i++) urls.push(await open(admin, org.url));
    const before = { ...now.metrics };
    assert.equal(await now.settle(), 40);
    const { confirmed, sourced, ...bad } = now.metrics;
    assert.deepEqual([confirmed - before.confirmed, sourced - before.sourced], [20, 20]);
    assert.deepEqual([bad.failed, bad.late, bad.stopped], [0, 0, 0]);
  });
  await t.test(
    "an organization that is added later shows its evidence without a repair",
    async () => {
      const later = await now.f.seeded(founder);
      await now.f.join(later, admin, "security_admin");
      await now.f.join(later, lead, "member");
      const c = { who: lead, url: await open(admin, later.url, { source_ids: [late] }) };
      await appoint(c.url);
      // The vault does not know it yet. Its case waits and is not stopped.
      const { failed, stopped } = now.metrics;
      assert.equal(await now.settle(), 1);
      assert.deepEqual([now.metrics.failed - failed, now.metrics.stopped - stopped], [1, 0]);
      await refused(c);
      assert.equal(await vault.add(later.tenant_id, "A later one", late), true);
      // A relay that starts asks again at once.
      await running();
      now = await both();
      await now.settle();
      assert.deepEqual([now.metrics.stopped, now.metrics.failed, now.metrics.late], [0, 0, 0]);
      assert.equal(await confirmed(c), true);
      const { data } = ok(await get(c, "/evidence?limit=100"));
      assert.equal(data.length, 60);
      c.record = data[5].evidence_id;
      for (const path of reads(c)) ok(await get(c, path));
    },
  );

  // What there is before the restart: the record in each way, and its whole history.
  const cases = [managed, personal],
    seen = async (c) => {
      const answers = [];
      for (const path of reads(c).slice(1, 3)) answers.push((await get(c, path)).json);
      delete answers[1].request_id;
      delete answers[1].correlation_id;
      return answers;
    };
  let before, registry, process_;
  await t.test("stopped, it shows nothing", async () => {
    before = [];
    for (const c of cases) before.push({ seen: await seen(c), history: await history(c) });
    registry = vault.ask("registry", "show");
    process_ = vault.running();
    assert.equal(await vault.stop(), true);
    for (const c of cases) await refused(c);
    // The API starts without it, and says the same.
    await running();
    now = await both();
    for (const c of cases) await refused(c);
    await running();
  });
  await t.test(
    "after both have started again the same record is there with its history",
    async () => {
      const about = readFileSync(join(vault.home, "kept.json"), "utf8"),
        written = readFileSync(settings, "utf8");
      const never = () => assert.fail("It is there already");
      assert.deepEqual(await vault.start(never), { made: false, started: true });
      assert.deepEqual(await vault.start(never), { made: false, started: false });
      assert.notEqual(vault.running(), process_);
      // Nothing was enrolled again, and nothing is missing.
      assert.deepEqual(vault.ask("registry", "show"), registry);
      assert.equal(readFileSync(join(vault.home, "kept.json"), "utf8"), about);
      assert.equal(readFileSync(settings, "utf8"), written);

      now = await both();
      for (const [i, c] of cases.entries()) {
        assert.equal(await confirmed(c), true);
        assert.deepEqual(await seen(c), before[i].seen);
        const old = before[i].history,
          all = await history(c);
        assert.ok(old.length > 3 && all.length > old.length);
        // Every entry of before, unchanged and in the same order. What came since stands beside them.
        const ids = new Set(old.map((e) => e.id));
        assert.equal(ids.size, old.length);
        assert.deepEqual(
          all.filter((e) => ids.has(e.id)),
          old,
        );
      }
      // Both sides still agree about every scope.
      await now.settle();
      assert.deepEqual([now.metrics.stopped, now.metrics.failed, now.metrics.late], [0, 0, 0]);
      assert.ok(now.metrics.compared >= 22);
      for (const c of cases) assert.equal(await confirmed(c), true);
    },
  );
  await t.test("changed since it was made, it is not started again", async () => {
    await running();
    assert.equal(await vault.stop(), true);
    const { privateKey } = generateKeyPairSync("ed25519");
    vault.ask("service", "enroll", "--service", external("svc"), [
      ...["--signing-key", raw(privateKey).toString("base64url"), "--test-keys"],
      ...["--reason", "Made-up service of a test"],
    ]);
    await assert.rejects(
      vault.start(() => assert.fail("It is there already")),
      /is not used: it knows 3 services$/,
    );
    assert.equal(vault.running(), undefined);
    now = await both();
    for (const c of cases) await refused(c);
  });
  await t.test("also then it can be removed, and every read is refused as before", async () => {
    await running();
    assert.equal(await vault.remove(), true);
    assert.ok(!existsSync(vault.home) && existsSync(join(keys, "api.pem")));
    assert.equal(read(settings).EVIDENCE_STORE, undefined);
    now = await both();
    for (const c of cases) await refused(c);
  });
});
