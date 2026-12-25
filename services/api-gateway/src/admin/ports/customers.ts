// What the administration can know about customers, and the few things it can change about them. This
// folder is the only part of it that touches their tables, and the database lets it read exactly these
// columns (migration 0017). Nothing here leads to a project's content, a setting of an organization, a
// case, evidence or a customer's audit trail.
import type { PoolClient } from "pg";
import type { Context } from "../../common/correlation/context";
import { external } from "../../common/ids";
import { emit } from "../../outbox/writer";
export interface Organization {
  readonly id: string;
  readonly tenant_id: string;
  readonly slug: string;
  readonly name: string;
  readonly status: "active" | "suspended" | "pending_deletion";
  readonly personal: boolean;
  readonly members: number;
  readonly created_at: Date;
}
export interface Contact {
  readonly id: string;
  readonly name: string | null;
  readonly email: string | null;
  readonly role: string;
  readonly since: Date;
}
export interface User {
  readonly id: string;
  readonly email: string | null;
  readonly email_verified: boolean;
  readonly name: string | null;
  readonly status: "active" | "disabled";
  readonly created_at: Date;
}
export interface Membership {
  readonly organization_id: string;
  readonly tenant_id: string;
  readonly name: string;
  readonly role: string;
  readonly since: Date;
}
const organizationColumns = `o.id,o.tenant_id,o.slug,o.name,t.status,o.created_at,
 EXISTS (SELECT 1 FROM control.personal_workspaces w WHERE w.organization_id=o.id AND w.ended_at IS NULL)
  AS personal,
 (SELECT count(DISTINCT g.principal_id)::int FROM control.role_grants g WHERE g.tenant_id=o.tenant_id
  AND g.scope_type='organization' AND g.revoked_at IS NULL
  AND (g.valid_until IS NULL OR g.valid_until>now())) AS members`;
const userColumns = `u.id,u.email,u.email_verified,coalesce(u.display_name,u.name) AS name,u.status,
 u.created_at`;
