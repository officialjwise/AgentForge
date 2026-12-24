import type { Logger } from "pino";
import { Reply, type Call } from "../../api/http";
import { paginate } from "../../api/paging";
import { invalidField, Problem, refuse } from "../../common/errors/problem";
import { sha256, token } from "../../common/crypto";
import { external, internal, uuid } from "../../common/ids";
import { scopeText, standing } from "../../common/support";
import { scoped } from "../../db/transaction";
import { on } from "../../settings/features";
import type { Desk, Duty } from "../authz/desk";
import { allowed } from "../authz/engine";
import type { Governance } from "../governance";
import type { Messages } from "../mail";
import { answerable, organization } from "../ports/customers";
import * as port from "../ports/support";
import { setting } from "../settings";
import { colleagueOf } from "../staff/people";
import { record } from "../trails";
import { about, grantOf, scopeOf, tellEmergency, unnamed, wireId } from "./handlers";
import type {
  endAccess,
  getAccess,
  issueTicket,
  listAccess,
  requestAccess,
  requestEmergency,
} from "./operations";
export class SupportService {
  constructor(
    private readonly desk: Desk,
    private readonly governance: Governance,
    private readonly messages: Messages,
    private readonly log: Logger,
  ) {}
  private wire(d: Duty, g: port.SupportGrant) {
    const now = standing(g, d.now);
    const own = g.staff_id === d.actor;
    const ends = !!allowed("support.access.end", d.roles, own ? ["execute", "own"] : ["execute"]);
    return {
      id: wireId(g.id),
      kind: g.kind,
      state: now,
      organization: { organization_id: external("org", g.organization_id), name: g.organization },
      project_id: g.project_id && external("prj", g.project_id),
      resource: g.resource,
      staff: colleagueOf(g.staff_id, g.staff_name),
      purpose: g.purpose,
      minutes: g.minutes,
      requested_at: g.requested_at.toISOString(),
      lapses_at: g.lapses_at.toISOString(),
      started_at:
        g.expires_at && g.state !== "declined"
          ? (g.decided_at ?? g.requested_at).toISOString()
          : null,
      expires_at: g.expires_at?.toISOString() ?? null,
      ended_at: g.ended_at?.toISOString() ?? null,
      ended_by: g.ended_by,
      approval_id: g.approval_id && external("apr", g.approval_id),
      customer_told: g.tell_at
        ? {
            planned_at: g.tell_at.toISOString(),
            told_at: g.told_at?.toISOString() ?? null,
            delay_reason: g.delay_reason,
          }
        : null,
      can: [
        ...(own && now === "active" && allowed("support.ticket.issue", d.roles, ["consent"])
          ? (["open"] as const)
          : []),
        ...(ends && (now === "active" || now === "requested") ? (["end"] as const) : []),
      ],
    };
  }
  // Only their own, where the role says so.
  private only(d: Duty) {
    return d.decision?.verb === "own" ? d.actor : null;
  }
  list(call: Call<typeof listAccess>) {
    const { state: wanted = null, organization_id } = call.query;
    return this.desk.run(call, (d) =>
      paginate(
        this.desk.cfg,
        call,
        (before, limit) =>
          port.grants(d.tx, {
            before,
            limit,
            staff: this.only(d),
            state: wanted,
            organization: organization_id ? internal("org", organization_id)! : null,
          }),
        (g) => g.id,
        (g) => this.wire(d, g),
      ),
    );
  }
  read(call: Call<typeof getAccess>) {
    return this.desk.run(call, async (d) => {
      const g = await grantOf(d.tx, call.params.grant_id);
      const own = this.only(d);
      if (own && g.staff_id !== own) throw new Problem("resource.not_found");
      return this.wire(d, g);
    });
  }
  request(call: Call<typeof requestAccess>) {
    const { organization_id, project_id, purpose, minutes } = call.body;
    return this.desk.run(
      call,
      async (d) => {
        const { organization: o, project } = await scopeOf(d.tx, organization_id, project_id);
        const target = { type: "organization", id: organization_id, tenant: o.tenant_id };
        const refused = (problem: Problem) => d.refuse(target, problem, { reason: purpose });
        if (!(await on(d.tx, "feature.support_access")))
          return refused(refuse("policy.denied", "feature_off"));
        if (minutes > (await setting(d.tx, "support.access.longest")) * 60)
          throw invalidField("/minutes");
        if (o.status !== "active") return refused(new Problem("tenant.suspended"));
        const scope = about(o, project);
        if (await port.standing(d.tx, { ...scope, staff: d.actor }, d.now))
          throw refuse("resource.conflict", "already_requested");
        const id = uuid(),
          name = d.person.name ?? unnamed;
        const waits = (await setting(d.tx, "approval.expiry")) * 3600000;
        const lapses = new Date(d.now.getTime() + waits);
        await port.request(d.tx, {
          id,
          ...scope,
          staff: d.actor,
          staff_name: name,
          purpose,
          minutes,
          at: d.now,
          lapses,
        });
        await this.messages.organization(d.tx, o.tenant_id, answerable, {
          template: "access.requested",
          event: id,
          values: {
            organization: o.name,
            requested_by: name,
            purpose,
            scope: scopeText(project),
            duration: minutes * 60,
            expires_at: lapses.toISOString(),
            link: this.messages.web(o.slug),
          },
          expires: lapses,
        });
        const audit = uuid();
        await record(
          d.tx,
          audit,
          [
            {
              kind: "tenant",
              subject: o.tenant_id,
              action: "support.access_requested",
              target_type: "support_access",
              target: wireId(id),
              details: { reason: purpose, minutes, scope: project_id ?? "organization" },
            },
          ],
          d.now,
        );
        await d.audit(
          target,
          {
            outcome: "allowed",
            authority: wireId(id),
            reason: purpose,
            details: { grant_id: wireId(id), minutes, scope: project_id ?? "organization" },
          },
          audit,
        );
        return this.wire(d, (await port.supportGrant(d.tx, id))!);
      },
      { wanted: ["consent"] },
    );
  }
  ticket(call: Call<typeof issueTicket>) {
    return this.desk.run(
      call,
      async (d) => {
        const g = await grantOf(d.tx, call.params.grant_id);
        const target = { type: "support_access", id: wireId(g.id), tenant: g.tenant_id };
        const authority = wireId(g.id);
        // Nobody uses what was granted to somebody else, whatever their role is.
        if (g.staff_id !== d.actor) {
          if (!allowed("support.access.read", d.roles, ["read"]))
            throw new Problem("resource.not_found");
          return d.refuse(target, refuse("approval.invalid", "out_of_scope"), { authority });
        }
        const now = standing(g, d.now);
        if (now !== "active")
          return d.refuse(
            target,
            refuse(
              "approval.invalid",
              now === "expired" ? "grant_expired" : now === "ended" ? "grant_ended" : "no_consent",
            ),
            { authority },
          );
        // What is suspended is closed for support as well.
        if ((await organization(d.tx, g.organization_id))!.status !== "active")
          return d.refuse(target, new Problem("tenant.suspended"), { authority });
        const { webSession: session, sessionRef: session_ref } = d.call.principal;
        if (!session || !session_ref) throw new Problem("auth.unauthenticated");
        const lifetime = (await setting(d.tx, "support.ticket.lifetime")) * 60000;
        // Neither longer than what was granted nor longer than the role with which somebody uses it.
        const role = d.grants.find((r) => r.role === d.decision?.role);
        const ends = [g.expires_at!, role?.expires_at].flatMap((at) => at?.getTime() ?? []);
        const expires = new Date(Math.min(d.now.getTime() + lifetime, ...ends));
        const ticket = "afs_" + token();
        await d.tx.query(
          `INSERT INTO platform.support_tickets (id,token_hash,grant_id,staff_id,session_id,session_ref,
 created_at,expires_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
          [uuid(), sha256(ticket), g.id, d.actor, session, session_ref, d.now, expires],
        );
        await d.audit(target, { outcome: "allowed", authority });
        return new Reply(
          { ticket: null, expires_at: expires.toISOString(), access: this.wire(d, g) },
          { once: { ticket } },
        );
      },
      { wanted: ["consent"] },
    );
  }
  end(call: Call<typeof endAccess>) {
    const verbs = ["execute", "own"] as const;
    return this.desk.run(
      call,
      async (d) => {
        const g = await grantOf(d.tx, call.params.grant_id);
        const own = g.staff_id === d.actor;
        // Whoever may only end their own learns nothing about others'.
        if (!own && !allowed("support.access.end", d.roles, ["execute"]))
          throw new Problem("resource.not_found");
        return this.governance.start(
          d,
          "support.end",
          call.params,
          call.body.reason,
          own ? ["own", "execute"] : ["execute"],
        );
      },
      { wanted: verbs },
    );
  }
  emergency(call: Call<typeof requestEmergency>) {
    return this.governance.request(
      call,
      "support.emergency",
      { ...call.body, reason: undefined, grant_id: wireId(uuid()) },
      ["propose"],
    );
  }
  // Tells customers of an emergency as soon as they may know of it. The minutely job calls it; what
  // was promised is in the database, so a restart loses nothing.
  async due() {
    const { db, cfg } = this.desk;
    return scoped(db, cfg, {}, async (tx) => {
      const now = await this.desk.moment(tx);
      const late = await port.untold(tx, now);
      for (const g of late) await tellEmergency(this.messages, this.log, tx, g, now);
      return late.length;
    });
  }
}
