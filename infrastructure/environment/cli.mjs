// The local environment in one place: set it up, check it, run it, test it, stop it. Only the
// disposable test stack is ever deleted. See docs/setup/local-development.md.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, relative, resolve } from "node:path";
import { variables } from "../../services/api-gateway/src/config/variables.ts";
import { providerState } from "../identity/provision.mjs";
import { place, secrets } from "../identity/store.mjs";
import { complete, disposable, paired, personal, read, root, Stop } from "./local.mjs";
import { groups } from "./register.mjs";
import { tables, templates } from "./render.mjs";
import { findings } from "./scan.mjs";
import { together } from "./together.mjs";
import { KeptVault } from "./vault.mjs";

const gateway = root + "services/api-gateway";
const guide = "docs/setup/environment-variables.md";
const described = new Set([
  ...Object.keys(variables),
  ...groups.flatMap((g) => Object.keys(g.variables)),
]);
const say = (text) => console.log("\n" + text);
const line = (name, text) => console.log("  " + name.padEnd(18) + text);
function run(what, command, args, options = {}) {
  const { status, error } = spawnSync(command, args, { cwd: root, stdio: "inherit", ...options });
  if (error?.code === "ENOENT") throw new Stop(`${command} is not installed`);
  if (status !== 0) throw new Stop(`${what} failed`);
}
const identity = (...args) =>
  run("The identity stack", process.execPath, ["infrastructure/identity/cli.mjs", ...args]);
const build = () =>
  run("Building the gateway", "pnpm", ["-s", "--filter", "@agentforge/api-gateway", "build"]);
const compose = (file, ...args) =>
  run("Docker Compose", "docker", [
    ...["compose", "--env-file", file, "-f", "infrastructure/docker/compose.dev.yaml"],
    ...args,
  ]);
// A volume from before a role existed gets it now. The database also says from now on that it is a
// local one. The synthetic staff ask it for that, because through a tunnel any database could stand
// behind a port of this computer.
const roles = [
  ...["exec", "-T", "postgres", "psql", "-X", "-q", "-v", "ON_ERROR_STOP=1", "-U", "postgres"],
  ...["-d", "agentforge", "-f", "/docker-entrypoint-initdb.d/roles.sql"],
  ...["-c", "ALTER DATABASE agentforge SET agentforge.local='on'"],
];
// The values of a file, for a child process. What the shell sets wins, as with node --env-file.
const values = (file) => ({ ...read(root + file), ...process.env });
function prepare(env) {
  const options = { cwd: gateway, env };
  run("The migration", process.execPath, ["dist/db/migrate.js", "up"], options);
  run("Preparing the event stream", process.execPath, ["dist/messaging/setup.js"], options);
  const rules = ["dist/policy/owner.main.js", "rules"];
  run("Activating the rules of the platform", process.execPath, rules, options);
}

function tools() {
  const wanted = readFileSync(root + ".nvmrc", "utf8")
    .trim()
    .split(".")[0];
  if (process.versions.node.split(".")[0] !== wanted)
    throw new Stop(`Node.js ${wanted} is needed, and this is ${process.version}. Run: nvm use`);
  const { status, error } = spawnSync("docker", ["info"], { stdio: "ignore" });
  if (error) throw new Stop("Docker is not installed");
  if (status !== 0) throw new Stop("Docker is not running. Start it and run this again");
}
async function setup() {
  tools();
  run("Installing the packages", "pnpm", ["install", "--frozen-lockfile"]);
  const { created, missing } = complete(undefined, undefined, personal());
  if (created) say("Created .env with new passwords and keys");
  else say(missing.length ? "Added to .env: " + missing.join(", ") : ".env is complete");
  build();
  await start();
  prepare(values(".env"));
  check([]);
  say("Ready. Next: pnpm backend:dev");
}

