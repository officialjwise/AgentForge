// The access of support that customers agree to. The agreement belongs to the customer and is kept with
// their data. The administration can ask for one, withdraw what it asked for and end it early. The
// database lets it do nothing else: it can never agree in the customer's place.
import type { PoolClient } from "pg";
import type { Resource } from "../../common/support";
import { last } from "./customers";
export interface SupportGrant {
  readonly id: string;
  readonly tenant_id: string;
  readonly organization_id: string;
  readonly organization: string;
  readonly kind: "consent" | "emergency";
  readonly state: "requested" | "active" | "declined" | "withdrawn" | "ended";
  readonly scope_type: "organization" | "project";
  readonly project_id: string | null;
  // The one kind of content that an emergency access opens. Null for a consent.
  readonly resource: Resource | null;
  readonly staff_id: string;
  readonly staff_name: string;
  readonly purpose: string;
  readonly minutes: number;
  readonly requested_at: Date;
  readonly lapses_at: Date;
  readonly decided_at: Date | null;
  readonly expires_at: Date | null;
  readonly ended_at: Date | null;
  readonly ended_by: "customer" | "staff" | "platform" | null;
  readonly approval_id: string | null;
  readonly tell_at: Date | null;
  readonly delay_reason: string | null;
  readonly told_at: Date | null;
}
const columns = `g.id,g.tenant_id,g.organization_id,o.name AS organization,g.kind,g.state,g.scope_type,
 g.project_id,g.resource,g.staff_id,g.staff_name,g.purpose,g.minutes,g.requested_at,g.lapses_at,
 g.decided_at,g.expires_at,g.ended_at,g.ended_by,g.approval_id,g.tell_at,g.delay_reason,g.told_at`;
