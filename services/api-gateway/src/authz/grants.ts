// Every role a person holds is one row. A change ends the row and adds the next one.
import type { PoolClient } from "pg";
import { refuse } from "../common/errors/problem";
import { uuid } from "../common/ids";
export interface Place {
  readonly scope_type: "organization" | "project" | "case";
  readonly scope_id: string;
  readonly principal: string;
}
export interface Held {
  readonly role: string;
  readonly revision: number;
  readonly since: Date;
}
export async function held(tx: PoolClient, at: Place) {
  const { rows } = await tx.query<Held>(
    `SELECT role,revision,since FROM control.role_grants
 WHERE scope_type=$1 AND scope_id=$2 AND principal_id=$3 AND revoked_at IS NULL
  AND (valid_until IS NULL OR valid_until>now())`,
    [at.scope_type, at.scope_id, at.principal],
  );
  return rows[0];
}
export async function revoke(tx: PoolClient, at: Place, by: string) {
  const { rows } = await tx.query<Held & { active: boolean }>(
    `UPDATE control.role_grants SET revoked_at=now(),revoked_by=$4
 WHERE scope_type=$1 AND scope_id=$2 AND principal_id=$3 AND revoked_at IS NULL
 RETURNING role,revision,since,(valid_until IS NULL OR valid_until>now()) AS active`,
    [at.scope_type, at.scope_id, at.principal, by],
  );
  return rows[0]?.active ? rows[0] : undefined;
}
export async function assign(
  tx: PoolClient,
  at: Place & { readonly tenant: string; readonly organization: string },
  role: string,
  by: string,
) {
  const previous = await revoke(tx, at, by);
  const id = uuid();
  const { rows } = await tx.query<Held>(
    `INSERT INTO control.role_grants
 (id,tenant_id,organization_id,principal_id,role,scope_type,scope_id,granted_by,since,revision)
 SELECT $1,$2,$3,$4,$5,$6,$7,$8,coalesce($9::timestamptz,now()),coalesce(max(revision),0)+1
 FROM control.role_grants WHERE scope_type=$6::text AND scope_id=$7::uuid AND principal_id=$4::uuid
 RETURNING role,revision,since`,
    [
      id,
      at.tenant,
      at.organization,
      at.principal,
      role,
      at.scope_type,
      at.scope_id,
      by,
      previous?.since ?? null,
    ],
  );
  return { id, previous, now: rows[0]! };
}
// Changes to who owns an organization and how many seats it uses happen one at a time.
export const lockOrganization = (tx: PoolClient, organization: string) =>
  tx.query("SELECT 1 FROM control.organizations WHERE id=$1 FOR UPDATE", [organization]);
export async function owners(tx: PoolClient, organization: string) {
  const { rows } = await tx.query<{ id: string }>(
    `SELECT principal_id AS id FROM control.role_grants
 WHERE scope_type='organization' AND scope_id=$1 AND role='org_owner' AND revoked_at IS NULL
  AND (valid_until IS NULL OR valid_until>now())`,
    [organization],
  );
  return rows.map((r) => r.id);
}
// An organization without an owner could never be managed again. Call it under the lock.
export async function keepOwner(tx: PoolClient, organization: string, leaving: string) {
  if ((await owners(tx, organization)).every((id) => id === leaving))
    throw refuse("policy.denied", "last_owner");
}
