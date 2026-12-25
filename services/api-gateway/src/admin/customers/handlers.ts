// What the platform can do about an organization or a customer's account. Each of these leaves a record
// in the trail of whoever it concerns and tells them by email.
import { Problem, refuse } from "../../common/errors/problem";
import { external, internal, uuid } from "../../common/ids";
import type { Handler, Work } from "../governance";
import type { Messages } from "../mail";
import * as customers from "../ports/customers";
import type { TrailRecord } from "../trails";
import { ask, type JobKind } from "../work";
async function organizationOf(w: Work, wire: string) {
  const id = internal("org", wire);
  const found = id && (await customers.organization(w.tx, id));
  if (!found) throw new Problem("resource.not_found");
  return found;
}
async function userOf(w: Work, wire: string) {
  const id = internal("usr", wire);
  const found = id && (await customers.user(w.tx, id));
  if (!found) throw new Problem("resource.not_found");
  return found;
}
const aboutOrganization = (o: customers.Organization) => ({
  type: "organization",
  id: external("org", o.id),
  label: o.name,
  tenant: o.tenant_id,
});
const aboutUser = (u: customers.User) => ({
  type: "user",
  id: external("usr", u.id),
  label: u.name ?? u.email,
});
export function customerHandlers(messages: Messages) {
  const standing = (
    kind: "organization.suspend" | "organization.reinstate",
    title: string,
    from: "active" | "suspended",
    to: "active" | "suspended",
    // What the customer reads in their own trail, which is also the name of the email.
    known: "organization.suspended" | "organization.reinstated",
  ): Handler<{ org_id: string }> => ({
    kind,
    title,
    action: kind,
    async prepare(w, p) {
      const o = await organizationOf(w, p.org_id);
      if (o.status !== from) throw refuse("resource.conflict", "already_done");
      return {
        target: aboutOrganization(o),
        state: [o.status],
        changes: [{ field: "status", from, to }],
      };
    },
    async apply(w, p, { target }) {
      const o = await organizationOf(w, p.org_id);
      await customers.setStanding(w.tx, o, to, w.requester, w.ctx);
      await messages.organization(w.tx, o.tenant_id, ["org_owner"], {
        template: known,
        event: w.audit,
        values: {
          organization: o.name,
          ...(to === "suspended" ? { reason: w.reason } : {}),
          reference: external("pae", w.audit),
          time: w.now.toISOString(),
        },
      });
      return {
        records: [
          {
            kind: "tenant",
            subject: o.tenant_id,
            action: known,
            target_type: target.type,
            target: target.id,
            details: { reason: w.reason },
          },
        ],
      };
    },
  });
  // The trails of the person and of every organization they belong to.
  async function concerned(w: Work, u: customers.User, action: string) {
    const belongs = await customers.memberships(w.tx, u.id);
    const about = {
      action,
      target_type: "user",
      target: external("usr", u.id),
      details: { reason: w.reason },
    };
    const records: TrailRecord[] = [
      { ...about, kind: "account", subject: u.id },
      ...belongs.map((m) => ({ ...about, kind: "tenant" as const, subject: m.tenant_id })),
    ];
    return { belongs, records };
  }
  async function tell(
    w: Work,
    u: customers.User,
    belongs: readonly customers.Membership[],
    intervention: string,
    next_step: string,
    // They hear of it although the account is disabled.
    disabled = false,
  ) {
    const reference = external("pae", w.audit),
      time = w.now.toISOString();
    await messages.customer(w.tx, u.id, {
      template: "account.security_intervention",
      event: w.audit,
      values: { intervention, next_step, reference, time },
      disabled,
    });
    for (const m of belongs)
      await messages.organization(
        w.tx,
        m.tenant_id,
        customers.answerable,
        {
          template: "member.security_intervention",
          event: w.audit + ":" + m.tenant_id,
          values: {
            organization: m.name,
            person: u.name ?? external("usr", u.id),
            intervention,
            reference,
            time,
          },
        },
        u.id,
      );
  }
  const provider = (w: Work, u: customers.User, kind: JobKind) =>
    ask(
      w.tx,
      {
        realm: "customers",
        kind,
        subject: u.id,
        approval: w.approval,
        correlation: w.ctx.request_id,
      },
      w.now,
    );
  const disable: Handler<{ user_id: string }> = {
    kind: "user.disable",
    title: "Disable a customer's account",
    action: "user.disable",
    async prepare(w, p) {
      const u = await userOf(w, p.user_id);
      if (u.status !== "active") throw refuse("resource.conflict", "already_done");
      return {
        target: aboutUser(u),
        state: [u.status],
        changes: [{ field: "status", from: "active", to: "disabled" }],
      };
    },
    async apply(w, p) {
      const u = await userOf(w, p.user_id);
      const { belongs, records } = await concerned(w, u, "account.disabled");
      // Before the account is disabled: a disabled one gets no messages.
      await tell(
        w,
        u,
        belongs,
        "The account was disabled",
        "You cannot sign in for now. Contact AgentForge support and give the reference above.",
      );
      await customers.setAccount(w.tx, u.id, "disabled");
      const sessions_ended = await customers.endSessions(w.tx, u.id, "account_disabled", w.ctx);
      await provider(w, u, "disable");
      return { records, details: { sessions_ended } };
    },
  };
  const reinstate: Handler<{ user_id: string }> = {
    kind: "user.reinstate",
    title: "Enable a customer's account again",
    action: "user.reinstate",
    async prepare(w, p) {
      const u = await userOf(w, p.user_id);
      if (u.status !== "disabled") throw refuse("resource.conflict", "already_done");
      return {
        target: aboutUser(u),
        state: [u.status],
        changes: [{ field: "status", from: "disabled", to: "active" }],
      };
    },
    async apply(w, p) {
      const u = await userOf(w, p.user_id);
      const { belongs, records } = await concerned(w, u, "account.enabled");
      const closed = await customers.setAccount(w.tx, u.id, "active");
      await tell(
        w,
        u,
        belongs,
        "The account was enabled again",
        // A reset that has not finished, or that failed, still keeps everybody out.
        closed
          ? "You cannot sign in yet, because your old ways to sign in are still being removed. After that, choose “Forgot password?” on the sign-in page and set up a new second factor. If that does not work, contact AgentForge support and give the reference above."
          : "You can sign in again. If your password was removed meanwhile, choose “Forgot password?” on the sign-in page, and then set up a new second factor.",
      );
      await provider(w, u, "enable");
      return { records, unfinished: true };
    },
  };
  const end: Handler<{ user_id: string }> = {
    kind: "user.sessions.revoke",
    title: "End every session of a customer",
    action: "user.sessions.revoke",
    async prepare(w, p) {
      return { target: aboutUser(await userOf(w, p.user_id)), state: [] };
    },
    async apply(w, p) {
      const u = await userOf(w, p.user_id);
      const { belongs, records } = await concerned(w, u, "account.sessions_ended");
      const sessions_ended = await customers.endSessions(w.tx, u.id, "administrator", w.ctx);
      await tell(
        w,
        u,
        belongs,
        "Every session was ended",
        "Sign in again. If you think that somebody else used the account, choose a new password.",
      );
      // Also those that this side has never seen.
      await provider(w, u, "end_sessions");
      return { records, details: { sessions_ended } };
    },
  };
  const reset: Handler<{ user_id: string }> = {
    kind: "user.mfa.reset",
    title: "Remove every way in which a customer signs in",
    action: "user.mfa.reset",
    // Also for a disabled account, which stays disabled: first nobody gets in, then nothing is left with
    // which somebody could, and only then the person comes back.
    async prepare(w, p) {
      const u = await userOf(w, p.user_id);
      return {
        target: aboutUser(u),
        state: [u.status, u.email],
        // Whoever knew only the password could otherwise register a second factor of their own. And an
        // account at Google or GitHub that somebody else has connected needs neither of the two.
        changes: [
          { field: "password", from: "as set", to: "removed" },
          { field: "second_factor", from: "as registered", to: "removed" },
          { field: "connected_accounts", from: "as connected", to: "removed" },
        ],
      };
    },
    async apply(w, p) {
      const u = await userOf(w, p.user_id);
      const { belongs, records } = await concerned(w, u, "account.second_factor_reset");
      const sessions_ended = await customers.endSessions(w.tx, u.id, "administrator", w.ctx, true);
      await tell(
        w,
        u,
        belongs,
        "Every way to sign in was removed: password, second factor and connected Google and GitHub accounts. Every session was ended",
        u.status === "active"
          ? "On the sign-in page, choose “Forgot password?”. The link that we send you leads to a new password. Links from before no longer work. Then set up a new second factor, and connect Google or GitHub again if you used them."
          : "The account stays disabled. We write to you as soon as you can use it again.",
        true,
      );
      await provider(w, u, "reset_factors");
      return { records, details: { sessions_ended }, unfinished: true };
    },
  };
  // A request of a customer about their own data. Nothing carries it out yet, so it is kept with what
  // it waits for. A deletion stays blocked as long as nobody can say whether a legal hold exists.
  const data: Handler<{ kind: "export" | "deletion"; org_id?: string; user_id?: string }> = {
    kind: "data_request.open",
    title: "Accept a customer's request about their data",
    action: "data_request.open",
    async prepare(w, p) {
      const target = p.org_id
        ? aboutOrganization(await organizationOf(w, p.org_id))
        : aboutUser(await userOf(w, p.user_id!));
      return { target, state: [], changes: [{ field: "request", from: null, to: p.kind }] };
    },
    async apply(w, p) {
      const o = p.org_id ? await organizationOf(w, p.org_id) : undefined;
      const u = p.user_id ? await userOf(w, p.user_id) : undefined;
      const id = uuid();
      const blocked = p.kind === "deletion" ? "legal_hold_unchecked" : null;
      await w.tx.query(
        `INSERT INTO platform.data_requests (id,kind,tenant_id,user_id,state,blocked_by,approval_id,
 requested_by,created_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
        [
          id,
          p.kind,
          o?.tenant_id ?? null,
          u?.id ?? null,
          blocked ? "blocked" : "accepted",
          blocked,
          w.approval,
          w.requester,
          w.now,
        ],
      );
      const data_request_id = external("dsr", id);
      return {
        details: { data_request_id, request: p.kind, blocked_by: blocked },
        records: [
          {
            kind: o ? "tenant" : "account",
            subject: o?.tenant_id ?? u!.id,
            action: "data_request.recorded",
            target_type: "data_request",
            target: data_request_id,
            details: { request: p.kind, blocked_by: blocked },
          },
        ],
      };
    },
  };
  return [
    standing(
      "organization.suspend",
      "Suspend an organization",
      "active",
      "suspended",
      "organization.suspended",
    ),
    standing(
      "organization.reinstate",
      "Reinstate an organization",
      "suspended",
      "active",
      "organization.reinstated",
    ),
    disable,
    reinstate,
    end,
    reset,
    data,
  ] as Handler<never>[];
}