export async function grants(
  tx: PoolClient,
  l: {
    readonly before: string | undefined;
    readonly limit: number;
    // Only those of one member of staff.
    readonly staff: string | null;
    readonly state: string | null;
    readonly organization: string | null;
  },
) {
  const { rows } = await tx.query<SupportGrant>(
    `SELECT ${columns} FROM control.support_grants g JOIN control.organizations o ON o.id=g.organization_id
 WHERE g.id<$1 AND ($2::uuid IS NULL OR g.staff_id=$2) AND ($3::text IS NULL OR g.state=$3)
  AND ($4::uuid IS NULL OR g.organization_id=$4) ORDER BY g.id DESC LIMIT $5`,
    [l.before ?? last, l.staff, l.state, l.organization, l.limit],
  );
  return rows;
}
export async function supportGrant(tx: PoolClient, id: string) {
  const { rows } = await tx.query<SupportGrant>(
    `SELECT ${columns} FROM control.support_grants g JOIN control.organizations o ON o.id=g.organization_id
 WHERE g.id=$1`,
    [id],
  );
  return rows[0];
}
// Whether the organization has this project. Nothing else about it can be read from here.
export async function hasProject(tx: PoolClient, organization: string, project: string) {
  const { rows } = await tx.query<{ found: boolean }>("SELECT control.project_of($1,$2) AS found", [
    project,
    organization,
  ]);
  return rows[0]!.found;
}
export interface Asked {
  readonly id: string;
  readonly tenant: string;
  readonly organization: string;
  readonly project: string | null;
  readonly staff: string;
  readonly staff_name: string;
  readonly purpose: string;
  readonly minutes: number;
  readonly at: Date;
  readonly lapses: Date;
}
export async function request(tx: PoolClient, a: Asked) {
  await tx.query(
    `INSERT INTO control.support_grants (id,tenant_id,organization_id,kind,state,scope_type,project_id,
 staff_id,staff_name,purpose,minutes,requested_at,lapses_at)
 VALUES ($1,$2,$3,'consent','requested',CASE WHEN $4::uuid IS NULL THEN 'organization' ELSE 'project' END,
  $4,$5,$6,$7,$8,$9,$10)`,
    [
      a.id,
      a.tenant,
      a.organization,
      a.project,
      a.staff,
      a.staff_name,
      a.purpose,
      a.minutes,
      a.at,
      a.lapses,
    ],
  );
}
// Emergency access, decided by two members of staff. It is active at once and ends by itself.
export async function open(
  tx: PoolClient,
  a: Asked & {
    readonly resource: Resource;
    readonly approval: string;
    readonly tell_at: Date;
    readonly delay_reason: string | null;
  },
) {
  await tx.query(
    `INSERT INTO control.support_grants (id,tenant_id,organization_id,kind,state,scope_type,project_id,
 staff_id,staff_name,purpose,minutes,requested_at,lapses_at,expires_at,approval_id,tell_at,delay_reason,
 resource) VALUES ($1,$2,$3,'emergency','active',
  CASE WHEN $4::uuid IS NULL THEN 'organization' ELSE 'project' END,
  $4,$5,$6,$7,$8,$9,$10,$10,$11,$12,$13,$14)`,
    [
      a.id,
      a.tenant,
      a.organization,
      a.project,
      a.staff,
      a.staff_name,
      a.purpose,
      a.minutes,
      a.at,
      a.lapses,
      a.approval,
      a.tell_at,
      a.delay_reason,
      a.resource,
    ],
  );
}
export async function end(tx: PoolClient, id: string, by: "staff" | "platform", at: Date) {
  await tx.query(
    `UPDATE control.support_grants SET revision=revision+1,
 state=CASE state WHEN 'requested' THEN 'withdrawn' ELSE 'ended' END,
 ended_at=CASE state WHEN 'requested' THEN NULL ELSE $3::timestamptz END,
 ended_by=CASE state WHEN 'requested' THEN NULL ELSE $2 END
 WHERE id=$1 AND state=ANY('{requested,active}')`,
    [id, by, at],
  );
}
// Emergency access of which the customer may hear by now and has not yet. Where nobody could be reached
// it is tried again after a while, and those that have waited longest come first.
export async function untold(tx: PoolClient, now: Date) {
  const { rows } = await tx.query<SupportGrant>(
    `SELECT ${columns} FROM control.support_grants g JOIN control.organizations o ON o.id=g.organization_id
 WHERE g.kind='emergency' AND g.told_at IS NULL AND g.tell_at<=$1
  AND (g.told_tried_at IS NULL OR g.told_tried_at<=$1-interval '10 minutes')
 ORDER BY coalesce(g.told_tried_at,g.tell_at) LIMIT 100 FOR UPDATE OF g SKIP LOCKED`,
    [now],
  );
  return rows;
}
export async function told(tx: PoolClient, id: string, at: Date) {
  await tx.query("UPDATE control.support_grants SET told_at=$2 WHERE id=$1 AND told_at IS NULL", [
    id,
    at,
  ]);
}
// Nobody there could be told.
export async function tried(tx: PoolClient, id: string, at: Date) {
  await tx.query("UPDATE control.support_grants SET told_tried_at=$2 WHERE id=$1", [id, at]);
}
// Whether this member of staff already waits for an answer about the same thing, or has it.
export async function standing(
  tx: PoolClient,
  a: Pick<Asked, "organization" | "project" | "staff">,
  now: Date,
) {
  const { rows } = await tx.query(
    `SELECT 1 FROM control.support_grants WHERE staff_id=$1 AND organization_id=$2
 AND project_id IS NOT DISTINCT FROM $3::uuid AND kind='consent'
 AND ((state='requested' AND lapses_at>$4) OR (state='active' AND expires_at>$4)) LIMIT 1`,
    [a.staff, a.organization, a.project, now],
  );
  return rows.length > 0;
}
// What somebody may still read, and what they wait for.
export type Open = Pick<
  SupportGrant,
  "id" | "tenant_id" | "state" | "lapses_at" | "expires_at" | "tell_at" | "told_at"
>;
export async function openOf(tx: PoolClient, staff: string) {
  const { rows } = await tx.query<Open>(
    `SELECT id,tenant_id,state,lapses_at,expires_at,tell_at,told_at FROM control.support_grants
 WHERE staff_id=$1 AND state=ANY('{requested,active}') ORDER BY id FOR UPDATE`,
    [staff],
  );
  return rows;
}