// The gateway's own rules, compiled. Built again when they changed since.
function rules() {
  const built = gateway + "/dist/config/config.js";
  const sources = ["config", "variables"].map((name) => `${gateway}/src/config/${name}.ts`);
  if (!existsSync(built) || sources.some((s) => statSync(s).mtimeMs > statSync(built).mtimeMs))
    build();
  return createRequire(built)(built);
}
// Says what is missing or wrong by name, and never repeats a value.
function processes(env, title) {
  const { problems } = rules();
  let sound = true;
  say(title);
  for (const [service, name] of [
    ["api", "Customer API"],
    ["admin", "Administration"],
    ["relay", "Relay"],
    ["policy", "Decisions"],
    ["migrate", "Commands"],
  ]) {
    const found = problems(env, service);
    sound &&= !found.length;
    line(name, found.length ? "missing or invalid: " + found.join(", ") : "ready");
  }
  return sound;
}
function check([flag, path]) {
  if (flag === "--environment") {
    if (!processes(process.env, "Settings of this environment")) throw new Stop("Not ready");
    return;
  }
  const local = !(flag === "--file" && path);
  const file = local ? root + ".env" : resolve(process.env.INIT_CWD ?? ".", path);
  const env = read(file);
  if (!env)
    throw new Stop(`There is no ${relative(root, file)}.` + (local ? " Run: pnpm setup:dev" : ""));
  let sound = processes(env, `Settings in ${relative(root, file)}`);
  const unknown = Object.keys(env).filter((name) => !described.has(name));
  if (unknown.length) line("Not a setting", unknown.join(", "));
  if (local) sound = workstation(env, file) && sound;
  if (!sound)
    throw new Stop(
      "Not ready." + (local ? " What this computer can make itself: pnpm setup:dev" : ""),
    );
}
function workstation(env, file) {
  const open = (statSync(file).mode & 0o077) !== 0;
  const ignored = spawnSync("git", ["check-ignore", "-q", file], { cwd: root }).status === 0;
  line("The file", open ? "OTHERS CAN READ IT. Run: chmod 600 .env" : "only you can read it");
  if (!ignored) line("", "GIT DOES NOT IGNORE IT");
  // Both ends of the same keys: Keycloak was given the public half of what the store holds.
  const store = secrets();
  const other = Object.keys(env).filter((n) => paired.test(n) && env[n] !== store[n]);
  if (other.length) line("Keycloak", "has other keys than .env: " + other.join(", "));
  let sound = !open && ignored && !other.length;
  say("Optional parts");
  for (const [alias, name] of [
    ["google", "Google sign-in"],
    ["github", "GitHub sign-in"],
  ]) {
    const { state, missing } = providerState(alias, store);
    const offered = (env.AUTH_PROVIDERS ?? "").split(",").includes(alias);
    if (state === "configured")
      line(name, offered ? "on" : `ready. Add ${alias} to AUTH_PROVIDERS to offer it`);
    else line(name, "off. " + (missing ? `${missing} is empty` : "It needs credentials"));
    if (offered && state !== "configured") {
      line("", `AUTH_PROVIDERS OFFERS ${alias}, WHICH CANNOT WORK`);
      sound = false;
    }
  }
  line("Email", "stays in the local inbox. Real delivery needs a mail server");
  const without = Object.keys(variables).filter(
    (name) => variables[name].source === "decision" && !env[name],
  );
  line("Owner decisions", without.length ? "without " + without.join(", ") : "all there");
  if (without.length) line("", "The administration refuses what depends on one of them");
  return sound;
}

function write([flag]) {
  const files = templates();
  const text = readFileSync(root + guide, "utf8");
  const [head, tail] = ["<!-- generated: tables -->\n", "<!-- /generated -->"];
  const [from, to] = [text.indexOf(head) + head.length, text.indexOf(tail)];
  if (from < head.length || to < from) throw new Stop(guide + " lost its markers");
  files[guide] = text.slice(0, from) + "\n" + tables() + "\n" + text.slice(to);
  const stale = Object.keys(files).filter(
    (name) => !existsSync(root + name) || readFileSync(root + name, "utf8") !== files[name],
  );
  const found = findings(described);
  for (const text of found) console.error(text);
  if (flag === "--check") {
    if (stale.length) throw new Stop(`Out of date: ${stale.join(", ")}. Run: pnpm env:templates`);
  } else for (const name of stale) writeFileSync(root + name, files[name]);
  if (found.length)
    throw new Stop("Describe variables in variables.ts (gateway) or register.mjs (all others)");
  console.log(
    stale.length
      ? "Wrote " + stale.join(", ")
      : `${described.size} variables described; templates and guide are up to date`,
  );
}

