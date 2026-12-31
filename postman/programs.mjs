// The backend for a run of the collections: its programs as they run outside of tests, each in a
// process of its own and without a test switch. And the same applications inside this process, for
// what a program does not tell anybody.
import { spawn } from "node:child_process";
import { generateKeyPairSync, randomBytes } from "node:crypto";
import { createWriteStream } from "node:fs";
import { createRequire } from "node:module";
import { setTimeout as delay } from "node:timers/promises";
import { disposable } from "../infrastructure/environment/local.mjs";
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

// Asks about a step, as a program of the platform will before it carries one out, and gives the ID of
// the request that opens. The application for decisions runs inside this process. Its code, its rules
// and the signature are the real ones. Only what says that the records of the step can be written as
// evidence is a stand-in: outside of tests nothing says that yet, and no request opens.
export async function questioned(step, env = process.env) {
  // A guard against a mistake, before anything is loaded or connected. Neither API nor the process for
  // decisions starts with TEST_AUTH.
  if (env.NODE_ENV !== "test" || env.TEST_AUTH !== "1" || !disposable(env))
    throw Error("Only pnpm backend:test may do this, on the disposable stack of the tests");
  const { configuration, judging } = compiled("src/config/config");
  const { addProgram } = compiled("src/policy/owner.main");
  const { audience, digest, kind } = compiled("src/policy/programs");
  const { answerIn, canonical } = require("@agentforge/policy-engine");
  const { SignJWT } = require("jose");
  const log = compiled("src/common/logging").logger();
  log.level = "error";
  // The IDs of the runtime have prefixes that the API makes none of.
  const name = (prefix) => prefix + compiled("src/common/ids").external("evt").slice(3);

  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const db = compiled("src/db/transaction").pool(configuration(env, "owner"));
  const app = await compiled("src/policy/app.module").createPolicy(judging(env), {
    log,
    evidence: { writable: () => true },
  });
  try {
    const program = await addProgram(db, {
      name: "postman-" + randomBytes(4).toString("hex"),
      key: publicKey.export({ format: "jwk" }).x,
      actions: [step.action],
    });
    const question = {
      schema_version: "1.0",
      question_id: name("qst"),
      ask: "may_this_be",
      run_id: name("run"),
      attempt_id: name("att"),
      ...step,
    };
    const body = canonical(question, { depth: 40, bytes: 512 * 1024, values: 10_000 });
    const token = await new SignJWT({ body: digest(body) })
      .setProtectedHeader({ alg: "EdDSA", typ: kind })
      .setIssuer(program)
      .setAudience(audience)
      .setIssuedAt()
      .sign(privateKey);
    await app.listen(0, "127.0.0.1");
    const { status, text } = await send({
      method: "POST",
      url: (await app.getUrl()) + "/policy/v1/questions",
      headers: [
        ["Content-Type", "application/json"],
        ["Authorization", "Bearer " + token],
      ],
      body,
    });
    const answer = status === 200 ? answerIn(text) : undefined;
    if (answer?.outcome !== "needs_approval" || !answer.approval)
      throw Error(`No request opened: ${status} ${answer?.code ?? answer?.outcome ?? ""}`.trim());
    return answer.approval.approval_id;
  } finally {
    await app.close();
    await db.end();
  }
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
