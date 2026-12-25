import { Problem, refuse } from "../../common/errors/problem";
import { external, internal, uuid } from "../../common/ids";
import type { Call } from "../../api/http";
import { contains, paginate } from "../../api/paging";
import type { Access, Loader, Project, Scope } from "../../authz/access";
import { matrix, oversight, roleNames, type ProjectRole as Role } from "../../authz/engine";
import { assign, held, revoke } from "../../authz/grants";
import { limits } from "../../config/config";
import { requireFeature, type EntitlementProvider } from "../../entitlements/provider";
import type { Mailer } from "../../mail/queue";
import type {
  archiveProject,
  createEnvironment,
  createProject,
  deleteEnvironment,
  getProject,
  listEnvironments,
  listProjectMembers,
  listProjects,
  removeProjectMember,
  restoreProject,
  setProjectMember,
  updateEnvironment,
  updateProject,
} from "./operations";
import { refuseReserved } from "./reserved";
type EnvironmentClass = "development" | "test" | "staging" | "production";
interface Environment {
  id: string;
  name: string;
  class: EnvironmentClass;
  revision: number;
  created_at: Date;
  updated_at: Date;
}
const columns = "id,slug,name,description,visibility,status,revision,created_at,updated_at";
const environmentColumns = "id,name,class,revision,created_at,updated_at";
const projectRoles: readonly string[] = roleNames.project;
// An archived project can still be read and restored.
const whileArchived = [
  "environment.read",
  "project.archive",
  "project.member.read",
  "project.read",
];
function wire(s: Scope, p: Project, role: Role | undefined) {
  const roles = [...s.roles.filter((r) => !projectRoles.includes(r)), ...(role ? [role] : [])];
  return {
    ...p,
    id: external("prj", p.id),
    role: role ?? null,
    permissions: s
      .permissions(roles)
      .filter((a) =>
        p.status === "archived" ? whileArchived.includes(a) : /^(project|environment)\./.test(a),
      ),
    policy_version: matrix.policy_version,
    created_at: p.created_at.toISOString(),
    updated_at: p.updated_at.toISOString(),
  };
}
const ownRole = (s: Scope) => roleNames.project.find((r) => s.roles.includes(r));
const wireEnvironment = (r: Environment) => ({
  ...r,
  id: external("env", r.id),
  created_at: r.created_at.toISOString(),
  updated_at: r.updated_at.toISOString(),
});
const place = (s: Scope, principal: string) =>
  ({ scope_type: "project", scope_id: s.project.id, principal }) as const;
