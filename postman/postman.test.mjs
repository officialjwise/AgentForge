// The collections as files, the guard that keeps their requests on this machine, and the runner. The
// requests themselves run in postman/test.mjs.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import test from "node:test";
import vm from "node:vm";
import { load, surfaces } from "./build.mjs";
import { format } from "./collection.mjs";
import { root } from "./contract.mjs";
import { key, requests } from "./coverage.mjs";
import { environments } from "./environments.mjs";
import { questioned } from "./programs.mjs";
import { report, unseen } from "./report.mjs";
import { run, send } from "./run.mjs";

const Ajv = createRequire(root + "services/api-gateway/package.json")("ajv").default;
const file = (name) => JSON.parse(readFileSync(root + "postman/" + name, "utf8"));
const collections = surfaces.map((s) => [s, file(s.file)]);

test("the collections follow Postman's own schema of the format", () => {
  // It is written in an older dialect, in which `id` names a schema. Nothing refers to those names.
  const plain = (value) =>
    Array.isArray(value)
      ? value.map(plain)
      : value && typeof value === "object"
        ? Object.fromEntries(
            Object.entries(value)
              .filter(([k, v]) => !((k === "id" || k === "$schema") && typeof v === "string"))
              .map(([k, v]) => [k, plain(v)]),
          )
        : value;
  const ajv = new Ajv({ strict: false });
  const valid = ajv.compile(plain(file("format/collection-2.1.0.json")));
  for (const [surface, collection] of collections) {
    assert.ok(valid(collection), surface.file + ": " + ajv.errorsText(valid.errors));
    assert.equal(collection.info.schema, format);
    assert.ok(!valid({ ...collection, info: {} }), "The schema notices nothing");
  }
});
test("every script is a program", () => {
  for (const [surface, collection] of collections)
    for (const { name, event = [] } of [collection, ...requests(collection.item)])
      for (const { listen, script } of event)
        assert.doesNotThrow(
          () => new vm.Script(`(function () {${script.exec.join("\n")}\n})`),
          `${surface.file}: ${listen} of ${name}`,
        );
});
test("no file holds a secret", () => {
  for (const name of readdirSync(root + "postman/environments")) {
    const { values } = file("environments/" + name);
    for (const v of values) {
      if (v.type === "secret") assert.equal(v.value, "", `${name}: ${v.key}`);
      assert.doesNotMatch(v.value, /^ey|[A-Za-z0-9_-]{40}/, `${name}: ${v.key}`);
    }
  }
  for (const [surface, collection] of collections)
    for (const { name, request } of requests(collection.item))
      for (const { key, value } of [...request.header, ...(request.auth?.bearer ?? [])])
        if (/^(token|cookie|authorization|x-csrf-token)$/i.test(key))
          assert.match(value, /\{\{\w+\}\}|^(not-a-token|afs_0{43})$/, `${surface.file}: ${name}`);
});

