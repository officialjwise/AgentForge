import { Problem } from "../../common/errors/problem";
import { external, uuid } from "../../common/ids";
import type { Call } from "../../api/http";
import { paginate } from "../../api/paging";
import type { Access, Scope } from "../../authz/access";
import { matrix, permissions, roleNames, type OrganizationRole } from "../../authz/engine";
import { assign } from "../../authz/grants";
import { limits } from "../../config/config";
import type { EntitlementProvider } from "../../entitlements/provider";
import { enqueue } from "../../outbox/writer";
import type {
  createOrganization,
  getOrganization,
  listMyOrganizations,
  updateOrganization,
} from "./operations";
import { insertTenant } from "./tenants.service";
export type Status = "active" | "suspended" | "pending_deletion";
interface Row {
  id: string;
  tenant_id: string;
  slug: string;
  name: string;
  status: string;
  revision: number;
  created_at: Date;
  updated_at: Date;
}
// What a caller sees of an organization, together with what they may do in it.
export function organizationView(
  r: Row & { tenant_status?: string },
  roles: readonly string[],
  allowed: readonly string[],
) {
  return {
    id: external("org", r.id),
    tenant_id: external("tnt", r.tenant_id),
    slug: r.slug,
    name: r.name,
    status: ((r.tenant_status ?? "active") === "active" ? r.status : r.tenant_status) as Status,
    revision: r.revision,
    created_at: r.created_at.toISOString(),
    updated_at: r.updated_at.toISOString(),
    role: roleNames.organization.find((role) => roles.includes(role)) ?? null,
    permissions: [...allowed],
    policy_version: matrix.policy_version,
  };
}
// Cases open up to people with a role in one of them, whatever their role in the organization.
const overall = (allowed: readonly string[], inCases: boolean) =>
  inCases && !allowed.includes("case.read") ? [...allowed, "case.read"].sort() : allowed;
const columns = "id,tenant_id,slug,name,status,revision,created_at,updated_at";
export class Organizations {
  constructor(
    private readonly access: Access,
    private readonly entitlements: EntitlementProvider,
  ) {}
  // Creates everything a new organization needs, or nothing at all.
  create(call: Call<typeof createOrganization>) {
    return this.access.own(call, async (s) => {
      const { rows: owned } = await s.tx.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM control.role_grants WHERE principal_id=$1 AND role='org_owner'
 AND revoked_at IS NULL AND (valid_until IS NULL OR valid_until>now())`,
        [s.actor],
      );
      if (owned[0]!.n >= limits.ownedOrganizations) throw new Problem("quota.exceeded");
      const tenant = uuid(),
        id = uuid(),
        { name, slug } = call.body;
      await s.enter(tenant);
      // The tenant's own address comes from its ID. People choose and change the organization's.
      await insertTenant(s.tx, tenant, {
        slug: external("tnt", tenant).replace("_", "-"),
        display_name: name,
      });
      const { rows } = await s.tx.query<Row>(
        "INSERT INTO control.organizations (id,tenant_id,slug,name) VALUES ($1,$2,$3,$4) RETURNING " +
          columns,
        [id, tenant, slug, name],
      );
      const at = { scope_type: "organization", scope_id: id, principal: s.actor } as const;
      await assign(s.tx, { ...at, tenant, organization: id }, "org_owner", s.actor);
      const me = external("usr", s.actor),
        organization_id = external("org", id);
      const plan = await this.entitlements.start(s.tx, tenant, me);
      await s.tenantAudit(tenant, "organization.created", "organization", organization_id, {
        role: "org_owner",
        plan_code: plan.plan_code,
      });
      await enqueue(s.tx, tenant, call.ctx);
      await s.emit(tenant, "organization.created", organization_id, {
        organization_id,
        created_by: me,
      });
      await s.emit(tenant, "membership.granted", organization_id, {
        organization_id,
        user_id: me,
        role: "org_owner",
        granted_by: me,
      });
      await s.emit(tenant, "entitlement.changed", external("tnt", tenant), {
        plan_code: plan.plan_code,
        source: plan.source,
        revision: plan.revision,
      });
      return organizationView(rows[0]!, ["org_owner"], permissions(matrix, ["org_owner"]));
    });
  }
  get(call: Call<typeof getOrganization>) {
    return this.access.run(call, async (s) => this.view(s));
  }
  update(call: Call<typeof updateOrganization>) {
    return this.access.run(call, async (s) => {
      const { rows } = await s.tx.query<Row>(
        `UPDATE control.organizations SET name=coalesce($3,name),slug=coalesce($4,slug),
 revision=revision+1,updated_at=now() WHERE id=$1 AND revision=$2 RETURNING ` + columns,
        [s.organization.id, call.revision, call.body.name, call.body.slug],
      );
      if (!rows[0]) throw new Problem("precondition.failed");
      await s.audit("organization.updated", "organization", external("org", rows[0].id), {
        changed: Object.keys(call.body).sort(),
      });
      return this.view(s, rows[0]);
    });
  }
  private view(s: Scope, row: Row = s.organization) {
    return organizationView(row, s.roles, overall(s.permissions(), s.inCases));
  }
  mine(call: Call<typeof listMyOrganizations>) {
    return this.access.own(call, (s) =>
      paginate(
        this.access.cfg,
        call,
        async (after, limit) =>
          (
            await s.tx.query<
              Row & {
                tenant_status: string;
                role: OrganizationRole;
                since: Date;
                in_cases: boolean;
              }
            >(
              `SELECT o.id,o.tenant_id,o.slug,o.name,o.status,o.revision,o.created_at,o.updated_at,
 t.status AS tenant_status,g.role,g.since,EXISTS (SELECT 1 FROM control.role_grants c
  WHERE c.principal_id=$1 AND c.organization_id=o.id AND c.scope_type='case'
   AND c.revoked_at IS NULL AND (c.valid_until IS NULL OR c.valid_until>now())) AS in_cases
 FROM control.role_grants g JOIN control.organizations o ON o.id=g.organization_id
 JOIN control.tenants t ON t.id=o.tenant_id
 WHERE g.principal_id=$1 AND g.scope_type='organization' AND g.revoked_at IS NULL
  AND (g.valid_until IS NULL OR g.valid_until>now()) AND ($2::uuid IS NULL OR o.id>$2)
 ORDER BY o.id LIMIT $3`,
              [s.actor, after, limit],
            )
          ).rows,
        (r) => r.id,
        (r) => ({
          ...organizationView(r, [r.role], overall(permissions(matrix, [r.role]), r.in_cases)),
          role: r.role,
          joined_at: r.since.toISOString(),
        }),
      ),
    );
  }
}
