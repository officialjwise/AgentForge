// How access to a customer's content comes to an end, and how it can begin without their consent.
import type { PoolClient } from "pg";
import type { Logger } from "pino";
import { invalidField, Problem, refuse } from "../../common/errors/problem";
import { external, internal } from "../../common/ids";
import { scopeText, standing, type Resource } from "../../common/support";
import { instant } from "../../common/time";
import type { Decisions } from "../decisions";
import { found, settled } from "../findings";
import { Against, type Handler, type Work } from "../governance";
import type { Messages } from "../mail";
import { answerable, organization, type Organization } from "../ports/customers";
import * as port from "../ports/support";
import { memberOf } from "../staff/people";
import type { TrailRecord } from "../trails";
export const wireId = (id: string) => external("sup", id);
// What the customer reads where the account of the member of staff has no name.
export const unnamed = "AgentForge staff";
export async function grantOf(tx: PoolClient, wire: string) {
  const id = internal("sup", wire);
  const found = id && (await port.supportGrant(tx, id));
  if (!found) throw new Problem("resource.not_found");
  return found;
}
export async function scopeOf(tx: PoolClient, organization_id: string, project_id?: string) {
  const id = internal("org", organization_id);
  const found = id && (await organization(tx, id));
  if (!found) throw invalidField("/organization_id");
  const project = project_id === undefined ? null : internal("prj", project_id);
  if (project === undefined || (project && !(await port.hasProject(tx, found.id, project))))
    throw invalidField("/project_id");
  return { organization: found, project };
}
const recordOf = (
  g: Pick<port.SupportGrant, "id" | "tenant_id" | "tell_at">,
  action: string,
  details: Readonly<Record<string, unknown>>,
  now: Date,
): TrailRecord => ({
  kind: "tenant",
  subject: g.tenant_id,
  action,
  target_type: "support_access",
  target: wireId(g.id),
  details,
  // As long as the customer may not know of an emergency, they hear nothing about its end either.
  ...(g.tell_at && g.tell_at > now ? { from: g.tell_at } : {}),
});
// Tells those who answer for the organization that support can see something, or no longer can.
export async function tellPhase(
  messages: Messages,
  tx: PoolClient,
  g: port.SupportGrant,
  phase: "started" | "ended",
  ends: Date,
  event: string,
) {
  await messages.organization(tx, g.tenant_id, answerable, {
    template: "access.privileged",
    event,
    values: {
      organization: g.organization,
      phase,
      scope: scopeText(g.project_id, g.resource),
      starts_at: (g.decided_at ?? g.requested_at).toISOString(),
      ends_at: ends.toISOString(),
      reference: wireId(g.id),
    },
  });
}
// Ends an access, or withdraws the request for one, and leaves a record for the customer. Those who
// answer for the organization are told as well, unless they may not know of it yet.
export async function close(
  tx: PoolClient,
  g: port.Open,
  by: "staff" | "platform",
  reason: string,
  now: Date,
  messages?: Messages,
) {
  const active = g.state === "active";
  await port.end(tx, g.id, by, now);
  if (messages && active && !(g.tell_at && !g.told_at)) {
    const whole = (await port.supportGrant(tx, g.id))!;
    await tellPhase(messages, tx, whole, "ended", now, g.id + ":ended");
  }
  const action = active ? "support.access_ended" : "support.access_withdrawn";
  return recordOf(g, action, { reason }, now);
}
// It counts as told once a message is on its way to at least one of them. Until then it is tried again,
// and somebody of the staff can see that the customer may need a call.
export async function tellEmergency(
  messages: Messages,
  log: Logger,
  tx: PoolClient,
  g: port.SupportGrant,
  now: Date,
) {
  const reached = await messages.organization(tx, g.tenant_id, answerable, {
    template: "access.emergency",
    event: g.id,
    values: {
      organization: g.organization,
      scope: scopeText(g.project_id, g.resource),
      reason: g.purpose,
      starts_at: g.requested_at.toISOString(),
      ends_at: (g.ended_at ?? g.expires_at!).toISOString(),
      reference: wireId(g.id),
    },
  });
  if (reached) {
    await port.told(tx, g.id, now);
    return settled(tx, "customer_not_told", [wireId(g.id)]);
  }
  await port.tried(tx, g.id, now);
  await found(tx, log, {
    kind: "customer_not_told",
    target: wireId(g.id),
    details: {
      organization_id: external("org", g.organization_id),
      staff_id: external("stf", g.staff_id),
    },
  });
}
// The longest time for which a legal obligation can keep the customer from hearing of it. Whoever
// needs more decides again.
const longestDelay = 90 * 86400000;
interface Emergency {
  readonly grant_id: string;
  readonly organization_id: string;
  readonly resource: Resource;
  readonly project_id?: string;
  readonly minutes: number;
  readonly delay?: { readonly until: string; readonly obligation: string };
}
export function supportHandlers(messages: Messages, decisions: Decisions, log: Logger) {
  const end: Handler<{ grant_id: string }> = {
    kind: "support.end",
    title: "End a support access",
    action: "support.access.end",
    async prepare(w, p) {
      const g = await grantOf(w.tx, p.grant_id);
      const now = standing(g, w.now);
      if (now !== "requested" && now !== "active")
        throw refuse("resource.conflict", now === "expired" ? "grant_expired" : "grant_ended");
      return {
        target: {
          type: "support_access",
          id: p.grant_id,
          label: g.organization,
          tenant: g.tenant_id,
        },
        state: [g.state],
        changes: [
          { field: "state", from: g.state, to: g.state === "requested" ? "withdrawn" : "ended" },
        ],
      };
    },
    async apply(w, p) {
      const g = await grantOf(w.tx, p.grant_id);
      const by = g.staff_id === w.requester ? "staff" : "platform";
      return { records: [await close(w.tx, g, by, w.reason, w.now, messages)] };
    },
  };
  const from = (w: Work, p: Emergency) =>
    p.delay ? instant(p.delay.until, "/delay/until") : w.now;
  const emergency: Handler<Emergency> = {
    kind: "support.emergency",
    title: "Emergency access to a customer's content",
    action: "support.access.emergency",
    adds: ["grant_id"],
    personal: true,
    async prepare(w, p) {
      const { organization: o } = await scopeOf(w.tx, p.organization_id, p.project_id);
      if (p.project_id && p.resource !== "projects") throw invalidField("/project_id");
      const longest = decisions.minutes("emergency_access");
      const target = {
        type: "organization",
        id: p.organization_id,
        label: o.name,
        tenant: o.tenant_id,
      };
      // The owner of the platform has to say how long at most. Until then there is none.
      if (longest === undefined)
        return new Against(target, refuse("policy.denied", "owner_decision_pending"));
      if (p.minutes > longest) throw invalidField("/minutes");
      if (p.delay) {
        const until = from(w, p).getTime() - w.now.getTime();
        // When it is approved, a short delay may already be over. Then the customer is told at once.
        if (!w.approval && until <= 0) throw invalidField("/delay/until");
        if (until > longestDelay) throw invalidField("/delay/until");
      }
      if (o.status !== "active") return new Against(target, new Problem("tenant.suspended"));
      return {
        target,
        state: [o.status, longest],
        changes: [
          { field: "scope", from: null, to: p.project_id ?? "organization" },
          { field: "resource", from: null, to: p.resource },
          { field: "minutes", from: null, to: String(p.minutes) },
          {
            field: "customer_told",
            from: null,
            to: p.delay ? `${p.delay.until}: ${p.delay.obligation}`.slice(0, 500) : "at once",
          },
        ],
      };
    },
    async apply(w, p) {
      const { organization: o, project } = await scopeOf(w.tx, p.organization_id, p.project_id);
      await decisions.rely(w.tx, "emergency_access", w.now, w.ctx.request_id);
      const id = internal("sup", p.grant_id)!;
      const later = from(w, p) > w.now;
      await port.open(w.tx, {
        id,
        ...about(o, project),
        resource: p.resource,
        staff: w.requester,
        staff_name: (await memberOf(w.tx, w.requester))?.name ?? unnamed,
        purpose: w.reason,
        minutes: p.minutes,
        at: w.now,
        lapses: new Date(w.now.getTime() + p.minutes * 60000),
        approval: w.approval!,
        tell_at: later ? from(w, p) : w.now,
        delay_reason: later ? p.delay!.obligation : null,
      });
      const g = (await port.supportGrant(w.tx, id))!;
      if (!later) await tellEmergency(messages, log, w.tx, g, w.now);
      return {
        details: {
          grant_id: p.grant_id,
          resource: p.resource,
          minutes: p.minutes,
          customer_told_from: g.tell_at!.toISOString(),
        },
        records: [
          recordOf(
            g,
            "support.emergency_access",
            {
              reason: w.reason,
              minutes: p.minutes,
              scope: p.project_id ?? "organization",
              resource: p.resource,
            },
            w.now,
          ),
        ],
        reviews: ["emergency_access", ...(later ? (["legal_delay"] as const) : [])],
        evidence: "emergency_access",
      };
    },
  };
  return [end, emergency] as Handler<never>[];
}
export const about = (o: Pick<Organization, "id" | "tenant_id">, project: string | null) => ({
  tenant: o.tenant_id,
  organization: o.id,
  project,
});
