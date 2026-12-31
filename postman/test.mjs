// The collections against a running backend: a suite of pnpm backend:test, which gives it a database
// and a broker of its own. Both APIs and the relay are the real programs without a test switch. Two
// things are stand-ins: evidence comes from the synthetic store of the tests, in a pass of its own at
// the end, and for one workflow this program runs the application for decisions inside itself and asks
// it about a step, with a stand-in that says that the records of the step can be written as evidence
// (see programs.mjs).
//   pnpm backend:test postman [--customer] [--staff] [--write]
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { appoint } from "../infrastructure/environment/seed-staff.mjs";
import { seed } from "../infrastructure/environment/seed.mjs";
import { browsers, staff as office } from "../infrastructure/environment/visitor.mjs";
import * as temporary from "../infrastructure/identity/test/people.mjs";
import { compared, files, load, surfaces } from "./build.mjs";
import { root } from "./contract.mjs";
import { differences } from "./coverage.mjs";
import { environments } from "./environments.mjs";
import { application, compiled, programs } from "./programs.mjs";
import { report } from "./report.mjs";
import { run } from "./run.mjs";
import { accounts, running } from "./sign-in.mjs";
import * as customer from "./test-customer.mjs";
import * as staff from "./test-staff.mjs";

const flags = process.argv.slice(2);
const known = ["--write", ...surfaces.map((s) => "--" + s.key)];
const unknown = flags.filter((flag) => !known.includes(flag));
if (unknown.length) throw Error(`There is no ${unknown.join(", ")}. There is ${known.join(", ")}`);
const everything = !surfaces.some((s) => flags.includes("--" + s.key));

const results = root + "postman/results/";
mkdirSync(results, { recursive: true });
const made = files();
const chosen = surfaces
  .filter((s) => everything || flags.includes("--" + s.key))
  .map((surface) => {
    const { values } = environments[surface.key + "-test"];
    const template = Object.fromEntries(values.map((v) => [v.key, v.value]));
    return {
      surface,
      template,
      environment: { ...template },
      collection: JSON.parse(made[surface.file]),
      own: { customer, staff }[surface.key],
      passes: [],
      problems: [],
    };
  });
const address = (environment, key) =>
  environments[environment].values.find((v) => v.key === key).value;
const api = address("customer-test", "base_url");
const web = address("customer-test", "web_origin");
const administration = address("staff-test", "base_url");
const desk = address("staff-test", "console_origin");
const settings = {
  API_PORT: new URL(api).port,
  WEB_ORIGIN: web,
  ADMIN_PORT: new URL(administration).port,
  ADMIN_ORIGIN: desk,
  // To the local inbox.
  MAIL_DELIVERY: "smtp",
  PROVISIONER_CLIENT_ID: "svc-dev-provisioner",
  // The synthetic staff have an authenticator app and no passkey.
  STAFF_FACTOR: "second_factor",
  // Made up for this run. It is nobody's decision.
  EMERGENCY_ACCESS_MINUTES: "7",
};
const backend = programs(results, settings);

// Nothing that opens an account may reach the terminal or a report.
const secret =
  /^(token|refresh|session|csrf|ticket|run_(code|state|session|csrf|sign_in_cookie|client_secret|service_token|invitation_token|invitation_cookie|page|ticket)|access_token)/;
function hide(environment, text) {
  for (const [name, value] of Object.entries(environment))
    if (secret.test(name) && !/_id$/.test(name) && value?.length > 8)
      text = text.replaceAll(value, "[hidden]");
  return text;
}
const broken = (r) => r.tests.some((t) => !t.passed);
async function pass({ collection, environment, passes }, name, options) {
  const found = await run(collection, { environment, ...options });
  passes.push({ name, store: environment.evidence_store === "synthetic", results: found });
  const failed = found.filter(broken);
  const expected = `${found.length - failed.length} of ${found.length} requests as expected`;
  console.log("    " + name.padEnd(36) + expected);
  for (const { name: request, folder, tests } of failed)
    for (const t of tests.filter((t) => !t.passed)) {
      console.log(`      ${folder.at(-1)} > ${request}`);
      console.log(`        ${t.name}: ${hide(environment, t.message)}`);
    }
}
// Does what a workflow needs between two of its steps, found by the ID of the first one.
function between({ workflows }, hooks) {
  const names = new Map(
    workflows.flatMap((w, i) =>
      w.steps.flatMap((s, j) => (s.hook ? [[`step-${i + 1}.${j + 1}`, s.hook]] : [])),
    ),
  );
  return async ({ id }, environment) => {
    const name = names.get(id);
    if (!name) return;
    if (!Object.hasOwn(hooks, name)) throw Error(`Nobody does "${name}" after ${id}`);
    await hooks[name](environment);
  };
}
// Requests of the reference that only read, and whose IDs are all in the example data.
const readable = ({ own, environment, template }) =>
  function ({ id, folder, request }) {
    if (folder[0] !== "Reference" || request.method !== "GET" || own.withheld.includes(id))
      return false;
    const { variable = [], query = [] } = request.url;
    return [...variable, ...query.filter((q) => !q.disabled)]
      .flatMap((v) => [...v.value.matchAll(/\{\{(\w+)\}\}/g)])
      .every(([, n]) => environment[n] && (environment[n] !== template[n] || !/_id$/.test(n)));
  };
// The workflows that need the synthetic store run apart from the others.
const apart = ({ surface, collection }) =>
  collection.item[1].item
    .filter((_, i) => surface.workflows[i].only === "synthetic")
    .map((w) => w.name);

