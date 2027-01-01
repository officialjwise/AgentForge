// One organization with something behind every path parameter, so that a test can address every
// operation. A new parameter without an entry here stops the tests that use it. Two things exclude each
// other: only an organization that began as somebody's personal workspace has cases from that time, and
// only one that did not can be asked for a copy of evidence.
import { generateKeyPairSync, randomBytes, randomUUID } from "node:crypto";
import Ajv from "ajv/dist/2020";
import formats from "ajv-formats";
import type { PoolClient } from "pg";
import type { Question } from "@agentforge/contracts/policy/v1";
import {
  actions,
  asking,
  binding,
  canonical,
  contentHash,
  prepare,
  shown,
} from "@agentforge/policy-engine";
import type { Operation } from "../../src/api/operation";
import type { Schema } from "../../src/api/schema";
import { sha256, Vault } from "../../src/common/crypto";
import { external, internal, uuid, type Prefix } from "../../src/common/ids";
import { utc } from "../../src/common/time";
import { scoped } from "../../src/db/transaction";
import { open, opening } from "../../src/policy/requests";
import { cfg, type Answer, type Asker, type Person, type Setup } from "./setup";
import { source } from "./synthetic-evidence";
export type World = Awaited<ReturnType<typeof world>>;
// The month, long ago, in which a converted organization was a personal workspace.
const began = "2020-01-01T00:00:00Z",
  ended = "2020-02-01T00:00:00Z";
