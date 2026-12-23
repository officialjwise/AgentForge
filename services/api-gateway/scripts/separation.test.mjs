// Customers and the staff of the platform have contracts and clients of their own. Nothing of the
// administration may reach a customer's browser, not even the names of its operations.
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
const root = new URL("../../../", import.meta.url);
const contract = (name) =>
  JSON.parse(readFileSync(new URL(`packages/contracts/openapi/${name}.v1.json`, root), "utf8"));
const [customers, administration, support] = ["control-plane", "administration", "support"].map(
  contract,
);
const operations = ({ paths }) =>
  Object.entries(paths).flatMap(([path, methods]) =>
    Object.values(methods).map(({ operationId: id, security }) => ({ id, path, security })),
  );
const probes = ["live", "health", "ready"];
// Every process answers the same three health checks.
const own = (doc) => operations(doc).filter(({ id }) => !probes.includes(id));

test("no operation belongs to two kinds of callers", () => {
  const all = [customers, administration, support].flatMap(own);
  for (const key of ["id", "path"]) {
    const [first, second, third] = [customers, administration, support].map(
      (doc) => new Set(own(doc).map((o) => o[key])),
    );
    for (const [a, b] of [
      [first, second],
      [first, third],
      [second, third],
    ])
      assert.deepEqual(
        [...a].filter((v) => b.has(v)),
        [],
        key,
      );
  }
  assert.ok(all.length > 150, "The contracts were read");
  for (const [doc, prefix] of [
    [customers, "/api/v1/"],
    [administration, "/admin/v1/"],
    [support, "/support/v1/"],
  ])
    for (const { path } of own(doc)) assert.ok(path.startsWith(prefix), path);
});

test("each kind of caller has credentials that no other contract knows", () => {
  const proofs = ({ components }) =>
    Object.values(components.securitySchemes)
      // The header against forged requests has one name everywhere. Its value belongs to a session.
      .filter(({ name }) => name !== "X-CSRF-Token")
      .map(({ name, scheme, in: place }) => [place ?? "header", name ?? scheme].join(" "));
  assert.deepEqual(proofs(customers), ["header bearer", "cookie __Host-af_session"]);
  assert.deepEqual(proofs(administration), ["cookie __Host-af_staff_session"]);
  assert.deepEqual(proofs(support), ["header bearer"]);
  // What needs a credential names it, and only the first steps of a sign-in need none.
  const open = own(administration).filter(({ security }) => !security.length);
  assert.deepEqual(
    open.map(({ id }) => id),
    ["startStaffSignIn", "finishStaffSignIn", "receiveStaffLogout"],
  );
  assert.deepEqual(
    own(support).filter(({ security }) => !security.length),
    [],
  );
});

test("nothing that customers get uses the administration's client or names its addresses", () => {
  const theirs = ["apps/admin/", "packages/sdk-administration/", "packages/contracts/"];
  const files = execFileSync("git", ["ls-files", "-co", "--exclude-standard", "apps", "packages"], {
    cwd: root,
    encoding: "utf8",
  })
    .split("\n")
    .filter((f) => /\.(ts|tsx|js|mjs|cjs|json)$/.test(f) && !theirs.some((t) => f.startsWith(t)));
  assert.ok(files.includes("packages/sdk-typescript/src/generated/control-plane.v1.ts"));
  assert.ok(files.includes("apps/web/package.json"));
  const names = own(administration).flatMap(({ id }) => (/[a-z][A-Z]/.test(id) ? [id] : []));
  const marks = [
    /\/admin\/v1\b/,
    /\/support\/v1\b/,
    /sdk-administration/,
    /__Host-af_staff/,
    new RegExp(`\\b(${names.join("|")})\\b`),
  ];
  const found = files.flatMap((f) => {
    const text = readFileSync(new URL(f, root), "utf8");
    return marks.flatMap((m) => (m.test(text) ? [`${f}: ${m.exec(text)[0]}`] : []));
  });
  assert.deepEqual(found, []);
});
