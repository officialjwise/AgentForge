import test from "node:test";
import assert from "node:assert/strict";
import { administration, configuration, identity, staff } from "../../src/config/config";
import { createAdministration } from "../../src/admin/app.module";
import { createApp } from "../../src/app.module";
import { project } from "../../src/api/http";
import { list, nullable, record, text } from "../../src/api/schema";
import { authenticator, fixture, quiet, service, sink } from "../fixtures";
import { context, parseParent } from "../../src/common/correlation/context";
import { randomUUID } from "node:crypto";
import { external } from "../../src/common/ids";
import { logger } from "../../src/common/logging";
import { spawnSync } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";

test("bad config fails closed without values, production excludes test auth", () => {
  assert.throws(() => configuration({ ...fixture, API_PORT: "65536" }), /API_PORT/);
  assert.throws(() => configuration({ ...fixture, CURSOR_SECRET: "private" }), /CURSOR_SECRET$/);
  assert.throws(() => configuration({ ...fixture, AF_STAGE: "production" }), /AF_STAGE/);
  assert.throws(() => configuration({ ...fixture, NODE_ENV: "production" }), /TEST_AUTH/);
  assert.throws(() => authenticator({ ...fixture, NODE_ENV: "development" }));
  assert.throws(() => authenticator({ ...fixture, TEST_AUTH: "0" }));
  const child = spawnSync(process.execPath, ["coverage/src/main.js"], {
    env: { ...fixture, NODE_ENV: "production" },
    encoding: "utf8",
  });
  assert.equal(child.status, 1);
  assert.match(child.stderr, /TEST_AUTH/);
  assert.ok(!child.stderr.includes(fixture.CURSOR_SECRET));
});
test("client claims cannot grant provisioning or tenant membership", async (t) => {
  const log = logger();
  log.level = "silent";
  const reader = service();
  const app = await createApp(configuration(fixture), identity(fixture), {
    auth: { authenticate: async () => reader },
    paused: async () => false,
    log,
  });
  t.after(() => app.close());
  const tenant = external("tnt");
  const headers = {
    "x-tenant-id": tenant,
    "x-role": "admin",
    "x-actor-id": "owner",
    "x-provision": "true",
    "idempotency-key": randomUUID(),
  };
  const payload = { slug: "valid", display_name: "Synthetic" };
  const url = "/api/v1/tenants";
  const request = { url, method: "POST" as const, headers, payload };
  const denied = await app.inject(request);
  assert.equal(denied.statusCode, 403);
  assert.equal(denied.json().code, "auth.forbidden");
  const fields = await app.inject({
    ...request,
    payload: { ...payload, role: "owner", provision: true, tenant_id: tenant },
  });
  assert.equal(fields.statusCode, 422);
  assert.equal((await app.inject({ ...request, url: url + "?role=owner" })).statusCode, 400);
  // Memberships come from the database alone, so without it there is no answer to guess.
  for (const path of [url, url + "/" + tenant]) {
    const unknown = await app.inject({ url: path, headers });
    assert.equal(unknown.statusCode, 502);
    assert.equal(unknown.json().code, "dependency.unavailable");
  }
});
test("traceparent v00 rejects invalid flags width, version and zero ids", () => {
  const valid = "00-" + "1".repeat(32) + "-" + "2".repeat(16) + "-01";
  assert.equal(parseParent(valid), valid);
  const linked = context({ traceparent: valid });
  assert.equal(linked.remote_parent, valid);
  assert.notEqual(linked.traceparent, valid);
  for (const v of [valid + "0", valid.replaceAll("2", "0"), valid.replace(/^00/, "ff"), undefined])
    assert.equal(parseParent(v), undefined);
});
test("HTTP boundary, readiness, correlation, redaction and body cap", async (t) => {
  const lines: string[] = [];
  const log = sink((line) => lines.push(line));
  const config = configuration(fixture);
  const app = await createApp(config, identity(fixture), { auth: authenticator(fixture), log });
  t.after(() => app.close());
  const hints = {
    "x-client-request-id": randomUUID(),
    "x-request-id": "spoof",
    authorization: "Bearer synthetic",
    cookie: "secret-cookie",
    "set-cookie": "secret-set",
  };
  // /v1/tenants was an alias until the pre-merge amendment; it must stay unrouted.
  for (const url of [
    "/livez",
    "/healthz",
    "/missing?token=secret-query",
    "/v1/tenants",
    "/readyz",
  ]) {
    const r = await app.inject({ url, headers: hints });
    const unrouted = url.includes("missing") || url === "/v1/tenants";
    assert.equal(r.statusCode, unrouted ? 404 : url === "/readyz" ? 503 : 200);
    assert.match(String(r.headers["x-request-id"]), /^req_[0-7][a-z0-9]{25}$/);
    if (r.statusCode > 299) {
      assert.equal(r.json().correlation_id, r.headers["x-request-id"]);
      assert.equal(r.json().code, url === "/readyz" ? "service.unavailable" : "resource.not_found");
      if (url === "/readyz")
        assert.deepEqual(r.json().failed, ["postgres", "migrations", "jetstream"]);
      assert.match(String(r.headers["content-type"]), /application\/problem\+json/);
      assert.ok(!r.body.includes("127.0.0.1"));
    }
  }
  const req = {
    method: "POST" as const,
    url: "/api/v1/tenants",
    headers: { ...hints, "idempotency-key": randomUUID() },
  };
  const r = await app.inject({
    ...req,
    payload: {
      password: "secret-pass",
      token: "secret-token",
      secret: "secret-body",
      client_secret: "secret-client",
      slug: "'; SELECT",
      display_name: 42,
    },
  });
  assert.equal(r.statusCode, 422);
  assert.equal(r.json().errors.length, 6);
  assert.deepEqual(
    r
      .json()
      .errors.map((e: { pointer: string }) => e.pointer)
      .sort(),
    ["/client_secret", "/display_name", "/password", "/secret", "/slug", "/token"],
  );
  assert.equal(r.json().type, "about:blank");
  assert.equal(r.json().status, 422);
  assert.equal(r.json().retryable, false);
  assert.ok(r.json().title);
  assert.equal(r.json().correlation_id, r.headers["x-request-id"]);
  assert.equal(
    (await app.inject({ ...req, payload: { display_name: "x".repeat(1048577) } })).statusCode,
    413,
  );
  assert.equal((await app.inject({ url: "/api/v1/tenants" })).statusCode, 401);
  assert.equal(
    (await app.inject({ url: "/api/v1/tenants?tenant_id=x", headers: hints })).statusCode,
    400,
  );
  assert.equal(
    (await app.inject({ ...req, headers: hints, payload: { slug: "ok", display_name: "OK" } }))
      .statusCode,
    428,
  );
  const logs = () => lines.map((line) => JSON.parse(line) as Record<string, unknown>);
  const answers = () => logs().filter((l) => l.event === "http.response");
  // A line is written once the answer has left.
  for (let i = 0; i < 100 && answers().length < 10; i++) await delay(10);
  assert.doesNotMatch(lines.join(""), /secret-|Bearer|spoof|client_secret|password/);
  // Every request leaves a line, and every line can be traced to its request, also when a part that
  // knows nothing about requests writes it.
  assert.equal(answers().length, 10);
  assert.ok(logs().some((l) => l.event === "identity.provider_failed"));
  assert.deepEqual(
    logs().filter((l) => !l.request_id || !l.trace_id),
    [],
  );
  assert.equal(answers()[0]!.client_request_id, hints["x-client-request-id"]);
});

