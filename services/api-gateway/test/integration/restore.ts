// A backup counts once it has been restored. The database of the disposable stack is saved, its
// server is deleted together with the volume, and a new server gets the backup. Everything has to be
// there again, and the API process that was running all along goes on with it.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Letter } from "@agentforge/email";
import { createApp } from "../../src/app.module";
import { Vault } from "../../src/common/crypto";
import { internal } from "../../src/common/ids";
import { delivery } from "../../src/config/config";
import { migrate } from "../../src/db/migrate";
import { Courier } from "../../src/mail/courier";
import { Relay } from "../../src/outbox/relay";
import type { Published } from "../../src/outbox/writer";
import { activate } from "../../src/policy/owner.main";
import { administration } from "../administration/drill";
import { account, issuer } from "../issuer";
import { Browser } from "./browser";
import { cfg, id, parties, quiet, setup, waitFor, worker, type Setup } from "./setup";
import { compose, docker, start } from "./stack";
import { requested, world } from "./world";
const project = process.env.COMPOSE_PROJECT_NAME ?? "";
const { sender } = delivery({ ...process.env, MAIL_DELIVERY: "smtp" })!;
// Row policies hold back everybody but the administrator of the server, so only they can save it.
const inside = (program: string, args: readonly string[], input?: Buffer) =>
  compose(["exec", "-T", "postgres", program, "-U", "postgres", ...args], input);
const backup = () => inside("pg_dump", ["--format=custom", "agentforge"]);
// The same as text. The server leaves out needless parentheses once it has read a rule back.
const text = () =>
  inside("pg_dump", ["--restrict-key=drill", "agentforge"])
    .toString()
    .replace(/^ +CONSTRAINT \w+ CHECK .*$/gm, (rule) => rule.replace(/[()]/g, ""));
const restore = (saved: Buffer) =>
  inside("pg_restore", ["--dbname=agentforge", "--exit-on-error", "--single-transaction"], saved);

