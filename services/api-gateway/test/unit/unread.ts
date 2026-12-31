import assert from "node:assert/strict";
import { once } from "node:events";
import { connect, type AddressInfo } from "node:net";
import test, { type TestContext } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { createAdministration } from "../../src/admin/app.module";
import { createApp } from "../../src/app.module";
import {
  administration,
  configuration,
  identity,
  staff,
  type Config,
} from "../../src/config/config";
import { authenticator, fixture, sink } from "../fixtures";

// Real sockets, because the fault is one of the connection. Small limits, so that nothing takes long:
// a body may have 1 KiB, and at most 8 KiB are thrown away. Reading ends after half of `shutdown`.
type Changed = Partial<Pick<Config, "body" | "shutdown" | "rate">>;
const small = { body: 1024 };
const soon = 2500;
// Whoever waits forever is a mistake that the tests have to end.
const limit = { timeout: 20000 };
const apis = {
  customers: {
    path: "/api/v1/tenants",
    start: (changed: Changed, log: ReturnType<typeof sink>) =>
      createApp({ ...configuration(fixture), ...changed }, identity(fixture), {
        auth: authenticator(fixture),
        log,
      }),
  },
  staff: {
    path: "/admin/v1/sessions/current/revoke",
    start: (changed: Changed, log: ReturnType<typeof sink>) =>
      createAdministration({ ...administration(fixture), ...changed }, staff(fixture), { log }),
  },
};
type Api = (typeof apis)[keyof typeof apis];
async function up(t: TestContext, api: Api, changed: Changed = {}) {
  const lines: Record<string, unknown>[] = [];
  const app: NestFastifyApplication = await api.start(
    { ...small, ...changed },
    sink((line) => lines.push(JSON.parse(line) as Record<string, unknown>)),
  );
  let closed: Promise<void> | undefined;
  const close = () => (closed ??= app.close());
  t.after(close);
  await app.listen(0, "127.0.0.1");
  const { port } = app.getHttpServer().address() as AddressInfo;
  const answers = () => lines.filter((l) => l.event === "http.response");
  return {
    close,
    answers,
    // A line is written once the answer has left.
    async answered(n: number) {
      for (let i = 0; i < 300 && answers().length < n; i++) await delay(10);
      assert.equal(answers().length, n);
      return answers();
    },
    dial: (headers: string[]) => dial(port, api.path, headers),
  };
}
async function dial(port: number, path: string, headers: string[]) {
  const socket = connect(port, "127.0.0.1");
  const c = {
    socket,
    text: "",
    error: undefined as string | undefined,
    gone: once(socket, "close"),
    send: (piece: string) => void socket.write(piece),
  };
  // Whoever waits for it still sees an error. A client that is sending when its connection ends has one, and
  // not every test waits for the end.
  c.gone.catch(() => {});
  socket.on("data", (piece) => (c.text += String(piece)));
  socket.on("error", (e: NodeJS.ErrnoException) => (c.error = e.code));
  await once(socket, "connect");
  c.send(["POST " + path + " HTTP/1.1", "Host: 127.0.0.1", ...headers, "", ""].join("\r\n"));
  return c;
}
const json = "Content-Type: application/json";
const announced = (bytes: number) => "Content-Length: " + bytes;
const chunk = (bytes: number) => bytes.toString(16) + "\r\n" + "x".repeat(bytes) + "\r\n";
const answer = (status: number, code: string) =>
  new RegExp(`^HTTP/1\\.1 ${status} [^]*\\r\\n\\r\\n\\{[^]*"code":"${code.replace(".", "\\.")}"`);
const tooLarge = answer(413, "request.too_large");

