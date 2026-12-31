// Every kind of stored data has a class (SRS section 12.1), and the class decides how it is kept.
import test from "node:test";
import assert from "node:assert/strict";
import matrix from "@agentforge/contracts/authz/permission-matrix.v1.json";
import { operations as administrative } from "../../src/admin/app.module";
import { operations } from "../../src/app.module";
import { pool } from "../../src/db/transaction";
import { events } from "../../src/outbox/events";
import { owner } from "./setup";
interface Column {
  readonly table: string;
  readonly column: string;
  readonly type: string;
  readonly of_table: string | null;
  readonly of_column: string | null;
  readonly forced: boolean;
  readonly app: boolean;
  readonly admin: boolean;
  readonly relay: boolean;
  readonly policy: boolean;
}
// Digests of something that is no secret itself.
const digests = [
  "account_events.entry_hash",
  "account_events.prev_hash",
  "audit_events.entry_hash",
  "audit_events.prev_hash",
  "evidence_access_records.query_hash",
  "idempotency_keys.request_hash",
  "mail_messages.recipient_hash",
  "personal_workspaces.address_hash",
  "platform.approvals.parameters_digest",
  "platform.audit_anchors.entry_hash",
  "platform.audit_events.entry_hash",
  "platform.audit_events.prev_hash",
  "platform.idempotency_keys.request_hash",
  "platform.recoveries.request_hash",
];
test("data classes", async (t) => {
  const db = pool(owner);
  t.after(() => db.end());
  const { rows } = await db.query<Column>(
    `SELECT CASE c.relnamespace WHEN 'control'::regnamespace THEN '' ELSE c.relnamespace::regnamespace||'.' END||c.relname AS table,
 a.attname AS column,format_type(a.atttypid,NULL) AS type,
 obj_description(c.oid,'pg_class') AS of_table,col_description(c.oid,a.attnum) AS of_column,
 c.relrowsecurity AND c.relforcerowsecurity AS forced,
 has_column_privilege('af_app',c.oid,a.attnum,'SELECT') AS app,
 has_column_privilege('af_admin',c.oid,a.attnum,'SELECT') AS admin,
 has_column_privilege('af_relay',c.oid,a.attnum,'SELECT') AS relay,
 has_column_privilege('af_policy',c.oid,a.attnum,'SELECT') AS policy
 FROM pg_class c JOIN pg_attribute a ON a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped
 WHERE c.relnamespace=ANY('{control,platform,policy}'::regnamespace[]) AND c.relkind IN ('r','p')
 ORDER BY 1,a.attnum`,
  );
  const name = (c: Column) => c.table + "." + c.column;
  const secrets = rows.filter((c) => c.of_column?.startsWith("C4"));
  await t.test("every table says which class it holds", () => {
    assert.ok(rows.length > 200);
    for (const c of rows) assert.match(c.of_table ?? "", /^C[1-3]\. [A-Z].*\.$/, c.table);
    for (const c of rows.filter((c) => c.of_column !== null))
      assert.match(c.of_column!, /^C4, (encrypted|hash)\. [A-Z].*\.$/, name(c));
  });
  await t.test("what belongs to a customer or a person is behind row-level security", () => {
    const open = rows.filter((c) => !c.forced).map((c) => c.of_table!.slice(0, 2));
    assert.deepEqual([...new Set(open)], ["C1"]);
  });
  // Binary columns hold what was encrypted or hashed. A new one is a secret or stands in the list.
  await t.test("a secret is stored encrypted or as a hash", () => {
    assert.deepEqual([...new Set(secrets.map((c) => c.type))], ["bytea"]);
    const binary = rows.filter((c) => c.type === "bytea" && !secrets.includes(c)).map(name);
    assert.deepEqual(binary.sort(), digests);
  });
  await t.test("each process reads only the secrets it works with", () => {
    const customers = secrets.filter((c) => !c.table.startsWith("platform."));
    assert.deepEqual(secrets.filter((c) => c.relay).map(name), ["mail_messages.payload"]);
    assert.deepEqual(customers.filter((c) => !c.app).map(name), ["mail_messages.payload"]);
    assert.deepEqual(secrets.filter((c) => c.app && !customers.includes(c)).map(name), []);
    assert.deepEqual(secrets.filter((c) => c.policy).map(name), []);
    // Of customers none, and of the ceremonies and the tickets none either.
    assert.deepEqual(secrets.filter((c) => c.admin).map(name), [
      "platform.auth_sessions.sid_hash",
      "platform.web_sessions.token_hash",
      "platform.web_sessions.tokens",
    ]);
  });
  await t.test("reading a case, its evidence or an audit trail is recorded every time", () => {
    const actions = matrix.actions as Readonly<Record<string, { readonly record: string }>>;
    const restricted = operations.filter((o) => /\b(cases|audit)\b/.test(o.path));
    assert.ok(restricted.length > 20);
    for (const o of restricted) assert.equal(actions[o.action!]!.record, "always", o.id);
    // The administration has no switch for it: every request with a duty leaves an entry. Without one
    // there is nothing but somebody's own account and session.
    for (const o of administrative.filter((o) => o.access === "user" && !o.duty))
      assert.match(o.path, /^\/admin\/v1\/(me|auth\/session|sessions\/current\/revoke)\b/);
  });
  // An event is C2 as long as nobody can write into it what they like.
  await t.test("events carry no free text", () => {
    const strings = (schema: object): object[] =>
      Object.entries(schema).flatMap(([key, value]) =>
        value && typeof value === "object" && key !== "enum"
          ? [...(value.type === "string" ? [value as object] : []), ...strings(value as object)]
          : [],
      );
    for (const [type, { data }] of Object.entries(events)) {
      const found = strings(data);
      assert.ok(found.length > 0, type);
      for (const s of found) assert.ok("pattern" in s || "enum" in s || "const" in s, type);
    }
  });
});
