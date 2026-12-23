import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import type { PoolClient } from "pg";
import Ajv from "ajv/dist/2020";
import formats from "ajv-formats";
import { active, document } from "@agentforge/email";
import type { Inspect } from "../../src/api/http";
import { closed } from "../../src/api/schema";
import { createApp, operations } from "../../src/app.module";
import { codesOf } from "../../src/api/operation";
import type { Principal } from "../../src/common/auth";
import { Vault } from "../../src/common/crypto";
import { external, internal, uuid } from "../../src/common/ids";
import { configuration, identity } from "../../src/config/config";
import { accountDigest, verify, type AccountEntry, type Fact } from "../../src/db/audit";
import { pool, scoped } from "../../src/db/transaction";
import type { Sealed } from "../../src/mail/queue";
import { Broker } from "../../src/messaging/nats";
import type { ControlEvent } from "../../src/outbox/writer";
import { authenticator, now, service, sink, user } from "../fixtures";
import type { Clock, Issuer } from "../issuer";
import { indexed, uncounted } from "./plans";
import type { SyntheticStore } from "./synthetic-evidence";
export const cfg = configuration(process.env),
  worker = configuration(process.env, "relay"),
  owner = configuration(process.env, "owner"),
  id = identity(process.env);
// The administrator of the server, whom no row policy stops.
export const superuser = { user: "postgres", password: process.env.PG_BOOTSTRAP_PASSWORD! };
const vault = new Vault(cfg.mailSecrets);
// The gateway's own clients, as the provider inside the test process has to know them.
export const parties = {
  web: { id: id.webClient, key: id.clientKey },
  api: { id: id.audience, key: id.apiKey },
  registrar: { id: id.registrarClient, key: id.registrarKey },
};
export { quiet, sink } from "../fixtures";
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
  // Setting a member to undefined takes it away: a session that never proved a second factor.
  readonly session: (changes: Changes) => Asker;
}
type Changes = { readonly [K in keyof Principal]?: Principal[K] | undefined };
export interface Place {
  readonly uuid: string;
  readonly tenant: string;
}
export type Setup = Awaited<ReturnType<typeof setup>>;
interface Options {
  readonly rate?: number;
  // The application signs people in for real, at a provider inside the test process or, with a
  // clock alone, at the local Keycloak. Without either, tests name their callers.
  readonly issuer?: Issuer;
  readonly clock?: Clock;
  // Callers are named even though there is a provider, which then only serves the gateway itself.
  readonly named?: boolean;
  // Evidence to show. Without it the application has no store, as when it is started.
  readonly store?: SyntheticStore;
}
export async function setup(options: Options = {}) {
  const { issuer, clock = issuer?.clock, store } = options;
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
    issuer ? { ...id, issuer: issuer.url, provisioner: "svc-provisioner" } : id,
    {
      ...(clock ? { now: clock.now } : {}),
      ...(clock && !options.named ? {} : { auth: authenticator(process.env, known) }),
      ...(store ? { store } : {}),
      log,
      inspect,
    },
  );
  // Keycloak sends its notices to the configured port.
  await app.listen(clock && !issuer ? cfg.port : 0, "127.0.0.1");
  const baseUrl = await app.getUrl();
  const provisioner = service({ provision: true });
  known.set("provisioner", provisioner);
  const headers = { authorization: "Bearer provisioner" };
  const ready = await fetch(baseUrl + "/readyz");
  if (!ready.ok) await Promise.all([app.close(), issuer?.close()]);
  assert.equal(ready.status, 200, await ready.text());
  const startup = performance.now() - started;
  const db = uncounted(pool(cfg)),
    relayDb = uncounted(pool(worker)),
    admin = uncounted(pool(owner)),
    root = uncounted(pool({ ...owner, db: { ...owner.db, ...superuser } }));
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
      session(changes: Changes) {
        const token = uuid();
        const kept = Object.entries({ ...principal, ...changes }).filter(
          ([, v]) => v !== undefined,
        );
        known.set(token, Object.fromEntries(kept) as unknown as Principal);
        return (method: string, url: string, a?: Ask) => ask(token, method, url, a);
      },
    };
  }
  async function organization(by: Person, name = "Northwind Labs") {
    const slug = "org-" + randomUUID();
    const r = await by.as("POST", "/api/v1/orgs", { body: { name, slug } });
    assert.equal(r.status, 201, JSON.stringify(r.json));
    return {
      ...(r.json as { id: string; tenant_id: string; slug: string; name: string }),
      uuid: internal("org", r.json.id)!,
      tenant: internal("tnt", r.json.tenant_id)!,
      url: "/api/v1/orgs/" + r.json.id,
    };
  }
  // An organization in a state that the API alone cannot produce, such as a suspended one.
  async function seeded(
    by: Person,
    {
      seats = null as number | null,
      status = "active",
      tenantStatus = "active",
      features = ["projects", "service_identities", "cases"],
      quotas = {} as Record<string, number>,
    } = {},
  ) {
    const tenant = uuid(),
      org = uuid(),
      slug = "org-" + randomUUID();
    await scoped(db, cfg, { tenant }, async (tx) => {
      await tx.query(
        "INSERT INTO control.tenants (id,slug,display_name,status) VALUES ($1,$2,'Synthetic',$3)",
        [tenant, "tnt-" + randomUUID(), tenantStatus],
      );
      await tx.query(
        "INSERT INTO control.organizations (id,tenant_id,slug,name,status) VALUES ($1,$2,$3,'Seeded',$4)",
        [org, tenant, slug, status],
      );
      await tx.query(
        `INSERT INTO control.tenant_entitlements
 (tenant_id,plan_code,seat_limit,features,quotas,source,updated_by)
 VALUES ($1,'dev_fixture',$2,$3,$4,'manual_dev','fixture')`,
        [tenant, seats, JSON.stringify(features), quotas],
      );
    });
    const made = {
      id: external("org", org),
      tenant_id: external("tnt", tenant),
      slug,
      name: "Seeded",
      uuid: org,
      tenant,
      url: "/api/v1/orgs/" + external("org", org),
    };
    await join(made, by, "org_owner");
    return made;
  }
  // Puts someone into an organization directly. The invitation tests cover the real way in.
  async function join(org: Place, who: Person, role: string) {
    await scoped(db, cfg, { tenant: org.tenant }, (tx) =>
      tx.query(
        `INSERT INTO control.role_grants
 (id,tenant_id,organization_id,principal_id,role,scope_type,scope_id,granted_by,revision)
 SELECT $1,$2,$3,$4,$5,'organization',$3,$4,coalesce(max(revision),0)+1 FROM control.role_grants
 WHERE scope_type='organization' AND scope_id=$3 AND principal_id=$4`,
        [uuid(), org.tenant, org.uuid, who.id, role],
      ),
    );
    return who;
  }
  // Does what the application cannot, as somebody with full access to the database could. Not even
  // the owner of the tables gets past their policies; only the administrator of the server does.
  const beyond = async (statement: string, values: unknown[] = []) => {
    const { rowCount, rows } = await root.query<Record<string, any>>(statement, values);
    assert.ok(rowCount, statement);
    return rows;
  };
  // The evidence store confirms the scope a case has now. Nothing in the application does this yet.
  const confirm = (id: string) =>
    beyond("UPDATE control.cases SET registered_revision=scope_revision WHERE id=$1", [
      internal("case", id),
    ]);
  // The audit chain of an organization, verified, and the events it announced, in order.
  const trail = (org: { tenant: string }) =>
    scoped(db, cfg, { tenant: org.tenant }, async (tx) => {
      const { rows } = await tx.query(
        "SELECT * FROM control.audit_events WHERE tenant_id=$1 ORDER BY seq",
        [org.tenant],
      );
      assert.ok(verify(rows), "The audit chain is broken");
      return rows;
    });
  // A person's own trail: what they did outside any organization.
  const account = (who: Person) =>
    scoped(db, cfg, { actor: who.id }, async (tx) => {
      const { rows } = await tx.query<AccountEntry & { entry_hash: Buffer }>(
        "SELECT * FROM control.account_events WHERE user_id=$1 ORDER BY seq",
        [who.id],
      );
      let last: Buffer | null = null;
      for (const [i, r] of rows.entries()) {
        assert.equal(r.seq, String(i + 1));
        assert.deepEqual(r.prev_hash, last);
        assert.deepEqual(accountDigest(r), r.entry_hash);
        last = r.entry_hash;
      }
      return rows;
    });
  // The messages waiting for an address, opened as the delivery worker opens them.
  const mails = async (to: string, template?: string) => {
    const { rows } = await relayDb.query<{ id: string; template: string; payload: Buffer }>(
      `SELECT id,template,payload FROM control.mail_messages
 WHERE status='queued' AND created_at>now()-interval '1 hour'
  AND ($1::text IS NULL OR template=$1) ORDER BY created_at,id`,
      [template],
    );
    return rows.flatMap((r) => {
      const content = vault.open<Sealed>("mail", r.id, r.payload);
      if (content?.to.email.toLowerCase() !== to.toLowerCase()) return [];
      // Whatever is queued has to be a message that can be sent as it is.
      assert.ok(active.has(r.template), r.template);
      document(r.template, content.values, content.to);
      return [{ id: r.id, template: r.template, ...content }];
    });
  };
  const events = async (org: { tenant: string }, type?: string) => {
    const { rows } = await relayDb.query<{ event: ControlEvent }>(
      `SELECT event FROM control.outbox_events WHERE tenant_id=$1
 AND ($2::text IS NULL OR event->>'event_type'=$2) ORDER BY occurred_at,id`,
      [org.tenant, type],
    );
    return rows.map((r) => r.event);
  };
  // The relay takes the event that has waited longest. Other suites leave theirs behind, and one that
  // was interrupted has put its own in front, so the latest call goes before every earlier one.
  const first = (tenants: readonly string[]) =>
    relayDb.query(
      "UPDATE control.outbox_events SET available_at=to_timestamp($2) WHERE tenant_id=ANY($1)",
      [tenants, -Date.now() / 1000],
    );
  const create = async (slug: string) => {
    const r = await ask("provisioner", "POST", "/api/v1/tenants", {
      body: { slug, display_name: "Synthetic" },
    });
    assert.equal(r.status, 201, JSON.stringify(r.json));
    const tenant = internal("tnt", r.json.id)!;
    ids.push(tenant);
    return tenant;
  };
  // Everything this setup started or was given ends here, also when a statement is found wanting.
  async function close() {
    await app.close();
    try {
      await indexed(root);
    } finally {
      await Promise.all([
        db.end(),
        relayDb.end(),
        admin.end(),
        root.end(),
        broker.close(),
        monitor.close(),
        issuer?.close(),
      ]);
    }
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
    seeded,
    join,
    beyond,
    confirm,
    store,
    trail,
    account,
    mails,
    events,
    first,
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
// Holds an organization while a request arrives, and lets it go on after the change. This is what
// happens when two people act at the same moment.
export async function meanwhile(
  f: Setup,
  org: Place,
  request: () => Promise<Answer>,
  change: (tx: PoolClient) => Promise<unknown>,
) {
  const held = await f.db.connect();
  try {
    await held.query("BEGIN");
    await held.query("SELECT set_config('app.tenant_id',$1,true)", [org.tenant]);
    const { rows } = await held.query<{ pid: number }>(
      "SELECT pg_backend_pid() AS pid FROM control.organizations WHERE id=$1 FOR UPDATE",
      [org.uuid],
    );
    const answer = request();
    await waitFor(async () => {
      const waiting = "SELECT 1 FROM pg_stat_activity WHERE $1=ANY(pg_blocking_pids(pid))";
      return !!(await f.db.query(waiting, [rows[0]!.pid])).rowCount;
    }, 5000);
    await change(held);
    await held.query("COMMIT");
    return await answer;
  } finally {
    // A test that failed must not leave its lock behind.
    held.release(true);
  }
}
export async function waitFor(fn: () => Promise<boolean>, max = 60000) {
  const end = Date.now() + max;
  while (!(await fn())) {
    if (Date.now() > end) throw Error("Timed out waiting for relay");
    await delay(100);
  }
}
