// The only way in which the platform's staff see something that belongs to a customer (FR-ADM-012,
// FR-ADM-013). Every request asks the database anew what its ticket is worth, reads inside of that one
// organization and writes down that it did, all in one transaction: nothing is shown that is not in the
// customer's trail, and the first request after the end of an access is refused.
import type { Pool, PoolClient } from "pg";
import type { Logger } from "pino";
import type { Call } from "../../api/http";
import type { Operation } from "../../api/operation";
import { paginate } from "../../api/paging";
import { Problem, refuse } from "../../common/errors/problem";
import { external, internal, uuid } from "../../common/ids";
import type { Resource } from "../../common/support";
import type { Config } from "../../config/config";
import { append } from "../../db/audit";
import { scoped, see } from "../../db/transaction";
import {
  boundKeys,
  definition,
  effective,
  permitted,
  settings,
  type Bounds,
} from "../../settings/registry";
import type {
  getDelegatedAccess,
  getDelegatedOrganization,
  getDelegatedProject,
  listDelegatedProjects,
  listDelegatedTeams,
} from "./operations";
interface Ticket {
  readonly ticket_id: string;
  readonly grant_id: string;
  readonly kind: "consent" | "emergency";
  readonly tenant_id: string;
  readonly organization_id: string;
  readonly project_id: string | null;
  // An emergency access opens this kind of content and no other.
  readonly resource: Resource | null;
  readonly staff_id: string;
  readonly purpose: string;
  readonly session_ref: string;
  readonly expires_at: Date;
  readonly standing: "live" | "grant_ended" | "grant_expired" | "ticket_over";
  // The customer may not know of this access yet, because the law forbids to tell them.
  readonly silent: boolean;
}
interface Organization {
  readonly id: string;
  readonly name: string;
  readonly slug: string;
  readonly active: boolean;
  readonly personal: boolean;
  readonly created_at: Date;
  readonly updated_at: Date;
}
interface Project {
  readonly id: string;
  readonly slug: string;
  readonly name: string;
  readonly description: string;
  readonly visibility: "organization" | "private";
  readonly status: "active" | "archived";
  readonly created_at: Date;
  readonly updated_at: Date;
}
interface Visit {
  readonly tx: PoolClient;
  readonly ticket: Ticket;
  readonly organization: Organization;
}
interface Target {
  readonly type: "support_access" | "organization" | "project";
  readonly id: string;
}
// What a request asks for. Without a resource it asks about the access itself.
interface About {
  readonly resource?: Resource;
  readonly project?: string;
}
type Outcome<T> = { readonly body: T } | { readonly problem: Problem };
const projectColumns = "id,slug,name,description,visibility,status,created_at,updated_at";
const first = "00000000-0000-0000-0000-000000000000";
const wireProject = (p: Project) => ({
  ...p,
  id: external("prj", p.id),
  created_at: p.created_at.toISOString(),
  updated_at: p.updated_at.toISOString(),
});
const outside = () => refuse("approval.invalid", "out_of_scope");
export class Delegated {
  constructor(
    private readonly db: Pool,
    private readonly cfg: Config,
    private readonly log: Logger,
  ) {}
  access(call: Call<typeof getDelegatedAccess>) {
    return this.visit(call, {}, ({ ticket, organization: o }) =>
      Promise.resolve({
        id: external("sup", ticket.grant_id),
        kind: ticket.kind,
        organization: { id: external("org", o.id), name: o.name, slug: o.slug },
        project_id: ticket.project_id && external("prj", ticket.project_id),
        resource: ticket.resource,
        purpose: ticket.purpose,
        expires_at: ticket.expires_at.toISOString(),
      }),
    );
  }
  organization(call: Call<typeof getDelegatedOrganization>) {
    return this.visit(call, { resource: "organization" }, async ({ tx, organization: o }) => {
      const { rows } = await tx.query<{ chosen: Bounds; bounds: Bounds }>(
        `SELECT (SELECT jsonb_object_agg(s.key,s.value) FROM (SELECT DISTINCT ON (key) key,value
  FROM control.setting_revisions WHERE organization_id=$1 ORDER BY key,revision DESC) s) AS chosen,
 (SELECT jsonb_object_agg(p.key,p.value) FROM control.platform_settings p WHERE p.key=ANY($2)) AS bounds`,
        [o.id, boundKeys],
      );
      const { chosen, bounds } = rows[0]!;
      return {
        id: external("org", o.id),
        name: o.name,
        slug: o.slug,
        governance: o.personal ? ("personal" as const) : ("managed" as const),
        created_at: o.created_at.toISOString(),
        updated_at: o.updated_at.toISOString(),
        settings: settings.map(({ key }) => {
          const value = chosen?.[key] ?? null;
          return {
            key: definition(key).key,
            value: effective(key, value, bounds),
            source:
              value !== null && permitted(key, value, bounds)
                ? ("organization" as const)
                : ("default" as const),
          };
        }),
      };
    });
  }
  teams(call: Call<typeof listDelegatedTeams>) {
    return this.visit(call, { resource: "teams" }, ({ tx, organization }) =>
      paginate(
        this.cfg,
        call,
        async (after, limit) =>
          (
            await tx.query<{
              id: string;
              name: string;
              description: string;
              member_count: number;
              created_at: Date;
            }>(
              `SELECT t.id,t.name,t.description,t.created_at,
 (SELECT count(*)::int FROM control.team_members m WHERE m.team_id=t.id) AS member_count
 FROM control.teams t WHERE t.organization_id=$1 AND t.id>$2 ORDER BY t.id LIMIT $3`,
              [organization.id, after ?? first, limit],
            )
          ).rows,
        (r) => r.id,
        (r) => ({ ...r, id: external("team", r.id), created_at: r.created_at.toISOString() }),
      ),
    );
  }
  projects(call: Call<typeof listDelegatedProjects>) {
    return this.visit(call, { resource: "projects" }, ({ tx, ticket, organization }) =>
      paginate(
        this.cfg,
        call,
        async (after, limit) =>
          (
            await tx.query<Project>(
              "SELECT " +
                projectColumns +
                ` FROM control.projects WHERE organization_id=$1 AND id>$2 AND ($3::uuid IS NULL OR id=$3)
 ORDER BY id LIMIT $4`,
              [organization.id, after ?? first, ticket.project_id, limit],
            )
          ).rows,
        (r) => r.id,
        wireProject,
      ),
    );
  }
  project(call: Call<typeof getDelegatedProject>) {
    const id = internal("prj", call.params.project_id)!;
    return this.visit(call, { resource: "projects", project: id }, async ({ tx, organization }) => {
      const { rows } = await tx.query<Project>(
        "SELECT " + projectColumns + " FROM control.projects WHERE id=$1 AND organization_id=$2",
        [id, organization.id],
      );
      if (!rows[0]) throw new Problem("resource.not_found");
      const { rows: environments } = await tx.query<{
        id: string;
        name: string;
        class: "development" | "test" | "staging" | "production";
        created_at: Date;
        updated_at: Date;
      }>(
        `SELECT id,name,class,created_at,updated_at FROM control.project_environments
 WHERE project_id=$1 ORDER BY id LIMIT 50`,
        [id],
      );
      return {
        ...wireProject(rows[0]),
        environments: environments.map((e) => ({
          ...e,
          id: external("env", e.id),
          created_at: e.created_at.toISOString(),
          updated_at: e.updated_at.toISOString(),
        })),
      };
    });
  }
  // One request of support.
  private async visit<O extends Operation, T>(
    call: Call<O>,
    about: About,
    read: (v: Visit) => Promise<T>,
  ): Promise<T> {
    const { op, ctx } = call;
    const outcome: Outcome<T> = await scoped(this.db, this.cfg, {}, async (tx) => {
      const { rows } = await tx.query<Ticket>(
        `SELECT ticket_id,grant_id,kind,tenant_id,organization_id,project_id,resource,staff_id,purpose,
 session_ref,expires_at,standing,coalesce(tell_at>now(),false) AS silent FROM control.support_ticket($1)`,
        [call.ticket],
      );
      const [ticket] = rows;
      if (!ticket) return { problem: new Problem("auth.unauthenticated") };
      await see(tx, { tenant: ticket.tenant_id });
      const organization = await this.place(tx, ticket.organization_id);
      const target = this.target(ticket, about);
      const answer = async (): Promise<Outcome<T>> => {
        const problem = this.refusal(ticket, organization, about);
        if (problem) return { problem };
        try {
          return { body: await read({ tx, ticket, organization }) };
        } catch (e) {
          // What does not exist is an answer as well, and the question belongs into the trail.
          if (e instanceof Problem) return { problem: e };
          throw e;
        }
      };
      const result = await answer();
      const problem = "problem" in result ? result.problem : undefined;
      await this.write(tx, call as unknown as Call, ticket, target, problem);
      return result;
    });
    if ("problem" in outcome) {
      this.log.warn({
        event: "security.support_denied",
        request_id: ctx.request_id,
        operation: op.id,
        code: outcome.problem.extra.reason ?? outcome.problem.code,
      });
      throw outcome.problem;
    }
    return outcome.body;
  }
  private target(ticket: Ticket, { resource, project }: About): Target {
    if (project) return { type: "project", id: external("prj", project) };
    // A list of projects is as long as the access allows.
    return !resource || resource === "projects"
      ? { type: "support_access", id: external("sup", ticket.grant_id) }
      : { type: "organization", id: external("org", ticket.organization_id) };
  }
  private refusal(ticket: Ticket, organization: Organization, { resource, project }: About) {
    if (ticket.standing === "ticket_over") return new Problem("auth.session_revoked");
    if (ticket.standing !== "live") return refuse("approval.invalid", ticket.standing);
    if (!organization.active) return new Problem("tenant.suspended");
    if (!resource) return;
    if (ticket.resource && ticket.resource !== resource) return outside();
    if (!ticket.project_id) return;
    // An access to one project covers nothing else of the organization.
    if (resource !== "projects" || (project && project !== ticket.project_id)) return outside();
    return;
  }
  private async place(tx: PoolClient, id: string) {
    const { rows } = await tx.query<Organization>(
      `SELECT o.id,o.name,o.slug,o.created_at,o.updated_at,
 o.status='active' AND t.status='active' AS active,
 EXISTS (SELECT 1 FROM control.personal_workspaces w WHERE w.organization_id=o.id AND w.ended_at IS NULL)
  AS personal
 FROM control.organizations o JOIN control.tenants t ON t.id=o.tenant_id WHERE o.id=$1`,
      [id],
    );
    return rows[0]!;
  }
  // Once for the platform, whose trail the relay process copies it into, and once for the customer.
  // As long as the customer may not know, the relay process brings them this entry later.
  private async write(
    tx: PoolClient,
    { op, ctx }: Call,
    t: Ticket,
    target: Target,
    problem: Problem | undefined,
  ) {
    const outcome = problem ? "denied" : "allowed",
      code = problem ? (problem.extra.reason ?? problem.code) : null;
    await tx.query(
      `INSERT INTO control.support_reads (id,tenant_id,grant_id,ticket_id,staff_id,session_ref,operation,
 target_type,target,outcome,code,correlation_id,read_at)
 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,now())`,
      [
        uuid(),
        t.tenant_id,
        t.grant_id,
        t.ticket_id,
        t.staff_id,
        t.session_ref,
        op.id,
        target.type,
        target.id,
        outcome,
        code,
        ctx.request_id,
      ],
    );
    if (t.silent) return;
    await append(tx, t.tenant_id, {
      actor_type: "platform",
      actor_id: external("stf", t.staff_id),
      client_id: null,
      session_ref: t.session_ref,
      action: "support.read",
      outcome,
      reason_code: code ?? "allowed",
      policy_version: null,
      decision_id: null,
      target_type: target.type,
      target: target.id,
      details: { operation: op.id, access: external("sup", t.grant_id) },
      correlation_id: ctx.request_id,
    });
  }
}