// Another process with other operations. It has to be as easy to follow, and as silent.
test("every line of the administration can be traced to its request", async (t) => {
  const lines: string[] = [];
  const app = await createAdministration(administration(fixture), staff(fixture), {
    log: sink((line) => lines.push(line)),
  });
  t.after(() => app.close());
  const headers = {
    "x-client-request-id": randomUUID(),
    "x-request-id": "spoof",
    authorization: "Bearer secret-bearer",
    cookie: "secret-cookie",
  };
  const asked: unknown[] = [];
  for (const [url, status] of [
    ["/livez", 200],
    // Neither the database nor the provider can be reached here.
    ["/readyz", 503],
    ["/admin/v1/auth/login", 302],
    ["/admin/v1/me", 401],
    ["/admin/v1/missing?token=secret-query", 404],
  ] as const) {
    const r = await app.inject({ url, headers });
    assert.equal(r.statusCode, status, url);
    asked.push(r.headers["x-request-id"]);
  }
  const logs = () => lines.map((line) => JSON.parse(line) as Record<string, unknown>);
  const answers = () => logs().filter((l) => l.event === "http.response");
  // A line is written once the answer has left.
  for (let i = 0; i < 100 && answers().length < asked.length; i++) await delay(10);
  assert.deepEqual(
    answers().map((l) => l.request_id),
    asked,
  );
  assert.equal(new Set(asked).size, asked.length);
  // Also one that a part wrote which knows nothing about requests.
  const failed = logs().filter((l) => l.event === "identity.provider_failed");
  assert.ok(failed.length);
  assert.ok(failed.every((l) => l.request_id === asked[1] || l.request_id === asked[2]));
  assert.deepEqual(
    logs().filter((l) => !asked.includes(l.request_id) || !l.trace_id),
    [],
  );
  assert.doesNotMatch(lines.join(""), /secret-|Bearer|spoof/);
});

