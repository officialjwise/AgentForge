import { Problem } from "../../common/errors/problem";
import { external, internal, uuid } from "../../common/ids";
import type { Call } from "../../api/http";
import { contains, paginate } from "../../api/paging";
import type { Access, Loader, Scope } from "../../authz/access";
import { held } from "../../authz/grants";
import { limits } from "../../config/config";
import type { Mailer } from "../../mail/queue";
import type {
  addTeamMember,
  createTeam,
  deleteTeam,
  getTeam,
  listTeamMembers,
  listTeams,
  removeTeamMember,
  updateTeam,
} from "./operations";
interface Row {
  id: string;
  name: string;
  description: string;
  member_count: number;
  revision: number;
  created_at: Date;
  updated_at: Date;
}
const columns = `t.id,t.name,t.description,t.revision,t.created_at,t.updated_at,
 (SELECT count(*)::int FROM control.team_members m WHERE m.team_id=t.id) AS member_count
 FROM control.teams t WHERE t.organization_id=$1`;
const wire = (r: Row) => ({
  ...r,
  id: external("team", r.id),
  created_at: r.created_at.toISOString(),
  updated_at: r.updated_at.toISOString(),
});
async function find(s: Scope, id: string | undefined) {
  const { rows } = await s.tx.query<Row>("SELECT " + columns + " AND t.id=$2", [
    s.organization.id,
    id,
  ]);
  return rows[0];
}
async function one(s: Scope, id: string | undefined) {
  const team = await find(s, id);
  if (!team) throw new Problem("resource.not_found");
  return wire(team);
}
export class Teams {
  constructor(
    private readonly access: Access,
    private readonly mail: Mailer,
  ) {}
  list(call: Call<typeof listTeams>) {
    const { q } = call.query;
    return this.access.run(call, (s) =>
      paginate(
        this.access.cfg,
        call,
        async (after, limit) =>
          (
            await s.tx.query<Row>(
              "SELECT " +
                columns +
                ` AND ($2::uuid IS NULL OR t.id>$2) AND ($4::text IS NULL OR t.name ILIKE $4)
 ORDER BY t.id LIMIT $3`,
              [s.organization.id, after, limit, q && contains(q)],
            )
          ).rows,
        (r) => r.id,
        wire,
      ),
    );
  }
  get(call: Call<typeof getTeam>) {
    return this.access.run(call, (s) => one(s, internal("team", call.params.team_id)));
  }
  create(call: Call<typeof createTeam>) {
    return this.access.run(call, async (s) => {
      const id = uuid();
      const { rowCount } = await s.tx.query(
        `INSERT INTO control.teams (id,tenant_id,organization_id,name,description)
 SELECT $1,$2,$3,$4,$5 WHERE (SELECT count(*) FROM control.teams WHERE organization_id=$3)<$6`,
        [
          id,
          s.tenant,
          s.organization.id,
          call.body.name,
          call.body.description ?? "",
          limits.teams,
        ],
      );
      if (!rowCount) throw new Problem("quota.exceeded");
      await s.audit("team.created", "team", external("team", id));
      return one(s, id);
    });
  }
  update(call: Call<typeof updateTeam>) {
    const id = internal("team", call.params.team_id);
    return this.access.run(
      call,
      async (s) => {
        const { rowCount } = await s.tx.query(
          `UPDATE control.teams SET name=coalesce($3,name),description=coalesce($4,description),
 revision=revision+1,updated_at=now() WHERE id=$1 AND revision=$2`,
          [id, call.revision, call.body.name, call.body.description],
        );
        if (!rowCount) throw new Problem("precondition.failed");
        await s.audit("team.updated", "team", call.params.team_id, {
          changed: Object.keys(call.body).sort(),
        });
        return one(s, id);
      },
      this.exists(id),
    );
  }
  remove(call: Call<typeof deleteTeam>) {
    const id = internal("team", call.params.team_id);
    return this.access.run(
      call,
      async (s) => {
        const team = await find(s, id);
        await s.tx.query("DELETE FROM control.teams WHERE id=$1", [id]);
        await s.audit("team.deleted", "team", call.params.team_id, {
          members: team?.member_count ?? 0,
        });
      },
      this.exists(id),
    );
  }
  members(call: Call<typeof listTeamMembers>) {
    const id = internal("team", call.params.team_id);
    interface Member {
      user_id: string;
      name: string | null;
      email: string | null;
      created_at: Date;
    }
    return this.access.run(
      call,
      (s) =>
        paginate(
          this.access.cfg,
          call,
          async (after, limit) =>
            (
              await s.tx.query<Member>(
                `SELECT u.id AS user_id,coalesce(u.display_name,u.name) AS name,u.email,m.created_at
 FROM control.team_members m JOIN control.users u ON u.id=m.user_id
 WHERE m.team_id=$1 AND ($2::uuid IS NULL OR u.id>$2) ORDER BY u.id LIMIT $3`,
                [id, after, limit],
              )
            ).rows,
          (r) => r.user_id,
          (r) => ({
            user_id: external("usr", r.user_id),
            name: r.name,
            email: r.email,
            added_at: r.created_at.toISOString(),
          }),
        ),
      this.exists(id),
    );
  }
  add(call: Call<typeof addTeamMember>) {
    const { team_id, user_id } = call.params;
    const team = internal("team", team_id),
      user = internal("usr", user_id);
    return this.access.run(
      call,
      async (s) => {
        const { rowCount } = await s.tx.query(
          `INSERT INTO control.team_members (tenant_id,team_id,user_id,added_by) VALUES ($1,$2,$3,$4)
 ON CONFLICT (team_id,user_id) DO NOTHING`,
          [s.tenant, team, user, s.actor],
        );
        await s.audit("team.member_added", "team", team_id, { user_id, changed: !!rowCount });
        if (rowCount && user !== s.actor)
          await this.mail.notify(s.tx, user!, {
            template: "team.member_added",
            tenant: s.tenant,
            event: s.decisionId,
            by: s.actor,
            values: {
              organization: s.organization.name,
              team: (await find(s, team))!.name,
              link: this.mail.to(s.organization.slug, "teams", team_id),
            },
          });
      },
      // Only a member of the organization can join one of its teams.
      async (s) =>
        user &&
        (await find(s, team)) &&
        (await held(s.tx, {
          scope_type: "organization",
          scope_id: s.organization.id,
          principal: user,
        }))
          ? {}
          : undefined,
    );
  }
  drop(call: Call<typeof removeTeamMember>) {
    const { team_id, user_id } = call.params;
    const team = internal("team", team_id);
    return this.access.run(
      call,
      async (s) => {
        const { rowCount } = await s.tx.query(
          "DELETE FROM control.team_members WHERE team_id=$1 AND user_id=$2",
          [team, internal("usr", user_id)],
        );
        if (!rowCount) throw new Problem("resource.not_found");
        await s.audit("team.member_removed", "team", team_id, { user_id });
      },
      this.exists(team),
    );
  }
  private exists(id: string | undefined): Loader {
    return async (s) => ((await find(s, id)) ? {} : undefined);
  }
}
