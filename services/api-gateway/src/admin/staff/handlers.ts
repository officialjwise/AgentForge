// What it means to appoint, suspend or reinstate a member of staff. Who has to agree is decided
// elsewhere (governance.ts); the rules here hold whoever agrees. The database keeps the most important
// ones a second time.
import { invalidField, Problem, refuse } from "../../common/errors/problem";
import { external, internal, uuid } from "../../common/ids";
import { instant } from "../../common/time";
import type { Sessions } from "../../identity/sessions";
import { held, type Held, type Target } from "../authz/desk";
import { apart, elevated, type Action, type Role } from "../authz/engine";
import { endAlone } from "../authz/operators";
import { Against, type Applied, type Handler, type Plan, type Work } from "../governance";
import type { Messages } from "../mail";
import { setting } from "../settings";
import { ask } from "../work";
import { leave } from "./leaving";
import { memberColumns, memberOf, otherOwners, powerful, titleOf, type Member } from "./people";
export interface Dependencies {
  readonly issuer: string;
  readonly sessions: Sessions;
  readonly messages: Messages;
}
const day = 86400000;
const target = (m: Pick<Member, "id" | "name" | "email">): Target & { label: string | null } => ({
  type: "staff",
  id: external("stf", m.id),
  label: m.name ?? m.email,
});
// What a decision about somebody rests on: whether they are active and what they hold.
const standing = (m: Member, grants: readonly Held[]) => [
  m.status,
  grants.map((g) => [g.role, g.expires_at?.toISOString() ?? null]),
];
const named = (grants: readonly Held[]) => grants.map((g) => titleOf(g.role)).join(", ") || null;
async function find(w: Work, wire: string) {
  const id = internal("stf", wire);
  const member = id && (await memberOf(w.tx, id));
  if (!member) throw new Problem("resource.not_found");
  return { member, grants: await held(w.tx, member.id, w.now) };
}
// An elevated role is given for a certain time, and an owner's role never runs out by itself.
async function ending(w: Work, role: Role, wire: string | null | undefined) {
  const at = wire ? instant(wire, "/expires_at") : null;
  if (role === "platform_owner") {
    if (at) throw invalidField("/expires_at");
    return null;
  }
  if (!at) {
    if (elevated.has(role)) throw invalidField("/expires_at");
    return null;
  }
  const longest = elevated.has(role) ? await setting(w.tx, "staff.grant.elevated_longest") : 3650;
  if (at <= w.now || at.getTime() > w.now.getTime() + longest * day)
    throw invalidField("/expires_at");
  return at;
}
export const acting = (role: Role, grants: readonly Held[]): Action =>
  // More power for somebody who has some, or one of the powerful roles: that takes class C.
  elevated.has(role) || grants.some((g) => g.role !== role) ? "staff.elevate" : "staff.appoint";
