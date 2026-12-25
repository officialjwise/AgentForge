import type { PoolClient } from "pg";
import { canonical, sha256 } from "../../common/crypto";
import { Problem, refuse } from "../../common/errors/problem";
import { external, uuid } from "../../common/ids";
import type { Call } from "../../api/http";
import { paginate } from "../../api/paging";
import { governance, shown, type Access, type Own, type Scope } from "../../authz/access";
import { matrix, roleNames, type OrganizationRole } from "../../authz/engine";
import { assign } from "../../authz/grants";
import { limits } from "../../config/config";
import type { EntitlementProvider } from "../../entitlements/provider";
import { enqueue } from "../../outbox/writer";
import { offered } from "../../settings/features";
import type {
  convertOrganization,
  createOrganization,
  ensurePersonalWorkspace,
  getOrganization,
  listMyOrganizations,
  updateOrganization,
} from "./operations";
import { refuseReserved } from "./reserved";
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
  personal_owner: string | null;
  personal_until: Date | null;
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
    governance: governance(r),
    revision: r.revision,
    created_at: r.created_at.toISOString(),
    updated_at: r.updated_at.toISOString(),
    role: roleNames.organization.find((role) => roles.includes(role)) ?? null,
    permissions: [...allowed],
    policy_version: matrix.policy_version,
  };
}
// Cases open up to people with a role in one of them, whatever their role in the organization, and to
// the owner of a personal workspace.
const overall = (allowed: readonly string[], inCases: boolean) =>
  inCases && !allowed.includes("case.read") ? [...allowed, "case.read"].sort() : allowed;
const columns = "id,tenant_id,slug,name,status,revision,created_at,updated_at";
const whole = `o.id,o.tenant_id,o.slug,o.name,o.status,o.revision,o.created_at,o.updated_at,
 t.status AS tenant_status,w.owner_id AS personal_owner,w.ended_at AS personal_until`;
const from = ` FROM control.organizations o JOIN control.tenants t ON t.id=o.tenant_id
 LEFT JOIN control.personal_workspaces w ON w.organization_id=o.id`;
export async function organizationById(tx: PoolClient, id: string) {
  const { rows } = await tx.query<Row & { tenant_status: string }>(
    "SELECT " + whole + from + " WHERE o.id=$1",
    [id],
  );
  return rows[0]!;
}
const addressDigest = (email: string) =>
  sha256(canonical(["agentforge/control/v1/personal-workspace-address", email.toLowerCase()]));