const settings = () => {
  if (!existsSync(root + ".env")) throw new Stop("There is no .env. Run: pnpm setup:dev");
  return read(root + ".env");
};
async function start() {
  settings();
  compose(".env", "up", "-d", "--wait");
  compose(".env", ...roles);
  identity("start");
  // Only one that somebody has made.
  if (kept().exists) await vaults.start();
}

// The evidence vault that stays, one for each local database.
const kept = () =>
  new KeptVault({
    home: join(place, "vault", settings().COMPOSE_PROJECT_NAME || "agentforge-dev"),
    native: resolve(root, process.env.VAULT_PROGRAMS || "build/release/native"),
    keys: join(place, "evidence"),
    settings: root + ".env",
  });
// An organization as this database knows it, by its slug or by the owner of a personal workspace.
function organization({ slug = "", owner = "", ...rest }) {
  const { status, stdout, stderr } = spawnSync(
    "docker",
    [
      ...["compose", "--env-file", ".env", "-f", "infrastructure/docker/compose.dev.yaml"],
      ...["exec", "-T", "postgres", "psql", "-X", "-qAt", "-v", "ON_ERROR_STOP=1"],
      ...["-U", "postgres", "-d", "agentforge", "-v", "slug=" + slug, "-v", "owner=" + owner],
    ],
    {
      cwd: root,
      encoding: "utf8",
      input: `SELECT json_build_object('id',o.tenant_id,'name',o.name) FROM control.organizations o
 WHERE o.slug=:'slug' OR EXISTS (SELECT FROM control.personal_workspaces w
  JOIN control.users u ON u.id=w.owner_id
  WHERE w.organization_id=o.id AND w.ended_at IS NULL AND u.email=:'owner')
 ORDER BY o.created_at DESC LIMIT 1;\n`,
    },
  );
  if (status !== 0) throw new Stop("The database does not answer: " + stderr.trim().split("\n")[0]);
  if (!stdout.trim()) return;
  const { id, name } = JSON.parse(stdout),
    { external } = createRequire(gateway + "/package.json")("./dist/common/ids.js");
  return { tenant_id: external("tnt", id), name, ...rest };
}
const vaults = {
  async start() {
    const vault = kept();
    vault.built();
    if (!vault.exists) {
      build();
      // Keeps the keys that are there.
      const make = ["dist/vault/keys.main.js", "--directory", vault.keys];
      run("Making the keys", process.execPath, make, { cwd: gateway, stdio: "ignore" });
    }
    const { made, started } = await vault.start(async () => {
      const { sources } = await import("./seed.mjs"),
        found = sources.map(organization);
      if (found.includes(undefined))
        throw new Stop("The example data is not in the database yet. Run: pnpm db:seed");
      return found;
    });
    say(
      `The evidence vault ${made ? "was made and serves" : started ? "serves again" : "was serving already"}. ` +
        "It holds made-up records only",
    );
    if (made) say("Start pnpm backend:dev again, so that it reads its new settings");
  },
  async stop() {
    say(`The evidence vault ${(await kept().stop()) ? "has ended" : "was not running"}`);
  },
  status() {
    const vault = kept();
    say("Evidence vault");
    if (!vault.exists)
      return line("", "none. Every read of evidence is refused until there is one");
    const { vault_id, state, collectors } = vault.about(),
      number = vault.running();
    line("Name", vault_id + (state === "made" ? "" : ", not finished"));
    line("Folder", vault.home);
    line(
      "Process",
      number ? `${number}, ${vault.state()?.state ?? "does not answer yet"}` : "none",
    );
    line("The API", settings().EVIDENCE_VAULT_ID === vault_id ? "asks it" : "does not know it");
    for (const { organization, source_id, records } of collectors)
      line("Source", `${source_id} of ${organization}, ${records} made-up records`);
  },
  async add([slug, source, ...more]) {
    if (!slug || !source || more.length)
      throw new Stop("Usage: pnpm evidence:vault add ORGANIZATION SOURCE");
    build();
    const found = organization({ slug });
    if (!found) throw new Stop(`There is no organization ${slug}`);
    if (!(await kept().add(found.tenant_id, found.name, source)))
      return say(`${source} of ${found.name} is there already`);
    say(
      "A case that names it already is asked about again when pnpm backend:dev starts, or within a day",
    );
  },
  async remove([flag, ...more]) {
    if ((flag !== undefined && flag !== "--yes") || more.length)
      throw new Stop("Usage: pnpm evidence:vault remove [--yes]");
    const vault = kept(),
      names = vault.removable();
    if (!names.length) return say("There is no evidence vault");
    say(`${flag ? "Removing" : "This would remove"} from ${vault.home}`);
    for (const name of names) line("", name);
    if (!flag) return say("To do it: pnpm evidence:vault remove --yes");
    await vault.remove();
    say(`Removed. The two keys in ${vault.keys} stay`);
  },
};
async function vault([what = "status", ...args]) {
  if (!Object.hasOwn(vaults, what) || (args.length && !["add", "remove"].includes(what)))
    throw new Stop("Usage: pnpm evidence:vault " + Object.keys(vaults).join(" | "));
  await vaults[what](args);
}
async function dev() {
  build();
  const env = values(".env");
  say(
    `Customer API on http://localhost:${env.API_PORT ?? 3001}, administration API on ` +
      `http://127.0.0.1:${env.ADMIN_PORT ?? 3002}, and the relay. Ctrl+C stops all three`,
  );
  const programs = ["dist/main.js", "dist/admin/main.js", "dist/outbox/relay.main.js"];
  process.exitCode = await together(programs, { cwd: gateway, env });
}

