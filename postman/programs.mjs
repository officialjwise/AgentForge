// The backend for a run of the collections: its programs as they run outside of tests, each in a
// process of its own and without a test switch. And the same applications inside this process, for
// what a program does not tell anybody.
import { spawn } from "node:child_process";
import { createWriteStream } from "node:fs";
import { createRequire } from "node:module";
import { setTimeout as delay } from "node:timers/promises";
import { root } from "./contract.mjs";
import { send } from "./run.mjs";

const gateway = root + "services/api-gateway/";
const require = createRequire(gateway + "package.json");
// What pnpm backend:test compiled, with the tests.
export const compiled = (file) => require(`./coverage/${file}.js`);
const { NODE_ENV: _, TEST_AUTH: __, ...plain } = process.env;

export function programs(results, more) {
  const running = [];
  return {
    begin(name, script) {
      const log = createWriteStream(results + name + ".log");
      const child = spawn(process.execPath, [script], {
        cwd: gateway,
        env: { ...plain, ...more },
        stdio: ["ignore", "pipe", "pipe"],
      });
      child.stdout.pipe(log, { end: false });
      child.stderr.pipe(log, { end: false });
      running.push({ child, ended: new Promise((resolve) => child.once("exit", resolve)) });
    },
    async ready(api) {
      for (let left = 100; left; left--) {
        const answer = await send({ method: "GET", url: api + "/readyz" }).catch(() => undefined);
        if (answer?.status === 200) return;
        if (running.some(({ child }) => child.exitCode !== null)) break;
        await delay(200);
      }
      throw Error(`The program at ${api} did not become ready. See ${results}`);
    },
    async stop() {
      for (const { child } of running) if (child.exitCode === null) child.kill("SIGTERM");
      await Promise.all(running.splice(0).map((r) => r.ended));
    },
  };
}

// An application inside this process, and the routes that it registered.
export async function application(name, { webOrigin, store } = {}) {
  const config = compiled("src/config/config");
  const log = compiled("src/common/logging").logger();
  log.level = "error";
  const { env } = process;
  const app =
    name === "customer"
      ? await compiled("src/app.module").createApp(
          config.configuration(env),
          { ...config.identity(env), ...(webOrigin && { webOrigin }) },
          { log, ...(store && { store }) },
        )
      : await compiled("src/admin/app.module").createAdministration(
          config.administration(env),
          config.staff(env),
          { log },
        );
  return { app, served: [...app.getHttpAdapter().getInstance().served] };
}

// Changes one row as the administrator of the disposable database.
export async function change(statement, ...values) {
  const { Client } = require("pg");
  const admin = new Client({
    ...compiled("src/config/config").configuration(process.env, "owner").db,
    user: "postgres",
    password: process.env.PG_BOOTSTRAP_PASSWORD,
  });
  await admin.connect();
  const { rowCount } = await admin.query(statement, values);
  await admin.end();
  if (rowCount !== 1) throw Error(`${rowCount} rows instead of one: ${statement}`);
}