// Before the first and after the last key of any list, so that every page has a bound.
export const start = "00000000-0000-0000-0000-000000000000";
export const last = "ffffffff-ffff-ffff-ffff-ffffffffffff";
interface Listing {
  readonly after: string | undefined;
  readonly limit: number;
  readonly status: string | null;
  // A pattern for LIKE.
  readonly term: string | null;
}
export async function organizations(tx: PoolClient, l: Listing) {
  const { rows } = await tx.query<Organization>(
    `SELECT ${organizationColumns} FROM control.organizations o JOIN control.tenants t ON t.id=o.tenant_id
 WHERE o.id>$1 AND ($2::text IS NULL OR t.status=$2)
  AND ($3::text IS NULL OR o.name ILIKE $3 OR o.slug ILIKE $3) ORDER BY o.id LIMIT $4`,
    [l.after ?? start, l.status, l.term, l.limit],
  );
  return rows;
}
export async function organization(tx: PoolClient, id: string) {
  const { rows } = await tx.query<
    Organization & { plan_code: string | null; seat_limit: number | null }
  >(
    `SELECT ${organizationColumns},e.plan_code,e.seat_limit
 FROM control.organizations o JOIN control.tenants t ON t.id=o.tenant_id
 LEFT JOIN control.tenant_entitlements e ON e.tenant_id=o.tenant_id WHERE o.id=$1`,
    [id],
  );
  return rows[0];
}
// Who answers for an organization.
export const answerable = ["org_owner", "security_admin"] as const;
export async function contacts(tx: PoolClient, tenant: string, roles: readonly string[]) {
  const { rows } = await tx.query<Contact>(
    `SELECT u.id,coalesce(u.display_name,u.name) AS name,u.email,g.role,g.since
 FROM control.role_grants g JOIN control.users u ON u.id=g.principal_id
 WHERE g.tenant_id=$1 AND g.scope_type='organization' AND g.role=ANY($2) AND g.revoked_at IS NULL
  AND (g.valid_until IS NULL OR g.valid_until>now()) ORDER BY g.since,u.id LIMIT 50`,
    [tenant, roles],
  );
  return rows;
}
// Suspends or reinstates. Nothing of the organization is changed or removed.
export async function setStanding(
  tx: PoolClient,
  o: Pick<Organization, "id" | "tenant_id">,
  to: "active" | "suspended",
  // The member of staff who decided it.
  by: string,
  ctx: Context,
) {
  await tx.query("UPDATE control.tenants SET status=$2,updated_at=now() WHERE id=$1", [
    o.tenant_id,
    to,
  ]);
  const tenant_id = external("tnt", o.tenant_id);
  await emit(
    tx,
    o.tenant_id,
    ctx,
    to === "suspended" ? "tenant.suspended" : "tenant.reinstated",
    tenant_id,
    {
      tenant_id,
      organization_id: external("org", o.id),
      principal: { type: "platform", id: external("stf", by) },
    },
  );
}
export async function users(tx: PoolClient, l: Listing) {
  const { rows } = await tx.query<User>(
    `SELECT ${userColumns} FROM control.users u WHERE u.id>$1 AND ($2::text IS NULL OR u.status=$2)
 AND ($3::text IS NULL OR u.email ILIKE $3 OR coalesce(u.display_name,u.name) ILIKE $3)
 ORDER BY u.id LIMIT $4`,
    [l.after ?? start, l.status, l.term, l.limit],
  );
  return rows;
}
export async function user(tx: PoolClient, id: string) {
  const { rows } = await tx.query<User & { sessions: number; last_seen_at: Date | null }>(
    `SELECT ${userColumns},s.sessions,s.last_seen_at FROM control.users u,LATERAL (
  SELECT count(*) FILTER (WHERE a.revoked_at IS NULL AND a.last_seen_at>now()-interval '30 minutes')::int
   AS sessions,max(a.last_seen_at) AS last_seen_at FROM control.auth_sessions a WHERE a.user_id=u.id) s
 WHERE u.id=$1`,
    [id],
  );
  return rows[0];
}
export async function memberships(tx: PoolClient, person: string) {
  const { rows } = await tx.query<Membership>(
    `SELECT g.organization_id,g.tenant_id,o.name,g.role,g.since FROM control.role_grants g
 JOIN control.organizations o ON o.id=g.organization_id
 WHERE g.principal_id=$1 AND g.scope_type='organization' AND g.revoked_at IS NULL
  AND (g.valid_until IS NULL OR g.valid_until>now()) ORDER BY g.since,g.organization_id LIMIT 100`,
    [person],
  );
  return rows;
}
// Whoever comes back signs in again: what began while the account was disabled does not count either.
// An account that a reset has closed stays closed, and the answer says so.
export async function setAccount(tx: PoolClient, person: string, to: "active" | "disabled") {
  const { rows } = await tx.query<{ closed: boolean }>(
    `UPDATE control.users SET status=$2,sessions_from=greatest(sessions_from,clock_timestamp()),
 revision=revision+1,updated_at=now() WHERE id=$1 RETURNING sessions_from='infinity' AS closed`,
    [person, to],
  );
  return rows[0]!.closed;
}
// Ends every session of a customer that can still be alive, also one that this side has never seen. The
// provider ends each one after 12 hours. When the account is closed, no new one counts either, until the
// relay has done its work and opens it again.
export async function endSessions(
  tx: PoolClient,
  person: string,
  reason: "administrator" | "account_disabled",
  ctx: Context,
  closed = false,
) {
  await tx.query(
    `UPDATE control.users SET sessions_from=greatest(sessions_from,
 CASE WHEN $2 THEN 'infinity' ELSE clock_timestamp() END) WHERE id=$1`,
    [person, closed],
  );
  const { rows } = await tx.query<{ id: string }>(
    `UPDATE control.auth_sessions SET revoked_at=now(),revoke_reason=$2
 WHERE user_id=$1 AND revoked_at IS NULL AND first_seen_at>now()-interval '13 hours' RETURNING id`,
    [person, reason],
  );
  await tx.query(
    `UPDATE control.web_sessions SET ended_at=now(),end_reason=$2,tokens=NULL,refreshing_until=NULL
 WHERE session_id=ANY($1) AND ended_at IS NULL`,
    [rows.map((r) => r.id), reason],
  );
  const user_id = external("usr", person);
  for (const { id } of rows)
    await emit(tx, null, ctx, "session.revoked", user_id, {
      user_id,
      session_id: external("ses", id),
      reason,
    });
  return rows.length;
}
export interface DataRequest {
  readonly id: string;
  readonly kind: "export" | "deletion";
  readonly organization_id: string | null;
  readonly user_id: string | null;
  readonly state: "accepted" | "blocked";
  readonly blocked_by: "legal_hold" | "legal_hold_unchecked" | null;
  readonly requested_by: string;
  readonly requester: string | null;
  readonly approval_id: string;
  readonly created_at: Date;
}
export async function dataRequests(tx: PoolClient, before: string | undefined, limit: number) {
  const { rows } = await tx.query<DataRequest>(
    `SELECT r.id,r.kind,o.id AS organization_id,r.user_id,r.state,r.blocked_by,r.requested_by,
 coalesce(u.display_name,u.name) AS requester,r.approval_id,r.created_at
 FROM platform.data_requests r JOIN platform.users u ON u.id=r.requested_by
 LEFT JOIN control.organizations o ON o.tenant_id=r.tenant_id
 WHERE r.id<$1 ORDER BY r.id DESC LIMIT $2`,
    [before ?? last, limit],
  );
  return rows;
}
export interface Condition {
  readonly owners: number;
  readonly signed_in: number;
  readonly last_seen_at: Date | null;
  readonly records_waiting: number;
  readonly records_since: Date | null;
  readonly work_waiting: number;
  readonly support_accesses: number;
}
// The state of an organization in numbers. Emergency access is left out on purpose: whoever helps the
// customer reads this, and the law may forbid to tell them yet.
export async function condition(tx: PoolClient, tenant: string, now: Date) {
  const { rows } = await tx.query<Condition>(
    `SELECT (SELECT count(*)::int FROM control.role_grants g JOIN control.users u ON u.id=g.principal_id
  WHERE g.tenant_id=$1 AND g.scope_type='organization' AND g.role='org_owner' AND g.revoked_at IS NULL
   AND u.status='active') AS owners,
 s.signed_in,s.last_seen_at,t.records_waiting,t.records_since,
 (SELECT count(*)::int FROM platform.provider_jobs j WHERE j.realm='customers' AND j.state<>'done'
  AND j.subject_id IN (SELECT g.principal_id FROM control.role_grants g WHERE g.tenant_id=$1
   AND g.scope_type='organization' AND g.revoked_at IS NULL)) AS work_waiting,
 (SELECT count(*)::int FROM control.support_grants a JOIN control.organizations o ON o.id=a.organization_id
  WHERE o.tenant_id=$1 AND a.kind='consent' AND a.state='active' AND a.expires_at>$2) AS support_accesses
 FROM (SELECT count(DISTINCT a.user_id) FILTER (WHERE a.revoked_at IS NULL
   AND a.last_seen_at>now()-interval '30 minutes')::int AS signed_in,max(a.last_seen_at) AS last_seen_at
  FROM control.role_grants g JOIN control.auth_sessions a ON a.user_id=g.principal_id
  WHERE g.tenant_id=$1 AND g.scope_type='organization' AND g.revoked_at IS NULL) s,
 (SELECT count(*)::int AS records_waiting,min(r.available_at) AS records_since
  FROM platform.trail_records r WHERE r.delivered_at IS NULL AND r.kind='tenant' AND r.subject_id=$1
   AND r.available_at<$2::timestamptz-interval '5 minutes') t`,
    [tenant, now],
  );
  return rows[0]!;
}
