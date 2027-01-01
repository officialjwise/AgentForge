// A program that asks whether a step may happen, and everything it can name: people with roles and sessions,
// a project, its environments and the record that somebody asked.
import assert from "node:assert/strict";
import { generateKeyPairSync, randomBytes, type KeyObject } from "node:crypto";
import table from "@agentforge/contracts/policy/actions.v1.json";
import type {
  Answer,
  EndingAnswer,
  EnvironmentClass,
  LookAnswer,
  Permission,
  Question,
} from "@agentforge/contracts/policy/v1";
import {
  actions,
  answerIn,
  asking as fingerprint,
  canonical,
  contentHash,
  loadBundle,
  permissionIn,
  prepare,
} from "@agentforge/policy-engine";
import { SignJWT } from "jose";
import { external, internal, uuid } from "../../src/common/ids";
import { judging } from "../../src/config/config";
import { pool, scoped } from "../../src/db/transaction";
import { createPolicy, type Options } from "../../src/policy/app.module";
import { activate, addProgram } from "../../src/policy/owner.main";
import { audience, digest, kind } from "../../src/policy/programs";
import { sink } from "../fixtures";
import { uncounted } from "./plans";
import { cfg, owner as tables, setup, superuser, type Person, type Setup } from "./setup";
const wide = { depth: 40, bytes: 4 * 1024 * 1024, values: 100_000 };
export const text = (value: unknown) => canonical(value, wide);
// The contract does not ask for a version 7 of the runtime's IDs, and these are of that kind all the same.
export const thing = (prefix: string) => prefix + external("evt").slice(3);
export interface Program {
  readonly id: string;
  readonly key: KeyObject;
}
export interface Sent {
  readonly program?: Program;
  // What stands in the token instead of what belongs there.
  readonly claims?: Readonly<Record<string, unknown>>;
  readonly header?: Readonly<Record<string, string>>;
  readonly key?: KeyObject;
  readonly type?: string;
  readonly authorization?: string | null;
}
type Path = "questions" | "looks" | "endings";
export type Steps = Awaited<ReturnType<typeof steps>>;
export type Scene = Awaited<ReturnType<Steps["scene"]>>;
export type Change = Partial<Record<keyof Question, unknown>>;
export async function steps(options: Options = {}) {
  const f: Setup = await setup();
  await activate(f.admin);
  const root = uncounted(pool({ db: { ...tables.db, ...superuser } }));
  const lines: string[] = [];
  // The clock of the process, which a test can put forward. The database has its own.
  const clock = { ahead: 0, now: () => Date.now() + clock.ahead };
  const app = await createPolicy(
    { ...judging(process.env), rate: 1_000_000 },
    { log: sink((line) => void lines.push(line)), now: clock.now, ...options },
  );
  await app.listen(0, "127.0.0.1");
  const url = await app.getUrl();
  async function program(given = Object.keys(table.actions).slice(1), forItself = false) {
    const { publicKey, privateKey } = generateKeyPairSync("ed25519");
    const { x } = publicKey.export({ format: "jwk" });
    const name = "p" + randomBytes(8).toString("hex");
    const id = await addProgram(f.admin, { name, key: x!, actions: given, forItself });
    return { id, key: privateKey };
  }
  const broker = await program();
  // Sends exactly this text, signed by this program.
  async function post(body: string | Buffer, sent: Sent = {}, to: Path = "questions") {
    const { program: from = broker, claims = {}, header = {}, type = "application/json" } = sent;
    const token = await new SignJWT({
      iss: from.id,
      aud: audience,
      iat: Math.floor(clock.now() / 1000),
      body: digest(body),
      ...claims,
    })
      .setProtectedHeader({ alg: "EdDSA", typ: kind, ...header })
      .sign(sent.key ?? from.key);
    const { authorization = "Bearer " + token } = sent;
    const r = await fetch(url + "/policy/v1/" + to, {
      method: "POST",
      headers: { "content-type": type, ...(authorization === null ? {} : { authorization }) },
      body: typeof body === "string" ? body : new Uint8Array(body),
    });
    return { status: r.status, text: await r.text() };
  }
  async function send(q: Question, sent: Sent = {}) {
    const { status, text: said } = await post(text(q), sent);
    assert.equal(status, 200, said);
    // Every answer is one that the readers of the contract take.
    const answer = answerIn(said) as Answer;
    assert.equal(answer.question_id, q.question_id);
    return answer;
  }
  // The outcome, or the code of a refusal.
  const told = async (q: Question, sent?: Sent) => {
    const answer = await send(q, sent);
    return answer.outcome === "refused" ? answer.code : answer.outcome;
  };
  // The other two messages. Their answers come in the one spelling that a program reads as well.
  async function message<T>(to: Path, value: object, sent?: Sent) {
    const { status, text: said } = await post(text({ schema_version: "1.0", ...value }), sent, to);
    assert.equal(status, 200, said);
    assert.equal(text(JSON.parse(said)), said);
    return JSON.parse(said) as T;
  }
  // How a request stands, or the code of a refusal. As if the program had waited long enough.
  const look = async (q: Question, approval_id: string, sent?: Sent) => {
    clock.ahead += 5000;
    const { tenant_id } = q;
    const seen = await message<LookAnswer>("looks", { tenant_id, approval_id }, sent);
    assert.equal(seen.approval_id, approval_id);
    return seen.outcome === "refused" ? seen.code : seen.outcome;
  };
  const over = async ({ tenant_id, run_id, attempt_id }: Question, sent?: Sent) => {
    const ending = { tenant_id, run_id, attempt_id };
    const said = await message<EndingAnswer>("endings", ending, sent);
    assert.equal(said.attempt_id, attempt_id);
    return said.outcome;
  };
  const permitted = async (q: Question, from = broker): Promise<Permission> => {
    const answer = await send(q, { program: from });
    return permissionIn(answer, q, {
      program_id: from.id,
      since: 0,
      now: new Date().toISOString().replace(/\.?0+Z$/, "Z"),
      meets: () => true,
    });
  };
  // One organization with somebody who may start runs there.
  async function scene(state: Parameters<Setup["seeded"]>[1] = {}) {
    const owner = await f.person("Ama Mensah"),
      person = await f.person("Kofi Boateng");
    const org = await f.seeded(owner, state);
    await f.join(org, person, "member");
    const project = uuid(),
      environments = {} as Record<EnvironmentClass, string>;
    await f.beyond(
      `INSERT INTO control.projects (id,tenant_id,organization_id,slug,name,created_by)
 VALUES ($1,$2,$3,$4,'Atlas',$5)`,
      [project, org.tenant, org.uuid, "p-" + project, owner.id],
    );
    for (const name of ["development", "test", "staging", "production"] as const) {
      environments[name] = uuid();
      await f.beyond(
        `INSERT INTO control.project_environments (id,tenant_id,project_id,name,class)
 VALUES ($1,$2,$3,$4,$4)`,
        [environments[name], org.tenant, project, name],
      );
    }
    const grant = (who: Person, role: string) =>
      f.beyond(
        `INSERT INTO control.role_grants
 (id,tenant_id,organization_id,principal_id,role,scope_type,scope_id,granted_by,revision)
 SELECT $1,$2,$3,$4,$5,'project',$6,$7,coalesce(max(revision),0)+1 FROM control.role_grants
 WHERE scope_type='project' AND scope_id=$6 AND principal_id=$4`,
        [uuid(), org.tenant, org.uuid, who.id, role, project, owner.id],
      );
    await grant(person, "project_developer");
    // As a sign-in writes one down, one minute ago.
    async function session(who: Person) {
      const id = uuid();
      await f.beyond(
        `INSERT INTO control.auth_sessions (id,user_id,issuer,sid_hash,client_id,auth_time)
 VALUES ($1,$2,'https://issuer.test/realm',$3,'forge-web',date_trunc('second',now())-interval '1 minute')`,
        [id, who.id, randomBytes(32)],
      );
      return id;
    }
    const sessions = new Map<string, string>([
      [owner.id, await session(owner)],
      [person.id, await session(person)],
    ]);
    // Somebody else in the organization, with one more role there or in the project.
    async function member(role?: string, name = "Efua Owusu") {
      const who = await f.person(name),
        whole = role !== undefined && !role.startsWith("project_");
      await f.join(org, who, whole ? role : "member");
      if (role !== undefined && !whole) await grant(who, role);
      sessions.set(who.id, await session(who));
      return who;
    }
    // The way a signed-in person talks to the customer API: in a session that is on record.
    const as = (who: Person, changes: Parameters<Person["session"]>[0] = {}) =>
      who.session({ session: sessions.get(who.id), ...changes });
    // Asks for the step of this question there, and the question names the record.
    const wants = (
      q: Question,
      environment: string | null = "staging",
      who: Person = q.principal_id === owner.wire ? owner : person,
      changes?: Parameters<Person["session"]>[0],
    ) => {
      const given = environments[environment as EnvironmentClass];
      const { action, resource, request_hash, content, starts, run_id, attempt_id } = q,
        { run, previous_attempt } = actions[action],
        folder = q.project_id === null;
      return as(who, changes)(
        "POST",
        org.url + (folder ? "" : "/projects/" + q.project_id) + "/asked-steps",
        {
          ...(changes?.csrf
            ? { headers: { "x-csrf-token": changes.csrf, "sec-fetch-site": "same-origin" } }
            : {}),
          body: {
            resource,
            request_hash,
            content,
            ...(folder ? {} : { action, environment_id: given ? external("env", given) : null }),
            ...(starts ? { starts } : {}),
            // A run that begins has no name yet when somebody asks for it.
            ...(run === "always" || previous_attempt ? { run_id } : {}),
            ...(run === "always" ? { attempt_id } : {}),
            ...(previous_attempt ? { previous_attempt_id: q.previous_attempt_id } : {}),
          },
        },
      );
    };
    const workspace = thing("wsp");
    // A run that has its name already, unless something else is said.
    function question(change: Change = {}): Question {
      const action = (change.action ?? "run.create") as Question["action"],
        about = actions[action];
      const { content = { command: { argv: ["make", "test"] } }, ...rest } = change;
      const ask = rest.ask ?? "now";
      const all: Record<string, unknown> = {
        schema_version: "1.0",
        question_id: thing("qst"),
        ask,
        action,
        tenant_id: org.tenant_id,
        project_id: about.project === "never" ? null : external("prj", project),
        principal_id: person.wire,
        resource:
          about.resource === "project"
            ? { type: "project", id: external("prj", project) }
            : about.resource === "backend"
              ? { type: "backend", id: thing("bke") }
              : { type: "workspace", id: workspace },
        request_hash: contentHash(about.hash_tag!, text(content)),
        ...(about.starts ? { starts: "program" } : {}),
        ...(about.run === "never" ? {} : { run_id: thing("run"), attempt_id: thing("att") }),
        ...(about.previous_attempt ? { previous_attempt_id: thing("att") } : {}),
        ...(ask === "may_this_be" ? { content } : {}),
        ...rest,
      };
      return Object.fromEntries(
        Object.entries(all).filter(([, v]) => v !== undefined),
      ) as unknown as Question;
    }
    interface Record_ {
      readonly who?: Person;
      readonly environment?: string | null;
      readonly class?: EnvironmentClass;
      readonly mfa?: boolean;
      readonly hash?: string;
      readonly session?: string;
    }
    // The person asks for this step, as the customer API will write it down, and the question names it.
    async function asked(q: Question, r: Record_ = {}): Promise<Question> {
      const { who = person, mfa = true } = r;
      const folder = q.project_id === null;
      const given = r.environment !== undefined || folder ? null : (r.class ?? "development");
      const environment = given ? environments[given] : (r.environment ?? null);
      const call = prepare({
        action: q.action,
        request_hash: q.request_hash,
        ...(q.starts ? { starts: q.starts } : {}),
        ...(q.previous_attempt_id ? { previous_attempt_id: q.previous_attempt_id } : {}),
        tenant: { id: q.tenant_id, state: "active", kind: "managed" },
        project_id: q.project_id,
        subject: { type: "user", principal_id: who.wire },
        mode: actions[q.action].mode!,
        resources: [{ ...q.resource, tenant_id: q.tenant_id }],
        environment: environment
          ? { class: given ?? "development", id: external("env", environment) }
          : "none",
        run: q.run_id ? { run_id: q.run_id, attempt_id: q.attempt_id ?? null } : null,
        budget: "not_tracked",
      });
      assert.ok(!("refused" in call), JSON.stringify(call));
      const id = uuid();
      await scoped(f.db, cfg, { tenant: org.tenant, actor: who.id }, (tx) =>
        tx.query(
          `INSERT INTO policy.asked
 (id,tenant_id,user_id,environment_id,session_id,session_ref,mfa_fresh,asked_hash)
 VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
          [
            id,
            org.tenant,
            who.id,
            environment,
            r.session ?? sessions.get(who.id),
            who.principal.sessionRef,
            mfa,
            r.hash ?? fingerprint(call).hash,
          ],
        ),
      );
      return { ...q, asked_id: external("ask", id) };
    }
    // The rules of this organization, active from now on.
    async function rules(list: readonly object[]) {
      const bundle = {
        schema_version: "1.0",
        bundle_id: "theirs",
        version: 1,
        scope: "tenant",
        tenant_id: org.tenant_id,
        rules: list,
      };
      const { hash } = loadBundle(bundle),
        id = uuid();
      await f.beyond(
        `INSERT INTO policy.rule_versions (id,tenant_id,bundle_id,version,hash,bundle)
 VALUES ($1,$2,'theirs',1,$3,$4)`,
        [id, org.tenant, hash, text(bundle)],
      );
      await f.beyond("INSERT INTO policy.active_rules (tenant_id,rule_id) VALUES ($1,$2)", [
        org.tenant,
        id,
      ]);
    }
    return {
      org,
      owner,
      person,
      project,
      environments,
      sessions,
      grant,
      member,
      as,
      wants,
      question,
      asked,
      rules,
    };
  }
  // As if the record had been written this many seconds earlier.
  const older = (q: Question, seconds: number) =>
    f.beyond(
      `UPDATE policy.asked SET asked_at=asked_at-$2*interval '1 second',
 expires_at=expires_at-$2*interval '1 second' WHERE id=$1`,
      [internal("ask", q.asked_id!), seconds],
    );
  return {
    f,
    root,
    lines,
    url,
    broker,
    program,
    clock,
    post,
    message,
    look,
    over,
    send,
    told,
    permitted,
    scene,
    older,
    async close() {
      await Promise.all([app.close(), root.end()]);
      await f.close();
    },
  };
}
