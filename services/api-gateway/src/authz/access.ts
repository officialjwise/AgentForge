// Every request that touches an organization goes through here. One transaction loads the facts,
// makes the decision, does the work and writes the audit entry, so none of them can exist alone.
import type { Pool, PoolClient } from "pg";
import type { Logger } from "pino";
import { Reply, type Call } from "../api/http";
import type { Operation } from "../api/operation";
import { canonical, sha256 } from "../common/crypto";
import { Problem, refuse } from "../common/errors/problem";
import { external, internal } from "../common/ids";
import { once } from "../common/idempotency/store";
import { ahead } from "../common/time";
import type { Config } from "../config/config";
import { append, appendAccount } from "../db/audit";
import { scoped, see } from "../db/transaction";
import { emit } from "../outbox/writer";
import type { EventType } from "../outbox/events";
import { boundKeys, effective, type Bounds, type Key } from "../settings/registry";
import { lockOrganization, memberRole } from "./grants";
import {
  authorize,
  matrix,
  permissions,
  type Decision,
  type Facts,
  type Grant,
  type Reason,
} from "./engine";
export interface Organization {
  readonly id: string;
  readonly tenant_id: string;
  readonly slug: string;
  readonly name: string;
  readonly status: string;
  readonly tenant_status: string;
  readonly revision: number;
  readonly created_at: Date;
  readonly updated_at: Date;
  readonly settings: Readonly<Record<string, unknown>> | null;
  // What the platform allows at most at this moment.
  readonly bounds: Bounds;
  // Whose personal workspace it is, or was until somebody turned it into a managed organization.
  readonly personal_owner: string | null;
  readonly personal_since: Date | null;
  readonly personal_until: Date | null;
}
type Origin = Pick<Organization, "personal_owner" | "personal_until">;
// Personal only as long as the database says so. Without a word about it an organization is managed.
export const governance = (o: Origin): Facts["governance"] =>
  o.personal_owner !== null && o.personal_until === null ? "personal" : "managed";
// What the roles of a caller permit in an organization, for showing and hiding controls.
export const shown = (o: Origin, roles: readonly string[], caller: string) =>
  permissions(matrix, roles, {
    governance: governance(o),
    personal_owner:
      o.personal_owner === null ? undefined : o.personal_owner === caller ? "caller" : "member",
  });
export interface Project {
  readonly id: string;
  readonly slug: string;
  readonly name: string;
  readonly description: string;
  readonly visibility: "organization" | "private";
  readonly status: "active" | "archived";
  readonly revision: number;
  readonly created_at: Date;
  readonly updated_at: Date;
}
export interface Case {
  readonly id: string;
  readonly status: "open" | "closed";
  readonly revision: number;
  readonly scope_revision: number;
  // The newest scope that the evidence store has confirmed.
  readonly registered_revision: number | null;
  // The newest scope whose sources it has found among those of this tenant.
  readonly sources_verified_revision: number | null;
}
export const caseColumns =
  "id,status,revision,scope_revision,registered_revision,sources_verified_revision";
const caseById =
  "SELECT " +
  caseColumns +
  `,control.sealed(id) AS sealed,EXISTS (SELECT 1 FROM control.case_handovers h
  WHERE h.case_id=cases.id AND h.status='approved') AS handed_over
 FROM control.cases WHERE id=$1 AND organization_id=$2`;
