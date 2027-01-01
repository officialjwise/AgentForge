// What the administration cannot see and cannot do, whatever its code asks for: the database refuses it.
// Each table of the customers stands below. A new one fails this test until somebody has decided here
// what the administration may see of it, and everything that it may not is tried. The process that decides
// about steps is held to a list of its own.
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import type { Pool } from "pg";
import { administration, judging } from "../../src/config/config";
import { pool } from "../../src/db/transaction";
import { uncounted } from "../integration/plans";
import { cfg, superuser, worker } from "../integration/setup";
interface Rights {
  // Columns that it may read and write, separated by spaces.
  readonly sees?: string;
  readonly changes?: string;
  readonly adds?: true;
  readonly deletes?: true;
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
// What the process that decides about steps may see of the older tables: whether somebody and something counts,
// and which role a person has. No name, no address, no token and no hash of one, and it changes nothing. It
// adds its decisions to the trail of an organization.
const judged: Readonly<Record<string, Rights>> = {
  auth_sessions: { sees: "id user_id auth_time not_before revoked_at" },
  audit_events: { sees: "tenant_id seq entry_hash", adds: true },
  migrations: { sees: "name digest applied_at" },
  organizations: { sees: "id tenant_id status" },
  personal_workspaces: { sees: "organization_id tenant_id ended_at" },
  project_environments: { sees: "id tenant_id project_id class" },
  projects: { sees: "id tenant_id status" },
  role_grants: {
    sees: "tenant_id principal_id role scope_type scope_id valid_from valid_until revoked_at",
  },
  tenants: { sees: "id status" },
  users: { sees: "id status sessions_from" },
};
// Its own tables. What it has written down once stays as it is.
const deciding: Readonly<Record<string, Rights>> = {
  active_rules: { sees: "tenant_id rule_id activated_at" },
  // Of a request it can add only an end, and that once.
  approvals: {
    sees: `id tenant_id project_id program_id question_id decision_id effect asked_id action run_id attempt_id
 call_hash shown_hash request hash asked_by approver_role approver_count require_mfa_fresh opened_at expires_at
 closed_as closed_at`,
    changes: "closed_as",
    adds: true,
  },
  asked: {
    sees: `id tenant_id user_id environment_id session_id session_ref mfa_fresh asked_hash asked_at expires_at
 taken_by used_at`,
    changes: "taken_by used_at",
  },
  decisions: {
    sees: "id tenant_id question_id call_hash effect decision decided_at",
    adds: true,
  },
  endings: { sees: "tenant_id attempt_id run_id program_id ended_at", adds: true },
  permissions: {
    sees: "id tenant_id question_id decision_id asked_id call_hash effect given_at expires_at",
    adds: true,
  },
  programs: { sees: "id public_key actions for_itself ended_at" },
  questions: {
    sees: "id tenant_id program_id question_hash ask action outcome code answer answered_at attempt_id",
    adds: true,
  },
  rule_versions: { sees: "id tenant_id bundle_id version hash bundle added_at" },
  // What it has sealed for an approver it cannot read back.
  shown: { sees: "approval_id tenant_id", adds: true, deletes: true },
  things: { sees: "id tenant_id project_id part_of seen_at", adds: true },
  // Who said what, without the reason that somebody gave. It never says anything itself.
  votes: { sees: "id tenant_id approval_id request_hash user_id choice mfa_fresh voted_at" },
};
// What the customer API may do there: write down that somebody asked, show a request, and add what a person says
// about it. It opens no request, ends none and changes nothing.
const asked: Readonly<Record<string, Rights>> = {
  approvals: {
    sees: `id tenant_id project_id action run_id attempt_id call_hash shown_hash request hash asked_by
 approver_role approver_count require_mfa_fresh opened_at expires_at closed_as closed_at`,
  },
  asked: { sees: "id tenant_id user_id asked_at expires_at used_at", adds: true },
  shown: { sees: "approval_id tenant_id sealed expires_at", deletes: true },
  votes: {
    sees: `id tenant_id approval_id request_hash user_id choice reason session_id session_ref mfa_fresh
 decision_id policy_version voted_at`,
    adds: true,
  },
};
// The role that owns the one function with which it locks rows. PostgreSQL wants the right to change a column
// for that, and the row policies refuse the change.
const holding: Readonly<Record<string, Rights>> = {
  "control.auth_sessions": { sees: "id user_id", changes: "id" },
  "control.organizations": { sees: "id tenant_id", changes: "id" },
  "control.project_environments": { sees: "id tenant_id", changes: "id" },
  "control.projects": { sees: "id tenant_id", changes: "id" },
  "control.role_grants": {
    sees: "id tenant_id principal_id scope_type scope_id revoked_at",
    changes: "id",
  },
  "control.tenants": { sees: "id", changes: "id" },
  "control.users": { sees: "id", changes: "id" },
  "policy.active_rules": { sees: "tenant_id", changes: "tenant_id" },
  "policy.approvals": { sees: "id tenant_id approver_count expires_at closed_as", changes: "id" },
};
// It says in which state a request is, so it counts the votes. It holds none of them.
const counting: Readonly<Record<string, Rights>> = {
  "policy.votes": { sees: "tenant_id approval_id choice" },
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
    app = uncounted(pool(cfg)),
    policy = uncounted(pool(judging(process.env)));
  t.after(() => Promise.all([root, admin, app, policy].map((p) => p.end())));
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
  return { root, admin, app, policy, columns };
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
// Holds a role against its list, column by column.
async function hold(db: Pool, name: string, columns: readonly Column[], rights: Rights = nothing) {
  const { sees, changes, adds = false, deletes = false } = rights,
    found = await rightsOf(db, name, columns);
  assert.deepEqual(
    { ...found, sees: found.sees.sort(), changes: found.changes.sort() },
    { sees: words(sees).sort(), changes: words(changes).sort(), adds, deletes },
    name,
  );
}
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
 WHERE r.rolname=ANY('{af_app,af_admin,af_relay,af_policy,af_policy_hold}') AND c.relkind='r'
  AND c.relnamespace=ANY('{control,platform,policy}'::regnamespace[]) AND has_table_privilege(r.oid,c.oid,p)`,
  );
  assert.deepEqual(rows, []);
});
test("the process that decides about steps sees what stands here, and nothing else", async (t) => {
  const { policy, columns } = await open(t);
  const [older, platform, own] = [
    await columns("control"),
    await columns("platform"),
    await columns("policy"),
  ];
  for (const [table, all] of older) await hold(policy, "control." + table, all, judged[table]);
  for (const [table, all] of platform) await hold(policy, "platform." + table, all);
  assert.deepEqual([...own.keys()].sort(), Object.keys(deciding).sort(), "Decide about it here");
  for (const [table, all] of own) await hold(policy, "policy." + table, all, deciding[table]);
});
test("the other processes see of what the one for steps has written what stands here, and nothing else", async (t) => {
  const { admin, app, columns } = await open(t);
  const relay = uncounted(pool(worker));
  t.after(() => relay.end());
  for (const [table, all] of await columns("policy")) {
    await hold(admin, "policy." + table, all);
    // It deletes what nobody has to be shown any more, and sees only when that is.
    const over: Rights = { sees: "approval_id expires_at", deletes: true };
    await hold(relay, "policy." + table, all, table === "shown" ? over : nothing);
    await hold(app, "policy." + table, all, asked[table]);
  }
  const { rows } = await app
    .query(
      "INSERT INTO policy.asked (asked_at,expires_at,taken_by,used_at) VALUES (NULL,NULL,NULL,NULL)",
    )
    .catch((e: { code: string }) => ({ rows: [e.code] }));
  assert.deepEqual(rows, ["42501"], "Only the database says when somebody asked");
});
test("the role that locks rows can do nothing else, and nobody signs in as it", async (t) => {
  const { root, columns } = await open(t);
  const own = { ...cfg.db, ...superuser, options: "-c role=af_policy_hold" };
  const db = uncounted(pool({ db: own }));
  t.after(() => db.end());
  assert.deepEqual((await db.query("SELECT current_user AS role")).rows, [
    { role: "af_policy_hold" },
  ]);
  for (const schema of ["control", "platform", "policy"])
    for (const [table, all] of await columns(schema))
      await hold(db, schema + "." + table, all, { ...holding, ...counting }[schema + "." + table]);
  const { rows } = await root.query(
    `SELECT rolcanlogin,rolinherit,ARRAY(SELECT nspname::text FROM pg_namespace n
  WHERE has_schema_privilege(r.oid,n.oid,'CREATE')) AS creates,
 ARRAY(SELECT concat(relnamespace::regnamespace,'.',relname,' ',polname,' ',polcmd,' ',
  coalesce(pg_get_expr(polwithcheck,polrelid),'-')) FROM pg_policy JOIN pg_class c ON c.oid=polrelid
  WHERE r.oid=ANY(polroles) AND polcmd<>'r' ORDER BY 1) AS changes FROM pg_roles r
 WHERE rolname='af_policy_hold'`,
  );
  assert.deepEqual(rows, [
    {
      rolcanlogin: false,
      rolinherit: true,
      // It could for a moment, while the migration gave it the function.
      creates: [],
      changes: Object.keys(holding)
        .map((table) => table + " holding w false")
        .sort(),
    },
  ]);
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
  const processes = {
    af_app: cfg,
    af_admin: administration(process.env),
    af_relay: worker,
    af_policy: judging(process.env),
  };
  const { rows } = await root.query(
    `SELECT rolname FROM pg_roles r WHERE rolname LIKE 'af\\_%' AND (rolsuper OR rolbypassrls OR rolcreaterole
  OR rolcreatedb OR rolreplication)`,
  );
  assert.deepEqual(rows, []);
  // One role can hand something to another one, which is no process: the migrations give the function that
  // locks rows to its role. The owner of the tables gets none of the rights of that role.
  const { rows: members } = await root.query(
    `SELECT member::regrole::text AS member,roleid::regrole::text AS role,admin_option AS admin,
 inherit_option AS inherits,set_option AS becomes FROM pg_auth_members
 WHERE member::regrole::text LIKE 'af\\_%' OR roleid::regrole::text LIKE 'af\\_%'`,
  );
  assert.deepEqual(members, [
    { member: "af_owner", role: "af_policy_hold", admin: false, inherits: false, becomes: true },
  ]);
  for (const [role, own] of Object.entries(processes)) {
    const db = uncounted(pool(own));
    t.after(() => db.end());
    const { rows } = await db.query<{ role: string }>("SELECT current_user AS role");
    assert.equal(rows[0]!.role, role);
    for (const other of ["postgres", "af_owner", "af_policy_hold", ...Object.keys(processes)])
      if (other !== role) {
        assert.ok(await refused(db, "SET ROLE " + other), `${role} becomes ${other}`);
        // Its password opens nothing but its own role.
        const guess = uncounted(pool({ db: { ...own.db, user: other } }));
        await assert.rejects(guess.query("SELECT 1"), { code: "28P01" }, `${role} as ${other}`);
        await guess.end();
      }
  }
});
test("a function with the rights of another role does one thing each", async (t) => {
  const { root } = await open(t);
  const { rows: all } = await root.query<{ name: string; owner: string; roles: string[] }>(
    `SELECT n.nspname||'.'||p.proname AS name,p.proowner::regrole::text AS owner,
 array(SELECT rolname::text FROM pg_roles r
  WHERE rolname=ANY('{af_app,af_admin,af_relay,af_policy}')
  AND has_function_privilege(r.oid,p.oid,'EXECUTE') ORDER BY 1) AS roles
 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
 WHERE p.prosecdef AND n.nspname=ANY('{control,platform,policy,public}') ORDER BY 1`,
  );
  const owner = "af_policy_hold";
  assert.deepEqual(
    all.filter((f) => f.owner !== "af_owner"),
    [
      // Holds the rows that a decision about a step relies on, with a role that can do nothing else.
      { name: "policy.hold", owner, roles: ["af_policy"] },
      // Holds a request while somebody votes about it.
      { name: "policy.hold_request", owner, roles: ["af_app"] },
      // Says in which state a request is, and says the same to everybody.
      { name: "policy.state_of", owner, roles: ["af_app", "af_policy"] },
    ],
  );
  // The others have the rights of the tables' owner, and answer one question each.
  const rows = all.flatMap(({ owner, ...f }) => (owner === "af_owner" ? [f] : []));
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
