import { Problem, refuse } from "../../common/errors/problem";
import { external, internal, uuid } from "../../common/ids";
import type { Call } from "../../api/http";
import { contains, paginate } from "../../api/paging";
import type { Infer } from "../../api/schema";
import { caseColumns, unchanged, type Access, type Case, type Scope } from "../../authz/access";
import { matrix, roleNames, type CaseRole as Role } from "../../authz/engine";
import { assign, held, revoke } from "../../authz/grants";
import { canonical } from "../../common/crypto";
import { limits } from "../../config/config";
import { requireFeature, type EntitlementProvider } from "../../entitlements/provider";
import type {
  changeCaseScope,
  closeCase,
  createCase,
  getCase,
  listCaseMembers,
  listCases,
  listCaseScopeRevisions,
  purpose,
  removeCaseMember,
  reopenCase,
  setCaseMember,
  updateCase,
} from "./operations";
import {
  appendScope,
  bounded,
  historical,
  newestScope,
  scopeRevisions,
  terms,
  wireScope,
  type Terms,
} from "./scopes";
interface Row extends Case {
  title: string;
  description: string;
  purpose: string;
  created_by: string;
  creator: string | null;
  members: number;
  created_at: Date;
  updated_at: Date;
  closed_at: Date | null;
}
const caseRoles: readonly string[] = roleNames.case;
const columns = `c.id,c.title,c.description,c.status,c.revision,c.scope_revision,c.registered_revision,
 c.sources_verified_revision,c.created_by,c.created_at,c.updated_at,c.closed_at,p.purpose,
 coalesce(u.display_name,u.name) AS creator,(SELECT count(*)::int FROM control.role_grants m
  WHERE m.scope_type='case' AND m.scope_id=c.id AND m.revoked_at IS NULL
   AND (m.valid_until IS NULL OR m.valid_until>now())) AS members`;
const from = ` FROM control.cases c
 JOIN control.case_scopes p ON p.case_id=c.id AND p.revision=c.scope_revision
 LEFT JOIN control.users u ON u.id=c.created_by`;
// What is left of somebody's permissions while a case is closed. Reopening it is a change of scope,
// and the record of custody can still be read.
const whileClosed = [
  "case.member.manage",
  "case.member.read",
  "case.read",
  "case.scope.update",
  "evidence.export.read",
  "evidence.read_metadata",
];
const ownRole = (s: Scope) => roleNames.case.find((r) => s.roles.includes(r));
function wire(s: Scope, c: Row, role: Role | undefined) {
  // In a list the caller's roles come from many cases. Only their role in this one counts here.
  const roles = [...s.roles.filter((r) => !caseRoles.includes(r)), ...(role ? [role] : [])];
  return {
    id: external("case", c.id),
    title: c.title,
    status: c.status,
    purpose: c.purpose as Infer<typeof purpose>,
    revision: c.revision,
    role: role ?? null,
    permissions: s
      .permissions(roles)
      .filter((a) =>
        c.status === "closed"
          ? whileClosed.includes(a)
          : /^(case|evidence)\./.test(a) && !/^case\.(create|handover\..*)$/.test(a),
      ),
    policy_version: matrix.policy_version,
    member_count: c.members,
    scope_confirmed:
      c.registered_revision === c.scope_revision &&
      (!s.personal || c.sources_verified_revision === c.scope_revision),
    created_by: { user_id: external("usr", c.created_by), name: c.creator },
    created_at: c.created_at.toISOString(),
    updated_at: c.updated_at.toISOString(),
    closed_at: c.closed_at?.toISOString() ?? null,
  };
}
async function whole(s: Scope, id = s.case.id) {
  const { rows } = await s.tx.query<Row>("SELECT " + columns + from + " WHERE c.id=$1", [id]);
  s.case = rows[0]!;
  return {
    ...wire(s, rows[0]!, ownRole(s)),
    description: rows[0]!.description,
    scope: wireScope(await newestScope(s)),
    awaiting_handover: false,
  };
}
// Reads the case again under a lock. What it was when the request was allowed may have changed.
async function lock(s: Scope) {
  const { rows } = await s.tx.query<Case>(
    "SELECT " + caseColumns + " FROM control.cases WHERE id=$1 FOR UPDATE",
    [s.case.id],
  );
  s.case = rows[0]!;
}
function writable(s: Scope) {
  if (s.case.status === "closed") throw refuse("resource.conflict", "case_closed");
}
const place = (s: Scope, principal: string) =>
  ({ scope_type: "case", scope_id: s.case.id, principal }) as const;
