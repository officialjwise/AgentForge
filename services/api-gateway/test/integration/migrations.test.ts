// A database that already holds data moves to the newest version and keeps everything, and a
// migration that fails leaves it as it was. Each test has a database of its own on the same server.
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { randomUUID } from "node:crypto";
import test, { type TestContext } from "node:test";
import type { Pool } from "pg";
import { sha256 } from "../../src/common/crypto";
import { context } from "../../src/common/correlation/context";
import { external, internal, uuid } from "../../src/common/ids";
import { append, digest, verify, type Entry } from "../../src/db/audit";
import { current, migrate } from "../../src/db/migrate";
import { pool, scoped } from "../../src/db/transaction";
import { Relay } from "../../src/outbox/relay";
import { eventFor, type Published } from "../../src/outbox/writer";
import { at, database } from "./database";
import { cfg, fact, owner, quiet, superuser, worker } from "./setup";
// The files of Phase 3A. Databases exist that stop there.
const former = 3;
const files = readdirSync("migrations")
  .filter((f) => f.endsWith(".sql"))
  .sort();

async function scratch(t: TestContext) {
  const { name, drop } = await database();
  const pools = {
    admin: at(owner, name),
    app: at(cfg, name),
    relay: at(worker, name),
    root: at(owner, name, superuser),
  };
  t.after(async () => {
    await Promise.all(Object.values(pools).map((p) => p.end()));
    await drop();
  });
  return pools;
}
// Every table, column, right, rule and function, as the server lists them.
async function shape(db: Pool) {
  const { rows } = await db.query<{ line: string }>(
    `WITH ours AS (SELECT oid FROM pg_namespace WHERE nspname IN ('control','platform','policy'))
 SELECT concat_ws(' ',nspname,nspacl) AS line FROM pg_namespace WHERE oid IN (SELECT oid FROM ours)
 UNION ALL SELECT concat_ws(' ',relkind,oid::regclass,relacl,relrowsecurity,relforcerowsecurity)
 FROM pg_class WHERE relnamespace IN (SELECT oid FROM ours)
 UNION ALL SELECT concat_ws(' ',attrelid::regclass,attname,atttypid::regtype,attnotnull,attacl)
 FROM pg_attribute JOIN pg_class c ON c.oid=attrelid
 WHERE relnamespace IN (SELECT oid FROM ours) AND relkind='r' AND attnum>0 AND NOT attisdropped
 UNION ALL SELECT concat_ws(' ',conrelid::regclass,conname,pg_get_constraintdef(oid))
 FROM pg_constraint WHERE connamespace IN (SELECT oid FROM ours)
 UNION ALL SELECT concat_ws(' ',schemaname,tablename,policyname,roles,cmd,qual,with_check)
 FROM pg_policies WHERE schemaname IN ('control','platform','policy')
 UNION ALL SELECT concat_ws(' ',oid::regprocedure,proowner::regrole,prosecdef,proconfig,proacl,prosrc)
 FROM pg_proc WHERE pronamespace IN (SELECT oid FROM ours)
 UNION ALL SELECT pg_get_triggerdef(oid) FROM pg_trigger
 WHERE NOT tgisinternal AND tgrelid IN (SELECT oid FROM pg_class WHERE relnamespace IN (SELECT oid FROM ours))
 ORDER BY 1`,
  );
  return rows.map((r) => r.line);
}
const tables = ["tenants", "audit_events", "outbox_events", "inbox_processed", "idempotency_keys"];
async function content(db: Pool) {
  const all = new Map<string, Record<string, unknown>[]>();
  for (const name of tables)
    all.set(name, (await db.query("SELECT * FROM control." + name + " ORDER BY 1,2")).rows);
  return all;
}
// A tenant as Phase 3A stored one: audit entries in the first format, an event that went out, one
// that still waits, and an answer kept for a repeated request.
async function stored(root: Pool, slug: string) {
  const id = uuid(),
    tenant = external("tnt", id);
  await root.query(
    "INSERT INTO control.tenants (id,slug,display_name) VALUES ($1,$2,'Synthetic')",
    [id, slug],
  );
  let last: Buffer | null = null;
  for (const seq of ["1", "2", "3"]) {
    const entry: Entry = {
      tenant_id: id,
      seq,
      actor_id: "svc-provisioner",
      action: "tenant.created",
      target_id: id,
      correlation_id: external("req"),
      occurred_at: new Date(),
      prev_hash: last,
    };
    last = digest(entry);
    await root.query(
      `INSERT INTO control.audit_events
 (tenant_id,seq,actor_id,action,target_id,correlation_id,occurred_at,prev_hash,entry_hash)
 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [...Object.values(entry), last],
    );
  }
  const [sent, waiting] = [eventFor(id, context({})), eventFor(id, context({}))];
  for (const [event, published] of [
    [sent, new Date()],
    [waiting, null],
  ] as const)
    await root.query(
      "INSERT INTO control.outbox_events (id,tenant_id,event,published_at) VALUES ($1,$2,$3,$4)",
      [internal("evt", event.event_id), id, event, published],
    );
  await root.query(
    "INSERT INTO control.inbox_processed (tenant_id,consumer,event_id) VALUES ($1,'fixture',$2)",
    [id, internal("evt", sent.event_id)],
  );
  await root.query(
    `INSERT INTO control.idempotency_keys
 (scope_key,idem_key,request_hash,response_status,response_body,expires_at)
 VALUES ($1,$2,$3,201,$4,now()+interval '1 day')`,
    ["synthetic", randomUUID(), sha256(slug), { id: tenant }],
  );
  return { id, waiting: waiting.event_id };
}

test("a database from Phase 3A keeps everything it holds and goes on", async (t) => {
  const { admin, app, relay, root } = await scratch(t);
  await migrate(admin, former);
  assert.equal(await current(admin), false);
  const tenants = [await stored(root, "alpha"), await stored(root, "beta")];
  const before = await content(root);
  await migrate(admin);
  assert.equal(await current(admin), true);
  const after = await content(root);
  for (const [name, rows] of before) {
    assert.equal(after.get(name)!.length, rows.length, name);
    for (const [i, row] of rows.entries())
      for (const [column, value] of Object.entries(row))
        assert.deepEqual(after.get(name)![i]![column], value, name + "." + column);
  }
  // Each tenant still sees its own entries only, and its chain continues in the second format.
  for (const { id } of tenants) {
    const chain = await scoped(app, cfg, { tenant: id }, async (tx) => {
      await append(tx, id, fact("tenant.upgraded"));
      return (await tx.query("SELECT * FROM control.audit_events ORDER BY seq")).rows;
    });
    assert.deepEqual(
      chain.map((e) => e.format),
      [1, 1, 1, 2],
    );
    assert.ok(verify(chain));
  }
  // What still waited goes out as it was written.
  const published: Published[] = [];
  const publish = async (e: Published) => void published.push(e);
  const delivery = new Relay(relay, worker, { publish }, quiet);
  while (await delivery.step());
  assert.deepEqual(
    published.map((e) => e.event_id).sort(),
    tenants.map((one) => one.waiting).sort(),
  );
});

test("organizations from before personal workspaces stay managed", async (t) => {
  const { admin, app, root } = await scratch(t);
  await migrate(admin, files.indexOf("0015_personal_workspaces.sql"));
  // Somebody who was alone all along, and a case of theirs that looks back without a limit.
  const [tenant, organization, person, inquiry] = [uuid(), uuid(), uuid(), uuid()] as const;
  const at = { tenant, actor: person };
  await scoped(app, cfg, at, async (tx) => {
    const user = "INSERT INTO control.users (id,issuer,subject,email,email_verified,name) VALUES";
    await tx.query(user + " ($1,'https://issuer.test','alone','ama@example.test',true,'Ama')", [
      person,
    ]);
    await tx.query("INSERT INTO control.tenants (id,slug,display_name) VALUES ($1,'alone','A')", [
      tenant,
    ]);
    await tx.query(
      "INSERT INTO control.organizations (id,tenant_id,slug,name) VALUES ($1,$2,'alone','A')",
      [organization, tenant],
    );
    const grant = `INSERT INTO control.role_grants
 (id,tenant_id,organization_id,principal_id,role,scope_type,scope_id,granted_by) VALUES`;
    await tx.query(grant + " ($1,$2,$3,$4,'org_owner','organization',$3,$4)", [
      ...[uuid(), tenant, organization, person],
    ]);
    await tx.query(
      `INSERT INTO control.cases (id,tenant_id,organization_id,title,created_by)
 VALUES ($1,$2,$3,'Old',$4)`,
      [inquiry, tenant, organization, person],
    );
    await tx.query(
      `INSERT INTO control.case_scopes (tenant_id,case_id,revision,status,purpose,source_ids,
 changed_by,decision_id,policy_version) VALUES ($1,$2,1,'open','exercise','{a}',$3,'pdc_x','x')`,
      [tenant, inquiry, person],
    );
    await tx.query(grant + " ($1,$2,$3,$4,'case_lead','case',$5,$4)", [
      ...[uuid(), tenant, organization, person, inquiry],
    ]);
  });
  await migrate(admin);
  assert.equal((await root.query("SELECT 1 FROM control.personal_workspaces")).rowCount, 0);
  // The evidence store has never heard of the case, so somebody has to tell it.
  const waiting = "SELECT case_id,tenant_id,vault_id,tries,due_at<=now() AS due";
  assert.deepEqual((await root.query(waiting + " FROM control.vault_cases")).rows, [
    { case_id: inquiry, tenant_id: tenant, vault_id: null, tries: 0, due: true },
  ]);
  await scoped(app, cfg, at, async (tx) => {
    const { rows } = await tx.query(
      `SELECT control.sealed($1) AS sealed,array_agg(role ORDER BY role) AS roles
 FROM control.role_grants WHERE revoked_at IS NULL`,
      [inquiry],
    );
    assert.deepEqual(rows, [{ sealed: false, roles: ["case_lead", "org_owner"] }]);
  });
  // Nothing can make it one afterwards.
  const personal = `INSERT INTO control.personal_workspaces
 (organization_id,tenant_id,owner_id,address_hash) VALUES ($1,$2,$3,$4)`;
  await assert.rejects(
    scoped(app, cfg, at, (tx) =>
      tx.query(personal, [organization, tenant, person, sha256("ama@example.test")]),
    ),
    /row-level security policy/,
  );
});

test("what the evidence store was asked before is still on record", async (t) => {
  const { admin, root } = await scratch(t);
  await migrate(admin, files.indexOf("0028_questions_before_answers.sql"));
  const [tenant, organization, person, inquiry, access] = Array.from({ length: 5 }, () => uuid()),
    digest = "sha256:" + "a".repeat(64);
  for (const [text, values] of [
    [
      `INSERT INTO control.users (id,issuer,subject,email,email_verified,name)
 VALUES ($1,'https://issuer.test','one','ama@example.test',true,'Ama')`,
      [person],
    ],
    ["INSERT INTO control.tenants (id,slug,display_name) VALUES ($1,'one','A')", [tenant]],
    [
      "INSERT INTO control.organizations (id,tenant_id,slug,name) VALUES ($1,$2,'one','A')",
      [organization, tenant],
    ],
    [
      `INSERT INTO control.cases (id,tenant_id,organization_id,title,created_by)
 VALUES ($1,$2,$3,'Old',$4)`,
      [inquiry, tenant, organization, person],
    ],
    [
      `INSERT INTO control.case_scopes (tenant_id,case_id,revision,status,purpose,source_ids,
 changed_by,decision_id,policy_version) VALUES ($1,$2,1,'open','exercise','{a}',$3,'pdc_x','x')`,
      [tenant, inquiry, person],
    ],
    [
      `INSERT INTO control.vault_case_answers (request_id,tenant_id,case_id,vault_id,operation,try,
 revision,digest,result,code,held_version,held_digest,custody_id) VALUES
 ($1,$3,$4,'vault-a','case_scope.register',1,1,$5,'failed','lock_timeout',NULL,NULL,NULL),
 ($2,$3,$4,'vault-a','case_scope.register',2,1,$5,'confirmed',NULL,'1',$5,'cus_a')`,
      [uuid(), uuid(), tenant, inquiry, digest],
    ],
    [
      `INSERT INTO control.evidence_access_records (tenant_id,access_id,case_id,scope_revision,
 operation,query,query_hash,purpose,actor_type,actor_id,client_id,decision_id,policy_version,
 correlation_id,vault_id) VALUES ($1,$2,$3,1,'evidence.list','{}',$4,'exercise','user',$5,'web',
 'pdc_y','x','req_x','vault-a')`,
      [tenant, access, inquiry, sha256("{}"), person],
    ],
    [
      `INSERT INTO control.vault_statements (tenant_id,access_id,attempt,try,statement_id,vault_id,
 result,code,custody_id,process_end,process_exit,duration_ms) VALUES
 ($1,$2,1,1,$3,'vault-a','failed','another_vault',NULL,'not_started',NULL,0),
 ($1,$2,1,3,$3,'vault-a','recorded',NULL,'cus_b','exited',0,12)`,
      [tenant, access, uuid()],
    ],
  ] as const)
    await root.query(text, [...values]);
  const answers = `request_id,tenant_id,case_id,vault_id,operation,try,revision,digest,result,code,
 held_version,held_digest,conflict_id,custody_id,answered_at`;
  const ends = `tenant_id,access_id,attempt,try,statement_id,vault_id,result,code,custody_id,
 process_end,process_exit,duration_ms,finished_at`;
  const all = async (columns: string, from: string) =>
    (await root.query(`SELECT ${columns} FROM control.${from} ORDER BY try`)).rows;
  const before = [
    await all(answers + ",answered_at AS asked_at", "vault_case_answers"),
    await all(ends + ",finished_at AS asked_at", "vault_statements"),
  ];
  assert.deepEqual(
    before.map((rows) => rows.length),
    [2, 2],
  );
  await migrate(admin);
  // Nobody wrote down when it was asked. What was lost before stays lost: the second statement.
  assert.deepEqual(
    [
      await all(
        answers + ",asked_at",
        "vault_case_requests JOIN control.vault_case_answers USING (request_id,tenant_id,case_id,vault_id)",
      ),
      await all(
        ends + ",asked_at",
        "vault_statement_requests JOIN control.vault_statements USING (request_id,tenant_id,access_id,attempt)",
      ),
    ],
    before,
  );
});

// Who may do what with the older tables, columns, functions and schemas, and which rows they are shown.
// Nothing of it may change for a role that was there before the process that decides about steps.
async function rights(db: Pool, schemas: readonly string[] = ["control", "platform", "public"]) {
  const { rows } = await db.query<{ role: string; line: string }>(
    `WITH ours AS (SELECT oid,nspname,nspowner,nspacl FROM pg_namespace
  WHERE nspname=ANY($1)),
 tables AS (SELECT * FROM pg_class WHERE relnamespace IN (SELECT oid FROM ours) AND relkind IN ('r','p','S','v')),
 given AS (
  SELECT 'schema '||nspname AS name,a.* FROM ours,
   aclexplode(coalesce(nspacl,acldefault('n',nspowner))) a
  UNION ALL SELECT 'table '||t.oid::regclass,a.* FROM tables t,
   aclexplode(coalesce(relacl,acldefault('r',relowner))) a
  UNION ALL SELECT 'column '||t.oid::regclass||'.'||attname,a.* FROM tables t
   JOIN pg_attribute c ON c.attrelid=t.oid AND NOT attisdropped,aclexplode(attacl) a
  UNION ALL SELECT 'function '||p.oid::regprocedure,a.* FROM pg_proc p,
   aclexplode(coalesce(proacl,acldefault('f',proowner))) a WHERE pronamespace IN (SELECT oid FROM ours))
 SELECT grantee::regrole::text AS role,concat_ws(' ',name,privilege_type,is_grantable,'by',
  grantor::regrole) AS line FROM given
 UNION ALL SELECT who::regrole::text,concat_ws(' ','policy',t.oid::regclass,polname,polcmd,polpermissive,
  pg_get_expr(polqual,polrelid),'|',pg_get_expr(polwithcheck,polrelid))
  FROM pg_policy JOIN tables t ON t.oid=polrelid,unnest(polroles) who
 UNION ALL SELECT relowner::regrole::text,concat_ws(' ','owns',oid::regclass,relrowsecurity,
  relforcerowsecurity) FROM tables
 UNION ALL SELECT proowner::regrole::text,concat_ws(' ','owns',oid::regprocedure,prosecdef,proconfig,
  md5(prosrc)) FROM pg_proc WHERE pronamespace IN (SELECT oid FROM ours)
 ORDER BY 1,2`,
    [schemas],
  );
  return rows;
}
// What the owner of the tables is really shown while an organization and a person are set, and what it could
// lock. A policy that was meant for one function would show here.
async function shown(admin: Pool, tenant: string, actor: string) {
  const all: Record<string, readonly number[]> = {};
  for (const table of [
    "tenants",
    "organizations",
    "projects",
    "project_environments",
    "role_grants",
    "users",
    "auth_sessions",
    "personal_workspaces",
    "audit_events",
  ])
    all[table] = await scoped(admin, cfg, { tenant, actor }, async (tx) => {
      const from = "SELECT 1 FROM control." + table;
      return [(await tx.query(from)).rowCount!, (await tx.query(from + " FOR SHARE")).rowCount!];
    });
  return all;
}
// Somebody with a role, a session, a project and its environment, as the API stores them.
async function filled(root: Pool, slug: string) {
  const { id: tenant } = await stored(root, slug),
    [person, organization, project] = [uuid(), uuid(), uuid()] as const;
  for (const [text, values] of [
    [
      `INSERT INTO control.users (id,issuer,subject,email,email_verified,name)
 VALUES ($1,'https://issuer.test',$2,$2||'@example.test',true,'Ama')`,
      [person, slug],
    ],
    [
      `INSERT INTO control.auth_sessions (id,user_id,issuer,sid_hash,client_id,auth_time)
 VALUES ($1,$2,'https://issuer.test',$3,'forge-web',now())`,
      [uuid(), person, sha256(slug)],
    ],
    [
      "INSERT INTO control.organizations (id,tenant_id,slug,name) VALUES ($1,$2,$3,'A')",
      [organization, tenant, slug],
    ],
    [
      `INSERT INTO control.projects (id,tenant_id,organization_id,slug,name,created_by)
 VALUES ($1,$2,$3,$4,'Atlas',$5)`,
      [project, tenant, organization, slug, person],
    ],
    [
      `INSERT INTO control.project_environments (id,tenant_id,project_id,name,class)
 VALUES ($1,$2,$3,'development','development')`,
      [uuid(), tenant, project],
    ],
    [
      `INSERT INTO control.role_grants
 (id,tenant_id,organization_id,principal_id,role,scope_type,scope_id,granted_by)
 VALUES ($1,$2,$3,$4,'org_owner','organization',$3,$4)`,
      [uuid(), tenant, organization, person],
    ],
  ] as const)
    await root.query(text, [...values]);
  return { tenant, person };
}
const deciding = files.indexOf("0030_decisions_about_steps.sql");
test("the process that decides about steps changes nobody else's rights", async (t) => {
  const { admin, root } = await scratch(t);
  await migrate(admin, deciding);
  const { tenant, person } = await filled(root, "alpha");
  const before = await rights(root),
    owner = await shown(admin, tenant, person);
  await migrate(admin, deciding + 1);
  const after = await rights(root);
  const lines = (all: typeof before) => all.map((r) => r.role + ": " + r.line);
  const [old, now] = [new Set(lines(before)), new Set(lines(after))];
  assert.ok(old.size > 500);
  for (const role of ["af_app", "af_admin", "af_relay", "af_owner"])
    assert.ok(
      before.some((r) => r.role === role),
      role,
    );
  assert.deepEqual(
    [...old].filter((line) => !now.has(line)),
    [],
    "Nothing is taken away or changed",
  );
  const added = after.filter((r) => !old.has(r.role + ": " + r.line));
  assert.deepEqual([...new Set(added.map((r) => r.role))].sort(), ["af_policy", "af_policy_hold"]);
  assert.deepEqual(await shown(admin, tenant, person), owner);
});
test("the header of that file names every older table on which somebody waits", async (t) => {
  const { admin, root } = await scratch(t);
  await migrate(admin, deciding);
  const sql = readFileSync("migrations/" + files[deciding], "utf8");
  const tx = await admin.connect();
  try {
    await tx.query("BEGIN");
    await tx.query(sql);
    const { rows } = await root.query<{ name: string; mode: string }>(
      `SELECT DISTINCT c.relname AS name,mode FROM pg_locks l JOIN pg_class c ON c.oid=l.relation
 WHERE l.database=(SELECT oid FROM pg_database WHERE datname=current_database()) AND c.relkind='r'
  AND c.relnamespace=ANY('{control,platform}'::regnamespace[])
  AND mode=ANY('{ShareLock,ShareRowExclusiveLock,ExclusiveLock,AccessExclusiveLock}') ORDER BY 1`,
    );
    const everybody = rows.filter((r) => r.mode === "AccessExclusiveLock").map((r) => r.name),
      others = rows.map((r) => r.name).filter((name) => !everybody.includes(name));
    const header = sql.slice(0, sql.indexOf("SET LOCAL"));
    const [, named = ""] = /everybody waits for them meanwhile: ([\s\S]+?)\./.exec(header) ?? [];
    assert.deepEqual(named.match(/[a-z_]{4,}/g)?.sort(), everybody.sort());
    assert.deepEqual(others, []);
  } finally {
    await tx.query("ROLLBACK");
    tx.release();
  }
});
test("that file gives up if somebody uses one of the tables, and can be run again", async (t) => {
  const { admin, root } = await scratch(t);
  await migrate(admin, deciding);
  await filled(root, "alpha");
  const all = async () => [await shape(root), await rights(root), await content(root)];
  const before = await all();
  // Once somebody holds each of the tables for longer than the file waits.
  for (const table of ["tenants", "users", "auth_sessions", "role_grants", "audit_events"]) {
    const reader = await root.connect();
    try {
      await reader.query("BEGIN");
      await reader.query("SELECT 1 FROM control." + table);
      const from = performance.now();
      await assert.rejects(migrate(admin), { code: "55P03", migration: files[deciding] }, table);
      const waited = performance.now() - from;
      assert.ok(waited > 900 && waited < 5000, `${table}: ${waited} ms`);
    } finally {
      await reader.query("ROLLBACK");
      reader.release();
    }
    assert.deepEqual(await all(), before, table);
    assert.equal(await current(admin), false);
  }
  // Once its connection is cut off while it waits.
  const reader = await root.connect();
  try {
    await reader.query("BEGIN");
    await reader.query("SELECT 1 FROM control.audit_events");
    const cut = assert.rejects(migrate(admin), { code: "57P01", migration: files[deciding] });
    let ended = 0;
    for (const until = performance.now() + 900; !ended && performance.now() < until;)
      ended = (
        await root.query(
          `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname=current_database()
 AND usename='af_owner' AND wait_event_type='Lock'`,
        )
      ).rowCount!;
    assert.equal(ended, 1, "It was waiting");
    await cut;
  } finally {
    await reader.query("ROLLBACK");
    reader.release();
  }
  assert.deepEqual(await all(), before);
  await migrate(admin);
  assert.equal(await current(admin), true);
  assert.deepEqual(await content(root), before[2]);
  // A second time it has nothing to do.
  const done = await all();
  await migrate(admin);
  assert.deepEqual(await all(), done);
});

const voting = files.indexOf("0031_requests_and_votes.sql");
// A step that somebody asked for and a question about it, as they were stored before there were requests.
async function earlier(root: Pool) {
  const { tenant, person } = await filled(root, "alpha"),
    program = "svc_" + "0".repeat(26),
    hash = "sha256:" + "0".repeat(64);
  for (const [text, values] of [
    [
      "INSERT INTO policy.programs (id,name,public_key,actions) VALUES ($1,'synthetic',$2,'{run.create}')",
      [program, "A".repeat(43)],
    ],
    [
      `INSERT INTO policy.asked (id,tenant_id,user_id,session_id,session_ref,mfa_fresh,asked_hash)
 VALUES ($1,$2,$3,$4,$5,true,$6)`,
      [uuid(), tenant, person, uuid(), "a".repeat(43), hash],
    ],
    [
      `INSERT INTO policy.questions (id,tenant_id,program_id,question_hash,ask,action,outcome,answer,answered_at)
 VALUES ($1,$2,$3,$4,'now','run.create','denied','{}',now())`,
      ["qst_" + "0".repeat(26), tenant, program, hash],
    ],
  ] as const)
    await root.query(text, [...values]);
  const kept = async () =>
    (
      await root.query(
        `SELECT to_jsonb(a) AS row FROM policy.asked a UNION ALL
 SELECT to_jsonb(q)-'attempt_id' FROM policy.questions q`,
      )
    ).rows;
  return { kept };
}
test("requests and votes give nobody more in the older tables, and take nothing away", async (t) => {
  const { admin, root } = await scratch(t);
  await migrate(admin, voting);
  const { kept } = await earlier(root);
  const [before, own, rows] = [await rights(root), await rights(root, ["policy"]), await kept()];
  assert.ok(before.length > 500);
  await migrate(admin, voting + 1);
  assert.deepEqual(await rights(root), before);
  const lines = (all: typeof own) => all.map((r) => r.role + ": " + r.line);
  const now = new Set(lines(await rights(root, ["policy"])));
  assert.deepEqual(
    lines(own).filter((line) => !now.has(line)),
    [],
    "Nothing is taken away or changed",
  );
  // What the new rights are stands in test/administration/boundary.test.ts, column by column.
  const old = new Set(lines(own));
  const added = [...now].filter((line) => !old.has(line)).map((line) => line.split(":")[0]!);
  assert.deepEqual([...new Set(added)].sort(), [
    "af_app",
    "af_owner",
    "af_policy",
    "af_policy_hold",
    "af_relay",
  ]);
  assert.equal(rows.length, 2);
  assert.deepEqual(await kept(), rows);
});
test("the header of that file names every older table that it holds", async (t) => {
  const { admin, root } = await scratch(t);
  await migrate(admin, voting);
  const sql = readFileSync("migrations/" + files[voting], "utf8");
  const tx = await admin.connect();
  try {
    await tx.query("BEGIN");
    await tx.query(sql);
    const { rows } = await root.query<{ name: string; everybody: boolean }>(
      `SELECT n.nspname||'.'||c.relname AS name,bool_or(mode='AccessExclusiveLock') AS everybody
 FROM pg_locks l JOIN pg_class c ON c.oid=l.relation JOIN pg_namespace n ON n.oid=c.relnamespace
 WHERE l.database=(SELECT oid FROM pg_database WHERE datname=current_database()) AND c.relkind='r'
  AND n.nspname=ANY('{control,platform,policy}')
  AND mode=ANY('{ShareLock,ShareRowExclusiveLock,ExclusiveLock,AccessExclusiveLock}')
 GROUP BY 1 ORDER BY 1`,
    );
    const header = sql.slice(0, sql.indexOf("SET LOCAL")).replace(/\n-- /g, " ");
    const named = (sentence: RegExp) =>
      sentence
        .exec(header)?.[1]!
        .match(/(control|platform|policy)\.[a-z_]+/g)
        ?.sort();
    assert.deepEqual(
      named(/Everybody waits for (.+?) meanwhile/),
      rows.filter((r) => r.everybody).map((r) => r.name),
    );
    assert.deepEqual(
      named(/Whoever writes to (.+?) waits/),
      rows.filter((r) => !r.everybody).map((r) => r.name),
    );
  } finally {
    await tx.query("ROLLBACK");
    tx.release();
  }
});
test("and it gives up if somebody writes to one of them, and can be run again", async (t) => {
  const { admin, root } = await scratch(t);
  await migrate(admin, voting);
  const { kept } = await earlier(root);
  const all = async () => [
    await shape(root),
    await rights(root),
    await rights(root, ["policy"]),
    await content(root),
    await kept(),
  ];
  const before = await all();
  const busy = async (table: string, work: () => Promise<void>) => {
    const writer = await root.connect();
    try {
      await writer.query("BEGIN");
      await writer.query("LOCK TABLE " + table + " IN ROW EXCLUSIVE MODE");
      await work();
    } finally {
      await writer.query("ROLLBACK");
      writer.release();
    }
    assert.deepEqual(await all(), before, table);
    assert.equal(await current(admin), false);
  };
  for (const table of [
    "policy.asked",
    "policy.questions",
    "policy.programs",
    "policy.decisions",
    "control.tenants",
    "control.projects",
    "control.users",
  ])
    await busy(table, async () => {
      const from = performance.now();
      await assert.rejects(migrate(admin), { code: "55P03", migration: files[voting] }, table);
      const waited = performance.now() - from;
      assert.ok(waited > 900 && waited < 5000, `${table}: ${waited} ms`);
    });
  // Once its connection is cut off while it waits for the last of them.
  await busy("policy.decisions", async () => {
    const cut = assert.rejects(migrate(admin), { code: "57P01", migration: files[voting] });
    let ended = 0;
    for (const until = performance.now() + 900; !ended && performance.now() < until;)
      ended = (
        await root.query(
          `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname=current_database()
 AND usename='af_owner' AND wait_event_type='Lock'`,
        )
      ).rowCount!;
    assert.equal(ended, 1, "It was waiting");
    await cut;
  });
  await migrate(admin);
  assert.equal(await current(admin), true);
  assert.deepEqual([await content(root), await kept()], before.slice(3));
  const done = await all();
  await migrate(admin);
  assert.deepEqual(await all(), done);
});

// Whoever installs the platform gets no account and no role by doing so (FR-ADM-001).
test("the administration starts with nobody in it", async (t) => {
  const { admin, root } = await scratch(t);
  await migrate(admin);
  for (const table of ["users", "role_grants", "bootstrap_tokens", "recoveries", "audit_events"]) {
    const { rows } = await root.query("SELECT count(*)::int AS n FROM platform." + table);
    assert.deepEqual(rows, [{ n: 0 }], table);
  }
});

test("a migration that fails halfway changes nothing, and the next run completes it", async (t) => {
  const { admin, root } = await scratch(t);
  await migrate(admin, former);
  await stored(root, "alpha");
  const before = [await shape(root), await content(root)];
  // In the way of a late file, so that the ones before it have already run.
  await root.query("CREATE TABLE control.cases ()");
  await assert.rejects(migrate(admin), /relation "cases" already exists/);
  await root.query("DROP TABLE control.cases");
  assert.deepEqual([await shape(root), await content(root)], before);
  assert.equal(await current(admin), false);
  await migrate(admin);
  assert.equal(await current(admin), true);
});

test("runners that start together apply every file once", async (t) => {
  const { admin, root } = await scratch(t);
  await Promise.all([migrate(admin), migrate(admin), migrate(admin)]);
  const { rows } = await root.query("SELECT name FROM control.migrations ORDER BY name");
  assert.deepEqual(
    rows.map((r) => r.name),
    files,
  );
});

test("a program refuses a database that is newer than itself", async (t) => {
  const { admin } = await scratch(t);
  await migrate(admin);
  await admin.query("INSERT INTO control.migrations (name,digest) VALUES ('9999_later.sql','x')");
  await assert.rejects(current(admin), /Incompatible/);
  await assert.rejects(migrate(admin), /Incompatible/);
});
