import type { Call } from "../../api/http";
import { contains, paginate } from "../../api/paging";
import { invalidField, Problem } from "../../common/errors/problem";
import { external, internal } from "../../common/ids";
import { openAbout } from "../approvals/approvals.service";
import type { Desk, Duty } from "../authz/desk";
import type { Governance } from "../governance";
import * as customers from "../ports/customers";
import { colleagueOf } from "../staff/people";
import type {
  disableUser,
  getDiagnostics,
  getOrganization,
  getUser,
  listDataRequests,
  listOrganizations,
  listUsers,
  openDataRequest,
  reinstateOrganization,
  reinstateUser,
  resetUserMfa,
  revokeUserSessions,
  suspendOrganization,
} from "./operations";
const wireOrganization = (o: customers.Organization) => ({
  id: external("org", o.id),
  tenant_id: external("tnt", o.tenant_id),
  name: o.name,
  slug: o.slug,
  status: o.status,
  personal: o.personal,
  members: o.members,
  created_at: o.created_at.toISOString(),
});
const wireUser = (u: customers.User) => ({
  id: external("usr", u.id),
  name: u.name,
  email: u.email,
  email_verified: u.email_verified,
  status: u.status,
  created_at: u.created_at.toISOString(),
});
export class CustomersService {
  constructor(
    private readonly desk: Desk,
    private readonly governance: Governance,
  ) {}
  private async organizationOf(d: Duty, wire: string) {
    const id = internal("org", wire);
    const found = id && (await customers.organization(d.tx, id));
    if (!found) throw new Problem("resource.not_found");
    return found;
  }
  organizations(call: Call<typeof listOrganizations>) {
    const { q, status } = call.query;
    return this.desk.run(call, (d) =>
      paginate(
        this.desk.cfg,
        call,
        (after, limit) =>
          customers.organizations(d.tx, {
            after,
            limit,
            status: status ?? null,
            term: q === undefined ? null : contains(q),
          }),
        (o) => o.id,
        wireOrganization,
      ),
    );
  }
  organization(call: Call<typeof getOrganization>) {
    return this.desk.run(call, async (d) => {
      const o = await this.organizationOf(d, call.params.org_id);
      const id = external("org", o.id);
      const contacts = await customers.contacts(d.tx, o.tenant_id, customers.answerable);
      const open_requests = await openAbout(d, id);
      await d.audit({ type: "organization", id, tenant: o.tenant_id }, { outcome: "allowed" });
      return {
        ...wireOrganization(o),
        plan_code: o.plan_code,
        seat_limit: o.seat_limit,
        contacts: contacts.map((c) => ({
          user_id: external("usr", c.id),
          name: c.name,
          email: c.email,
          role: c.role,
          since: c.since.toISOString(),
        })),
        open_requests,
      };
    });
  }
  diagnostics(call: Call<typeof getDiagnostics>) {
    return this.desk.run(
      call,
      async (d) => {
        const o = await this.organizationOf(d, call.params.org_id);
        const c = await customers.condition(d.tx, o.tenant_id, d.now);
        const id = external("org", o.id);
        await d.audit({ type: "organization", id, tenant: o.tenant_id }, { outcome: "allowed" });
        const check = <N extends string>(
          name: N,
          fine: boolean,
          count: number,
          note: string,
          at: Date | null = null,
        ) => ({
          name,
          result: fine ? ("in_order" as const) : ("attention" as const),
          count,
          at: at?.toISOString() ?? null,
          note,
        });
        const active = o.status === "active";
        return {
          organization_id: id,
          checked_at: d.now.toISOString(),
          checks: [
            check(
              "standing",
              active,
              active ? 0 : 1,
              active
                ? "The organization is active."
                : "The organization is not active, so every request to it is refused.",
            ),
            check(
              "owner",
              c.owners > 0,
              c.owners,
              c.owners > 0
                ? "Active owners of the organization."
                : "The organization has no active owner.",
            ),
            check(
              "sign_in",
              c.last_seen_at !== null,
              c.signed_in,
              c.last_seen_at === null
                ? "Nobody of this organization has signed in yet."
                : "Members who were active within the last 30 minutes, and when somebody last was.",
              c.last_seen_at,
            ),
            check(
              "platform_records",
              c.records_waiting === 0,
              c.records_waiting,
              c.records_waiting === 0
                ? "Everything that the platform did stands in the organization's audit trail."
                : "Records about what the platform did are late to arrive in the organization's audit trail.",
              c.records_since,
            ),
            check(
              "identity_provider",
              c.work_waiting === 0,
              c.work_waiting,
              c.work_waiting === 0
                ? "Nothing waits at the identity provider for its members."
                : "Changes to accounts of its members wait at the identity provider or have failed there.",
            ),
            check(
              "support_access",
              true,
              c.support_accesses,
              "Accesses that the organization has granted to support at this moment.",
            ),
          ],
        };
      },
      { wanted: ["change", "read"] },
    );
  }
  suspend(call: Call<typeof suspendOrganization>) {
    return this.governance.request(call, "organization.suspend", call.params);
  }
  reinstate(call: Call<typeof reinstateOrganization>) {
    return this.governance.request(call, "organization.reinstate", call.params);
  }
  users(call: Call<typeof listUsers>) {
    const { q, status } = call.query;
    return this.desk.run(call, (d) =>
      paginate(
        this.desk.cfg,
        call,
        (after, limit) =>
          customers.users(d.tx, {
            after,
            limit,
            status: status ?? null,
            term: q === undefined ? null : contains(q),
          }),
        (u) => u.id,
        wireUser,
      ),
    );
  }
  user(call: Call<typeof getUser>) {
    return this.desk.run(call, async (d) => {
      const id = internal("usr", call.params.user_id);
      const u = id && (await customers.user(d.tx, id));
      if (!u) throw new Problem("resource.not_found");
      const wire = external("usr", u.id);
      const belongs = await customers.memberships(d.tx, u.id);
      const open_requests = await openAbout(d, wire);
      await d.audit({ type: "user", id: wire }, { outcome: "allowed" });
      return {
        ...wireUser(u),
        organizations: belongs.map((m) => ({
          organization_id: external("org", m.organization_id),
          name: m.name,
          role: m.role,
          since: m.since.toISOString(),
        })),
        active_sessions: u.sessions,
        last_active_at: u.last_seen_at?.toISOString() ?? null,
        open_requests,
      };
    });
  }
  disable(call: Call<typeof disableUser>) {
    return this.governance.request(call, "user.disable", call.params);
  }
  enable(call: Call<typeof reinstateUser>) {
    return this.governance.request(call, "user.reinstate", call.params);
  }
  endSessions(call: Call<typeof revokeUserSessions>) {
    return this.governance.request(call, "user.sessions.revoke", call.params);
  }
  resetMfa(call: Call<typeof resetUserMfa>) {
    return this.governance.request(call, "user.mfa.reset", call.params);
  }
  dataRequests(call: Call<typeof listDataRequests>) {
    return this.desk.run(call, (d) =>
      paginate(
        this.desk.cfg,
        call,
        (after, limit) => customers.dataRequests(d.tx, after, limit),
        (r) => r.id,
        (r) => ({
          id: external("dsr", r.id),
          kind: r.kind,
          organization_id: r.organization_id && external("org", r.organization_id),
          user_id: r.user_id && external("usr", r.user_id),
          state: r.state,
          blocked_by: r.blocked_by,
          requested_by: colleagueOf(r.requested_by, r.requester),
          approval_id: external("apr", r.approval_id),
          created_at: r.created_at.toISOString(),
        }),
      ),
    );
  }
  openDataRequest(call: Call<typeof openDataRequest>) {
    const { kind, organization_id: org_id, user_id } = call.body;
    if ((org_id === undefined) === (user_id === undefined)) throw invalidField("/organization_id");
    return this.governance.request(call, "data_request.open", {
      kind,
      ...(org_id ? { org_id } : { user_id }),
    });
  }
}
