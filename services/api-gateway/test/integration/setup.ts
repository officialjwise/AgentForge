import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Writable } from "node:stream";
import { setTimeout as delay } from "node:timers/promises";
import Ajv from "ajv/dist/2020";
import formats from "ajv-formats";
import type { Inspect } from "../../src/api/http";
import { closed } from "../../src/api/schema";
import { createApp, operations } from "../../src/app.module";
import { codesOf } from "../../src/api/operation";
import type { Principal } from "../../src/common/auth";
import { external, internal, uuid } from "../../src/common/ids";
import { logger } from "../../src/common/logging";
import { configuration, identity } from "../../src/config/config";
import type { Fact } from "../../src/db/audit";
import { pool, scoped } from "../../src/db/transaction";
import { Broker } from "../../src/messaging/nats";
import { authenticator, now, service, user } from "../fixtures";
export const cfg = configuration(process.env),
  worker = configuration(process.env, "relay"),
  owner = configuration(process.env, "owner"),
  id = identity(process.env);
export const sink = (write: (line: string) => void) =>
  logger(
    new Writable({
      write(chunk, _encoding, done) {
        write(String(chunk));
        done();
      },
    }),
  );
export const quiet = sink(() => undefined);
// Every answer must match its published schema with all objects closed: a member that nobody
// documented is a failure even though the gateway would remove it.
const ajv = formats(new Ajv({ allErrors: true, strictTypes: false }));
const validators = new Map<string, ReturnType<typeof ajv.compile>>();
const inspect: Inspect = (op, body) => {
  let valid = validators.get(op.id);
  if (!valid) validators.set(op.id, (valid = ajv.compile(closed(op.response) as object)));
  if (!valid(JSON.parse(JSON.stringify(body))))
    throw Error("Undocumented answer of " + op.id + ": " + ajv.errorsText(valid.errors));
};
const routes = operations.map((op) => ({
  op,
  match: new RegExp("^" + op.path.replace(/\{\w+\}/g, "[^/]+") + "$"),
}));
const operationAt = (method: string, url: string) => {
  const path = url.split("?")[0]!;
  // A fixed segment wins over a parameter, as it does in the router.
  return routes
    .filter((r) => r.op.method === method && r.match.test(path))
    .sort((a, b) => a.op.path.split("{").length - b.op.path.split("{").length)[0]?.op;
};
export interface Ask {
  readonly body?: unknown;
  readonly key?: string | null;
  readonly revision?: number;
  readonly headers?: Record<string, string>;
}
export interface Answer {
  readonly status: number;
  readonly json: any;
  readonly code: string;
  readonly headers: Readonly<Record<string, unknown>>;
}
export type Asker = (method: string, url: string, a?: Ask) => Promise<Answer>;
export interface Person {
  readonly id: string;
  readonly wire: string;
  readonly email: string;
  readonly name: string;
  readonly principal: Principal;
  readonly as: Asker;
  readonly session: (changes: Partial<Principal>) => Asker;
}
export type Setup = Awaited<ReturnType<typeof setup>>;
export async function setup(options: { readonly rate?: number } = {}) {
  const known = new Map<string, Principal>();
  const ids: string[] = [];
  const lines: string[] = [];
  const log = sink((line) => {
    lines.push(line);
    // An unexpected error answers 500 without a reason, so the test output shows it.
    if (line.includes("http.internal_error")) process.stderr.write(line);
  });
  const started = performance.now();
  const app = await createApp(
    {
      ...cfg,
      callerRate: options.rate ?? 100000,
      visitorRate: options.rate ?? 100000,
      rate: 1000000,
    },
    id,
    { auth: authenticator(process.env, known), log, inspect },
  );
  await app.listen(0, "127.0.0.1");
  const baseUrl = await app.getUrl();
  const provisioner = service({ provision: true });
  known.set("provisioner", provisioner);
  const headers = { authorization: "Bearer provisioner" };
  const ready = await fetch(baseUrl + "/readyz");
  if (!ready.ok) await app.close();
  assert.equal(ready.status, 200, await ready.text());
  const startup = performance.now() - started;
  const db = pool(cfg),
    relayDb = pool(worker),
    admin = pool(owner);
  const broker = new Broker(worker),
    monitor = new Broker(owner);
  // One request through the whole pipeline. Every failure must be one that the contract lists.
  async function ask(
    token: string | undefined,
    method: string,
    url: string,
    a: Ask = {},
  ): Promise<Answer> {
    const op = operationAt(method, url);
    const response = await app.inject({
      method: method as "GET",
      url,
      headers: {
        ...(token ? { authorization: "Bearer " + token } : {}),
        ...(op?.idempotent && a.key !== null ? { "idempotency-key": a.key ?? randomUUID() } : {}),
        ...(a.revision ? { "if-match": '"' + a.revision + '"' } : {}),
        ...a.headers,
      },
      ...(a.body === undefined ? {} : { payload: a.body as object }),
    });
    const { statusCode: status } = response;
    const json = response.body ? response.json() : undefined;
    if (status >= 400 && op)
      assert.ok(codesOf(op).includes(json.code), op.id + " does not document " + json.code);
    return { status, json, code: json?.code as string, headers: response.headers };
  }
  // A person as the first sign-in creates one, holding a fresh second factor unless told otherwise.
  async function person(
    name = "Ama Mensah",
    extra: Partial<Principal> & { email?: string; verified?: boolean } = {},
  ): Promise<Person> {
    const { email = uuid() + "@example.test", verified = true, ...rest } = extra;
    const principal = user({ mfaAt: now(), ...rest });
    await scoped(db, cfg, { actor: principal.id }, (tx) =>
      tx.query(
        `INSERT INTO control.users (id,issuer,subject,email,email_verified,name)
 VALUES ($1,'https://issuer.test/realm',$2,$3,$4,$5)`,
        [principal.id, randomUUID(), email, verified, name],
      ),
    );
    known.set(principal.id, principal);
    return {
      id: principal.id,
      wire: external("usr", principal.id),
      email,
      name,
      principal,
      as: (method: string, url: string, a?: Ask) => ask(principal.id, method, url, a),
      // The same person in another session, for example without a second factor.
      session(changes: Partial<Principal>) {
        const token = uuid();
        known.set(token, { ...principal, ...changes });
        return (method: string, url: string, a?: Ask) => ask(token, method, url, a);
      },
    };
  }
  async function organization(by: Person, name = "Northwind Labs") {
    const slug = "org-" + randomUUID();
    const r = await by.as("POST", "/api/v1/orgs", { body: { name, slug } });
    assert.equal(r.status, 201, JSON.stringify(r.json));
    return {
      ...(r.json as { id: string; tenant_id: string; slug: string; revision: number }),
      uuid: internal("org", r.json.id)!,
      tenant: internal("tnt", r.json.tenant_id)!,
      url: "/api/v1/orgs/" + r.json.id,
    };
  }
  // Puts someone into an organization directly. The invitation tests cover the real way in.
  async function join(org: { uuid: string; tenant: string }, who: Person, role: string) {
    await scoped(db, cfg, { tenant: org.tenant }, (tx) =>
      tx.query(
        `INSERT INTO control.role_grants
 (id,tenant_id,organization_id,principal_id,role,scope_type,scope_id,granted_by)
 VALUES ($1,$2,$3,$4,$5,'organization',$3,$4)`,
        [uuid(), org.tenant, org.uuid, who.id, role],
      ),
    );
    return who;
  }
  const create = async (slug: string) => {
    const r = await ask("provisioner", "POST", "/api/v1/tenants", {
      body: { slug, display_name: "Synthetic" },
    });
    assert.equal(r.status, 201, JSON.stringify(r.json));
    const tenant = internal("tnt", r.json.id)!;
    ids.push(tenant);
    return tenant;
  };
  async function close() {
    await Promise.all([
      db.end(),
      relayDb.end(),
      admin.end(),
      broker.close(),
      monitor.close(),
      app.close(),
    ]);
  }
  return {
    ids,
    baseUrl,
    headers,
    app,
    known,
    lines,
    provisioner,
    db,
    admin,
    relayDb,
    broker,
    monitor,
    ask,
    person,
    organization,
    join,
    create,
    close,
    startup,
  };
}
// An audit entry for tests that only need some committed effect.
export const fact = (action: string): Fact => ({
  actor_type: "system",
  actor_id: "synthetic",
  client_id: null,
  session_ref: null,
  action,
  outcome: "allowed",
  reason_code: null,
  policy_version: null,
  decision_id: null,
  target_type: "fixture",
  target: "fixture",
  details: {},
  correlation_id: external("req"),
});
export async function waitFor(fn: () => Promise<boolean>, max = 60000) {
  const end = Date.now() + max;
  while (!(await fn())) {
    if (Date.now() > end) throw Error("Timed out waiting for relay");
    await delay(100);
  }
}