function writable(s: Scope) {
  if (s.project.status === "archived") throw refuse("resource.conflict", "archived");
}
export class Projects {
  constructor(
    private readonly access: Access,
    private readonly mail: Mailer,
    private readonly entitlements: EntitlementProvider,
  ) {}
  list(call: Call<typeof listProjects>) {
    const { q, status } = call.query;
    return this.access.run(call, (s) => {
      const everything = s.roles.some((r) => oversight.includes(r));
      return paginate(
        this.access.cfg,
        call,
        async (after, limit) =>
          (
            await s.tx.query<Project & { role: Role | null }>(
              `SELECT p.id,p.slug,p.name,p.description,p.visibility,p.status,p.revision,p.created_at,
 p.updated_at,g.role FROM control.projects p
 LEFT JOIN control.role_grants g ON g.scope_type='project' AND g.scope_id=p.id AND g.principal_id=$2
  AND g.revoked_at IS NULL AND (g.valid_until IS NULL OR g.valid_until>now())
 WHERE p.organization_id=$1 AND (p.visibility='organization' OR $3 OR g.id IS NOT NULL)
  AND ($4::uuid IS NULL OR p.id>$4) AND ($6::text IS NULL OR p.status=$6)
  AND ($7::text IS NULL OR p.name ILIKE $7 OR p.slug ILIKE $7)
 ORDER BY p.id LIMIT $5`,
              [s.organization.id, s.actor, everything, after, limit, status, q && contains(q)],
            )
          ).rows,
        (r) => r.id,
        ({ role, ...p }) => wire(s, p, role ?? undefined),
      );
    });
  }
  get(call: Call<typeof getProject>) {
    return this.access.run(call, async (s) => wire(s, s.project, ownRole(s)));
  }
  create(call: Call<typeof createProject>) {
    return this.access.run(call, async (s) => {
      const id = uuid(),
        { name, slug, description = "", visibility = "organization" } = call.body;
      refuseReserved("project", slug);
      await this.room(s);
      const { rows } = await s.tx.query<Project>(
        `INSERT INTO control.projects (id,tenant_id,organization_id,slug,name,description,visibility,created_by)
 SELECT $1,$2,$3,$4,$5,$6,$7,$8
 WHERE (SELECT count(*) FROM control.projects WHERE organization_id=$3)<$9 RETURNING ` + columns,
        [
          id,
          s.tenant,
          s.organization.id,
          slug,
          name,
          description,
          visibility,
          s.actor,
          limits.projects,
        ],
      );
      if (!rows[0]) throw new Problem("quota.exceeded");
      const project_id = external("prj", id),
        organization_id = external("org", s.organization.id),
        person = call.principal.type === "user",
        me = external(person ? "usr" : "svc", s.actor);
      s.project = rows[0];
      await s.audit("project.created", "project", project_id, { visibility });
      await s.emit("project.created", project_id, { organization_id, project_id, created_by: me });
      if (person) {
        await assign(
          s.tx,
          { ...place(s, s.actor), tenant: s.tenant, organization: s.organization.id },
          "project_admin",
          s.actor,
        );
        await s.emit("role.granted", organization_id, {
          organization_id,
          user_id: me,
          role: "project_admin",
          scope_type: "project",
          scope_id: project_id,
          granted_by: me,
        });
      }
      return wire(s, s.project, person ? "project_admin" : undefined);
    });
  }
  update(call: Call<typeof updateProject>) {
    return this.access.run(call, async (s) => {
      writable(s);
      const { name, slug, description, visibility } = call.body;
      refuseReserved("project", slug, s.project.slug);
      const { rows } = await s.tx.query<Project>(
        `UPDATE control.projects SET name=coalesce($3,name),slug=coalesce($4,slug),
 description=coalesce($5,description),visibility=coalesce($6,visibility),
 revision=revision+1,updated_at=now() WHERE id=$1 AND revision=$2 RETURNING ` + columns,
        [s.project.id, call.revision, name, slug, description, visibility],
      );
      if (!rows[0]) throw new Problem("precondition.failed");
      await s.audit("project.updated", "project", call.params.project_id, {
        changed: Object.keys(call.body).sort(),
        ...(visibility ? { visibility } : {}),
      });
      return wire(s, rows[0], ownRole(s));
    });
  }
  archive(call: Call<typeof archiveProject>) {
    return this.move(call, "archived");
  }
  restore(call: Call<typeof restoreProject>) {
    return this.move(call, "active");
  }
  private move<O extends typeof archiveProject | typeof restoreProject>(
    call: Call<O>,
    status: "active" | "archived",
  ) {
    return this.access.run(call, async (s) => {
      if (status === "active" && s.project.status === "archived") await this.room(s);
      const { rows } = await s.tx.query<Project>(
        `UPDATE control.projects SET status=$2,revision=revision+1,updated_at=now()
 WHERE id=$1 AND status<>$2 RETURNING ` + columns,
        [s.project.id, status],
      );
      await s.audit(
        status === "archived" ? "project.archived" : "project.restored",
        "project",
        external("prj", s.project.id),
        { changed: !!rows[0] },
      );
      return wire(s, rows[0] ?? s.project, ownRole(s));
    });
  }
  members(call: Call<typeof listProjectMembers>) {
    return this.access.run(call, (s) =>
      paginate(
        this.access.cfg,
        call,
        async (after, limit) => this.rows(s, after, limit),
        (r) => r.user_id,
        (r) => this.member(r),
      ),
    );
  }
  setMember(call: Call<typeof setProjectMember>) {
    const { project_id, user_id } = call.params,
      user = internal("usr", user_id),
      { role } = call.body;
    return this.access.run(
      call,
      async (s) => {
        writable(s);
        const before = await held(s.tx, place(s, user!));
        if (before?.role !== role) {
          const { id } = await assign(
            s.tx,
            { ...place(s, user!), tenant: s.tenant, organization: s.organization.id },
            role,
            s.actor,
          );
          await this.announce(s, user_id, before?.role, role);
          if (!before)
            await this.mail.notify(s.tx, user!, {
              template: "project.member_added",
              tenant: s.tenant,
              event: id,
              by: s.actor,
              values: {
                organization: s.organization.name,
                project: s.project.name,
                role,
                link: this.mail.to(s.organization.slug, "projects", s.project.slug),
              },
            });
        }
        await s.audit("project.member_set", "project", project_id, {
          user_id,
          from: before?.role ?? null,
          to: role,
        });
        return this.member((await this.rows(s, undefined, 1, user))[0]!);
      },
      async (s) => {
        const member =
          user &&
          (await held(s.tx, {
            scope_type: "organization",
            scope_id: s.organization.id,
            principal: user,
          }));
        if (!member) return;
        const before = await held(s.tx, place(s, user));
        return { target: { principal_id: user, roles: before ? [before.role, role] : [role] } };
      },
    );
  }
  removeMember(call: Call<typeof removeProjectMember>) {
    const { project_id, user_id } = call.params,
      user = internal("usr", user_id);
    return this.access.run(
      call,
      async (s) => {
        const before = await revoke(s.tx, place(s, user!), s.actor);
        await this.announce(s, user_id, before?.role);
        await s.audit("project.member_removed", "project", project_id, {
          user_id,
          from: before?.role ?? null,
        });
      },
      async (s) => {
        const before = user && (await held(s.tx, place(s, user)));
        return before ? { target: { principal_id: user, roles: [before.role] } } : undefined;
      },
    );
  }
  // Only projects in use count, so one that comes back is one more.
  private room(s: Scope) {
    const at = { tenant: s.tenant, organization: s.organization.id };
    return requireFeature(s.tx, this.entitlements, at, "projects");
  }
  private async announce(s: Scope, user_id: string, before?: string, after?: string) {
    const organization_id = external("org", s.organization.id),
      me = external("usr", s.actor);
    const change = {
      organization_id,
      user_id,
      scope_type: "project",
      scope_id: external("prj", s.project.id),
    };
    if (before)
      await s.emit("role.revoked", organization_id, { ...change, role: before, revoked_by: me });
    if (after)
      await s.emit("role.granted", organization_id, { ...change, role: after, granted_by: me });
  }
  private async rows(s: Scope, after: string | undefined, limit: number, user?: string) {
    interface Row {
      user_id: string;
      name: string | null;
      email: string | null;
      role: Role;
      revision: number;
      since: Date;
    }
    const { rows } = await s.tx.query<Row>(
      `SELECT u.id AS user_id,coalesce(u.display_name,u.name) AS name,u.email,g.role,g.revision,g.since
 FROM control.role_grants g JOIN control.users u ON u.id=g.principal_id
 WHERE g.scope_type='project' AND g.scope_id=$1 AND g.revoked_at IS NULL
  AND (g.valid_until IS NULL OR g.valid_until>now())
  AND ($2::uuid IS NULL OR u.id>$2) AND ($4::uuid IS NULL OR u.id=$4) ORDER BY u.id LIMIT $3`,
      [s.project.id, after, limit, user],
    );
    return rows;
  }
  private member(r: Awaited<ReturnType<Projects["rows"]>>[number]) {
    return {
      user_id: external("usr", r.user_id),
      name: r.name,
      email: r.email,
      role: r.role,
      granted_at: r.since.toISOString(),
      revision: r.revision,
    };
  }
  environments(call: Call<typeof listEnvironments>) {
    return this.access.run(call, (s) =>
      paginate(
        this.access.cfg,
        call,
        async (after, limit) =>
          (
            await s.tx.query<Environment>(
              "SELECT " +
                environmentColumns +
                ` FROM control.project_environments
 WHERE project_id=$1 AND ($2::uuid IS NULL OR id>$2) ORDER BY id LIMIT $3`,
              [s.project.id, after, limit],
            )
          ).rows,
        (r) => r.id,
        wireEnvironment,
      ),
    );
  }
  createEnvironment(call: Call<typeof createEnvironment>) {
    return this.access.run(
      call,
      async (s) => {
        writable(s);
        const { rows } = await s.tx.query<Environment>(
          `INSERT INTO control.project_environments (id,tenant_id,project_id,name,class)
 SELECT $1,$2,$3,$4,$5 WHERE (SELECT count(*) FROM control.project_environments WHERE project_id=$3)<$6
 RETURNING ` + environmentColumns,
          [uuid(), s.tenant, s.project.id, call.body.name, call.body.class, limits.environments],
        );
        if (!rows[0]) throw new Problem("quota.exceeded");
        await s.audit("environment.created", "environment", external("env", rows[0].id), {
          project_id: call.params.project_id,
          class: rows[0].class,
        });
        return wireEnvironment(rows[0]);
      },
      async () => ({ environment_class: call.body.class }),
    );
  }
  updateEnvironment(call: Call<typeof updateEnvironment>) {
    const id = internal("env", call.params.environment_id);
    return this.access.run(
      call,
      async (s) => {
        writable(s);
        const { rows } = await s.tx.query<Environment>(
          `UPDATE control.project_environments SET name=$3,revision=revision+1,updated_at=now()
 WHERE id=$1 AND revision=$2 RETURNING ` + environmentColumns,
          [id, call.revision, call.body.name],
        );
        if (!rows[0]) throw new Problem("precondition.failed");
        await s.audit("environment.updated", "environment", call.params.environment_id, {
          project_id: call.params.project_id,
          class: rows[0].class,
        });
        return wireEnvironment(rows[0]);
      },
      this.classOf(id),
    );
  }
  deleteEnvironment(call: Call<typeof deleteEnvironment>) {
    const id = internal("env", call.params.environment_id);
    return this.access.run(
      call,
      async (s) => {
        writable(s);
        const { rows } = await s.tx.query<Environment>(
          "DELETE FROM control.project_environments WHERE id=$1 RETURNING " + environmentColumns,
          [id],
        );
        await s.audit("environment.deleted", "environment", call.params.environment_id, {
          project_id: call.params.project_id,
          class: rows[0]?.class ?? null,
        });
      },
      this.classOf(id),
    );
  }
  private classOf(id: string | undefined): Loader {
    return async (s) => {
      const { rows } = await s.tx.query<{ class: string }>(
        "SELECT class FROM control.project_environments WHERE id=$1 AND project_id=$2",
        [id, s.project.id],
      );
      return rows[0] && { environment_class: rows[0].class };
    };
  }
}
