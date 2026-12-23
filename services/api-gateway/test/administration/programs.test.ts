// The three programs as they are really started: each with its own settings and its own database role,
// and no way to name a caller. What the overview says about them comes from their own signs.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createConnection, createServer, type AddressInfo } from "node:net";
import { networkInterfaces } from "node:os";
import { test } from "node:test";
import { waitFor } from "../integration/setup";
import { bureau, idle } from "./staff";
async function freePort() {
  const server = createServer().listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address() as AddressInfo;
  server.close();
  await once(server, "close");
  return port;
}
const status = (url: string) =>
  fetch(url).then(
    (r) => r.status,
    () => 0,
  );
const reachable = (host: string, port: number) =>
  new Promise<boolean>((resolve) => {
    const socket = createConnection({ host, port, timeout: 2000 });
    const answer = (open: boolean) => {
      socket.destroy();
      resolve(open);
    };
    socket.once("connect", () => answer(true));
    for (const failure of ["error", "timeout"]) socket.once(failure, () => answer(false));
  });

test("the programs say that they run, and what they offer is not open to the outside", async (t) => {
  const f = await bureau();
  t.after(() => f.close());
  // Work that has waited for long would count against the relay.
  await idle(f);
  const rene = await f.colleague(["release_manager"], "Rene Release");
  const states = async () => {
    const { services } = (await rene.as("GET", "/admin/v1/services")).json;
    return Object.fromEntries(
      services.flatMap((s: any) =>
        s.processes === null ? [] : [[s.key, [s.state, s.processes, !!s.seen_at]]],
      ),
    );
  };
  const { TEST_AUTH: _, ...rest } = process.env;
  const customers = await freePort(),
    staff = await freePort();
  const env = {
    ...rest,
    API_PORT: String(customers),
    ADMIN_PORT: String(staff),
    // The other tests leave messages in the queue that nobody should receive.
    MAIL_DELIVERY: "off",
  };
  const programs = ["dist/main.js", "dist/admin/main.js", "dist/outbox/relay.main.js"].map(
    (file) => {
      const child = spawn(process.execPath, [file], {
        env,
        stdio: ["ignore", "ignore", "inherit"],
      });
      return { file, child, end: once(child, "exit") };
    },
  );
  t.after(() => {
    for (const { child } of programs)
      if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
  });
  const [api, admin] = [customers, staff].map((port) => "http://127.0.0.1:" + port);
  await waitFor(async () => (await status(api + "/readyz")) === 200, 15000);
  await waitFor(async () => (await status(admin + "/readyz")) === 200, 15000);
  const running = {
    customer_api: ["working", 1, true],
    administration: ["working", 1, true],
    relay: ["working", 1, true],
  };
  await waitFor(async () => (await states()).relay[0] === "working", 15000);
  assert.deepEqual(await states(), running);
  // Neither of them knows an address of the other one.
  assert.equal(await status(api + "/admin/v1/me"), 404);
  assert.equal(await status(admin + "/api/v1/me"), 404);
  assert.equal(await status(admin + "/admin/v1/me"), 401);
  // Both listen on this machine only. A proxy decides what the outside reaches.
  const outside = Object.values(networkInterfaces()).flatMap((list) =>
    (list ?? []).filter((a) => !a.internal && a.family === "IPv4").map((a) => a.address),
  );
  for (const port of [customers, staff]) {
    assert.equal(await reachable("127.0.0.1", port), true);
    for (const host of outside) assert.equal(await reachable(host, port), false, host);
  }
  // Whoever ends in order is not missed for a minute and a half first.
  for (const { file, child, end } of programs) {
    child.kill("SIGTERM");
    assert.deepEqual(await end, [0, null], file);
  }
  assert.deepEqual(await states(), {
    customer_api: ["down", 0, true],
    // The one of this test still answers.
    administration: ["working", 1, true],
    relay: ["down", 0, true],
  });
});