for (const [name, api] of Object.entries(apis)) {
  void test(
    `${name}: a client that is still sending gets the answer afterwards`,
    limit,
    async (t) => {
      const s = await up(t, api);
      const kinds = [
        {
          headers: [json, announced(4000)],
          first: "x".repeat(500),
          rest: "x".repeat(3500),
        },
        // Nobody has announced how much it is. The refusal comes with the second piece.
        {
          headers: [json, "Transfer-Encoding: chunked"],
          first: chunk(700) + chunk(700),
          rest: chunk(2000) + "0\r\n\r\n",
        },
      ];
      for (const { headers, first, rest } of kinds) {
        const c = await s.dial(headers);
        c.send(first);
        await delay(150);
        assert.equal(c.text, "", "nothing is answered while the client is still sending");
        c.send(rest);
        await c.gone;
        assert.match(c.text, tooLarge);
        assert.match(c.text, /\r\nconnection: close\r\n/i);
        assert.equal(c.error, undefined);
      }
      // Refused once each, and none of them reached an operation.
      const lines = await s.answered(kinds.length);
      assert.deepEqual(
        lines.map((l) => [l.status, l.operation]),
        [
          [413, undefined],
          [413, undefined],
        ],
      );
    },
  );
  void test(`${name}: nobody is waited for beyond the bytes`, limit, async (t) => {
    const s = await up(t, api);
    const from = performance.now();
    // More is announced than is ever thrown away, so nothing is read at all.
    const announcing = await s.dial([json, announced(8193)]);
    await announcing.gone;
    assert.match(announcing.text, tooLarge);
    // And somebody who announces nothing and never ends.
    const endless = await s.dial([json, "Transfer-Encoding: chunked"]);
    let sent = 0;
    while (!endless.socket.destroyed && sent < 1e6) {
      endless.send(chunk(1000));
      sent += 1000;
      await delay(5);
    }
    await endless.gone;
    assert.ok(sent > 8192, "it did wait for a while");
    assert.ok(performance.now() - from < soon, "and it did not wait for the time to pass");
    assert.deepEqual(
      (await s.answered(2)).map((l) => l.status),
      [413, 413],
    );
  });
  void test(
    `${name}: nobody is waited for beyond the time, however often something comes`,
    limit,
    async (t) => {
      const s = await up(t, api, { shutdown: 1000 });
      const from = performance.now();
      const c = await s.dial([json, announced(4000)]);
      const slowly = setInterval(() => c.send("x"), 50);
      t.after(() => clearInterval(slowly));
      while (!c.text && performance.now() - from < 2 * soon) await delay(10);
      const took = performance.now() - from;
      clearInterval(slowly);
      assert.match(c.text, tooLarge);
      assert.ok(took > 450 && took < soon, `half of a second, not ${took} ms`);
      c.socket.destroy();
      assert.equal((await s.answered(1))[0]!.status, 413);
    },
  );
  void test(
    `${name}: only so many are waited for at the same time, and a stop waits for none`,
    limit,
    async (t) => {
      const s = await up(t, api);
      const slow = () => s.dial([json, announced(4000)]);
      const waiting = await Promise.all(Array.from({ length: 32 }, slow));
      await delay(150);
      assert.deepEqual(
        waiting.map((c) => c.text),
        waiting.map(() => ""),
      );
      const from = performance.now();
      const next = await slow();
      await next.gone;
      assert.match(next.text, tooLarge);
      assert.ok(performance.now() - from < soon);
      // Whoever leaves makes room, and leaves nothing behind.
      for (const c of waiting) c.socket.destroy();
      await s.answered(33);
      const later = await slow();
      await delay(150);
      assert.equal(later.text, "");
      const stopping = performance.now();
      await s.close();
      await later.gone;
      assert.match(later.text, tooLarge);
      assert.ok(performance.now() - stopping < soon, "the stop did not wait for the client");
      const statuses = s.answers().map((l) => l.status);
      assert.deepEqual(new Set(statuses), new Set([413]));
      assert.equal(statuses.length, 34, "one line for each request, also for those that left");
    },
  );
  // Two answers that nobody has to read a body for. They leave the connection open, unless the client
  // asked for its end.
  for (const [what, changed, type, expected] of [
    ["to slow down", { rate: 0 }, json, answer(429, "rate_limit.exceeded")],
    ["for JSON", {}, "Content-Type: text/csv", answer(415, "request.unsupported_media_type")],
  ] as const)
    void test(`${name}: who is asked ${what} learns it as well`, limit, async (t) => {
      const s = await up(t, api, changed);
      const leaving = await s.dial([type, announced(900), "Connection: close"]);
      leaving.send("x".repeat(100));
      await delay(150);
      assert.equal(leaving.text, "");
      leaving.send("x".repeat(800));
      await leaving.gone;
      assert.match(leaving.text, expected);
      assert.equal(leaving.error, undefined);
      const staying = await s.dial([type, announced(900)]);
      staying.send("x".repeat(100));
      await delay(150);
      assert.match(staying.text, expected, "a connection that stays is in no danger");
      staying.send("x".repeat(800));
      await delay(50);
      assert.equal(staying.error, undefined);
      assert.equal(staying.socket.destroyed, false);
      staying.socket.destroy();
    });
}