export class Organizations {
  constructor(
    private readonly access: Access,
    private readonly entitlements: EntitlementProvider,
    // Takes back every open request to export evidence. Returns how many there were.
    private readonly withdrawExports: (s: Scope) => Promise<number>,
  ) {}
  create(call: Call<typeof createOrganization>) {
    const { name, slug } = call.body;
    return this.access.own(call, async (s) => {
      await offered(s.tx, "feature.organization_creation");
      refuseReserved("organization", slug);
      return this.establish(s, uuid(), name, slug);
    });
  }
  // The caller's personal workspace. It is created the first time somebody asks for it, and nothing
  // the caller sends decides that it is one.
  personal(call: Call<typeof ensurePersonalWorkspace>) {
    return this.access.own(call, async (s) => {
      // One request at a time for each person.
      const { rows: people } = await s.tx.query<{ email: string | null; email_verified: boolean }>(
        "SELECT email,email_verified FROM control.users WHERE id=$1 FOR UPDATE",
        [s.actor],
      );
      const { rows } = await s.tx.query<Row & { tenant_status: string }>(
        "SELECT " + whole + from + " WHERE w.owner_id=$1 AND w.ended_at IS NULL",
        [s.actor],
      );
      if (rows[0]) return this.owned(s, rows[0]);
      await offered(s.tx, "feature.personal_workspaces");
      const { email, email_verified } = people[0]!;
      if (email === null || !email_verified) throw refuse("auth.forbidden", "email_unverified");
      const id = uuid(),
        slug = "personal-" + external("org", id).slice(4);
      return this.establish(s, id, "Personal workspace", slug, addressDigest(email));
    });
  }
  // Creates everything a new organization needs, or nothing at all. With the digest of an address it
  // becomes the personal workspace of the caller.
  private async establish(s: Own, id: string, name: string, slug: string, address?: Buffer) {
    const { rows: owners } = await s.tx.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM control.role_grants WHERE principal_id=$1 AND role='org_owner'
 AND revoked_at IS NULL AND (valid_until IS NULL OR valid_until>now())`,
      [s.actor],
    );
    if (owners[0]!.n >= limits.ownedOrganizations) throw new Problem("quota.exceeded");
    const tenant = uuid();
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
    const row = { ...rows[0]!, personal_owner: address ? s.actor : null, personal_until: null };
    if (address) {
      // Before anybody has a role in it: later the database refuses. An account that was deleted and
      // created again has another ID and the same address, and gets no second workspace.
      const { rowCount } = await s.tx.query(
        `INSERT INTO control.personal_workspaces (organization_id,tenant_id,owner_id,address_hash)
 VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING`,
        [id, tenant, s.actor, address],
      );
      if (!rowCount) throw refuse("resource.conflict", "personal_workspace_exists");
    }
    const at = { scope_type: "organization", scope_id: id, principal: s.actor } as const;
    await assign(s.tx, { ...at, tenant, organization: id }, "org_owner", s.actor);
    const me = external("usr", s.actor),
      organization_id = external("org", id);
    const plan = await this.entitlements.start(s.tx, tenant, me);
    await s.tenantAudit(tenant, "organization.created", "organization", organization_id, {
      role: "org_owner",
      governance: governance(row),
      plan_code: plan.plan_code,
    });
    await enqueue(s.tx, tenant, s.call.ctx);
    await s.emit(tenant, "organization.created", organization_id, {
      organization_id,
      governance: governance(row),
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
    return this.owned(s, row);
  }
  private owned(s: Own, row: Row) {
    const allowed = shown(row, ["org_owner"], s.actor);
    return organizationView(row, ["org_owner"], overall(allowed, governance(row) === "personal"));
  }
  // Turns a personal workspace into an organization that other people can join. Its cases, their
  // scopes and every record of access stay as they are, and close: what was one person's alone does
  // not open to others because they join. Opening one again takes a handover.
  convert(call: Call<typeof convertOrganization>) {
    return this.access.run(call, async (s) => {
      const organization_id = external("org", s.organization.id),
        me = external("usr", s.actor);
      // Rounded up, so nothing the evidence store received until now is later than this.
      const { rows } = await s.tx.query<{ ended_at: Date }>(
        `UPDATE control.personal_workspaces SET ended_at=clock_timestamp()+interval '1 millisecond',
 ended_by=$2 WHERE organization_id=$1 AND ended_at IS NULL RETURNING ended_at`,
        [s.organization.id, s.actor],
      );
      if (!rows[0]) {
        await s.audit("organization.converted", "organization", organization_id, {
          changed: false,
        });
        return this.view(s);
      }
      const { rowCount: roles } = await s.tx.query(
        `UPDATE control.role_grants SET revoked_at=now(),revoked_by=$2
 WHERE organization_id=$1 AND role='case_personal' AND revoked_at IS NULL`,
        [s.organization.id, s.actor],
      );
      await s.audit("organization.converted", "organization", organization_id, {
        changed: true,
        case_roles_ended: roles ?? 0,
        exports_withdrawn: await this.withdrawExports(s),
      });
      await s.emit("organization.converted", organization_id, {
        organization_id,
        converted_by: me,
      });
      s.organization = { ...s.organization, personal_until: rows[0].ended_at };
      s.inCases = false;
      return this.view(s);
    });
  }
  get(call: Call<typeof getOrganization>) {
    return this.access.run(call, async (s) => this.view(s));
  }
  update(call: Call<typeof updateOrganization>) {
    return this.access.run(call, async (s) => {
      refuseReserved("organization", call.body.slug, s.organization.slug);
      const { rows } = await s.tx.query<Row>(
        `UPDATE control.organizations SET name=coalesce($3,name),slug=coalesce($4,slug),
 revision=revision+1,updated_at=now() WHERE id=$1 AND revision=$2 RETURNING ` + columns,
        [s.organization.id, call.revision, call.body.name, call.body.slug],
      );
      if (!rows[0]) throw new Problem("precondition.failed");
      await s.audit("organization.updated", "organization", external("org", rows[0].id), {
        changed: Object.keys(call.body).sort(),
      });
      s.organization = { ...s.organization, ...rows[0] };
      return this.view(s);
    });
  }
  private view(s: Scope) {
    const inCases = s.inCases || (s.personal && s.organization.personal_owner === s.actor);
    return organizationView(s.organization, s.roles, overall(s.permissions(), inCases));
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
              "SELECT " +
                whole +
                `,g.role,g.since,EXISTS (SELECT 1 FROM control.role_grants c
  WHERE c.principal_id=$1 AND c.organization_id=o.id AND c.scope_type='case'
   AND c.revoked_at IS NULL AND (c.valid_until IS NULL OR c.valid_until>now())) AS in_cases` +
                from +
                ` JOIN control.role_grants g ON g.organization_id=o.id WHERE g.principal_id=$1 AND g.scope_type='organization' AND g.revoked_at IS NULL
  AND (g.valid_until IS NULL OR g.valid_until>now()) AND ($2::uuid IS NULL OR o.id>$2)
 ORDER BY o.id LIMIT $3`,
              [s.actor, after, limit],
            )
          ).rows,
        (r) => r.id,
        (r) => ({
          ...organizationView(
            r,
            [r.role],
            overall(shown(r, [r.role], s.actor), r.in_cases || governance(r) === "personal"),
          ),
          role: r.role,
          joined_at: r.since.toISOString(),
        }),
      ),
    );
  }
}