interface Found extends Case {
  readonly sealed: boolean;
  readonly handed_over: boolean;
}
// A request to agree to a step.
export interface Approval {
  readonly id: string;
  readonly tenant_id: string;
  readonly project_id: string | null;
  readonly action: string;
  readonly run_id: string | null;
  readonly attempt_id: string | null;
  readonly call_hash: string;
  readonly shown_hash: string;
  // The canonical text that is agreed to, and its fingerprint. The other members repeat it.
  readonly request: string;
  readonly hash: string;
  readonly asked_by: readonly string[];
  readonly approver_role: readonly string[];
  readonly approver_count: number;
  readonly require_mfa_fresh: boolean;
  readonly opened_at: Date;
  readonly expires_at: Date;
  readonly status: Standing;
}
export const standings = [
  "open",
  "agreed",
  "refused",
  "withdrawn",
  "ended",
  "run_ended",
  "outdated",
  "used",
] as const;
export type Standing = (typeof standings)[number];
// Requests of the organization $1, as they stand when this statement begins. The table knows only the tenant, and
// a project says more.
export const approvals = `SELECT * FROM (SELECT a.id,a.tenant_id,a.project_id,a.action,a.run_id,a.attempt_id,
 a.call_hash,a.shown_hash,a.request,a.hash,a.asked_by,a.approver_role,a.approver_count,a.require_mfa_fresh,
 a.opened_at,a.expires_at,policy.state_of(a.id,statement_timestamp()) AS status FROM policy.approvals a
 WHERE a.project_id IS NULL OR EXISTS (SELECT 1 FROM control.projects p
  WHERE p.id=a.project_id AND p.organization_id=$1)) a`;
// What an entry in the trail says about a request: enough to find out later what it was about.
export const about = (a: Approval) => ({
  step: a.action,
  ...(a.project_id === null ? {} : { project_id: external("prj", a.project_id) }),
  ...(a.run_id === null ? {} : { run_id: a.run_id, attempt_id: a.attempt_id }),
  request_hash: a.hash,
  call_hash: a.call_hash,
  shown_hash: a.shown_hash,
});
interface GrantRow {
  readonly tenant_id: string;
  readonly role: string;
  readonly scope_type: "organization" | "project" | "case";
  readonly scope_id: string;
  readonly valid_from: Date;
  readonly valid_until: Date | null;
}
export type Loader = (s: Scope) => Promise<Partial<Facts> | undefined>;
type Outcome<T> = { readonly reply: Reply<T> } | { readonly problem: Problem };
type Hook = () => void | Promise<void>;
const seconds = (d: Date) => d.getTime() / 1000;
const active = (o: Organization) => o.status === "active" && o.tenant_status === "active";
const plain = (g: GrantRow): Grant => ({
  role: g.role,
  valid_from: seconds(g.valid_from),
  valid_until: g.valid_until && seconds(g.valid_until),
});
export const actorOf = (call: Pick<Call, "principal">) =>
  external(call.principal.type === "user" ? "usr" : "svc", call.principal.id);
const refusals: Readonly<Record<Exclude<Reason, "allowed">, () => Problem>> = {
  no_grant: () => new Problem("resource.not_found"),
  grant_expired: () => new Problem("resource.not_found"),
  tenant_suspended: () => new Problem("tenant.suspended"),
  role_not_permitted: () => new Problem("auth.forbidden"),
  service_not_permitted: () => new Problem("auth.forbidden"),
  case_membership_required: () => new Problem("auth.forbidden"),
  approver_is_requester: () => new Problem("policy.separation_of_duties"),
  not_personal_owner: () => new Problem("auth.forbidden"),
  personal_owner_present: () => refuse("policy.denied", "personal_owner_present"),
  personal_workspace: () => refuse("policy.denied", "personal_workspace"),
  role_not_grantable: () => new Problem("policy.self_elevation"),
  self_change: () => new Problem("policy.self_elevation"),
  mfa_required: () => new Problem("auth.step_up_required"),
};
// What a request was about, for an entry that nothing more specific describes: the case or project
// it named, or else the operation itself. An ID that belongs to nothing here is not repeated: the
// trail of an organization names only its own things.
function addressed(s: Scope) {
  const found: Partial<Pick<Scope, "approval" | "case" | "project">> = s,
    { id: operation } = s.call.op,
    details = { operation };
  if (found.approval) {
    const id = external("apr", found.approval.id);
    return { type: "approval", id, details: { ...details, ...about(found.approval) } };
  }
  if (found.case) return { type: "case", id: external("case", found.case.id), details };
  if (found.project) return { type: "project", id: external("prj", found.project.id), details };
  return { type: "operation", id: operation, details: {} };
}
// A key belongs to one caller, one operation and one organization.
export const replayScope = (tenant: string, call: Pick<Call, "principal" | "op">) =>
  JSON.stringify([tenant, call.principal.type, call.principal.id, call.op.id]);