interface State {
  readonly tenant?: string;
  readonly status?: string;
  // Where the evidence of the case comes from.
  readonly sources?: readonly string[];
  // It began as the personal workspace of its owner.
  readonly converted?: boolean | undefined;
  // It began as the workspace of somebody who has left since.
  readonly gone?: boolean;
  // Somebody has already agreed to the access that support asked for.
  readonly agreed?: boolean;
}
export async function world(
  f: Setup,
  { gone = false, converted = gone, agreed = false, sources = [source], ...state }: State = {},
) {
  const owner = await f.person("Ama Mensah"),
    member = await f.person("Kofi Boateng"),
    former = gone ? await f.person("Yaa Asante") : owner;
  const place = await f.seeded(owner, state);
  await f.join(place, member, "member");
  if (converted)
    await f.beyond(
      `INSERT INTO control.personal_workspaces
 (organization_id,tenant_id,owner_id,address_hash,provisioned_at,ended_at,ended_by)
 VALUES ($1,$2,$3,$4,$5,$6,$3)`,
      [place.uuid, place.tenant, former.id, randomBytes(32), began, ended],
    );
  const session = uuid(),
    team = uuid(),
    project = uuid(),
    environment = uuid(),
    invitation = uuid(),
    service = uuid(),
    inquiry = uuid(),
    copy = uuid(),
    verification = uuid(),
    waiting = uuid(),
    handover = uuid(),
    support = uuid();
  await scoped(f.db, cfg, { tenant: place.tenant, actor: owner.id }, async (tx) => {
    const add = (table: string, row: Record<string, unknown>) => {
      const all = { tenant_id: place.tenant, ...row };
      return tx.query(
        "INSERT INTO control." +
          table +
          " (" +
          Object.keys(all).join() +
          ") VALUES (" +
          Object.keys(all).map((_, i) => "$" + (i + 1)) +
          ")",
        Object.values(all),
      );
    };
    const organization_id = place.uuid;
    await add("teams", { id: team, organization_id, name: "Platform " + team });
    await add("team_members", { team_id: team, user_id: member.id, added_by: owner.id });
    await add("projects", {
      id: project,
      organization_id,
      slug: "p-" + project,
      name: "Atlas " + project,
      created_by: owner.id,
    });
    await add("role_grants", {
      id: uuid(),
      organization_id,
      principal_id: member.id,
      role: "project_viewer",
      scope_type: "project",
      scope_id: project,
      granted_by: owner.id,
    });
    await add("project_environments", {
      id: environment,
      project_id: project,
      name: "e-" + environment,
      class: "development",
    });
    await add("invitations", {
      id: invitation,
      organization_id,
      email: invitation + "@example.test",
      role: "member",
      token_hash: randomBytes(32),
      expires_at: new Date(Date.now() + 86400000),
      // Old enough to be sent again.
      sent_at: new Date(Date.now() - 120000),
      created_by: owner.id,
    });
    await add("service_identities", {
      id: service,
      organization_id,
      name: "Builder " + service,
      kind: "automation",
      status: "active",
      idp_client_id: "client-" + service,
      registration: randomBytes(40),
      secret_issued_at: new Date(),
      allowed_actions: ["project.read"],
      created_by: owner.id,
    });
    // A case that the owner leads. The other member works on it and wants a copy of the evidence.
    const decided = { decision_id: external("pdc"), policy_version: "authz-fixture" };
    await add("cases", { id: inquiry, organization_id, title: "Case", created_by: owner.id });
    await add("case_scopes", {
      case_id: inquiry,
      revision: 1,
      status: "open",
      purpose: "exercise",
      source_ids: sources,
      ingested_from: ended,
      changed_by: owner.id,
      ...decided,
    });
    for (const [who, role] of [
      [owner, "case_lead"],
      [member, "case_investigator"],
    ] as const)
      await add("role_grants", {
        id: uuid(),
        organization_id,
        principal_id: who.id,
        role,
        scope_type: "case",
        scope_id: inquiry,
        granted_by: owner.id,
      });
    if (converted) {
      // A case from the personal time, which the member is to lead if somebody agrees.
      const title = "Old case";
      await add("cases", { id: waiting, organization_id, title, created_by: former.id });
      await add("case_scopes", {
        case_id: waiting,
        revision: 1,
        status: "open",
        purpose: "exercise",
        source_ids: [source],
        ingested_from: began,
        changed_by: former.id,
        ...decided,
      });
      await add("case_handovers", {
        id: handover,
        case_id: waiting,
        recovery: gone,
        lead_id: member.id,
        reason: "synthetic",
        requested_by: owner.id,
      });
    } else
      await add("evidence_export_requests", {
        id: copy,
        case_id: inquiry,
        scope_revision: 1,
        redaction_profile: "standard",
        reason: "synthetic",
        requested_by: member.id,
        expires_at: new Date(Date.now() + 86400000),
      });
    const check = { access_id: verification, attempt: 1 };
    await add("evidence_access_records", {
      ...check,
      case_id: inquiry,
      scope_revision: 1,
      operation: "evidence.verify",
      query: { evidence_ids: null },
      query_hash: randomBytes(32),
      purpose: "exercise",
      actor_type: "user",
      actor_id: member.id,
      client_id: "forge-web",
      correlation_id: external("req"),
      ...decided,
    });
    await add("evidence_access_outcomes", { ...check, outcome: "failed", code: "synthetic" });
  });
  await f.confirm(external("case", inquiry));
  // Somebody of the platform's support has asked to see something. Only the administration can ask.
  const helper = uuid();
  await f.beyond(
    `INSERT INTO platform.users (id,issuer,subject,name)
 VALUES ($1,'https://issuer.test/staff',$2,'Esi Support')`,
    [helper, randomUUID()],
  );
  await f.beyond(
    `INSERT INTO control.support_grants (id,tenant_id,organization_id,kind,state,scope_type,staff_id,
 staff_name,purpose,minutes,requested_at,lapses_at)
 VALUES ($1,$2,$3,'consent','requested','organization',$4,'Esi Support','Synthetic purpose',60,now(),
 now()+interval '1 day')`,
    [support, place.tenant, place.uuid, helper],
  );
  if (agreed)
    await f.beyond(
      `UPDATE control.support_grants SET state='active',decided_by=$2,decided_at=now(),
 expires_at=now()+interval '1 hour' WHERE id=$1`,
      [support, owner.id],
    );
  // The owner's browser, so that others can try to reach it.
  await scoped(f.db, cfg, { actor: owner.id }, (tx) =>
    tx.query(
      `INSERT INTO control.auth_sessions (id,user_id,issuer,sid_hash,client_id)
 VALUES ($1,$2,'https://issuer.test/realm',$3,'forge-web')`,
      [session, owner.id, randomBytes(32)],
    ),
  );
  const request = await requested(f, { ...place, project }, member);
  const ids: Record<string, string> = {
    approval_id: request.id,
    session_id: external("ses", session),
    tenant_id: place.tenant_id,
    org_id: place.id,
    user_id: member.wire,
    team_id: external("team", team),
    project_id: external("prj", project),
    environment_id: external("env", environment),
    invitation_id: external("inv", invitation),
    service_identity_id: external("svc", service),
    case_id: external("case", inquiry),
    waiting_case_id: external("case", waiting),
    handover_id: external("hov", handover),
    export_id: external("exp", copy),
    verification_id: external("vrf", verification),
    grant_id: external("sup", support),
    ...(f.store ? { evidence_id: f.store.add(place.tenant_id).evidence_id } : {}),
    setting_key: "auth.mfa.requirement",
  };
  // The IDs for the path of an operation. Two kinds of cases are addressed by the same name.
  const at = (op: Operation) => (op.historical ? { ...ids, case_id: ids.waiting_case_id! } : ids);
  return { ...place, owner, member, former, ids, at, request_hash: request.hash };
}
// What a step of the runtime is about, as its program sends it.
const content = { command: { argv: ["make", "test"] } };
const stepOf = (action: "run.create" | "folder.open") => {
  const type = action === "folder.open" ? ("backend" as const) : ("workspace" as const),
    id = (type === "backend" ? "bke" : "wsp") + external("evt").slice(3);
  const text = canonical(content, { depth: 9, bytes: 999, values: 99 });
  return {
    action,
    resource: { type, id },
    request_hash: contentHash(actions[action].hash_tag!, text),
    content,
  };
};
// Somebody asked to start a run, and everybody with one of these roles can agree. Only the process for
// decisions writes this, so other tests cover the real way.
export async function requested(
  f: Setup,
  w: { readonly tenant: string; readonly tenant_id: string; readonly project: string },
  who: Person,
) {
  const { content: _, ...step } = stepOf("run.create"),
    program = "svc_" + "0".repeat(26),
    asked = uuid(),
    decision = uuid(),
    opened = new Date(),
    ends = new Date(opened.getTime() + 3600000);
  const q: Question = {
    schema_version: "1.0",
    question_id: "qst" + external("evt").slice(3),
    ask: "may_this_be",
    tenant_id: w.tenant_id,
    project_id: external("prj", w.project),
    principal_id: who.wire,
    ...step,
    starts: "program",
    run_id: "run" + external("evt").slice(3),
    attempt_id: "att" + external("evt").slice(3),
    content,
  } as Question;
  const call = prepare({
    action: q.action,
    request_hash: q.request_hash,
    starts: "program",
    tenant: { id: q.tenant_id, state: "active", kind: "managed" },
    project_id: q.project_id,
    subject: { type: "user", principal_id: who.wire },
    mode: actions[q.action].mode!,
    resources: [{ ...q.resource, tenant_id: q.tenant_id }],
    environment: "none",
    run: { run_id: q.run_id!, attempt_id: q.attempt_id! },
    budget: "not_tracked",
  });
  if ("refused" in call) throw Error("No sample of a step: " + call.refused);
  const seen = shown(call, content, [{ code: "synthetic", reason: "Synthetic reason." }]);
  const terms = {
    call_hash: binding(call).hash,
    approver_role: [
      "project_maintainer",
      "project_admin",
      "security_admin",
      "org_admin",
      "org_owner",
    ],
    approver_count: 1,
    require_mfa_fresh: false,
    seconds: 3600,
  };
  const all = opening(q, external("pdc", decision), terms, seen, opened, ends, utc);
  await f.beyond(
    `INSERT INTO policy.programs (id,name,public_key,actions) VALUES ($1,'synthetic',$2,'{run.create}')
 ON CONFLICT (id) DO UPDATE SET name=excluded.name`,
    [program, "A".repeat(43)],
  );
  await f.beyond(
    `INSERT INTO policy.asked (id,tenant_id,user_id,session_id,session_ref,mfa_fresh,asked_hash)
 VALUES ($1,$2,$3,$4,$5,true,$6)`,
    [asked, w.tenant, who.id, uuid(), who.principal.sessionRef, asking(call).hash],
  );
  await f.beyond(
    `INSERT INTO policy.questions
 (id,tenant_id,program_id,question_hash,ask,action,outcome,answer,answered_at,attempt_id)
 VALUES ($1,$2,$3,$4,$5,$6,'needs_approval','{}',$7,$8)`,
    [q.question_id, w.tenant, program, terms.call_hash, q.ask, q.action, opened, q.attempt_id],
  );
  await f.beyond(
    `INSERT INTO policy.decisions (id,tenant_id,question_id,call_hash,effect,decision,decided_at)
 VALUES ($1,$2,$3,$4,'require_approval','{}',$5)`,
    [decision, w.tenant, q.question_id, terms.call_hash, opened],
  );
  const past = { query: f.beyond } as unknown as PoolClient;
  await open(past, new Vault(cfg.approvalSecrets), q, program, asked, all);
  return { id: all.request.approval_id, hash: all.hash };
}
// Gives somebody a role in the case or the project of a world. Other tests cover the real way in.
export const assigned = (f: Setup, w: World, who: Person, role: string) => {
  const place = role.startsWith("project_")
    ? ["project", internal("prj", w.ids.project_id!)]
    : ["case", internal("case", w.ids.case_id!)];
  return scoped(f.db, cfg, { tenant: w.tenant }, (tx) =>
    tx.query(
      `INSERT INTO control.role_grants
 (id,tenant_id,organization_id,principal_id,role,scope_type,scope_id,granted_by)
 VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [uuid(), w.tenant, w.uuid, who.id, role, ...place, w.owner.id],
    ),
  );
};
// What support reads with after somebody agreed to an access. Only the administration hands a ticket out.
// Other tests cover that way.
export async function ticketFor(f: Setup, w: World) {
  const ticket = "afs_" + randomBytes(32).toString("base64url"),
    grant = internal("sup", w.ids.grant_id!),
    session = uuid(),
    browser = uuid();
  const [asked] = await f.beyond("SELECT staff_id FROM control.support_grants WHERE id=$1", [
    grant,
  ]);
  const helper = asked!.staff_id as string;
  await f.beyond(
    `INSERT INTO platform.auth_sessions (id,user_id,issuer,sid_hash,client_id)
 VALUES ($1,$2,'https://issuer.test/staff',$3,'forge-admin-console')`,
    [session, helper, randomBytes(32)],
  );
  await f.beyond(
    `INSERT INTO platform.web_sessions
 (id,token_hash,session_id,user_id,access_expires_at,auth_time,idle_seconds,expires_at)
 VALUES ($1,$2,$3,$4,now()+interval '5 minutes',now(),900,now()+interval '8 hours')`,
    [browser, randomBytes(32), session, helper],
  );
  await f.beyond(
    `INSERT INTO platform.support_tickets
 (id,token_hash,grant_id,staff_id,session_id,session_ref,created_at,expires_at)
 VALUES ($1,$2,$3,$4,$5,$6,now(),now()+interval '15 minutes')`,
    [uuid(), sha256(ticket), grant, helper, browser, external("sid")],
  );
  return ticket;
}
// Somebody's own request for a copy of the evidence.
export async function wanted(f: Setup, w: World, who: Person) {
  const id = uuid();
  await scoped(f.db, cfg, { tenant: w.tenant }, (tx) =>
    tx.query(
      `INSERT INTO control.evidence_export_requests
 (id,tenant_id,case_id,scope_revision,redaction_profile,reason,requested_by,expires_at)
 VALUES ($1,$2,$3,1,'standard','synthetic',$4,now()+interval '1 day')`,
      [id, w.tenant, internal("case", w.ids.case_id!), who.id],
    ),
  );
  return external("exp", id);
}
const ajv = formats(new Ajv({ strictTypes: false }));
const prefixOf = (pattern: unknown) => /^\^([a-z]+)_\[0-7\]/.exec(String(pattern))?.[1] as Prefix;
// A parameter that names a thing by its ID, unlike the key of a setting, which every organization has.
export const isId = (schema: Schema) => prefixOf(schema.pattern) !== undefined;
export const unknownId = (schema: Schema) =>
  isId(schema) ? external(prefixOf(schema.pattern)) : "synthetic.unknown";
const point = generateKeyPairSync("ec", { namedCurve: "P-256" }).publicKey.export({
  format: "jwk",
});
// A value that satisfies a schema. Only the shapes this API uses are covered; anything else fails.
export function sample(schema: Schema, name = ""): unknown {
  const s = schema as {
    type?: string | string[];
    enum?: unknown[];
    anyOf?: Schema[];
    properties?: Record<string, Schema>;
    items?: Schema;
    minItems?: number;
    minimum?: number;
    format?: string;
    pattern?: string;
  };
  const types = [s.type].flat();
  if (s.enum) return s.enum.at(-1);
  if (name === "public_key") return { ...point };
  // The value of a setting: a word for an organization's, a number for the platform's.
  if (name === "value" && types.includes("string")) return "everyone";
  // Everything in the scope of the case. Single records would have to exist.
  if (name === "evidence_ids") return null;
  if (name === "evidence_ranges") {
    const id = external("evd");
    return [{ first_evidence_id: id, last_evidence_id: id }];
  }
  if (name === "ingested_until") return new Date(Date.now() + 3600000).toISOString();
  if (s.anyOf) return sample(s.anyOf[0]!, name);
  if (s.properties)
    return Object.fromEntries(Object.entries(s.properties).map(([k, v]) => [k, sample(v, k)]));
  if (s.type === "array") return s.items && s.minItems !== 0 ? [sample(s.items, name)] : [];
  if (types[0] === "integer") return s.minimum ?? 1;
  if (s.type === "boolean") return true;
  if (s.format === "date-time") return new Date().toISOString();
  if (prefixOf(s.pattern)) return unknownId(schema);
  if (s.pattern?.startsWith("^sha256:")) return "sha256:" + "0".repeat(64);
  if (name === "token") return randomBytes(32).toString("base64url");
  if (name === "email") return randomUUID() + "@example.test";
  return "synthetic-" + randomUUID().slice(0, 8);
}
// Bodies whose members have to fit each other.
const whole: Readonly<Record<string, () => object>> = {
  askForStep: () => ({ ...stepOf("run.create"), environment_id: null, starts: "program" }),
  askForFolder() {
    const { action: _, ...rest } = stepOf("folder.open");
    return rest;
  },
};
export function bodyOf(op: Operation) {
  if (!op.body) return;
  const value = whole[op.id]?.() ?? sample(op.body);
  if (!ajv.validate(op.body, value))
    throw Error("No valid sample for " + op.id + ": " + ajv.errorsText());
  return value;
}
// Sends one valid request for an operation. Everything but the caller and the IDs is in order.
export function send(
  op: Operation,
  as: Asker,
  ids: Readonly<Record<string, string>>,
  body: unknown = bodyOf(op),
  revision = 1,
): Promise<Answer> {
  const url = op.path.replace(/\{(\w+)\}/g, (_, name: string) => {
    const value = ids[name];
    if (!value) throw Error("world.ts has nothing for the parameter " + name);
    return value;
  });
  return as(op.method, url, {
    ...(body === undefined ? {} : { body }),
    ...(op.revision ? { revision } : {}),
  });
}
