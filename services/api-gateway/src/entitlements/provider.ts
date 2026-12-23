// What a tenant may use. Phase 14C adds a provider fed by verified billing events; until then the
// development provider records one row per tenant, and no client can change it.
import type { PoolClient } from "pg";
import { Problem } from "../common/errors/problem";
export interface Entitlement {
  readonly plan_code: string;
  readonly features: readonly string[];
  readonly quotas: Readonly<Record<string, number>>;
  readonly seat_limit: number | null;
  readonly source: "manual_dev" | "billing_provider";
  readonly valid_from: Date;
  readonly valid_until: Date | null;
  readonly revision: number;
}
export interface EntitlementProvider {
  get(tx: PoolClient, tenant: string): Promise<Entitlement | undefined>;
  // The first entitlements of a new tenant.
  start(tx: PoolClient, tenant: string, by: string): Promise<Entitlement>;
}
// Development values. They are not an offer, a plan or a price.
const development = {
  plan_code: "dev_unpriced",
  features: ["organizations", "projects", "service_identities", "cases"],
  quotas: {},
  seat_limit: 25,
} as const;
const columns = "plan_code,features,quotas,seat_limit,source,valid_from,valid_until,revision";
export class ManualDevProvider implements EntitlementProvider {
  async get(tx: PoolClient, tenant: string) {
    const { rows } = await tx.query<Entitlement>(
      "SELECT " +
        columns +
        ` FROM control.tenant_entitlements WHERE tenant_id=$1
 AND valid_from<=now() AND (valid_until IS NULL OR valid_until>now())`,
      [tenant],
    );
    return rows[0];
  }
  async start(tx: PoolClient, tenant: string, by: string) {
    const { rows } = await tx.query<Entitlement>(
      `INSERT INTO control.tenant_entitlements (tenant_id,plan_code,features,quotas,seat_limit,source,updated_by)
 VALUES ($1,$2,$3,$4,$5,'manual_dev',$6) RETURNING ` + columns,
      [
        tenant,
        development.plan_code,
        JSON.stringify(development.features),
        JSON.stringify(development.quotas),
        development.seat_limit,
        by,
      ],
    );
    return rows[0]!;
  }
}
// What an organization uses now. The usage page and the checks below count the same things.
export async function used(tx: PoolClient, organization: string) {
  const { rows } = await tx.query<Record<Feature, number>>(
    `SELECT (SELECT count(*)::int FROM control.projects WHERE organization_id=$1
  AND status='active') AS projects,
 (SELECT count(*)::int FROM control.service_identities WHERE organization_id=$1
  AND status='active') AS service_identities,
 (SELECT count(*)::int FROM control.cases WHERE organization_id=$1 AND status='open') AS cases`,
    [organization],
  );
  return rows[0]!;
}
export const features = ["projects", "service_identities", "cases"] as const;
export type Feature = (typeof features)[number];
// Whether the plan includes something, and one more of it. A plan without a number sets no limit;
// the technical bounds of the API apply in any case. Call it under the lock on the organization.
export async function requireFeature(
  tx: PoolClient,
  provider: EntitlementProvider,
  at: { readonly tenant: string; readonly organization: string },
  feature: Feature,
) {
  const plan = await provider.get(tx, at.tenant);
  if (!plan?.features.includes(feature)) throw new Problem("entitlement.required");
  const limit = plan.quotas[feature];
  if (limit !== undefined && (await used(tx, at.organization))[feature] >= limit)
    throw new Problem("entitlement.limit_reached");
}
export async function seats(tx: PoolClient, organization: string) {
  const { rows } = await tx.query<{ members: number; invited: number }>(
    `SELECT (SELECT count(*)::int FROM control.role_grants WHERE scope_type='organization' AND scope_id=$1
  AND revoked_at IS NULL AND (valid_until IS NULL OR valid_until>now())) AS members,
 (SELECT count(*)::int FROM control.invitations WHERE organization_id=$1 AND status='pending'
  AND expires_at>now()) AS invited`,
    [organization],
  );
  return rows[0]!;
}
// Call it under the lock on the organization, so two people cannot take the last seat.
export async function requireSeat(
  tx: PoolClient,
  provider: EntitlementProvider,
  tenant: string,
  organization: string,
  counting: "members" | "members_and_invitations",
) {
  const { seat_limit } = (await provider.get(tx, tenant)) ?? { seat_limit: 0 };
  if (seat_limit === null) return;
  const { members, invited } = await seats(tx, organization);
  if (members + (counting === "members" ? 0 : invited) >= seat_limit)
    throw new Problem("entitlement.limit_reached");
}