// Every table gets a row in this run, also those that nothing else in the drill writes to.
async function complete(f: Setup, tenant: string) {
  const record = "SELECT tenant_id,access_id,attempt",
    records = "FROM control.evidence_access_records WHERE tenant_id=$1";
  for (const statement of [
    `INSERT INTO control.setting_revisions (tenant_id,organization_id,key,revision,value,changed_by)
 SELECT tenant_id,organization_id,'invitation.expiry',1,'3',created_by
 FROM control.projects WHERE tenant_id=$1 RETURNING 1`,
    `INSERT INTO control.organization_identity_providers
 (id,tenant_id,organization_id,type,issuer,domain)
 SELECT id,tenant_id,id,'oidc','https://idp.test','northwind.test'
 FROM control.organizations WHERE tenant_id=$1 RETURNING 1`,
    `INSERT INTO control.former_accounts (issuer,subject,user_id,job_id,connected)
 SELECT 'https://idp.test',gen_random_uuid(),created_by,gen_random_uuid(),'{google}'
 FROM control.projects WHERE tenant_id=$1 LIMIT 1 RETURNING 1`,
    `INSERT INTO control.inbox_processed (tenant_id,consumer,event_id)
 VALUES ($1,'drill',gen_random_uuid()) RETURNING 1`,
    `INSERT INTO control.evidence_access_open (tenant_id,access_id,attempt)
 ${record} ${records} RETURNING 1`,
    `INSERT INTO control.evidence_verifications
 (tenant_id,access_id,attempt,verdict,summary,report_digest)
 ${record},'pass','{}','sha256:'||repeat('0',64) ${records} RETURNING 1`,
    `INSERT INTO control.vault_statements_due
 (tenant_id,access_id,attempt,statement_id,code,due_at)
 ${record},gen_random_uuid(),'drill',now()+interval '1 day' ${records} RETURNING 1`,
    `INSERT INTO control.vault_statement_requests
 (request_id,tenant_id,access_id,attempt,try,statement_id,vault_id)
 SELECT gen_random_uuid(),tenant_id,access_id,attempt,1,gen_random_uuid(),'vault-drill'
 ${records} RETURNING 1`,
    `INSERT INTO control.vault_statements
 (request_id,tenant_id,access_id,attempt,result,code,process_end,duration_ms)
 SELECT request_id,tenant_id,access_id,attempt,'failed','drill','not_started',0
 FROM control.vault_statement_requests WHERE tenant_id=$1 AND vault_id='vault-drill' RETURNING 1`,
    // It names no organization, so it takes none here either.
    `INSERT INTO control.evidence_store_state (vault_id,usable,listens,unverified)
 SELECT 'vault-drill',true,true,0 WHERE $1::uuid IS NOT NULL RETURNING 1`,
    `INSERT INTO control.vault_cases (case_id,tenant_id)
 SELECT id,tenant_id FROM control.cases WHERE tenant_id=$1 ON CONFLICT DO NOTHING RETURNING 1`,
    `INSERT INTO control.vault_case_requests
 (request_id,tenant_id,case_id,vault_id,operation,try,revision,digest)
 SELECT gen_random_uuid(),tenant_id,case_id,'vault-drill','case_scope.register',1,revision,
 'sha256:'||repeat('0',64) FROM control.case_scopes WHERE tenant_id=$1 RETURNING 1`,
    `INSERT INTO control.vault_case_answers
 (request_id,tenant_id,case_id,vault_id,result,held_version,held_digest)
 SELECT request_id,tenant_id,case_id,vault_id,'confirmed',revision::text,digest
 FROM control.vault_case_requests WHERE tenant_id=$1 AND vault_id='vault-drill' RETURNING 1`,
    // One step with everything that a permission leads back to. Its program and a request are there already.
    `INSERT INTO policy.asked
 (id,tenant_id,user_id,session_id,session_ref,mfa_fresh,asked_hash,taken_by,used_at)
 SELECT gen_random_uuid(),tenant_id,created_by,gen_random_uuid(),repeat('a',43),true,
 'sha256:'||repeat('0',64),'drill',now() FROM control.projects WHERE tenant_id=$1 LIMIT 1 RETURNING 1`,
    `INSERT INTO policy.things (id,tenant_id,project_id)
 SELECT 'wsp_00000000000000000000000000',tenant_id,id FROM control.projects
 WHERE tenant_id=$1 LIMIT 1 RETURNING 1`,
    `INSERT INTO policy.questions
 (id,tenant_id,program_id,question_hash,ask,action,outcome,answer,answered_at)
 VALUES ('qst_00000000000000000000000000',$1,'svc_00000000000000000000000000',
 'sha256:'||repeat('0',64),'now','run.create','permission','{}',now()) RETURNING 1`,
    `INSERT INTO policy.decisions (id,tenant_id,question_id,call_hash,effect,decision,decided_at)
 VALUES (gen_random_uuid(),$1,'qst_00000000000000000000000000','sha256:'||repeat('0',64),'allow','{}',
 now()) RETURNING 1`,
    `INSERT INTO policy.permissions
 (id,tenant_id,question_id,decision_id,asked_id,call_hash,given_at,expires_at)
 SELECT gen_random_uuid(),d.tenant_id,d.question_id,d.id,a.id,d.call_hash,now(),
 now()+interval '60 seconds' FROM policy.decisions d JOIN policy.asked a USING (tenant_id)
 WHERE d.tenant_id=$1 AND d.effect='allow' AND a.taken_by='drill' RETURNING 1`,
    `INSERT INTO policy.endings (tenant_id,attempt_id,run_id,program_id)
 VALUES ($1,'att_00000000000000000000000000','run_00000000000000000000000000',
 'svc_00000000000000000000000000') RETURNING 1`,
  ])
    await f.beyond(statement, [tenant]);
  const tables = await f.beyond(
    `SELECT schemaname||'.'||tablename AS name FROM pg_tables
 WHERE schemaname IN ('control','platform','policy')`,
  );
  let rows = 0;
  for (const { name } of tables) {
    const [counted] = await f.beyond("SELECT count(*)::int AS n FROM " + name);
    assert.ok(counted!.n, name + " is empty, so restoring it would prove nothing");
    rows += counted!.n;
  }
  return { tables: tables.length, rows };
}
function same(before: string, after: string) {
  if (before === after) return;
  const [a, b] = [before.split("\n"), after.split("\n")];
  const at = a.findIndex((line, i) => line !== b[i]);
  // The line itself may hold a secret of the synthetic accounts.
  throw Error(`The restored database differs from line ${at + 1} on (${a.length}, ${b.length})`);
}