const [[{ checksByRow }, collection], [, staff]] = collections;
const given = (name) => Object.fromEntries(environments[name].values.map((v) => [v.key, v.value]));
const local = { ...given("customer-local"), access_token: "synthetic", token_olivia: "synthetic" };
// Runs requests by their ID with changed values, and says what became of each.
async function attempt(ids, values, changed = collection, template = local) {
  const environment = { ...template, ...values };
  const results = await run(changed, { environment, choose: ({ id }) => ids.includes(id) });
  return { environment, results };
}
async function serving(answer, use) {
  const seen = [];
  const server = createServer((req, res) => {
    const parts = [];
    req.on("data", (part) => parts.push(part));
    req.on("end", () => {
      seen.push({ method: req.method, url: req.url, body: String(Buffer.concat(parts)) });
      answer(req, res);
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    return await use("http://127.0.0.1:" + server.address().port, seen);
  } finally {
    server.close();
  }
}

test("requests go to this machine, or to a staging host that was named, and there only to read", async () => {
  const [read, write] = ["live", "createOrganization"];
  const remote = "https://api.staging.example";
  await serving(
    (_, res) => res.writeHead(200).end("{}"),
    async (here, seen) => {
      for (const [id, values, expected] of [
        [read, { base_url: here }, "sent"],
        [write, { base_url: here }, "sent"],
        [read, { base_url: here, stage: "test" }, "sent"],
        [read, { base_url: here, stage: "production" }, "kept"],
        [read, { base_url: here, stage: "staging" }, "kept"],
        [read, { base_url: here, stage: "" }, "kept"],
        [read, { base_url: here, stage: "Local" }, "kept"],
        [read, { base_url: "" }, "kept"],
        [read, { base_url: remote }, "kept"],
        [read, { base_url: remote, stage: "test" }, "kept"],
        [read, { base_url: "http://localhost:3001@api.staging.example" }, "kept"],
        [read, { base_url: "http://localhost.staging.example:3001" }, "kept"],
        [read, { base_url: remote, stage: "production" }, "kept"],
        [read, { base_url: remote, stage: "staging" }, "kept"],
        [
          read,
          { base_url: remote, stage: "production", allowed_hosts: "api.staging.example" },
          "kept",
        ],
        [
          write,
          { base_url: remote, stage: "staging", allowed_hosts: "api.staging.example" },
          "kept",
        ],
        [
          read,
          {
            base_url: remote + ".evil.example",
            stage: "staging",
            allowed_hosts: "api.staging.example",
          },
          "kept",
        ],
        // The script lets this one pass. The runner still does not leave the machine.
        [
          read,
          {
            base_url: remote,
            stage: "staging",
            allowed_hosts: "other.example, api.staging.example",
          },
          "stopped by the runner",
        ],
      ]) {
        const before = seen.length;
        const { results } = await attempt([id], values);
        const [{ skipped, tests }] = results;
        const became =
          seen.length > before
            ? "sent"
            : skipped
              ? "kept"
              : /Not an address of this machine/.test(tests[0].message) && "stopped by the runner";
        assert.equal(became, expected, JSON.stringify([id, values]));
      }
    },
  );
  assert.throws(() => send({ method: "GET", url: remote + "/livez" }), /Not an address/);
});
test("the staff's requests stay here as long as one of their two addresses is elsewhere", async () => {
  const office = {
    ...given("staff-local"),
    session: "synthetic",
    csrf: "synthetic",
    ticket: "synthetic",
  };
  const [remote, other] = ["https://admin.staging.example", "https://api.staging.example"];
  const both = { stage: "staging", base_url: remote, support_url: other };
  await serving(
    (_, res) => res.writeHead(200).end("{}"),
    async (here, seen) => {
      for (const [id, values, expected] of [
        ["getStaffMe", { base_url: here, support_url: here }, "sent"],
        ["getDelegatedAccess", { base_url: here, support_url: here }, "sent"],
        ["getStaffMe", { base_url: here, support_url: other }, "kept"],
        ["getDelegatedAccess", { base_url: remote, support_url: here }, "kept"],
        ["getStaffMe", { base_url: here, support_url: "" }, "kept"],
        ["getStaffMe", { base_url: here, support_url: here, stage: "production" }, "kept"],
        ["getStaffMe", { ...both, allowed_hosts: "admin.staging.example" }, "kept"],
        [
          "suspendStaff",
          { ...both, allowed_hosts: "admin.staging.example,api.staging.example" },
          "kept",
        ],
      ]) {
        const before = seen.length;
        const { results } = await attempt([id], values, staff, office);
        const became = seen.length > before ? "sent" : results[0].skipped ? "kept" : "tried";
        assert.equal(became, expected, JSON.stringify([id, values]));
      }
    },
  );
});
test("the runner notices what is wrong", async () => {
  const scripted = (...exec) => {
    const [found] = [...requests(collection.item)].filter((r) => r.id === "live");
    const changed = structuredClone(collection);
    const [folder] = changed.item[0].item;
    folder.item = [{ ...found, event: [{ listen: "test", script: { exec } }] }];
    return changed;
  };
  const headers = {
    "x-request-id": "req_01k4z6m8n0p2q4r6s8t0v2w4y6",
    traceparent: `00-${"a".repeat(32)}-${"b".repeat(16)}-01`,
    "cache-control": "no-store",
  };
  await serving(
    (_, res) => res.writeHead(200, headers).end('{"status":"ok","list":[1,2]}'),
    async (base_url) => {
      const said = async (...lines) => {
        const { results } = await attempt(["live"], { base_url }, scripted(...lines));
        return results[0].tests.filter((t) => !t.passed).map((t) => t.message);
      };
      const wrap = (check) => `pm.test("It", () => ${check});`;
      for (const right of [
        `pm.response.to.have.status(200)`,
        `pm.expect(pm.response.json()).to.eql({ list: [1, 2], status: "ok" })`,
        `pm.expect("abc").to.not.include("d")`,
        `pm.expect([1, 2]).to.include(2)`,
        `pm.response.to.have.jsonSchema({ type: "object", required: ["status"], components: { schemas: {} } })`,
      ])
        assert.deepEqual(await said(wrap(right)), [], right);
      for (const [wrong, message] of [
        [`pm.response.to.have.status(201)`, /Expected 201, got 200/],
        [`pm.expect(1).to.equal("1")`, /Expected 1 to equal "1"/],
        [`pm.expect({ a: 1 }).to.eql({ a: 1, b: 2 })`, /to equal/],
        [`pm.expect("abc").to.not.include("b")`, /not to include/],
        [`pm.expect(undefined).to.match(/x/)`, /to match/],
        [`pm.response.to.have.header("X")`, /no response\.to\.have\.header/],
        [`pm.expect(1).to.be.above(0)`, /no expect\(\)\.above/],
        [
          `pm.response.to.have.jsonSchema({ required: ["missing"], components: { schemas: {} } })`,
          /does not fit its schema/,
        ],
      ]) {
        const found = await said(wrap(wrong));
        assert.equal(found.length, 1, wrong);
        assert.match(found[0], message);
      }
      for (const [script, message] of [
        [`pm.cookies.get("a");`, /no pm\.cookies/],
        [`undefined.x;`, /In a script/],
        [
          `pm.sendRequest("https://example.com/", (error) => { if (error) throw error; });`,
          /Not an address/,
        ],
        [`setTimeout(() => { throw new Error("late"); }, 5);`, /late/],
      ])
        assert.match((await said(script)).join(), message);
      // What somebody does between two steps can fail as well. The other requests still run.
      const found = await run(collection, {
        environment: { ...local, base_url },
        choose: ({ id }) => ["live", "health"].includes(id),
        after({ id }) {
          if (id === "live") throw Error("Nobody came");
        },
      });
      const stopped = found.map((r) => r.tests.some((t) => t.message === "Nobody came"));
      assert.deepEqual(stopped, [true, false]);
    },
  );
  // A variable without a value is not sent with its braces.
  const { results } = await attempt(["getOrganization"], { org_id: undefined });
  assert.match(results[0].tests[0].message, /There is no value for org_id/);
});
test("each row of the data file is one refused organization", () => {
  const rows = file("data/" + checksByRow.data);
  assert.ok(rows.length > 5);
  for (const row of rows) assert.deepEqual(Object.keys(row), ["case", "name", "slug", "pointer"]);
  assert.equal(new Set(rows.map((r) => r.case)).size, rows.length);
});
test("a report says of every operation what became of it, and what nobody has explained", () => {
  const [surface] = surfaces;
  const contract = load(surface);
  const [{ title }] = surface.parts;
  const op = (id) => contract.operations.find((o) => o.id === id);
  const answer = (id, more) => ({
    place: key(op(id).method, op(id).path),
    address: op(id).address,
    status: op(id).success.status,
    tests: [{ name: "It", passed: true }],
    ...more,
  });
  const refused = { status: 401, code: "auth.unauthenticated" };
  const wrong = { tests: [{ name: "It", passed: false }] };
  const notSent = { status: undefined, tests: [], skipped: "by its script" };
  const { text, summary, open } = report(surface, contract, [
    {
      store: false,
      results: [
        answer("getMe"),
        answer("getMe", refused),
        answer("finishSignIn"),
        answer("agreeToStep"),
        answer("listCases", refused),
        // What only this run opens has to succeed there like everything else.
        answer("refuseStep", refused),
        answer("withdrawApproval", wrong),
        answer("getStepApproval", notSent),
        // At another address, not as expected, or not sent: none of them is a success.
        answer("listTeams", { address: "support_url" }),
        answer("getTeam", wrong),
        answer("listProjects", notSent),
      ],
    },
    { store: true, results: [answer("getMe"), answer("listEvidence")] },
  ]);
  const said = (id) => text.split("\n").find((l) => l.startsWith(`| \`${id}\` | \``));
  assert.match(
    said("getMe"),
    /Succeeded against the running programs \| `auth\.unauthenticated` \|$/,
  );
  assert.match(said("finishSignIn"), /after a sign-in/);
  assert.match(said("agreeToStep"), /only this run opens/);
  assert.match(said("listEvidence"), /synthetic evidence store only/);
  for (const id of ["listCases", "refuseStep"]) assert.match(said(id), /Only refused/);
  for (const id of ["listProjects", "getStepApproval"])
    assert.match(said(id), /something outside is missing/);
  for (const id of ["listTeams", "getTeam", "withdrawApproval"])
    assert.match(said(id), /\| Not run \|/);
  const { operations, ...counts } = summary[title];
  assert.equal(operations, contract.operations.length);
  assert.deepEqual(counts, {
    ...{ live: 1, person: 1, opened: 1, synthetic: 1, refused: 2, outside: 2 },
    open: operations - 8,
  });
  const without = ["refuseStep", "withdrawApproval", "getStepApproval"];
  for (const id of ["listCases", "listProjects", "listTeams", ...without])
    assert.ok(open.includes(`${title}: ${id} never succeeded, and nothing says why`), id);
  assert.ok(open.includes(`${title}: no request shows auth.forbidden, and nothing says why`));
});
test("whatever is about a request that only the run opens is counted apart", () => {
  const [customer, staff] = surfaces;
  const about = load(customer).operations.filter((op) => op.path.includes("{approval_id}"));
  assert.ok(about.length);
  assert.deepEqual(about.map((op) => op.id).sort(), [...customer.opened].sort());
  // The staff's requests are opened by the programs as they run outside of tests.
  assert.deepEqual(staff.opened, []);
});
test("the stand-in that opens a request works on the disposable stack of the tests only", async () => {
  const right = { NODE_ENV: "test", TEST_AUTH: "1", COMPOSE_PROJECT_NAME: "agentforge-test" };
  for (const change of [
    { NODE_ENV: undefined },
    { NODE_ENV: "production" },
    { TEST_AUTH: undefined },
    { TEST_AUTH: "0" },
    { COMPOSE_PROJECT_NAME: undefined },
    { COMPOSE_PROJECT_NAME: "agentforge" },
  ])
    await assert.rejects(
      questioned({}, { ...right, ...change }),
      /^Error: Only pnpm backend:test may do this/,
      JSON.stringify(change),
    );
});
test("what no request shows is shown by a test that exists", () => {
  const read = (path) => readFileSync(root + path, "utf8");
  for (const reasons of Object.values(unseen))
    for (const [code, { test }] of Object.entries(reasons))
      assert.ok(read(test).includes(`"${code}"`), `${test} does not name ${code}`);
  for (const surface of surfaces) {
    const contract = load(surface);
    for (const [id, { test }] of Object.entries(surface.companions)) {
      const { path } = contract.operations.find((op) => op.id === id);
      const fixed = path.split("/").filter((part) => part && !part.startsWith("{"));
      const text = read(test);
      assert.ok(text.includes(id) || fixed.every((part) => text.includes(part)), test + ": " + id);
    }
    for (const id of [...surface.interactive, ...surface.opened])
      assert.ok(contract.operations.some((op) => op.id === id));
  }
});
