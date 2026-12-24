// The administration API in a test. It runs next to the customer API on the same database, as it does
// in reality, with its own role, secrets and callers.
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { appendFileSync } from "node:fs";
import { createAdministration, operations } from "../../src/admin/app.module";
import { columns, firstBroken, publish, type Row } from "../../src/admin/audit";
import type { Role } from "../../src/admin/authz/engine";
import { SupportService } from "../../src/admin/support/support.service";
import { Governance } from "../../src/admin/governance";
import { isDocumented } from "../../src/admin/trail/document";
import { Copies } from "../../src/admin/worker/copies";
import type { Operation } from "../../src/api/operation";
import type { Principal } from "../../src/common/auth";
import { Vault } from "../../src/common/crypto";
import { external, uuid } from "../../src/common/ids";
import {
  administration,
  ceremonies,
  configuration,
  staff as staffOf,
} from "../../src/config/config";
import type { Staff } from "../../src/config/config";
import { pool } from "../../src/db/transaction";
import type { Sealed } from "../../src/mail/queue";
import { active, document } from "@agentforge/email";
import { authenticator, sink, user } from "../fixtures";
import { Clock, type Issuer } from "../issuer";
import { asking, type Answer, type Ask, type Asker } from "../integration/asking";
import { indexed, uncounted } from "../integration/plans";
import { quiet, superuser, worker } from "../integration/setup";
export const shared = administration(process.env),
  id = staffOf(process.env);