async function main() {
  assert.match(project, /-test$/, "Only a disposable stack may lose its database");
  const idp = await issuer(parties);
  const f = await setup({ issuer: idp });
  const readiness = () => f.app.inject({ url: "/readyz" });
  let staff: Awaited<ReturnType<typeof administration>> | undefined;
  try {
    const other = await world(f);
    // One that began as a personal workspace, for the tables that only such an organization fills.
    await world(f, { converted: true });
    staff = await administration(f, other);
    await staff.before();
    const browser = new Browser(f, idp),
      ama = account({ name: "Ama Mensah" });
    await browser.signIn(ama, {}, { second: true });
    const order = {
      key: randomUUID(),
      body: { name: "Northwind Labs", slug: "drill-" + randomUUID() },
    };
    const made = await browser.ask("POST", "/api/v1/orgs", order);
    assert.equal(made.status, 201, JSON.stringify(made.json));
    const url = "/api/v1/orgs/" + made.json.id,
      org = { tenant: internal("tnt", made.json.tenant_id)! };
    // Somebody asked for a step there, and whoever is signed in agrees to it.
    const harbour = await browser.ask("POST", url + "/projects", {
      key: randomUUID(),
      body: { name: "Harbour", slug: "harbour" },
    });
    assert.equal(harbour.status, 201, JSON.stringify(harbour.json));
    const step = await requested(
      f,
      {
        ...org,
        tenant_id: made.json.tenant_id,
        project: internal("prj", harbour.json.id)!,
      },
      other.member,
    );
    const approval = `${url}/approvals/${step.id}`;
    const agreed = await browser.ask("POST", approval + "/agree", {
      key: randomUUID(),
      body: { request_hash: step.hash },
    });
    assert.deepEqual([agreed.status, agreed.json.status], [200, "agreed"]);
    const chain = (await f.trail(org)).length,
      waiting = (await f.events(org)).map((e) => e.event_id);
    const [welcome] = await f.mails(ama.email, "account.welcome");
    assert.ok(chain && waiting.length && welcome);
    // Somebody else, who signs out once the backup has been made.
    const kofi = new Browser(f, idp);
    await kofi.signIn(account({ name: "Kofi Boateng" }));
    await activate(f.admin);
    const size = await complete(f, other.tenant);

    const saved = backup(),
      before = text(),
      former = kofi.copy();
    const out = await kofi.ask("POST", "/api/v1/sessions/current/revoke");
    assert.deepEqual([out.status, out.json.end_session_url], [200, null]);
    await staff.after();
    compose(["rm", "--stop", "--force", "postgres"]);
    docker(["volume", "rm", project + "_postgres_data"]);
    start("postgres");
    // A new server knows the roles and nothing else, and nobody takes it for the old one.
    await waitFor(async () => (await readiness()).json().failed?.join() === "migrations");
    const from = performance.now();
    restore(saved);
    const ms = Math.round(performance.now() - from);
    same(before, text());

    await waitFor(async () => (await readiness()).statusCode === 200);
    // The owner of the tables may still change them.
    await migrate(f.admin);
    // The browser is still signed in: its cookie and the sealed tokens belong to the same keys.
    assert.equal((await browser.ask("GET", url)).json.name, "Northwind Labs");
    assert.equal((await browser.ask("GET", other.url)).status, 404);
    // Whoever agreed to a step before has agreed to it now, and once.
    const { json: request } = await browser.ask("GET", approval);
    assert.deepEqual(
      [request.status, request.content_status, request.votes.length],
      ["agreed", "available", 1],
    );
    // The backup knows nothing of the sign-out, but the identity provider does. A process that starts
    // now has to ask it.
    const next = await createApp(
      cfg,
      { ...id, issuer: idp.url, provisioner: "svc-provisioner" },
      { now: idp.clock.now, log: quiet },
    );
    const seen = async ({ session }: Browser) => {
      const cookie = "__Host-af_session=" + session;
      return (await next.inject({ url: "/api/v1/auth/session", headers: { cookie } })).statusCode;
    };
    assert.deepEqual([await seen(browser), await seen(former)], [200, 401]);
    await next.close();
    // A request that is sent again gets its first answer, and nothing happens twice.
    const again = await browser.ask("POST", "/api/v1/orgs", order);
    assert.equal(again.headers["idempotent-replayed"], "true");
    assert.deepEqual(again.json, made.json);
    // New entries continue the audit chain. Reading it verifies it from the start.
    const created = await browser.ask("POST", url + "/projects", {
      body: { name: "Storefront", slug: "storefront" },
    });
    assert.equal(created.status, 201, JSON.stringify(created.json));
    assert.ok((await f.trail(org)).length > chain);
    await staff.restored();
    // What was waiting goes out.
    const events: Published[] = [],
      letters: Letter[] = [];
    await f.first([org.tenant]);
    await f.beyond("UPDATE control.mail_messages SET available_at=$2 WHERE id=$1", [
      welcome.id,
      new Date(0),
    ]);
    const relay = new Relay(
      f.relayDb,
      worker,
      { publish: async (e) => void events.push(e) },
      quiet,
    );
    const transport = { send: async (letter: Letter) => void letters.push(letter) };
    for (const _ of await f.events(org)) await relay.step();
    await new Courier(f.relayDb, new Vault(cfg.mailSecrets), transport, sender, quiet).step();
    for (const event of waiting) assert.equal(events.filter((e) => e.event_id === event).length, 1);
    assert.deepEqual(
      letters.map((letter) => [letter.id, letter.to.address]),
      [[welcome.id, ama.email]],
    );
    console.log("restored", { ...size, backup_kib: Math.ceil(saved.length / 1024), ms });
  } catch (e) {
    // Closing needs the database too, and its failure would hide this one.
    console.error(e);
    process.exitCode = 1;
  } finally {
    await staff?.close();
    await f.close();
  }
}
void main();
