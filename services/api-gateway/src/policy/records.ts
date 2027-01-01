// What the records of the server say about a question. Every statement names the organization once more,
// although the row policies do so already.
import type { EnvironmentClass, Question } from "@agentforge/contracts/policy/v1";
import type { PoolClient } from "pg";
import { internal } from "../common/ids";
export interface Program {
  readonly id: string;
  readonly actions: readonly string[];
  readonly for_itself: boolean;
}
export async function programOf(tx: PoolClient, id: string) {
  const { rows } = await tx.query<Program>(
    "SELECT id,actions,for_itself FROM policy.programs WHERE id=$1 AND ended_at IS NULL",
    [id],
  );
  return rows[0];
}
export interface Asked {
  readonly id: string;
  readonly user_id: string;
  readonly environment_id: string | null;
  readonly session_id: string;
  readonly session_ref: string;
  readonly mfa_fresh: boolean;
  readonly asked_hash: string;
  readonly taken_by: string | null;
  readonly used: boolean;
}
// Locked until the end, because at most one step can use it up.
export async function askedOf(tx: PoolClient, id: string) {
  const { rows } = await tx.query<Asked>(
    `SELECT id,user_id,environment_id,session_id,session_ref,mfa_fresh,asked_hash,taken_by,
 used_at IS NOT NULL AS used FROM policy.asked WHERE id=$1 AND tenant_id=control.scope() FOR UPDATE`,
    [id],
  );
  return rows[0];
}
export type Standing = "active" | "suspended" | "pending_deletion";
export interface State {
  // Whole milliseconds, both rounded down.
  readonly now: Date;
  readonly ends: Date | null;
  readonly tenant: Standing;
  readonly organizations: readonly Standing[];
  readonly personal: boolean;
  readonly project: "active" | "archived" | null;
  readonly class: EnvironmentClass | null;
  readonly person: "active" | "disabled" | null;
  // Whether the session in which the person asked has gone on since.
  readonly signed_in: boolean;
  readonly in_organization: readonly string[];
  readonly in_project: readonly string[];
}
const counts =
  "g.tenant_id=t.id AND g.principal_id=u.id AND g.revoked_at IS NULL AND g.valid_from<=c.at AND (g.valid_until IS NULL OR g.valid_until>c.at)";
// One statement after the locks, so that everything in it is from the same moment. A session that ended and
// was taken up again counts from then on: what was asked before is over.
export async function stateOf(tx: PoolClient, project: string | null, asked: Asked | undefined) {
  const { rows } = await tx.query<State>(
    `SELECT date_trunc('milliseconds',c.at) AS now,date_trunc('milliseconds',a.expires_at) AS ends,
 t.status AS tenant,
 ARRAY(SELECT o.status FROM control.organizations o WHERE o.tenant_id=t.id) AS organizations,
 EXISTS (SELECT 1 FROM control.organizations o JOIN control.personal_workspaces w
  ON w.organization_id=o.id AND w.tenant_id=o.tenant_id WHERE o.tenant_id=t.id AND w.ended_at IS NULL)
  AS personal,
 p.status AS project,e.class,u.status AS person,
 s.id IS NOT NULL AND s.revoked_at IS NULL AND NOT coalesce(u.sessions_from>=s.auth_time,false)
  AND NOT coalesce(s.not_before>=date_trunc('second',a.asked_at),false) AS signed_in,
 ARRAY(SELECT g.role FROM control.role_grants g WHERE ${counts} AND g.scope_type='organization')
  AS in_organization,
 ARRAY(SELECT g.role FROM control.role_grants g WHERE ${counts} AND g.scope_type='project'
  AND g.scope_id=p.id) AS in_project
 FROM (SELECT clock_timestamp() AS at OFFSET 0) c
 JOIN control.tenants t ON t.id=control.scope()
 LEFT JOIN control.projects p ON p.tenant_id=t.id AND p.id=$1
 LEFT JOIN policy.asked a ON a.tenant_id=t.id AND a.id=$2
 LEFT JOIN control.project_environments e
  ON e.tenant_id=t.id AND e.project_id=p.id AND e.id=a.environment_id
 LEFT JOIN control.users u ON u.id=a.user_id
 LEFT JOIN control.auth_sessions s ON s.id=a.session_id AND s.user_id=u.id`,
    [project, asked?.id ?? null],
  );
  return rows[0];
}
// Whether everything that the question names belongs to this organization and this project. What nobody has
// named before is written down, and nothing is if one part does not fit.
export async function belongs(tx: PoolClient, q: Question, project: string | null) {
  const run = q.run_id ?? null;
  const all = [
    ...(run === null ? [] : [{ id: run, project, part_of: null }]),
    ...[q.attempt_id, q.previous_attempt_id].flatMap((id) =>
      id === undefined ? [] : [{ id, project, part_of: run }],
    ),
    ...(q.resource.type === "project"
      ? []
      : [
          {
            id: q.resource.id,
            project: q.resource.type === "backend" ? null : project,
            part_of: null,
          },
        ]),
  ];
  // The policy engine comes first: it refuses a call whose project is not the one that the step is about.
  if (q.resource.type === "project" && internal("prj", q.resource.id) !== project) return false;
  if (!all.length) return true;
  const names = JSON.stringify(all);
  await tx.query("SAVEPOINT named");
  await tx.query(
    `INSERT INTO policy.things (id,tenant_id,project_id,part_of)
 SELECT id,control.scope(),project,part_of
 FROM jsonb_to_recordset($1::jsonb) AS n(id text,project uuid,part_of text) ORDER BY id
 ON CONFLICT (id) DO NOTHING`,
    [names],
  );
  // A statement of its own: it also sees what somebody else has written down while this one waited.
  const { rows } = await tx.query<{ fits: boolean }>(
    `SELECT bool_and(t.id IS NOT NULL) AS fits
 FROM jsonb_to_recordset($1::jsonb) AS n(id text,project uuid,part_of text)
 LEFT JOIN policy.things t ON t.id=n.id AND t.tenant_id=control.scope()
  AND t.project_id IS NOT DISTINCT FROM n.project AND t.part_of IS NOT DISTINCT FROM n.part_of`,
    [names],
  );
  if (rows[0]!.fits) return true;
  await tx.query("ROLLBACK TO SAVEPOINT named");
  return false;
}