export class Cases {
  constructor(
    private readonly access: Access,
    private readonly entitlements: EntitlementProvider,
  ) {}
  list(call: Call<typeof listCases>) {
    const { q, status } = call.query;
    return this.access.run(call, (s) =>
      paginate(
        this.access.cfg,
        call,
        async (after, limit) =>
          (
            await s.tx.query<Row & { role: Role | null }>(
              "SELECT " +
                columns +
                ",g.role" +
                from +
                ` LEFT JOIN control.role_grants g ON g.scope_type='case' AND g.scope_id=c.id
  AND g.principal_id=$2 AND g.revoked_at IS NULL AND (g.valid_until IS NULL OR g.valid_until>now())
 WHERE c.organization_id=$1 AND ($3 OR g.id IS NOT NULL) AND ($4::uuid IS NULL OR c.id>$4)
  AND ($6::text IS NULL OR c.status=$6) AND ($7::text IS NULL OR c.title ILIKE $7)
  AND NOT ($8 AND control.sealed(c.id)) ORDER BY c.id LIMIT $5`,
              [
                s.organization.id,
                s.actor,
                s.roles.includes("security_admin"),
                after,
                limit,
                status,
                q && contains(q),
                s.organization.personal_until !== null,
              ],
            )
          ).rows,
        (r) => r.id,
        (r) => wire(s, r, r.role ?? undefined),
      ),
    );
  }
  get(call: Call<typeof getCase>) {
    return this.access.run(call, (s) => whole(s));
  }
  create(call: Call<typeof createCase>) {
    const { title, description = "" } = call.body,
      asked = terms(call.body.scope, "/scope");
    return this.access.run(call, async (s) => {
      const id = uuid(),
        scope = bounded(s, asked, "/scope"),
        awaiting_handover = historical(s, scope);
      await this.room(s);
      const { rowCount } = await s.tx.query(
        `INSERT INTO control.cases (id,tenant_id,organization_id,title,description,created_by)
 SELECT $1,$2,$3,$4,$5,$6 WHERE (SELECT count(*) FROM control.cases WHERE organization_id=$3)<$7`,
        [id, s.tenant, s.organization.id, title, description, s.actor, limits.cases],
      );
      if (!rowCount) throw new Problem("quota.exceeded");
      await appendScope(s, id, { revision: 1, status: "open", ...scope }, null);
      const case_id = external("case", id);
      await s.audit("case.created", "case", case_id, {
        scope_revision: 1,
        ...(awaiting_handover && { awaiting_handover }),
      });
      await s.emit("case.created", case_id, {
        organization_id: external("org", s.organization.id),
        case_id,
        created_by: external("usr", s.actor),
      });
      if (s.personal) await this.provision(s, id);
      const created = await whole(s, id);
      // It exists and is closed to everybody, the person who opened it included.
      return awaiting_handover
        ? { ...created, role: null, permissions: [], awaiting_handover }
        : created;
    });
  }
  // The owner of a personal workspace is the only person in it, so nobody could add them to a case.
  // The system does, with a role that exists only there and only for them. This happens for the case
  // they are opening and for no other, and no request can ask for it.
  private async provision(s: Scope, id: string) {
    const role = "case_personal",
      case_id = external("case", id),
      user_id = external("usr", s.actor),
      organization_id = external("org", s.organization.id);
    await assign(
      s.tx,
      {
        scope_type: "case",
        scope_id: id,
        principal: s.actor,
        tenant: s.tenant,
        organization: s.organization.id,
      },
      role,
      null,
    );
    s.roles = [...s.roles, role];
    await s.system("personal-workspace", "case.member_provisioned", "case", case_id, {
      user_id,
      to: role,
    });
    await s.emit("role.granted", organization_id, {
      organization_id,
      user_id,
      role,
      scope_type: "case",
      scope_id: case_id,
      granted_by: null,
    });
    await s.emit("case.member.added", case_id, {
      organization_id,
      case_id,
      user_id,
      role,
      added_by: null,
    });
  }
  // Only open cases count, so one that opens again is one more.
  private room(s: Scope) {
    const at = { tenant: s.tenant, organization: s.organization.id };
    return requireFeature(s.tx, this.entitlements, at, "cases");
  }
  update(call: Call<typeof updateCase>) {
    return this.access.run(call, async (s) => {
      await lock(s);
      writable(s);
      unchanged(s.case.revision, call.revision);
      const { title, description } = call.body;
      await s.tx.query(
        `UPDATE control.cases SET title=coalesce($2,title),description=coalesce($3,description),
 revision=revision+1,updated_at=now() WHERE id=$1`,
        [s.case.id, title, description],
      );
      await s.audit("case.updated", "case", call.params.case_id, {
        changed: Object.keys(call.body).sort(),
      });
      return whole(s);
    });
  }
  close(call: Call<typeof closeCase>) {
    return this.move(call, "closed");
  }
  reopen(call: Call<typeof reopenCase>) {
    return this.move(call, "open");
  }
  private move<O extends typeof closeCase | typeof reopenCase>(
    call: Call<O>,
    status: "open" | "closed",
  ) {
    const { reason } = call.body as { reason: string };
    return this.access.run(call, async (s) => {
      await lock(s);
      const changed = s.case.status !== status;
      if (changed && status === "open") await this.room(s);
      if (changed) await this.advance(s, status, await newestScope(s), reason);
      await s.audit(
        status === "closed" ? "case.closed" : "case.reopened",
        "case",
        external("case", s.case.id),
        { changed, scope_revision: s.case.scope_revision },
      );
      return whole(s);
    });
  }
  changeScope(call: Call<typeof changeCaseScope>) {
    const asked = terms(call.body);
    return this.access.run(call, async (s) => {
      await lock(s);
      writable(s);
      unchanged(s.case.scope_revision, call.revision);
      const next = bounded(s, asked);
      const { purpose, source_ids, ingested_from, ingested_until, evidence_ranges } =
        await newestScope(s);
      const now = { purpose, source_ids, ingested_from, ingested_until, evidence_ranges };
      const changed = (Object.keys(now) as (keyof Terms)[]).filter(
        (k) => comparable(now[k]) !== comparable(next[k]),
      );
      // What a handover opened is what was approved. Another look into that time is another case.
      if (changed.length && historical(s, next))
        throw refuse("resource.conflict", "historical_evidence");
      if (changed.length) await this.advance(s, s.case.status, next, call.body.reason);
      await s.audit("case.scope_changed", "case", call.params.case_id, {
        changed: changed.sort(),
        scope_revision: s.case.scope_revision,
      });
      return wireScope(await newestScope(s));
    });
  }
  // Every change of the state or the scope is the next revision of the scope. The evidence store
  // has to confirm it before the case can look at anything again.
  private async advance(s: Scope, status: "open" | "closed", scope: Terms, reason: string) {
    const revision = s.case.scope_revision + 1;
    const { purpose, source_ids, ingested_from, ingested_until, evidence_ranges } = scope;
    await appendScope(
      s,
      s.case.id,
      { revision, status, purpose, source_ids, ingested_from, ingested_until, evidence_ranges },
      reason,
    );
    await s.tx.query(
      `UPDATE control.cases SET status=$2,scope_revision=$3,revision=revision+1,updated_at=now(),
 closed_at=CASE WHEN $2='closed' THEN now() END WHERE id=$1`,
      [s.case.id, status, revision],
    );
    s.case = { ...s.case, status, scope_revision: revision, revision: s.case.revision + 1 };
  }
  scopes(call: Call<typeof listCaseScopeRevisions>) {
    return this.access.run(call, (s) =>
      paginate(
        this.access.cfg,
        call,
        (after, limit) => scopeRevisions(s, after, limit),
        (r) => String(r.revision),
        wireScope,
      ),
    );
  }
  members(call: Call<typeof listCaseMembers>) {
    return this.access.run(call, (s) =>
      paginate(
        this.access.cfg,
        call,
        (after, limit) => this.rows(s, after, limit),
        (r) => r.user_id,
        (r) => this.member(r),
      ),
    );
  }
  setMember(call: Call<typeof setCaseMember>) {
    const { case_id, user_id } = call.params,
      user = internal("usr", user_id),
      { role } = call.body;
    return this.access.run(
      call,
      async (s) => {
        const before = await held(s.tx, place(s, user!));
        if (!before && (await this.count(s)) >= limits.caseMembers)
          throw new Problem("quota.exceeded");
        if (before?.role !== role) {
          await assign(
            s.tx,
            { ...place(s, user!), tenant: s.tenant, organization: s.organization.id },
            role,
            s.actor,
          );
          await this.announce(s, user_id, before?.role, role);
          if (!before)
            await s.emit("case.member.added", case_id, {
              organization_id: external("org", s.organization.id),
              case_id,
              user_id,
              role,
              added_by: external("usr", s.actor),
            });
        }
        await s.audit("case.member_set", "case", case_id, {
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
  removeMember(call: Call<typeof removeCaseMember>) {
    const { case_id, user_id } = call.params,
      user = internal("usr", user_id);
    return this.access.run(
      call,
      async (s) => {
        const before = await revoke(s.tx, place(s, user!), s.actor);
        await this.announce(s, user_id, before?.role);
        await s.audit("case.member_removed", "case", case_id, {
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
  private async announce(s: Scope, user_id: string, before?: string, after?: string) {
    const organization_id = external("org", s.organization.id),
      me = external("usr", s.actor);
    const change = {
      organization_id,
      user_id,
      scope_type: "case",
      scope_id: external("case", s.case.id),
    };
    if (before)
      await s.emit("role.revoked", organization_id, { ...change, role: before, revoked_by: me });
    if (after)
      await s.emit("role.granted", organization_id, { ...change, role: after, granted_by: me });
  }
  private async count(s: Scope) {
    const { rows } = await s.tx.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM control.role_grants WHERE scope_type='case' AND scope_id=$1
 AND revoked_at IS NULL AND (valid_until IS NULL OR valid_until>now())`,
      [s.case.id],
    );
    return rows[0]!.n;
  }
  private async rows(s: Scope, after: string | undefined, limit: number, user?: string) {
    interface Member {
      user_id: string;
      name: string | null;
      email: string | null;
      role: Role;
      revision: number;
      since: Date;
    }
    const { rows } = await s.tx.query<Member>(
      `SELECT u.id AS user_id,coalesce(u.display_name,u.name) AS name,u.email,g.role,g.revision,g.since
 FROM control.role_grants g JOIN control.users u ON u.id=g.principal_id
 WHERE g.scope_type='case' AND g.scope_id=$1 AND g.revoked_at IS NULL
  AND (g.valid_until IS NULL OR g.valid_until>now())
  AND ($2::uuid IS NULL OR u.id>$2) AND ($4::uuid IS NULL OR u.id=$4) ORDER BY u.id LIMIT $3`,
      [s.case.id, after, limit, user],
    );
    return rows;
  }
  private member(r: Awaited<ReturnType<Cases["rows"]>>[number]) {
    return {
      user_id: external("usr", r.user_id),
      name: r.name,
      email: r.email,
      role: r.role,
      granted_at: r.since.toISOString(),
      revision: r.revision,
    };
  }
}
const comparable = (v: Terms[keyof Terms]) =>
  canonical(v instanceof Date ? v.toISOString() : (v ?? null));
