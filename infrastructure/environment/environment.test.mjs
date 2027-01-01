// The templates, the check and the creation of .env. The gateway has to be built first.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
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
const { complete, disposable, paired, personal, read, root } = await import("./local.mjs");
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
const processes = ["api", "admin", "relay", "policy", "migrate"];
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
  const keys = Object.keys(env).filter((name) => paired.test(name));
  assert.equal(keys.length, 7);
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
test("a file from before a password was added says how to get it, and gets it", () => {
  // Compose refuses to start or stop anything without them, and its message is all that somebody sees.
  const compose = readFileSync(root + "infrastructure/docker/compose.dev.yaml", "utf8");
  for (const name of ["PG_ADMIN_PASSWORD", "PG_POLICY_PASSWORD"]) {
    assert.match(compose, new RegExp("\\$\\{" + name + ":\\?[^}]*pnpm setup:dev\\}"));
    const file = join(folder, "before-" + name);
    complete(file, template(""));
    writeFileSync(file, readFileSync(file, "utf8").replace(new RegExp(`^${name}=.*\n`, "m"), ""));
    assert.ok(!(name in read(file)));
    const { created, missing } = complete(file, template(""));
    assert.deepEqual([created, missing], [false, [name]]);
    assert.ok(read(file)[name].length >= 32);
  }
});
test("a secret that was added later is made, and nothing else in the file changes", () => {
  const file = join(folder, "before-a-secret"),
    line = /^APPROVAL_SECRET=.*\n/m;
  complete(file, template(""));
  writeFileSync(
    file,
    readFileSync(file, "utf8").replace(line, "") + "# A note of my own\nMINE=1\n",
  );
  const before = readFileSync(file, "utf8");
  assert.ok(!line.test(before));
  const { created, missing } = complete(file, template(""));
  assert.deepEqual([created, missing], [false, ["APPROVAL_SECRET"]]);
  const after = readFileSync(file, "utf8");
  assert.ok(read(file).APPROVAL_SECRET.length >= 32);
  assert.deepEqual(
    after
      .split("\n")
      .filter((l) => !l.startsWith("APPROVAL_SECRET="))
      .join("\n")
      .trim(),
    before.trim(),
  );
  for (const process of processes) assert.deepEqual(problems(read(file), process), []);
  // A second time changes nothing, also not the new value.
  assert.deepEqual(complete(file, template("")).missing, []);
  assert.equal(readFileSync(file, "utf8"), after);
});
test("the owner's values for development come from a private file, and each database has its anchors", () => {
  const [file, decisions] = [join(folder, "decided"), join(folder, "decisions.env")];
  const anchors = (project) => join(folder, "anchors", project + ".jsonl");
  // Without that file nothing is made up.
  complete(file, template(""), personal(file));
  assert.equal(read(file).AUDIT_ANCHOR_FILE, anchors("agentforge-dev"));
  assert.ok(!("COOLING_OFF_MINUTES" in read(file)));
  assert.equal(statSync(join(folder, "anchors")).mode & 0o777, 0o700);
  writeFileSync(decisions, "COOLING_OFF_MINUTES=11\nEMERGENCY_ACCESS_MINUTES=22\n");
  chmodSync(decisions, 0o644);
  try {
    // An empty line stays, for trying what happens without the value.
    writeFileSync(file, readFileSync(file, "utf8") + "EMERGENCY_ACCESS_MINUTES=\n");
    const { missing } = complete(file, template(""), personal(file));
    assert.deepEqual(missing, ["COOLING_OFF_MINUTES"]);
    assert.equal(read(file).EMERGENCY_ACCESS_MINUTES, "");
    assert.equal(statSync(decisions).mode & 0o777, 0o600);
    for (const process of processes) assert.deepEqual(problems(read(file), process), []);
    // What a checkout has already stays.
    writeFileSync(decisions, "COOLING_OFF_MINUTES=33\n");
    assert.deepEqual(complete(file, template(""), personal(file)).missing, []);
    assert.equal(read(file).COOLING_OFF_MINUTES, "11");
    const second = join(folder, "second");
    writeFileSync(second, "COMPOSE_PROJECT_NAME=agentforge-second\n");
    complete(second, template(""), personal(second));
    assert.equal(read(second).AUDIT_ANCHOR_FILE, anchors("agentforge-second"));
    assert.equal(read(second).COOLING_OFF_MINUTES, "33");
  } finally {
    rmSync(decisions);
  }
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
  assert.match(own.stdout, /Commands +missing or invalid: PG_OWNER_PASSWORD, NATS_OWNER_PASSWORD/);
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

test("programs that run together end together, and only a failure is an error", async () => {
  const program = (name, text) => {
    const file = join(folder, name + ".mjs");
    writeFileSync(file, text);
    return file;
  };
  // Nobody waits this long: a program that is not asked to end is noticed before.
  const forgotten = "const t = setTimeout(() => {}, 20000);";
  const waits = program("waits", `${forgotten} console.log("up");`),
    // Closes down on its own terms, like the backend's programs.
    closes = program(
      "closes",
      `${forgotten} console.log("up");
       for (const s of ["SIGINT", "SIGTERM"]) process.on(s, () => clearTimeout(t));`,
    ),
    fails = program("fails", "setTimeout(() => process.exit(3), 100);"),
    dies = program("dies", `${forgotten} process.kill(process.pid, "SIGTERM");`);
  const together = async (scripts, signal) => {
    const child = spawn(
      process.execPath,
      [
        "--input-type=module",
        "-e",
        `import { together } from ${JSON.stringify(root + "infrastructure/environment/together.mjs")};
         process.exitCode = await together(${JSON.stringify(scripts)});`,
      ],
      { stdio: ["ignore", "pipe", "inherit"], timeout: 10000, killSignal: "SIGKILL" },
    );
    let said = "";
    child.stdout.on("data", (text) => {
      said += text;
      if (signal && said === "up\n".repeat(scripts.length)) child.kill(signal);
    });
    return (await once(child, "exit"))[0];
  };
  assert.equal(await together([waits, closes, waits], "SIGINT"), 0);
  assert.equal(await together([closes, closes, closes], "SIGTERM"), 0);
  assert.equal(await together([waits, fails, closes]), 3);
  assert.equal(await together([waits, dies, closes]), 1);
});