export function staffHandlers({ issuer, sessions, messages }: Dependencies) {
  // Ends what somebody has open. A change of their roles counts from the next sign-in on.
  async function close(w: Work, person: string, reason: "administrator" | "account_disabled") {
    const { ended, refresh } = await sessions.close(w.tx, person, { all: true }, reason, w.ctx);
    if (refresh.length) w.after.push(async () => void (await sessions.farewell(refresh)));
    return ended.length;
  }
  async function give(w: Work, person: string, role: Role, expires: Date | null) {
    // A role that ran out, or one that is given again for longer.
    const { rowCount } = await w.tx.query(
      `UPDATE platform.role_grants SET revoked_at=$3,
 revoke_reason=CASE WHEN expires_at<=$3 THEN 'expired' ELSE 'replaced' END,
 revoked_by=CASE WHEN expires_at<=$3 THEN NULL ELSE $4::uuid END
 WHERE user_id=$1 AND role=$2 AND revoked_at IS NULL`,
      [person, role, w.now, w.requester],
    );
    const id = uuid();
    await w.tx.query(
      `INSERT INTO platform.role_grants (id,user_id,role,origin,granted_by,approved_by,approval_id,reason,
 granted_at,expires_at) VALUES ($1,$2,$3,'api',$4,$5,$6,$7,$8,$9)`,
      [id, person, role, w.requester, w.approver, w.approval, w.reason, w.now, expires],
    );
    return { id: external("sga", id), replaced: !!rowCount };
  }
  function changed(w: Work, person: string, before: readonly Held[], after: readonly string[]) {
    return messages.staff(w.tx, [person], {
      template: "staff.role_changed",
      event: w.audit,
      values: {
        role: after.map(titleOf).join(", ") || "None",
        former_role: named(before) ?? "None",
        time: w.now.toISOString(),
      },
    });
  }
  // Whether this person may hold the role next to what they have, and until when.
  async function fitting(
    w: Work,
    about: Target & { label: string | null },
    grants: readonly Held[],
    role: Role,
    until: string | null | undefined,
  ) {
    const expires = await ending(w, role, until);
    const action = acting(role, grants);
    const now = grants.find((g) => g.role === role);
    // Given again for longer is no conflict. Everything else about a role they have is.
    if (now && (!now.expires_at || (expires && expires <= now.expires_at)))
      throw refuse("resource.conflict", "already_done");
    if (
      apart(
        grants.map((g) => g.role),
        role,
      )
    )
      return new Against(about, refuse("policy.denied", "role_conflict"), action);
    return { action, expires };
  }
  const invite: Handler<{
    staff_id: string;
    email: string;
    name: string;
    role: Role;
    expires_at?: string | null;
  }> = {
    kind: "staff.invite",
    title: "Appoint a new member of staff",
    action: "staff.appoint",
    adds: ["staff_id"],
    async prepare(w, p) {
      const { rows } = await w.tx.query<Member>(
        `SELECT ${memberColumns} FROM platform.users u WHERE lower(u.email)=lower($1)
 ORDER BY u.id DESC LIMIT 1`,
        [p.email],
      );
      const former = rows[0];
      // Reinstating is the way back for somebody who was suspended.
      if (former && former.status !== "active")
        throw refuse("resource.conflict", "account_disabled");
      if (former?.first_signed_in_at) throw refuse("resource.conflict", "already_invited");
      const id = former?.id ?? internal("stf", p.staff_id)!;
      // Somebody who was invited before keeps the name and the address that stand there.
      const about = target(former ?? { id, name: p.name, email: p.email });
      const grants = former ? await held(w.tx, id, w.now) : [];
      const again = grants.some((g) => g.role === p.role);
      const fit = again
        ? { action: acting(p.role, []), expires: null }
        : await fitting(w, about, grants, p.role, p.expires_at);
      if (fit instanceof Against) return fit;
      return {
        target: about,
        action: fit.action,
        subject: id,
        state: [former ? "invited" : "unknown", grants.map((g) => g.role)],
        changes: [
          ...(former
            ? []
            : [
                { field: "email", from: null, to: p.email },
                { field: "name", from: null, to: p.name },
              ]),
          again
            ? { field: "invitation", from: "sent", to: "sent again" }
            : { field: "role", from: named(grants), to: titleOf(p.role) },
          ...(fit.expires
            ? [{ field: "expires_at", from: null, to: fit.expires.toISOString() }]
            : []),
        ],
      } satisfies Plan;
    },
    async apply(w, p, plan) {
      const person = plan.subject!;
      await w.tx.query(
        `INSERT INTO platform.users (id,issuer,email,name,invited_by,created_at,updated_at)
 VALUES ($1,$2,$3,$4,$5,$6,$6) ON CONFLICT (id) DO NOTHING`,
        [person, issuer, p.email, p.name, w.requester, w.now],
      );
      const grants = await held(w.tx, person, w.now);
      const given = grants.some((g) => g.role === p.role)
        ? undefined
        : await give(w, person, p.role, await ending(w, p.role, p.expires_at));
      // The identity provider creates the account and sends the link. No other message goes out.
      await ask(
        w.tx,
        {
          realm: "staff",
          kind: "create",
          subject: person,
          approval: w.approval,
          correlation: w.ctx.request_id,
        },
        w.now,
      );
      return {
        details: { role: p.role, grant_id: given?.id ?? null },
        evidence: "grant",
        unfinished: true,
      };
    },
  };
  const appoint: Handler<{ staff_id: string; role: Role; expires_at?: string | null }> = {
    kind: "staff.grant",
    title: "Give a member of staff a role",
    action: "staff.appoint",
    async prepare(w, p) {
      const { member, grants } = await find(w, p.staff_id);
      const about = target(member);
      if (member.status !== "active") throw refuse("resource.conflict", "account_disabled");
      const fit = await fitting(w, about, grants, p.role, p.expires_at);
      if (fit instanceof Against) return fit;
      return {
        target: about,
        action: fit.action,
        subject: member.id,
        state: standing(member, grants),
        changes: [
          { field: "role", from: named(grants), to: titleOf(p.role) },
          ...(fit.expires
            ? [{ field: "expires_at", from: null, to: fit.expires.toISOString() }]
            : []),
        ],
      } satisfies Plan;
    },
    async apply(w, p, plan) {
      const person = plan.subject!;
      const before = await held(w.tx, person, w.now);
      const given = await give(w, person, p.role, await ending(w, p.role, p.expires_at));
      const after = (await held(w.tx, person, w.now)).map((g) => g.role);
      const sessions_ended = await close(w, person, "administrator");
      await changed(w, person, before, after);
      await endAlone(w.tx, w.now, w.ctx.request_id);
      return {
        details: { role: p.role, grant_id: given.id, sessions_ended },
        evidence: "grant",
      } satisfies Applied;
    },
  };
  const revoke: Handler<{ staff_id: string; grant_id: string }> = {
    kind: "staff.grant.revoke",
    title: "Take a role away",
    action: "staff.grant.revoke",
    async prepare(w, p) {
      const { member, grants } = await find(w, p.staff_id);
      const about = target(member);
      const grant = grants.find((g) => external("sga", g.id) === p.grant_id);
      if (!grant) throw new Problem("resource.not_found");
      if (member.id === w.requester)
        return new Against(about, refuse("policy.self_elevation", "self_grant"));
      if (grant.role === "platform_owner" && !(await otherOwners(w.tx, member.id)))
        return new Against(about, refuse("policy.denied", "last_owner"));
      const left = grants.filter((g) => g !== grant);
      return {
        target: about,
        state: standing(member, grants),
        changes: [{ field: "role", from: named(grants), to: named(left) }],
      };
    },
    async apply(w, p) {
      const person = internal("stf", p.staff_id)!;
      const before = await held(w.tx, person, w.now);
      const gone = before.find((g) => external("sga", g.id) === p.grant_id)!;
      await w.tx.query(
        `UPDATE platform.role_grants SET revoked_at=$2,revoked_by=$3,revoke_reason=$4 WHERE id=$1`,
        [gone.id, w.now, w.requester, w.reason],
      );
      const sessions_ended = await close(w, person, "administrator");
      const after = before.filter((g) => g !== gone).map((g) => g.role);
      await changed(w, person, before, after);
      return { details: { role: gone.role, grant_id: p.grant_id, sessions_ended } };
    },
  };
  const suspend: Handler<{ staff_id: string }> = {
    kind: "staff.suspend",
    title: "Suspend a member of staff",
    action: "staff.suspend",
    async prepare(w, p) {
      const { member, grants } = await find(w, p.staff_id);
      const about = target(member);
      if (member.status !== "active") throw refuse("resource.conflict", "already_done");
      if (member.id === w.requester)
        return new Against(about, refuse("policy.separation_of_duties", "own_request"));
      if (grants.some((g) => g.role === "platform_owner") && !(await otherOwners(w.tx, member.id)))
        return new Against(about, refuse("policy.denied", "last_owner"));
      return {
        target: about,
        state: standing(member, grants),
        changes: [{ field: "status", from: "active", to: "suspended" }],
      };
    },
    async apply(w, p) {
      const person = internal("stf", p.staff_id)!;
      const sessions_ended = await close(w, person, "account_disabled");
      const left = await leave(w.tx, person, w.now, w.ctx.request_id, messages);
      return { details: { sessions_ended, ...left.details }, records: left.records };
    },
  };
  const reinstate: Handler<{ staff_id: string }> = {
    kind: "staff.reinstate",
    title: "Reinstate a member of staff",
    action: "staff.reinstate",
    async prepare(w, p) {
      const { member, grants } = await find(w, p.staff_id);
      if (member.status === "active") throw refuse("resource.conflict", "already_done");
      const roles = grants.map((g) => g.role);
      return {
        target: target(member),
        action: powerful(roles) ? "staff.reinstate.elevated" : "staff.reinstate",
        subject: member.id,
        state: standing(member, grants),
        changes: [
          { field: "status", from: "suspended", to: "active" },
          { field: "role", from: null, to: named(grants) },
        ],
      };
    },
    async apply(w, _p, plan) {
      const person = plan.subject!;
      // What began at the provider while they were suspended does not count either.
      await w.tx.query(
        `UPDATE platform.users SET status='active',sessions_from=clock_timestamp(),revision=revision+1,
 updated_at=$2 WHERE id=$1`,
        [person, w.now],
      );
      await ask(
        w.tx,
        {
          realm: "staff",
          kind: "enable",
          subject: person,
          approval: w.approval,
          correlation: w.ctx.request_id,
        },
        w.now,
      );
      await endAlone(w.tx, w.now, w.ctx.request_id);
      return { evidence: "grant", unfinished: true };
    },
  };
  const end: Handler<{ staff_id: string }> = {
    kind: "staff.sessions.revoke",
    title: "End every session of a member of staff",
    action: "staff.sessions.revoke",
    async prepare(w, p) {
      const { member } = await find(w, p.staff_id);
      return { target: target(member), state: [] };
    },
    async apply(w, p) {
      const person = internal("stf", p.staff_id)!;
      const sessions_ended = await close(w, person, "administrator");
      // Also those that this side has never seen.
      await ask(
        w.tx,
        { realm: "staff", kind: "end_sessions", subject: person, correlation: w.ctx.request_id },
        w.now,
      );
      return { details: { sessions_ended } };
    },
  };
  const reset: Handler<{ staff_id: string }> = {
    kind: "staff.authenticators.reset",
    title: "Remove the password and every authenticator of a member of staff",
    action: "staff.authenticators.reset",
    async prepare(w, p) {
      // Also for somebody who is suspended. They stay so, and get their link when they come back.
      const { member, grants } = await find(w, p.staff_id);
      return {
        target: target(member),
        subject: member.id,
        state: standing(member, grants),
        // Whoever knew only the password could otherwise register a passkey of their own.
        changes: [
          { field: "password", from: "as set", to: "removed" },
          { field: "authenticators", from: "registered", to: "removed" },
        ],
      };
    },
    async apply(w, _p, plan) {
      const person = plan.subject!;
      const { rowCount } = await w.tx.query(
        `UPDATE platform.authenticators SET removal_asked_at=$2
 WHERE user_id=$1 AND removed_at IS NULL AND removal_asked_at IS NULL`,
        [person, w.now],
      );
      const sessions_ended = await close(w, person, "administrator");
      await ask(
        w.tx,
        {
          realm: "staff",
          kind: "reset_factors",
          subject: person,
          approval: w.approval,
          correlation: w.ctx.request_id,
        },
        w.now,
      );
      return { details: { authenticators: rowCount ?? 0, sessions_ended }, unfinished: true };
    },
  };
  const remove: Handler<{ authenticator_id: string }> = {
    kind: "authenticator.remove",
    title: "Remove an authenticator",
    action: "authenticator.manage",
    async prepare(w, p) {
      const about = { type: "authenticator", id: p.authenticator_id };
      const { rows } = await w.tx.query<{ id: string; kind: string; label: string | null }>(
        `SELECT id,kind,label FROM platform.authenticators
 WHERE user_id=$1 AND removed_at IS NULL AND removal_asked_at IS NULL`,
        [w.requester],
      );
      const found = rows.find((r) => external("atr", r.id) === p.authenticator_id);
      if (!found) throw new Problem("resource.not_found");
      if (found.kind === "passkey" && rows.filter((r) => r.kind === "passkey").length < 2)
        return new Against(about, refuse("policy.denied", "last_authenticator"));
      return { target: { ...about, label: found.label }, state: [] };
    },
    async apply(w, p) {
      const id = internal("atr", p.authenticator_id)!;
      await w.tx.query("UPDATE platform.authenticators SET removal_asked_at=$2 WHERE id=$1", [
        id,
        w.now,
      ]);
      await ask(
        w.tx,
        {
          realm: "staff",
          kind: "remove_factor",
          subject: w.requester,
          parameters: { authenticator_id: p.authenticator_id },
          correlation: w.ctx.request_id,
        },
        w.now,
      );
      return {};
    },
  };
  return [invite, appoint, revoke, suspend, reinstate, end, reset, remove] as Handler<never>[];
}