// Work inside one organization, after the caller was allowed to do it.
export class Scope {
  // Runs once the work is committed.
  readonly after: Hook[] = [];
  // Takes back what was done outside the database, if the work is not committed. It must not throw.
  undo: Hook[] = [];
  decision!: Decision;
  // What the decision was based on.
  facts!: Facts;
  readonly decisionId = external("pdc");
  roles: readonly string[] = [];
  // Whether the caller has a role in any case here. Their roles in this request need not include it.
  inCases = false;
  // What a service identity was allowed to do. Undefined for people.
  actions: readonly string[] | undefined;
  project!: Project;
  case!: Case;
  approval!: Approval;
  written = 0;
  constructor(
    // Another transaction may finish what this one begins.
    public tx: PoolClient,
    readonly call: Call,
    // Replaced by a request that changes it.
    public organization: Organization,
    // What this request needs permission for.
    readonly action: string,
  ) {}
  get tenant() {
    return this.organization.tenant_id;
  }
  get actor() {
    return this.call.principal.id;
  }
  get personal() {
    return governance(this.organization) === "personal";
  }
  // The entry of this request is written with its outcome, in a later transaction.
  later() {
    this.written++;
  }
  setting<K extends Key>(key: K) {
    return effective(key, this.organization.settings?.[key], this.organization.bounds);
  }
  async audit(action: string, type: string, target: string, details: object = {}) {
    this.written++;
    await this.write(action, "allowed", type, target, details);
  }
  // Something the system does by itself as part of a request, such as giving a role that nobody has
  // to give. The entry names the part of the system and shares the decision of the request.
  system(by: string, action: string, type: string, target: string, details: object = {}) {
    return this.write(action, "allowed", type, target, details, by);
  }
  async write(
    action: string,
    outcome: "allowed" | "denied",
    target_type: string,
    target: string,
    details: object,
    system?: string,
  ) {
    const { principal, ctx } = this.call;
    await append(this.tx, this.tenant, {
      ...(system
        ? { actor_type: "system", actor_id: system, client_id: null, session_ref: null }
        : {
            actor_type: principal.type,
            actor_id: actorOf(this.call),
            client_id: principal.client,
            session_ref: principal.sessionRef ?? null,
          }),
      action,
      outcome,
      reason_code: this.decision.reason_code,
      policy_version: this.decision.policy_version,
      decision_id: this.decisionId,
      target_type,
      target,
      details: details as Record<string, unknown>,
      correlation_id: ctx.request_id,
    });
  }
  emit(type: EventType, subject: string, data: Record<string, unknown>) {
    return emit(this.tx, this.tenant, this.call.ctx, type, subject, data);
  }
  // What the caller may do here, for showing and hiding controls. Every request is still decided
  // on its own.
  permissions(roles = this.roles) {
    return this.actions
      ? matrix.service_actions.filter((a) => this.actions!.includes(a))
      : shown(this.organization, roles, this.actor);
  }
}
// Work that concerns only the caller, such as their profile, or that creates an organization.
export class Own {
  readonly after: Hook[] = [];
  constructor(
    readonly tx: PoolClient,
    readonly call: Call,
  ) {}
  get actor() {
    return this.call.principal.id;
  }
  audit(action: string, target_type: string, target: string, details: object = {}) {
    const { principal, ctx } = this.call;
    return appendAccount(this.tx, this.actor, {
      action,
      client_id: principal.client,
      session_ref: principal.sessionRef ?? null,
      target_type,
      target,
      details: details as Record<string, unknown>,
      correlation_id: ctx.request_id,
    });
  }
  // For the two operations that act in an organization the caller is only about to join.
  async enter(tenant: string) {
    await see(this.tx, { tenant });
  }
  tenantAudit(tenant: string, action: string, target_type: string, target: string, details = {}) {
    const { principal, ctx } = this.call;
    return append(this.tx, tenant, {
      actor_type: principal.type,
      actor_id: actorOf(this.call),
      client_id: principal.client,
      session_ref: principal.sessionRef ?? null,
      action,
      outcome: "allowed",
      reason_code: null,
      policy_version: null,
      decision_id: null,
      target_type,
      target,
      details,
      correlation_id: ctx.request_id,
    });
  }
  emit(tenant: string | null, type: EventType, subject: string, data: Record<string, unknown>) {
    return emit(this.tx, tenant, this.call.ctx, type, subject, data);
  }
}
export class Access {
  constructor(
    readonly db: Pool,
    readonly cfg: Config,
    private readonly log: Logger,
    private readonly now: () => number = Date.now,
  ) {}
  async own<O extends Operation, T>(
    call: Call<O>,
    fn: (s: Own) => Promise<T | Reply<T>>,
  ): Promise<Reply<T>> {
    let after: Own["after"] = [];
    const reply = await scoped(this.db, this.cfg, { actor: this.id(call) }, async (tx) => {
      const s = new Own(tx, call as unknown as Call);
      after = s.after;
      return this.repeatable(tx, call as unknown as Call, "account", () => fn(s));
    });
    await this.finish(after, reply);
    return reply;
  }
  async run<O extends Operation, T>(
    call: Call<O>,
    fn: (s: Scope) => Promise<T | Reply<T>>,
    load?: Loader,
    // Only for an operation that covers more than one permission: the one this request needs.
    action = call.op.action!,
  ): Promise<Reply<T>> {
    const request = call as unknown as Call;
    let after: Scope["after"] = [];
    const undo: Hook[] = [];
    const takeBack = async () => {
      for (const f of undo.splice(0)) await f();
    };
    const outcome = await scoped(this.db, this.cfg, { actor: this.id(call) }, async (tx) => {
      // A conflict with another transaction starts the work again from nothing.
      await takeBack();
      const params = request.params as Record<string, string>;
      const found = await this.enter(tx, request, internal("org", params.org_id ?? ""), action);
      if (!found) return { problem: new Problem("resource.not_found") };
      const { s, facts } = found;
      after = s.after;
      s.undo = undo;
      const decision = await this.decide(s, facts, params, load);
      if (decision instanceof Problem) return { problem: decision };
      const reply = await this.repeatable(tx, request, s.tenant, async () => {
        const result = await fn(s);
        // An operation that must leave a trace leaves one even if its handler forgot.
        if (matrix.actions[action]!.record === "always" && !s.written) {
          const { type, id, details } = addressed(s);
          await s.audit(action, type, id, details);
        }
        return result;
      });
      return { reply };
    }).catch(async (e: unknown) => {
      await takeBack();
      throw e;
    });
    const result = outcome as Outcome<T>;
    if ("problem" in result) throw result.problem;
    await this.finish(after, result.reply);
    return result.reply;
  }
  // Ends, in a transaction of its own, what an allowed request began in its first one. It writes
  // under the decision that was made then.
  complete<T>(s: Scope, fn: () => Promise<T>) {
    const visible = { tenant: s.tenant, actor: s.actor };
    return scoped(this.db, this.cfg, visible, (tx) => {
      s.tx = tx;
      return fn();
    });
  }
  private id(call: { readonly principal: unknown }) {
    return (call.principal as { id: string }).id;
  }
  private async finish(after: readonly Hook[], reply: Reply<unknown>) {
    if (!reply.meta.replayed) for (const f of after) await f();
  }
  // A repeated key returns the first answer. Nothing is done, recorded or announced again.
  private async repeatable<T>(
    tx: PoolClient,
    call: Call,
    tenant: string,
    fn: () => Promise<T | Reply<T>>,
  ): Promise<Reply<T>> {
    const wrap = async () => {
      const r = await fn();
      return r instanceof Reply ? r : new Reply(r);
    };
    if (!call.op.idempotent) return wrap();
    let fresh: Reply<T> | undefined;
    const { body, replayed } = await once(
      tx,
      replayScope(tenant, call),
      call.key!,
      sha256(canonical([call.params, call.query, call.body])),
      this.cfg.retention,
      async () => (fresh = await wrap()).body,
      call.op.status,
    );
    return fresh ? fresh.first() : new Reply(body, { replayed });
  }
  // The caller's part in one organization. A person has roles there; a service has actions.
  private async part(tx: PoolClient, { type, id }: Call["principal"], organization: string) {
    if (type === "user") {
      const { rows: grants } = await tx.query<GrantRow>(
        `SELECT tenant_id,role,scope_type,scope_id,valid_from,valid_until FROM control.role_grants
 WHERE principal_id=$1 AND organization_id=$2 AND revoked_at IS NULL`,
        [id, organization],
      );
      const tenant = grants.find((g) => g.scope_type === "organization")?.tenant_id;
      return tenant ? { tenant, grants, actions: undefined } : undefined;
    }
    const { rows } = await tx.query<{ tenant_id: string; allowed_actions: string[] }>(
      `SELECT tenant_id,allowed_actions FROM control.service_identities
 WHERE id=$1 AND organization_id=$2 AND status='active'`,
      [id, organization],
    );
    return (
      rows[0] && {
        tenant: rows[0].tenant_id,
        grants: [] as GrantRow[],
        actions: rows[0].allowed_actions,
      }
    );
  }
  // Finds the organization among the caller's own grants. There is no other way in, so an
  // organization the caller does not belong to looks exactly like one that does not exist.
  private async enter(
    tx: PoolClient,
    call: Call,
    organization: string | undefined,
    action: string,
  ) {
    const { principal } = call;
    let found = organization ? await this.part(tx, principal, organization) : undefined;
    if (found) {
      await see(tx, { tenant: found.tenant });
      if (call.op.exclusive) {
        await lockOrganization(tx, organization!);
        // Someone may have changed or ended the caller's part while this request waited.
        found = await this.part(tx, principal, organization!);
      } else if (call.op.votes) {
        const { approval_id = "" } = call.params as Record<string, string>,
          request = internal("apr", approval_id);
        if (request) await tx.query("SELECT policy.hold_request($1)", [request]);
        await this.share(tx, organization!);
        if (!(await this.present(tx, principal))) throw new Problem("auth.session_revoked");
        found = await this.part(tx, principal, organization!);
      }
    }
    if (!found) {
      this.log.warn({
        event: "security.outside_organization",
        request_id: call.ctx.request_id,
        operation: call.op.id,
        actor: actorOf(call),
      });
      if (principal.type === "user")
        await new Own(tx, call).audit(
          "access.outside_organization",
          "organization",
          (call.params as Record<string, string>).org_id ?? "",
          { operation: call.op.id },
        );
      return;
    }
    const { grants, actions } = found;
    const { now, ...current } = await this.organization(tx, organization!);
    const s = new Scope(tx, call, current, action);
    s.actions = actions;
    s.inCases = grants.some(
      (g) => g.scope_type === "case" && (!g.valid_until || now < g.valid_until),
    );
    const facts: Facts = {
      now: seconds(now),
      principal: { type: principal.type, id: principal.id },
      tenant_active: active(current),
      governance: governance(current),
      grants: grants.filter((g) => g.scope_type === "organization").map(plain),
      mfa_at: principal.mfaAt,
      mfa_required: s.setting("auth.mfa.requirement"),
      mfa_max_age: s.setting("auth.step_up.max_age") * 60,
      service_actions: actions,
    };
    return { s, facts: { base: facts, grants } };
  }
  // Also says what time it is, by the clock that wrote when each role begins and ends. Ask after
  // reading the roles: then every one that was read has begun.
  private async organization(tx: PoolClient, id: string) {
    const { rows } = await tx.query<Organization & { readonly now: Date }>(
      `SELECT o.id,o.tenant_id,o.slug,o.name,o.status,o.revision,o.created_at,o.updated_at,
 t.status AS tenant_status,w.owner_id AS personal_owner,w.provisioned_at AS personal_since,
 w.ended_at AS personal_until,
 (SELECT jsonb_object_agg(s.key,s.value) FROM (SELECT DISTINCT ON (key) key,value
  FROM control.setting_revisions WHERE organization_id=o.id ORDER BY key,revision DESC) s) AS settings,
 (SELECT jsonb_object_agg(p.key,p.value) FROM control.platform_settings p WHERE p.key=ANY($2)) AS bounds,
 clock_timestamp()+$3*interval '1 second' AS now
 FROM control.organizations o JOIN control.tenants t ON t.id=o.tenant_id
 LEFT JOIN control.personal_workspaces w ON w.organization_id=o.id WHERE o.id=$1`,
      [id, boundKeys, ahead(this.now)],
    );
    return rows[0]!;
  }
  // Nobody can change the organization or a role in it until this transaction ends.
  private share(tx: PoolClient, organization: string) {
    return tx.query("SELECT 1 FROM control.organizations WHERE id=$1 FOR SHARE", [organization]);
  }
  // Whether the account still works and nobody has ended the session meanwhile.
  private async present(tx: PoolClient, { id, session }: Call["principal"]) {
    const { rowCount } = await tx.query(
      `SELECT 1 FROM control.users WHERE id=$1 AND status='active' AND NOT EXISTS (
 SELECT 1 FROM control.auth_sessions a WHERE a.id=$2 AND a.revoked_at IS NOT NULL)`,
      [id, session ?? null],
    );
    return !!rowCount;
  }
  private async inquiry(
    tx: PoolClient,
    organization: string,
    id: string | undefined,
    lock: "" | " FOR SHARE" = "",
  ) {
    const { rows } = await tx.query<Found>(caseById + lock, [id, organization]);
    return rows[0];
  }
  // Where the person is now whose personal workspace the organization was.
  private async formerly(s: Scope): Promise<Facts["personal_owner"]> {
    const { id, personal_owner: owner } = s.organization;
    if (owner === null) return;
    if (owner === s.actor) return "caller";
    return (await memberRole(s.tx, id, owner)) ? "member" : "gone";
  }
  // Asks again whether the caller may see what their request asked for, in the transaction that is
  // about to show it. The organization and the case are held until it ends, so a change of roles,
  // scope or governance comes before this answer or after it, never in between. How recent the
  // second factor has to be was judged when the request arrived. Returns the case as it is now.
  async still(s: Scope): Promise<Case | undefined> {
    const { tx, call, organization } = s;
    await this.share(tx, organization.id);
    const known = await this.present(tx, call.principal);
    const part = known ? await this.part(tx, call.principal, organization.id) : undefined;
    const found = part && (await this.inquiry(tx, organization.id, s.case.id, " FOR SHARE"));
    if (!found || found.sealed) return;
    const { now, ...current } = await this.organization(tx, organization.id);
    // A role that was given while the request ran counts from now on, not from its beginning.
    const grants = part.grants
      .filter((g) => g.valid_from <= now)
      .filter((g) => !g.valid_until || now < g.valid_until)
      .filter((g) => g.scope_type === "organization" || g.scope_id === found.id)
      .map(({ role }) => ({ role, valid_from: 0, valid_until: null }));
    const { effect } = authorize(matrix, s.action, {
      ...s.facts,
      tenant_active: active(current),
      governance: governance(current),
      grants,
    });
    return effect === "allow" ? found : undefined;
  }
  private async decide(
    s: Scope,
    { base, grants }: { base: Facts; grants: readonly GrantRow[] },
    params: Record<string, string>,
    load?: Loader,
  ): Promise<Problem | undefined> {
    const within = (type: string, id: string) =>
      grants.filter((g) => g.scope_type === type && g.scope_id === id).map(plain);
    const { historical = false, anyCase } = s.call.op;
    let facts = base,
      missing = false,
      container: "project.read" | "case.read" | "case.handover.read" | "approval.read" | undefined;
    if (historical) facts = { ...facts, personal_owner: await this.formerly(s) };
    if (params.project_id !== undefined) {
      container = "project.read";
      const { rows } = await s.tx.query<Project>(
        `SELECT id,slug,name,description,visibility,status,revision,created_at,updated_at
 FROM control.projects WHERE id=$1 AND organization_id=$2`,
        [internal("prj", params.project_id), s.organization.id],
      );
      if (rows[0]) {
        s.project = rows[0];
        facts = {
          ...facts,
          project: rows[0],
          grants: [...facts.grants, ...within("project", rows[0].id)],
        };
      } else missing = true;
    } else if (params.case_id !== undefined) {
      container = historical ? "case.handover.read" : "case.read";
      const found = await this.inquiry(s.tx, s.organization.id, internal("case", params.case_id));
      // A case that waits for its handover exists for the operations about handovers and for no other.
      if (found && (historical ? found.sealed || found.handed_over : !found.sealed)) {
        s.case = found;
        facts = { ...facts, grants: [...facts.grants, ...within("case", found.id)] };
      } else missing = true;
    } else if (params.approval_id !== undefined) {
      container = "approval.read";
      const { rows } = await s.tx.query<Approval>(approvals + " WHERE a.id=$2", [
        s.organization.id,
        internal("apr", params.approval_id),
      ]);
      const [found] = rows;
      if (found) {
        s.approval = found;
        const { project_id: project, asked_by, approver_role, require_mfa_fresh: mfa } = found;
        // A role in a project counts for the requests of this project and for no other one.
        const there = project === null ? [] : within("project", project);
        const approval = { asked_by, approver_role, mfa };
        facts = { ...facts, approval, grants: [...facts.grants, ...there] };
      } else missing = true;
    } else if (anyCase) {
      const everywhere = grants.filter((g) => g.scope_type === "case").map(plain);
      // The owner of a personal workspace can ask for its cases before there is one.
      if (s.personal && s.organization.personal_owner === s.actor)
        everywhere.push({ role: "case_personal", valid_from: 0, valid_until: null });
      facts = { ...facts, grants: [...facts.grants, ...everywhere] };
    }
    s.roles = facts.grants
      .filter((g) => g.valid_from <= facts.now && (!g.valid_until || facts.now < g.valid_until))
      .map((g) => g.role);
    if (load && !missing) {
      const more = await load(s);
      if (more) facts = { ...facts, ...more };
      else missing = true;
    }
    s.facts = { ...facts, missing };
    s.decision = authorize(matrix, s.action, s.facts);
    const { reason_code } = s.decision;
    if (reason_code === "allowed") return missing ? new Problem("resource.not_found") : undefined;
    const target = addressed(s);
    await s.write("access.denied", "denied", target.type, target.id, {
      action: s.action,
      ...target.details,
    });
    // A project, a case or a request the caller may not even see is reported as missing. The owner of a personal
    // workspace sees everything there is in it.
    const open = ["mfa_required", "personal_workspace", "tenant_suspended"].includes(reason_code);
    if (container && !open)
      if (missing || authorize(matrix, container, facts).effect === "deny")
        return new Problem("resource.not_found");
    if (reason_code === "mfa_required")
      return new Problem("auth.step_up_required", undefined, undefined, {
        challenge: { acr: "mfa", maxAge: facts.mfa_max_age },
      });
    return refusals[reason_code]();
  }
}
// The caller read an older version than the stored one.
export function unchanged(stored: number, read: number | undefined) {
  if (stored !== read) throw new Problem("precondition.failed");
}