const owner = configuration(process.env, "owner");
export const parties = {
  web: { id: id.webClient, key: id.clientKey },
  api: { id: id.audience, key: id.apiKey },
  registrar: { id: "forge-none", key: id.apiKey },
  device: ceremonies(process.env).client,
};
const { inspect, operationAt, through } = asking(operations);
const vault = new Vault(id.mailSecrets);
type Changes = { readonly [K in keyof Principal]?: Principal[K] | undefined };
export interface Colleague {
  readonly id: string;
  readonly wire: string;
  readonly email: string;
  readonly name: string;
  readonly principal: Principal;
  readonly as: Asker;
  readonly session: (changes: Changes) => Asker;
}
export type Bureau = Awaited<ReturnType<typeof bureau>>;
export interface Options {
  readonly clock?: Clock;
  // People sign in for real, at a provider inside the test process or at the local Keycloak.
  readonly issuer?: Issuer;
  readonly real?: boolean;
  readonly factor?: Staff["factor"];
  // What the owner of the platform would have decided. Every number in these tests is invented.
  readonly decided?: Partial<Staff["decided"]>;
}
export async function bureau(options: Options = {}) {
  const { issuer, clock = issuer?.clock ?? new Clock(), real = !!issuer } = options;
  const known = new Map<string, Principal>();
  const lines: string[] = [];
  const log = sink((line) => {
    lines.push(line);
    if (line.includes("http.internal_error")) process.stderr.write(line);
  });
  const app = await createAdministration(
    { ...shared, callerRate: 100000, visitorRate: 100000, rate: 1000000 },
    {
      ...id,
      factor: options.factor ?? "phishing_resistant",
      decided: { ...id.decided, ...options.decided },
      ...(issuer ? { issuer: issuer.url } : {}),
    },
    {
      now: clock.now,
      ...(real ? {} : { auth: authenticator(process.env, known) }),
      log,
      inspect,
    },
  );
  await app.listen(real && !issuer ? id.port : 0, "127.0.0.1");
  const baseUrl = await app.getUrl();
  const root = uncounted(pool({ db: { ...owner.db, ...superuser } })),
    db = uncounted(pool(shared));
  const send = through(app);
  const ask: typeof send = async (token, method, url, a) => {
    const answer = await send(token, method, url, a),
      op = operationAt(method, url);
    if (op?.duty) await entered(op, answer);
    return answer;
  };
  // Whatever the platform matrix decides stands in the trail: that it was done, or that it was refused.
  // scripts/audited.mjs compares what was seen here with the contract.
  async function entered({ id: operation }: Operation, { status, code, headers }: Answer) {
    const refused = /^(auth\.(forbidden|step_up_required)|policy\..+|(tenant|approval)\..+)$/.test(
      code ?? "",
    );
    if ((status >= 300 && !refused) || headers["idempotent-replayed"] === "true") return;
    const { rows } = await root.query<{ outcome: string }>(
      "SELECT outcome FROM platform.audit_events WHERE correlation_id=$1",
      [headers["x-request-id"]],
    );
    // Whoever comes too late to decide is refused, and the entry says how the request ended.
    const no = ["denied", "cancelled", "expired"];
    assert.ok(
      rows.some((r) => (refused ? no.includes(r.outcome) : r.outcome !== "denied")),
      `${operation} answered ${status} ${code ?? ""} and left ${JSON.stringify(rows)}`,
    );
    const line = { run: process.ppid, operation, refused };
    appendFileSync("coverage/audited.ndjson", JSON.stringify(line) + "\n");
  }
  // Does what no process may, as the administrator of the server.
  const beyond = async (statement: string, values: unknown[] = []) => {
    const { rowCount, rows } = await root.query<Record<string, any>>(statement, values);
    assert.ok(rowCount, statement);
    return rows;
  };
  // Somebody with these roles, as if a ceremony had given them. A real grant takes two others.
  async function colleague(roles: readonly Role[] = [], name = "Esi Boateng"): Promise<Colleague> {
    const principal = user({
      client: id.webClient,
      mfaAt: clock.seconds,
      authTime: clock.seconds,
      acr: "phr",
      session: uuid(),
      webSession: uuid(),
    });
    const email = principal.id + "@staff.example.test";
    await beyond(
      `INSERT INTO platform.users (id,issuer,subject,email,email_verified,name,first_signed_in_at)
 VALUES ($1,$2,$3,$4,true,$5,now())`,
      [principal.id, issuer?.url ?? id.issuer, randomUUID(), email, name],
    );
    // The browser in which they are signed in. Whoever signs in for real brings one.
    if (!real) await signedIn(principal);
    for (const role of roles) await appoint(principal.id, role);
    known.set(principal.id, principal);
    return {
      id: principal.id,
      wire: external("stf", principal.id),
      email,
      name,
      principal,
      // The factor is always fresh here, however far the clock was moved.
      as: (method: string, url: string, a?: Ask) => {
        known.set(principal.id, { ...principal, mfaAt: clock.seconds });
        return ask(principal.id, method, url, a);
      },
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
  async function signedIn({ id: person, session, webSession }: Principal) {
    await beyond(
      `INSERT INTO platform.auth_sessions (id,user_id,issuer,sid_hash,client_id)
 VALUES ($1,$2,$3,$4,$5)`,
      [session, person, id.issuer, randomBytes(32), id.webClient],
    );
    await beyond(
      `INSERT INTO platform.web_sessions
 (id,token_hash,session_id,user_id,access_expires_at,auth_time,idle_seconds,expires_at)
 VALUES ($1,$2,$3,$4,now()+interval '5 minutes',now(),900,now()+interval '8 hours')`,
      [webSession, randomBytes(32), session, person],
    );
  }
  async function appoint(
    person: string,
    role: Role,
    expires: Date | null = null,
    origin: "bootstrap" | "recovery" = "bootstrap",
  ) {
    const grant = uuid();
    await beyond(
      `INSERT INTO platform.role_grants (id,user_id,role,origin,reason,granted_at,expires_at)
 VALUES ($1,$2,$3,$6,'Synthetic staff of a test',$4,$5)`,
      [grant, person, role, new Date(clock.now() - 1000), expires, origin],
    );
    return grant;
  }
  // Nobody holds a role any more, whatever other tests left behind, one person can act alone as on the
  // first day, and no period was ever decided. The rules of the tables forbid this to everybody else.
  async function empty() {
    const c = await root.connect();
    try {
      await c.query("BEGIN");
      await c.query("SET LOCAL session_replication_role=replica");
      await c.query(
        "UPDATE platform.role_grants SET revoked_at=now(),revoke_reason='End of a test' WHERE revoked_at IS NULL",
      );
      await c.query("DELETE FROM platform.single_operator_ends");
      await c.query("DELETE FROM platform.owner_decisions");
      await c.query("DELETE FROM platform.recovery_settings");
      await c.query("COMMIT");
    } finally {
      c.release();
    }
  }
  // The settings are the built-in ones again, and no request about one waits. No process can make a
  // revision go away.
  async function reset() {
    const c = await root.connect();
    try {
      await c.query("BEGIN");
      await c.query("SET LOCAL session_replication_role=replica");
      await c.query(
        "UPDATE platform.approvals SET state='cancelled',closed_at=now() WHERE target_type='setting' AND closed_at IS NULL",
      );
      await c.query("DELETE FROM platform.setting_revisions");
      await c.query("DELETE FROM control.platform_settings");
      await c.query("COMMIT");
    } finally {
      c.release();
    }
  }
  // The minutely work of the administration process.
  async function due() {
    await app.get(Governance).due();
    await app.get(SupportService).due();
  }
  // The whole trail, verified from its beginning.
  async function trail(after = 0) {
    const { rows } = await root.query<Row>(
      `SELECT ${columns} FROM platform.audit_events ORDER BY seq`,
    );
    const entries = rows.map((r) => ({
      ...publish(r),
      entry_hash: "sha256:" + r.entry_hash.toString("hex"),
    }));
    assert.equal(firstBroken(entries), undefined, "The platform's chain is broken");
    // An export would leave out what nobody has described.
    for (const e of entries) assert.ok(isDocumented(e.details), JSON.stringify(e.details));
    return entries.filter((e) => e.sequence > after);
  }
  const last = async () => (await trail()).at(-1)?.sequence ?? 0;
  // The messages waiting for an address, opened as the delivery worker opens them.
  async function mails(to: string, template?: string) {
    const { rows } = await root.query<{ id: string; template: string; payload: Buffer }>(
      `SELECT id,template,payload FROM control.mail_messages
 WHERE status='queued' AND created_at>now()-interval '1 hour'
  AND ($1::text IS NULL OR template=$1) ORDER BY created_at,id`,
      [template],
    );
    return rows.flatMap((r) => {
      const content = vault.open<Sealed>("mail", r.id, r.payload);
      if (content?.to.email.toLowerCase() !== to.toLowerCase()) return [];
      assert.ok(active.has(r.template), r.template);
      document(r.template, content.values, content.to);
      return [{ id: r.id, template: r.template, ...content }];
    });
  }
  async function close() {
    await app.close();
    try {
      await indexed(root);
    } finally {
      await Promise.all([root.end(), db.end(), issuer?.close()]);
    }
  }
  return {
    app,
    baseUrl,
    clock,
    known,
    lines,
    db,
    root,
    ask,
    beyond,
    colleague,
    appoint,
    empty,
    reset,
    due,
    trail,
    last,
    mails,
    close,
  };
}
// Nothing waits any more, whatever other tests left behind.
export async function idle(f: Pick<Bureau, "root">) {
  for (const statement of [
    "UPDATE control.outbox_events SET published_at=now(),dead_lettered_at=NULL WHERE published_at IS NULL",
    "DELETE FROM control.mail_messages WHERE status IN ('queued','failed')",
    "UPDATE platform.trail_records SET available_at=now() WHERE delivered_at IS NULL",
    "UPDATE platform.provider_jobs SET state='done',finished_at=now() WHERE state<>'done'",
    "DELETE FROM control.processes",
  ])
    await f.root.query(statement);
  // What was only said to be there would be missing in every later comparison.
  const relay = pool(worker),
    copies = new Copies(relay, worker, quiet);
  while (await copies.step());
  await relay.end();
}
// The first day of a platform, which no process can bring back. What other tests left goes away in an
// order that leaves nothing pointing nowhere.
export async function firstDay(f: Pick<Bureau, "root">) {
  const c = await f.root.connect();
  try {
    await c.query("BEGIN");
    await c.query("SET LOCAL session_replication_role=replica");
    for (const table of [
      "single_operator_ends",
      "recoveries",
      "bootstrap_tokens",
      "role_grants",
      "owner_decisions",
      "recovery_settings",
    ])
      await c.query("DELETE FROM platform." + table);
    await c.query("COMMIT");
  } finally {
    c.release();
  }
}
