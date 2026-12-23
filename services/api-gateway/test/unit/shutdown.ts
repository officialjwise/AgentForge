import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { createApp } from "../../src/app.module";
import { logger } from "../../src/common/logging";
import { configuration, identity } from "../../src/config/config";
import { authenticator, fixture } from "../fixtures";

test("only explicit synthetic test mode permits the fixture; the standalone entry always refuses it", () => {
  for (const mode of [undefined, "test", "development", "production"]) {
    for (const flag of [undefined, "0", "1", "true"]) {
      const env = { ...fixture, NODE_ENV: mode, TEST_AUTH: flag };
      if (mode === "test" && flag === "1") assert.ok(authenticator(env));
      else assert.throws(() => authenticator(env), /Synthetic principal disabled/);
    }
  }
  for (const mode of ["test", "production"]) {
    const result = spawnSync(process.execPath, ["coverage/src/main.js"], {
      env: { ...fixture, NODE_ENV: mode },
      encoding: "utf8",
      // Starting a program takes its time on a busy computer.
      timeout: 20000,
    });
    assert.equal(result.status, 1);
    assert.match(
      result.stderr,
      /^Invalid configuration for TEST_AUTH\. See docs\/setup\/[\w-]+\.md$/m,
    );
  }
});

test(
  "closing the HTTP listener drains a held request within the shutdown budget",
  { timeout: 15000 },
  async (t) => {
    const cfg = configuration(fixture);
    const log = logger();
    log.level = "silent";
    let entered!: () => void, release!: () => void;
    const active = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const auth = {
      async authenticate() {
        entered();
        await held;
        return undefined;
      },
    };
    const app = await createApp(cfg, identity(fixture), { auth, log });
    await app.listen(0, "127.0.0.1");
    let closed: Promise<void> | undefined;
    try {
      const request = fetch((await app.getUrl()) + "/api/v1/tenants");
      await active;
      const start = performance.now();
      closed = app.close();
      await delay(50);
      assert.equal(app.getHttpServer().listening, false);
      release();
      const response = await request;
      // The whole answer arrives, although the listener stopped while the request was open.
      assert.equal(response.status, 401);
      const { code, correlation_id } = (await response.json()) as Record<string, unknown>;
      assert.equal(code, "auth.unauthenticated");
      assert.equal(correlation_id, response.headers.get("x-request-id"));
      await closed;
      const elapsed = performance.now() - start;
      assert.ok(elapsed < cfg.shutdown);
      t.diagnostic("HTTP drain with a held request: " + elapsed.toFixed(1) + " ms");
    } finally {
      release();
      await (closed ?? app.close());
    }
  },
);

test(
  "relay stops on SIGTERM even while waiting after a database error",
  { timeout: 30000 },
  async () => {
    const child = spawn(process.execPath, ["coverage/src/outbox/relay.main.js"], {
      env: {
        ...process.env,
        ...fixture,
        PG_RELAY_PASSWORD: fixture.PG_APP_PASSWORD,
        NATS_RELAY_PASSWORD: fixture.NATS_APP_PASSWORD,
        MAIL_DELIVERY: "smtp",
        RELAY_POLL_MS: "30000",
      },
      stdio: ["ignore", "pipe", "ignore"],
    });
    const exit = once(child, "exit");
    try {
      const signal = AbortSignal.timeout(20000);
      for (let said = ""; !said.includes("relay.db_failure");)
        said += String((await once(child.stdout, "data", { signal }))[0]);
      const start = performance.now();
      // Twice, as a terminal and a package manager do together.
      child.kill("SIGTERM");
      child.kill("SIGTERM");
      assert.deepEqual(await exit, [0, null]);
      assert.ok(performance.now() - start < configuration(fixture).shutdown);
    } finally {
      if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
    }
  },
);