// The two ceremonies of the administration. They ask questions, so they get the terminal, and their exit
// code counts. Making a key and signing with it need no settings, because both happen elsewhere.
function ceremony(name, args) {
  build();
  const script = ["dist/admin/ceremony.main.js", name, ...args];
  const { status } = spawnSync(process.execPath, script, {
    cwd: gateway,
    stdio: "inherit",
    env: values(".env"),
  });
  process.exitCode = status ?? 1;
}

// Every suite of the backend, on a database and a broker of their own that are gone afterwards.
// journeys, live, seed and postman also use the local identity stack. live stops Keycloak once and
// starts it again. It also takes every role of staff away, so it comes before seed and postman.
const testFile = ".env.test";
const suite = (...args) => [process.execPath, args, gateway];
const suites = {
  environment: [
    process.execPath,
    [
      "--test",
      "infrastructure/environment/environment.test.mjs",
      "infrastructure/environment/vault.test.mjs",
      "infrastructure/docker/nats-config.test.mjs",
      "postman/postman.test.mjs",
    ],
  ],
  unit: ["pnpm", ["-s", "--filter", "@agentforge/api-gateway", "test"]],
  integration: suite("--test", "--test-concurrency=2", "coverage/test/integration/*.test.js"),
  // One file at a time: what the platform's staff change counts for every customer at once.
  administration: suite("--test", "--test-concurrency=1", "coverage/test/administration/*.test.js"),
  // After administration: compares what that suite saw in the audit trail with the contract.
  audited: suite("scripts/audited.mjs"),
  isolation: suite("scripts/isolation.mjs"),
  crash: suite("coverage/test/integration/crash.js"),
  outages: suite("coverage/test/integration/failure.js"),
  identity: ["pnpm", ["-s", "identity:test"]],
  journeys: ["pnpm", ["-s", "identity:journeys"]],
  live: suite("--test", "--test-concurrency=1", "coverage/test/live/*.test.js"),
  seed: suite("--test", root + "infrastructure/environment/seed.test.mjs"),
  postman: suite(root + "postman/test.mjs"),
  // Last, because it deletes the database and brings it back from a backup.
  restore: suite("coverage/test/integration/restore.js"),
};
// Only when they are named, because they need the programs of the evidence vault. kept makes a vault for itself.
// The one for joint is started and ended by somebody else (see docs/setup/local-development.md).
const named = {
  kept: suite("--test", root + "infrastructure/environment/kept.test.mjs"),
  joint: suite("--test", "--test-concurrency=1", "coverage/test/joint/*.test.js"),
};
const everySuite = { ...suites, ...named };
function test(args) {
  const flags = args.filter((name) => name.startsWith("--"));
  const keep = flags.includes("--keep");
  const chosen = args.filter((name) => !name.startsWith("--"));
  const unknown = chosen.filter((name) => !Object.hasOwn(everySuite, name));
  if (unknown.length)
    throw new Stop(`No such suite: ${unknown}. There are ${Object.keys(everySuite).join(", ")}`);
  complete(root + testFile, root + testFile + ".example");
  // Here the file wins, so nothing in the shell can point the suites at another database.
  const env = { ...process.env, ...read(root + testFile) };
  if (!disposable(env)) throw new Stop(`COMPOSE_PROJECT_NAME in ${testFile} has to end with -test`);
  const stack = (...args) =>
    run(
      "The test stack",
      "docker",
      [
        ...["compose", "-f", "infrastructure/docker/compose.dev.yaml", "--progress", "quiet"],
        ...args,
      ],
      { env },
    );
  build();
  // A test that was moved or removed must not run any more.
  rmSync(gateway + "/coverage", { recursive: true, force: true });
  run("Compiling the tests", "pnpm", ["-s", "--filter", "@agentforge/api-gateway", "exec", "tsc"]);
  const remove = () => stack("down", "--volumes", "--remove-orphans");
  remove();
  const results = [];
  try {
    stack("up", "-d", "--wait", "--wait-timeout", "90");
    stack(...roles);
    prepare(env);
    const testing = { ...env, NODE_ENV: "test", TEST_AUTH: "1", AF_STAGE: "development" };
    // Each suite runs even if one before it failed, so one run shows everything that is broken.
    for (const name of chosen.length ? chosen : Object.keys(suites)) {
      const [command, given, cwd = root] = everySuite[name];
      const more = name === "postman" ? flags.filter((f) => f !== "--keep") : [];
      say("== " + name);
      const from = Date.now();
      const { status } = spawnSync(command, [...given, ...more], {
        cwd,
        stdio: "inherit",
        env: testing,
      });
      results.push([name, status === 0, Math.round((Date.now() - from) / 1000)]);
    }
  } finally {
    if (!keep) remove();
  }
  say("Results");
  for (const [name, passed, seconds] of results)
    line(name, `${passed ? "passed" : "FAILED"} in ${seconds} s`);
  if (results.some(([, passed]) => !passed)) throw new Stop("Not everything passed");
}

