// A stopping gateway lets open requests finish, but not for ever. This test holds one for longer
// than it is allowed to take: the process has to end anyway and must not leave half of the work.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer, type AddressInfo } from "node:net";
import test from "node:test";
import { internal } from "../../src/common/ids";
import { account, issuer } from "../issuer";
import { parties, setup, waitFor, type Ask } from "./setup";
const grace = 1000;
async function freePort() {
  const server = createServer().listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address() as AddressInfo;
  server.close();
  await once(server, "close");
  return String(port);
}
const answers = (url: string) =>
  fetch(url).then(
    (r) => r.ok,
    () => false,
  );

test("a request that outlives the grace period", { timeout: 60000 }, async (t) => {
  const idp = await issuer(parties);
  const f = await setup({ issuer: idp });
  t.after(() => f.close());
  const token = await idp.access(idp.session(account(), { second: true }), "forge-cli");
  const ask = (method: string, url: string, a?: Ask) => f.ask(token, method, url, a);
  const org = (
    await ask("POST", "/api/v1/orgs", { body: { name: "Seashell", slug: "org-" + randomUUID() } })
  ).json as { id: string; tenant_id: string };
  const tenant = internal("tnt", org.tenant_id)!,
    projects = "/api/v1/orgs/" + org.id + "/projects",
    before = await f.trail({ tenant });

  // The real process, with the provider of this test and without a way to name callers.
  const { TEST_AUTH: _, ...env } = process.env;
  const port = await freePort(),
    origin = "http://127.0.0.1:" + port;
  const gateway = spawn(process.execPath, ["dist/main.js"], {
    env: {
      ...env,
      API_PORT: port,
      OIDC_ISSUER: idp.url,
      SHUTDOWN_MS: String(grace),
      TIMEOUT_MS: "5000",
    },
    stdio: ["ignore", "ignore", "inherit"],
  });
  const end = once(gateway, "exit");
  t.after(() => void (gateway.exitCode ?? gateway.signalCode ?? gateway.kill("SIGKILL")));
  await waitFor(() => answers(origin + "/readyz"), 10000);

  // Whoever writes to the organization's audit trail waits for this lock. By then the request has
  // written everything else.
  const holder = await f.db.connect();
  const key = randomUUID(),
    body = { name: "Lighthouse", slug: "lighthouse" };
  let waiting: number | undefined;
  try {
    await holder.query("BEGIN");
    const { rows } = await holder.query<{ pid: number }>(
      "SELECT pg_backend_pid() pid,pg_advisory_xact_lock(hashtextextended($1,1))",
      [tenant],
    );
    const { pid } = rows[0]!;
    const lost = assert.rejects(
      fetch(origin + projects, {
        method: "POST",
        headers: {
          authorization: "Bearer " + token,
          "content-type": "application/json",
          "idempotency-key": key,
        },
        body: JSON.stringify(body),
      }),
    );
    // Only a transaction that has written something has a number.
    await waitFor(async () => {
      const { rows } = await f.db.query<{ pid: number }>(
        `SELECT pid FROM pg_stat_activity
 WHERE backend_xid IS NOT NULL AND $1=ANY(pg_blocking_pids(pid))`,
        [pid],
      );
      waiting = rows[0]?.pid;
      return waiting !== undefined;
    }, 10000);

    const start = performance.now();
    gateway.kill("SIGTERM");
    await waitFor(async () => !(await answers(origin + "/livez")), 5000);
    assert.equal(gateway.exitCode, null, "It refuses new requests while it waits for the old one");
    // Whoever started the process can see that it did not end well.
    assert.deepEqual(await end, [1, null]);
    const took = performance.now() - start;
    assert.ok(took >= grace && took < grace + 2000, took.toFixed(0) + " ms");
    // The caller got no answer, so they cannot know what happened.
    await lost;
  } finally {
    await holder.query("ROLLBACK");
    holder.release();
  }

  // The database notices when it tries to answer, and then it undoes the request.
  await waitFor(async () => {
    const { rows } = await f.db.query("SELECT 1 FROM pg_stat_activity WHERE pid=$1", [waiting]);
    return !rows.length;
  }, 10000);
  assert.deepEqual((await ask("GET", projects)).json.data, []);
  assert.deepEqual(await f.trail({ tenant }), before);
  const announced = () => f.events({ tenant }, "project.created");
  assert.deepEqual(await announced(), []);

  // The same request again does the work, once.
  const again = await ask("POST", projects, { key, body });
  assert.equal(again.status, 201);
  assert.equal(again.headers["idempotent-replayed"], undefined);
  const repeated = await ask("POST", projects, { key, body });
  assert.equal(repeated.headers["idempotent-replayed"], "true");
  assert.equal(repeated.json.id, again.json.id);
  assert.equal((await ask("GET", projects)).json.data.length, 1);
  assert.equal((await f.trail({ tenant })).length, before.length + 1);
  assert.equal((await announced()).length, 1);
});
