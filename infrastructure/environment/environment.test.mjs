// The templates, the check and the creation of .env. The gateway has to be built first.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { after } from "node:test";
import { parseEnv } from "node:util";

const folder = mkdtempSync(join(tmpdir(), "agentforge-env-"));
after(() => rmSync(folder, { recursive: true }));
// The credential store reads its place when it is loaded.
process.env.AGENTFORGE_DEV_HOME = folder;
const { complete, disposable, read, root } = await import("./local.mjs");
const { secrets } = await import("../identity/store.mjs");
const { problems } = createRequire(import.meta.url)(
  root + "services/api-gateway/dist/config/config.js",
);
const cli = (args, env = {}) =>
  spawnSync(process.execPath, ["infrastructure/environment/cli.mjs", ...args], {
    cwd: root,
    encoding: "utf8",
    // Not this process's own settings: the suites run with TEST_AUTH.
    env: { PATH: process.env.PATH, HOME: process.env.HOME, AGENTFORGE_DEV_HOME: folder, ...env },
  });
const processes = ["api", "relay", "migrate"];
const template = (name) => root + `.env${name}.example`;

test("templates and guide are up to date, and every variable in the code is described", () => {
  const { status, stdout, stderr } = cli(["templates", "--check"]);
  assert.equal(status, 0, stdout + stderr);
});
test("a new .env is complete, private and fits Keycloak", () => {
  const file = join(folder, "new");
  assert.equal(complete(file, template("")).created, true);
  assert.equal(statSync(file).mode & 0o777, 0o600);
  const env = read(file);
  for (const process of processes) assert.deepEqual(problems(env, process), []);
  const keys = Object.keys(env).filter((name) => /^OIDC_\w+_KEY$/.test(name));
  assert.equal(keys.length, 3);
  for (const name of keys) assert.equal(env[name], secrets()[name]);
  const before = readFileSync(file, "utf8");
  assert.deepEqual(complete(file, template("")), { created: false, missing: [] });
  assert.equal(readFileSync(file, "utf8"), before);
});
test("an existing .env keeps every value and gets what is missing", () => {
  const file = join(folder, "old");
  const mine = "# mine\nPG_PORT=6000\nPG_APP_PASSWORD=" + "k".repeat(40);
  writeFileSync(file, mine);
  chmodSync(file, 0o644);
  const { created, missing } = complete(file, template(""));
  assert.equal(created, false);
  assert.ok(missing.includes("PG_OWNER_PASSWORD") && !missing.includes("PG_PORT"));
  assert.ok(readFileSync(file, "utf8").startsWith(mine + "\n"));
  assert.equal(statSync(file).mode & 0o777, 0o600);
  for (const process of processes) assert.deepEqual(problems(read(file), process), []);
});
test("a template that was copied by hand gets its empty values", () => {
  const file = join(folder, "copied");
  const copy = readFileSync(template(""), "utf8").replace("PG_PORT=55432", "PG_PORT=55435");
  writeFileSync(file, copy + "COMPOSE_PROJECT_NAME=second\n");
  const { created, missing } = complete(file, template(""));
  assert.deepEqual([created, missing.length], [false, copy.match(/^\w+=$/gm).length]);
  const env = read(file);
  assert.deepEqual([env.PG_PORT, env.COMPOSE_PROJECT_NAME], ["55435", "second"]);
  for (const process of processes) assert.deepEqual(problems(env, process), []);
  // Filled in where they were, not added at the end.
  assert.equal(readFileSync(file, "utf8").split("\n").length, copy.split("\n").length + 1);
});
test("the test stack has a name, ports and passwords of its own, and sends no email", () => {
  const [development, disposable] = ["", ".test"].map((name) => {
    const file = join(folder, "stack" + name);
    complete(file, template(name));
    return read(file);
  });
  for (const process of processes) assert.deepEqual(problems(disposable, process), []);
  assert.match(disposable.COMPOSE_PROJECT_NAME, /-test$/);
  assert.equal(disposable.MAIL_DELIVERY, "off");
  for (const name of Object.keys(disposable))
    if (/_PORT$|_PASSWORD$/.test(name)) assert.notEqual(disposable[name], development[name]);
});
test("a server template lists exactly what its processes miss, and gives nothing but the stage", () => {
  for (const stage of ["staging", "production"]) {
    const env = read(template("." + stage));
    const { true: empty, false: given } = Object.groupBy(Object.keys(env), (name) => !env[name]);
    assert.deepEqual(given.sort(), ["AF_STAGE", "NODE_ENV"]);
    assert.equal(env.AF_STAGE, stage);
    const missing = new Set(processes.flatMap((process) => problems(env, process)));
    assert.deepEqual([...missing].sort(), empty.sort());
  }
});
test("the check names what is wrong and never says a value", () => {
  const file = join(folder, "wrong");
  complete(file, template(""));
  const secret = read(file).SESSION_SECRET;
  const text = readFileSync(file, "utf8").replace(/^MAIL_SECRET=.*/m, "MAIL_SECRET=" + secret);
  writeFileSync(file, text + "WEB_ORIGIN=http://app.example.com\nMISSPELLED=never-shown\n");
  const { status, stdout, stderr } = cli(["check", "--file", file]);
  assert.equal(status, 1);
  assert.match(stdout, /Customer API +missing or invalid: WEB_ORIGIN, MAIL_SECRET\n/);
  assert.match(stdout, /Relay +ready\n/);
  assert.match(stdout, /Not a setting +MISSPELLED\n/);
  assert.doesNotMatch(stdout + stderr, /app\.example|never-shown/);
  assert.ok(!(stdout + stderr).includes(secret));
  const own = cli(["check", "--environment"], { NODE_ENV: "production" });
  assert.equal(own.status, 1);
  assert.match(
    own.stdout,
    /Migrations +missing or invalid: PG_OWNER_PASSWORD, NATS_OWNER_PASSWORD/,
  );
});
test("only a stack that is called a test stack may be deleted", () => {
  assert.ok(disposable(parseEnv(readFileSync(template(".test"), "utf8"))));
  for (const COMPOSE_PROJECT_NAME of [
    undefined,
    "",
    "-test",
    "agentforge-dev",
    "agentforge-test-2",
  ])
    assert.ok(!disposable({ COMPOSE_PROJECT_NAME }));
});