const commands = {
  setup,
  check,
  templates: write,
  start,
  async stop() {
    // First, because it may be in the middle of a record.
    if (kept().exists) await vaults.stop();
    compose(".env", "stop");
    identity("stop");
  },
  status() {
    compose(".env", "ps", "--all");
    identity("status");
    vaults.status();
  },
  vault,
  migrate() {
    build();
    prepare(values(".env"));
  },
  // `pnpm db:seed` for customers, `pnpm db:seed staff` for the platform's own staff.
  seed([who = "customers", ...more]) {
    const scripts = { customers: "seed.mjs", staff: "seed-staff.mjs" };
    if (more.length || !Object.hasOwn(scripts, who))
      throw new Stop("Usage: pnpm db:seed, or pnpm db:seed staff");
    build();
    const script = root + "infrastructure/environment/" + scripts[who];
    const options = { cwd: gateway, env: values(".env") };
    run("Adding the example data", process.execPath, [script], options);
  },
  dev,
  bootstrap: (args) => ceremony("bootstrap", args),
  recovery: (args) => ceremony("recovery", args),
  test,
};
const [name, ...args] = process.argv.slice(2);
try {
  if (!Object.hasOwn(commands, name ?? ""))
    throw new Stop("Commands: " + Object.keys(commands).join(", "));
  await commands[name](args);
} catch (e) {
  if (!(e instanceof Stop)) throw e;
  console.error("\n" + e.message);
  process.exitCode = 1;
}