const from = new Date();
const since = () => `${Math.round((Date.now() - from) / 1000)} s`;
try {
  backend.begin("api", "dist/main.js");
  backend.begin("admin", "dist/admin/main.js");
  backend.begin("relay", "dist/outbox/relay.main.js");
  await Promise.all([backend.ready(api), backend.ready(administration)]);

  const customers = browsers(running(api), web, accounts);
  const arriving = () => browsers(running(administration), desk, accounts, office);
  // Somebody who exists for this run only.
  const guest = async (name, options) => {
    const { email, password } = await temporary.account(name, options);
    accounts[email] = { password, totp: temporary.secret };
    return email;
  };
  await seed(customers);
  const colleagues = arriving();
  // With two apps, so one can be removed. None of the others has one to spare.
  const spare = await guest("spare", { client: temporary.staff, app: 2 });
  const support = { email: spare, role: "customer_support_agent" };
  await appoint(colleagues, process.env, undefined, [support]);
  console.log("  The example data is there after " + since());

  for (const part of chosen) {
    const { surface, own, environment } = part;
    console.log("  " + surface.name);
    const world = { customers, colleagues, arriving, guest, spare, settings };
    const { hooks, before, after } = await own.prepare(world, environment);
    await pass(part, "Reference, what only reads", { choose: readable(part), before });
    const later = apart(part);
    await pass(part, "Workflows", {
      choose: ({ folder }) => folder[0] === "Workflows" && !later.includes(folder[1]),
      after: between(surface, hooks),
    });
    const rows = surface.checksByRow;
    if (rows)
      await pass(part, rows.name, {
        choose: ({ folder }) => folder[0] === rows.name,
        data: JSON.parse(readFileSync(root + "postman/data/" + rows.data, "utf8")),
      });
    part.problems.push(...((await after?.(environment)) ?? []));
  }
  await backend.stop();

  for (const part of chosen) {
    const later = apart(part);
    if (!later.length) continue;
    const store = compiled("test/integration/synthetic-evidence").syntheticStore();
    const { app } = await application("customer", { webOrigin: web, store });
    try {
      await app.listen(settings.API_PORT, "127.0.0.1");
      part.environment.evidence_store = "synthetic";
      await pass(part, "Evidence from the synthetic store", {
        choose: ({ folder }) => later.includes(folder[1]),
        after: between(part.surface, part.own.evidence(store)),
      });
    } finally {
      await app.close();
    }
  }
} finally {
  await backend.stop();
  await temporary.remove();
}

// What the programs registered, against the contracts and the requests of all collections.
const unequal = [];
const contracts = surfaces.flatMap((s) => compared(s, load(s), JSON.parse(made[s.file])));
for (const program of new Set(contracts.map((c) => c.program))) {
  const { app, served } = await application(program);
  await app.close();
  const mine = contracts.filter((c) => c.program === program);
  for (const [what, list] of Object.entries(differences(served, mine)))
    if (list.length) unequal.push(`${what}: ${list.join(", ")}`);
  const wanted = mine.map((c) => `${c.contracted.length} of ${c.title}`).join(", ");
  console.log(`  The ${program} program serves ${served.length} routes: ${wanted}`);
}

const git = (...args) => spawnSync("git", args, { cwd: root, encoding: "utf8" }).stdout.trim();
const at = {
  revision: git("rev-parse", "HEAD"),
  changed_files: git("status", "--porcelain").split("\n").filter(Boolean).length,
  node: process.version,
  from: from.toISOString(),
  until: new Date().toISOString(),
};
for (const { surface, environment, passes, problems } of chosen) {
  const { text, summary, line, open } = report(surface, load(surface), passes);
  const all = passes.flatMap((p) => p.results);
  const failed = all.filter(broken);
  const skipped = all.filter((r) => r.skipped);
  problems.push(
    ...unequal,
    ...skipped.map((r) => `Skipped: ${r.folder.at(-1)} > ${r.name}: ${r.skipped}`),
    ...open,
  );
  const page = `postman/execution-${surface.key}.md`;
  if (flags.includes("--write")) writeFileSync(root + page, text);
  else if (!existsSync(root + page) || readFileSync(root + page, "utf8") !== text)
    problems.push(`${page} is out of date. Run: pnpm backend:test postman --write`);
  const counts = {
    requests: all.length,
    tests: all.reduce((n, r) => n + r.tests.length, 0),
    failed: failed.length,
    skipped: skipped.length,
  };
  const written = passes.map(({ name, results: found }) => ({
    name,
    requests: found.map(({ folder, tests, ...r }) => ({
      ...r,
      folder: folder.join(" > "),
      tests: tests.map(({ message, ...t }) => ({
        ...t,
        ...(message && { message: hide(environment, message) }),
      })),
    })),
  }));
  const outcome = {
    collection: surface.name,
    ...at,
    ...counts,
    summary,
    problems,
    passes: written,
  };
  writeFileSync(results + surface.key + ".json", JSON.stringify(outcome, null, 2) + "\n");
  console.log(
    `  ${surface.name}: ${counts.requests} requests, ${counts.tests} tests, ${counts.failed} requests failed`,
  );
  for (const text of [...line, ...problems.map((p) => "PROBLEM: " + p)]) console.log("    " + text);
  if (failed.length || problems.length) process.exitCode = 1;
}
console.log("  Finished after " + since());
