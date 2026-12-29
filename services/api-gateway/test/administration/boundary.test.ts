// What the administration cannot see and cannot do, whatever its code asks for: the database refuses it.
// Each table of the customers stands below. A new one fails this test until somebody has decided here
// what the administration may see of it, and everything that it may not is tried.
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import type { Pool } from "pg";
import { administration } from "../../src/config/config";
import { pool } from "../../src/db/transaction";
import { uncounted } from "../integration/plans";
import { cfg, superuser, worker } from "../integration/setup";
interface Rights {
  // Columns that it may read and write, separated by spaces.
  readonly sees?: string;
  readonly changes?: string;
  readonly adds?: true;
}
const nothing: Rights = {};
const customers: Readonly<Record<string, Rights>> = {
  // What customers write, and their evidence.
  case_handovers: nothing,
  case_scopes: nothing,
  cases: nothing,
  evidence_access_open: nothing,
  evidence_access_outcomes: nothing,
  evidence_access_records: nothing,
  evidence_export_requests: nothing,
  evidence_verifications: nothing,
  project_environments: nothing,
  projects: nothing,
  setting_revisions: nothing,
  vault_case_answers: nothing,
  vault_case_requests: nothing,
  vault_cases: nothing,
  vault_statement_requests: nothing,
  vault_statements: nothing,
  vault_statements_due: nothing,
  team_members: nothing,
  teams: nothing,
  // Their own audit trails and events. The relay process adds the records of the platform.
  account_events: nothing,
  audit_events: nothing,
  inbox_processed: nothing,
  outbox_events: { adds: true },
  event_sequences: { sees: "subject tenant_id last", changes: "last", adds: true },
  // Secrets, and who may sign in as a program.
  idempotency_keys: nothing,
  invitations: nothing,
  organization_identity_providers: nothing,
  service_identities: nothing,
  web_sessions: {
    sees: "id session_id user_id ended_at",
    changes: "tokens refreshing_until ended_at end_reason",
  },
  // Which accounts people had at the provider before a reset. The trail of the platform says it too.
  former_accounts: nothing,
  // Who the customers are, as far as an account or an organization has to be looked after.
  auth_sessions: {
    sees: "id user_id client_id first_seen_at last_seen_at revoked_at",
    changes: "revoked_at revoke_reason",
  },
  organizations: { sees: "id tenant_id slug name status created_at" },
  personal_workspaces: { sees: "organization_id tenant_id ended_at" },
  role_grants: {
    sees: "tenant_id organization_id principal_id role scope_type valid_until since revoked_at",
  },
  tenant_entitlements: { sees: "tenant_id plan_code seat_limit valid_until" },
  tenants: {
    sees: "id slug display_name status created_at updated_at",
    changes: "status updated_at",
  },
  users: {
    sees: "id email email_verified name display_name time_zone status revision created_at updated_at sessions_from",
    changes: "status revision updated_at sessions_from",
  },
  // What the platform says to customers and asks of them.
  mail_messages: {
    sees: "id template tenant_id user_id recipient_hash dedupe_key status created_at finished_at staff_id",
    changes: "payload status finished_at",
    adds: true,
  },
  notices: {
    sees: "id kind title message starts_at ends_at withdrawn_at created_at",
    changes: "withdrawn_at",
    adds: true,
  },
  support_grants: {
    sees: `id tenant_id organization_id kind state scope_type project_id resource staff_id staff_name purpose
 minutes requested_at lapses_at decided_by decided_at expires_at ended_at ended_by approval_id tell_at
 delay_reason told_at told_tried_at revision`,
    changes: "state ended_at ended_by told_at told_tried_at revision",
    adds: true,
  },
  support_reads: nothing,
  // The platform's own.
  migrations: { sees: "name digest applied_at" },
  platform_settings: {
    sees: "key revision value updated_at",
    changes: "revision value updated_at",
    adds: true,
  },
  evidence_store_state: {
    sees: "one looked_at usable listens unverified verified_at",
  },
  processes: {
    sees: "id kind started_at seen_at stopped_at",
    changes: "seen_at stopped_at",
    adds: true,
  },
};
// What customers write themselves, the names of people and programs included.
const written = [
  "case_handovers",
  "case_scopes",
  "cases",
  "evidence_access_open",
  "evidence_access_outcomes",
  "evidence_access_records",
  "evidence_export_requests",
  "evidence_verifications",
  "invitations",
  "organization_identity_providers",
  "organizations",
  "personal_workspaces",
  "project_environments",
  "projects",
  "role_grants",
  "service_identities",
  "setting_revisions",
  "team_members",
  "teams",
  "tenant_entitlements",
];
// What the relay process may see of that all the same. It tells the evidence store which evidence belongs to
// a case, and writes down that the store has confirmed it and its sources. No title, no description, and
// nobody's name.
const relayed: Readonly<Record<string, Rights>> = {
  cases: {
    sees: "id tenant_id scope_revision registered_revision sources_verified_revision",
    changes: "registered_revision sources_verified_revision",
  },
  case_scopes: {
    sees: "tenant_id case_id revision status purpose source_ids ingested_from ingested_until evidence_ranges decision_id policy_version",
  },
};
// Tables of the platform to which the administration adds, and in which it never changes anything.
const final = [
  "audit_anchors",
  "audit_events",
  "audit_exports",
  "data_requests",
  "evidence_submissions",
  "owner_decisions",
  "provider_jobs",
  "setting_revisions",
  "single_operator_ends",
  "trail_records",
];
// Columns of the platform that the administration cannot read.
const unseen: Readonly<Record<string, string>> = {
  bootstrap_tokens:
    "id token_hash roles reason created_at expires_at redeemed_at redeemed_by person",
  recoveries: "request_hash grant_id",
  // Whose key and whose addresses a recovery had. Only the commands need to know.
  recovery_settings: "revision anchor contacts adopted_at audit_id",
  support_tickets: "token_hash session_id session_ref",
};
const words = (text = "") => text.split(/\s+/).filter(Boolean);
interface Column {
  readonly table: string;
  readonly column: string;
}
async function open(t: TestContext) {
  const root = uncounted(pool({ db: { ...cfg.db, ...superuser } })),
    admin = uncounted(pool(administration(process.env))),
    app = uncounted(pool(cfg));
  t.after(() => Promise.all([root, admin, app].map((p) => p.end())));
  const columns = async (schema: string) => {
    const { rows } = await root.query<Column>(
      `SELECT c.relname AS table,a.attname AS column FROM pg_class c JOIN pg_attribute a ON a.attrelid=c.oid
 WHERE c.relnamespace=$1::regnamespace AND c.relkind IN ('r','p','v','m','f') AND a.attnum>0
  AND NOT a.attisdropped ORDER BY 1,a.attnum`,
      [schema],
    );
    const tables = new Map<string, Column[]>();
    for (const r of rows) tables.set(r.table, [...(tables.get(r.table) ?? []), r]);
    return tables;
  };
  return { root, admin, app, columns };
}
// Whether the role is refused, and nothing else was wrong with the statement.
const refused = async (db: Pool, text: string) => {
  const code = await db.query(text).then(
    () => "allowed",
    (e: { code?: string }) => e.code,
  );
  return code === "42501";
};
// What a role is let do with a table, one statement for every column.
async function rightsOf(db: Pool, name: string, columns: readonly Column[]) {
  const may = async (text: (column: string) => string) => {
    const found: string[] = [];
    for (const { column } of columns)
      if (!(await refused(db, text(`"${column}"`)))) found.push(column);
    return found;
  };
  return {
    sees: await may((c) => `SELECT ${c} FROM ${name} LIMIT 0`),
    changes: await may((c) => `UPDATE ${name} SET ${c}=NULL WHERE false`),
    // Asking for the plan of a statement needs the same rights as running it.
    adds: !(await refused(db, `EXPLAIN INSERT INTO ${name} DEFAULT VALUES`)),
    deletes: !(await refused(db, `DELETE FROM ${name} WHERE false`)),
  };
}
const none = { sees: [], changes: [], adds: false, deletes: false };
test("the administration sees of the customers' tables what stands here, and nothing else", async (t) => {
  const { admin, columns } = await open(t);
  const tables = await columns("control");
  assert.deepEqual(
    [...tables.keys()].sort(),
    Object.keys(customers).sort(),
    "Decide about it here",
  );
  for (const [table, all] of tables) {
    const { sees, changes, adds = false } = customers[table]!;
    const found = await rightsOf(admin, "control." + table, all);
    assert.deepEqual(
      { ...found, sees: found.sees.sort(), changes: found.changes.sort(), adds },
      { sees: words(sees).sort(), changes: words(changes).sort(), adds, deletes: false },
      table,
    );
  }
});
test("the customers' process sees nothing of the platform's tables", async (t) => {
  const { app, columns } = await open(t);
  const tables = await columns("platform");
  assert.ok(tables.size > 20);
  for (const [table, all] of tables)
    assert.deepEqual(await rightsOf(app, "platform." + table, all), none, table);
});
test("the relay process sees of what customers write the scopes of their cases, and nothing else", async (t) => {
  const { root, columns } = await open(t);
  const relay = uncounted(pool(worker));
  t.after(() => relay.end());
  const tables = await columns("control");
  for (const table of written) {
    const { sees, changes } = relayed[table] ?? nothing;
    const found = await rightsOf(relay, "control." + table, tables.get(table)!);
    assert.deepEqual(
      { ...found, sees: found.sees.sort(), changes: found.changes.sort() },
      { ...none, sees: words(sees).sort(), changes: words(changes).sort() },
      table,
    );
  }
  // And no process can empty a table, or tie something of its own to one.
  const { rows } = await root.query<{ found: string }>(
    `SELECT r.rolname||' '||c.relname||' '||p AS found FROM pg_roles r,pg_class c,
  unnest('{TRUNCATE,REFERENCES,TRIGGER}'::text[]) p
 WHERE r.rolname=ANY('{af_app,af_admin,af_relay}') AND c.relkind='r'
  AND c.relnamespace=ANY('{control,platform}'::regnamespace[]) AND has_table_privilege(r.oid,c.oid,p)`,
  );
  assert.deepEqual(rows, []);
});
test("what the administration has written stays as it is", async (t) => {
  const { admin, columns } = await open(t);
  const tables = await columns("platform");
  for (const table of final) {
    const found = await rightsOf(admin, "platform." + table, tables.get(table)!);
    assert.deepEqual([found.changes, found.deletes], [[], false], table);
  }
  // It deletes nothing but answers to repeated requests, and never sees what lets somebody in.
  for (const [table, all] of tables) {
    const { deletes, sees } = await rightsOf(admin, "platform." + table, all);
    assert.equal(deletes, table === "idempotency_keys", table);
    const hidden = all.map((c) => c.column).filter((c) => !sees.includes(c));
    assert.deepEqual(hidden, words(unseen[table]), table);
  }
});
test("no process can become another one", async (t) => {
  const { root } = await open(t);
  const processes = { af_app: cfg, af_admin: administration(process.env), af_relay: worker };
  const { rows } = await root.query(
    `SELECT rolname FROM pg_roles r WHERE rolname LIKE 'af\\_%' AND (rolsuper OR rolbypassrls OR rolcreaterole
  OR rolcreatedb OR rolreplication OR EXISTS (SELECT 1 FROM pg_auth_members WHERE member=r.oid))`,
  );
  assert.deepEqual(rows, []);
  for (const [role, own] of Object.entries(processes)) {
    const db = uncounted(pool(own));
    t.after(() => db.end());
    const { rows } = await db.query<{ role: string }>("SELECT current_user AS role");
    assert.equal(rows[0]!.role, role);
    for (const other of ["postgres", "af_owner", ...Object.keys(processes)])
      if (other !== role) {
        assert.ok(await refused(db, "SET ROLE " + other), `${role} becomes ${other}`);
        // Its password opens nothing but its own role.
        const guess = uncounted(pool({ db: { ...own.db, user: other } }));
        await assert.rejects(guess.query("SELECT 1"), { code: "28P01" }, `${role} as ${other}`);
        await guess.end();
      }
  }
});
test("a function with the rights of the tables' owner answers one question each", async (t) => {
  const { root } = await open(t);
  const { rows } = await root.query<{ name: string; roles: string[] }>(
    `SELECT n.nspname||'.'||p.proname AS name,array(SELECT rolname::text FROM pg_roles r
  WHERE rolname=ANY('{af_app,af_admin,af_relay}') AND has_function_privilege(r.oid,p.oid,'EXECUTE')
  ORDER BY 1) AS roles
 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
 WHERE p.prosecdef AND n.nspname=ANY('{control,platform,public}') ORDER BY 1`,
  );
  assert.deepEqual(rows, [
    // Whether an organization has a project with this ID.
    { name: "control.project_of", roles: ["af_admin"] },
    // How much waits in each queue, and for how long.
    { name: "control.queues", roles: ["af_admin"] },
    // What the ticket of a member of staff opens.
    { name: "control.support_ticket", roles: ["af_app"] },
    // How many questions about evidence got no answer in the last day.
    { name: "control.unanswered_evidence_questions", roles: ["af_admin"] },
  ]);
});