test("an answer holds what the contract names and nothing else", () => {
  const person = record({ name: text(20), nickname: nullable(text(20)) }, ["nickname"]);
  const answer = record({
    data: list(person),
    owner: nullable(person),
    details: { type: "object" },
  });
  const row = { name: "Ama", token_hash: "secret" };
  assert.deepEqual(
    project(answer, {
      data: [row, { ...row, nickname: null }],
      owner: { ...row, tenant_id: "secret" },
      details: { free: { form: true } },
      sealed: "secret",
    }),
    {
      data: [{ name: "Ama" }, { name: "Ama", nickname: null }],
      owner: { name: "Ama" },
      details: { free: { form: true } },
    },
  );
  assert.deepEqual(project(answer, { data: [], owner: null }), { data: [], owner: null });
});

test("registration that is switched off", async (t) => {
  const id = identity({ ...fixture, AUTH_SELF_REGISTRATION: "false" });
  const app = await createApp(configuration(fixture), id, { log: quiet });
  t.after(() => app.close());
  const ask = (path: string) => app.inject({ url: "/api/v1/auth/" + path });
  assert.equal((await ask("providers")).json().self_registration, false);
  const { statusCode, headers } = await ask("login?prompt=create&return=/projects");
  assert.equal(statusCode, 302);
  const to = id.webOrigin + "/auth/sign-in?error=registration_closed&return=%2Fprojects";
  assert.equal(headers.location, to);
  // Nothing was begun, so the browser keeps nothing.
  assert.equal(headers["set-cookie"], undefined);
});

test("rate budget returns a typed 429 and retry window", async (t) => {
  const log = logger();
  log.level = "silent";
  const app = await createApp({ ...configuration(fixture), rate: 1 }, identity(fixture), { log });
  t.after(() => app.close());
  assert.equal((await app.inject({ url: "/livez" })).statusCode, 200);
  const response = await app.inject({ url: "/livez" });
  assert.equal(response.statusCode, 429);
  assert.equal(response.json().code, "rate_limit.exceeded");
  assert.equal(response.headers["retry-after"], "60");
  assert.equal(response.json().correlation_id, response.headers["x-request-id"]);
});

test("production seam denies synthetic headers, oversized page and nested body fail closed", async (t) => {
  const log = logger();
  log.level = "silent";
  const cfg = configuration(fixture);
  const standard = await createApp(cfg, identity(fixture), { log });
  t.after(() => standard.close());
  const headers = { authorization: "Bearer synthetic" };
  const denied = await standard.inject({ url: "/api/v1/tenants", headers });
  assert.equal(denied.statusCode, 401);
  const app = await createApp(cfg, identity(fixture), { auth: authenticator(fixture), log });
  t.after(() => app.close());
  for (const q of ["?limit=0", "?limit=101", "?cursor=spoof", "/org_01234"]) {
    const response = await app.inject({ url: "/api/v1/tenants" + q, headers });
    assert.equal(response.statusCode, 422);
  }
  const response = await app.inject({
    url: "/api/v1/tenants",
    method: "POST",
    headers,
    payload: { slug: "ok", display_name: { a: { b: { c: [] } } }, tenant_id: "caller-controlled" },
  });
  assert.equal(response.statusCode, 422);
  assert.equal(response.json().code, "request.validation_failed");
  // What is too large or too deep is refused before anybody looks for its mistakes one by one.
  const nested = (levels: number): object => (levels ? { a: nested(levels - 1) } : {});
  const mistakes = async (extra: object) => {
    const payload = { slug: "ok-name", display_name: "Synthetic", ...extra };
    const sent = { url: "/api/v1/tenants", method: "POST", headers, payload } as const;
    const { code, errors } = (await app.inject(sent)).json();
    assert.equal(code, "request.validation_failed");
    return errors;
  };
  const wide = (n: number) => Object.fromEntries(Array.from({ length: n }, (_, i) => ["x" + i, 1]));
  const refused = [{ pointer: "", code: "invalid" }];
  assert.deepEqual(await mistakes({ a: nested(5) }), [
    { pointer: "/a", code: "additionalProperties" },
  ]);
  assert.deepEqual(await mistakes({ a: nested(6) }), refused);
  assert.equal((await mistakes(wide(509))).length, 509);
  assert.deepEqual(await mistakes(wide(510)), refused);
});
