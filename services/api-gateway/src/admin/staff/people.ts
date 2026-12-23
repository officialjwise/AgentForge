// The staff as the platform knows them: who they are and which roles they hold or held.
import type { PoolClient } from "pg";
import source from "@agentforge/contracts/authz/platform-matrix.v1.json";
import { external } from "../../common/ids";
import { elevated, type Role } from "../authz/engine";
import type { Held } from "../authz/desk";
export const titleOf = (role: string) => source.roles[role as Role]?.title ?? role;
export interface Member {
  readonly id: string;
  readonly email: string | null;
  readonly name: string | null;
  readonly status: "active" | "disabled";
  readonly subject: string | null;
  readonly first_signed_in_at: Date | null;
  readonly last_signed_in_at: Date | null;
  readonly created_at: Date;
}
export const memberColumns = `u.id,u.email,coalesce(u.display_name,u.name) AS name,u.status,u.subject,
 u.first_signed_in_at,u.last_signed_in_at,u.created_at`;
export const wireGrant = (g: Omit<Held, "id"> & { readonly id: string }) => ({
  id: external("sga", g.id),
  role: g.role as Role,
  origin: g.origin,
  granted_at: g.granted_at.toISOString(),
  expires_at: g.expires_at?.toISOString() ?? null,
});
export const colleagueOf = (id: string, name: string | null) => ({
  staff_id: external("stf", id),
  name,
});
export async function memberOf(tx: PoolClient, id: string) {
  const { rows } = await tx.query<Member>(
    `SELECT ${memberColumns} FROM platform.users u WHERE u.id=$1`,
    [id],
  );
  return rows[0];
}
export const powerful = (roles: readonly string[]) => roles.some((r) => elevated.has(r));
// Whether there is another owner who can act. Without one, this person has to stay. Somebody who was only
// invited cannot act yet.
export async function otherOwners(tx: PoolClient, person: string) {
  const { rows } = await tx.query(
    `SELECT 1 FROM platform.role_grants g JOIN platform.users u ON u.id=g.user_id
 WHERE g.role='platform_owner' AND g.revoked_at IS NULL AND u.status='active'
  AND u.first_signed_in_at IS NOT NULL AND u.id<>$1 LIMIT 1`,
    [person],
  );
  return rows.length > 0;
}
