import type { Call } from "../../api/http";
import { paginate } from "../../api/paging";
import type { Access, Own } from "../../authz/access";
import { invalidField, Problem, refuse } from "../../common/errors/problem";
import { external, internal } from "../../common/ids";
import type { Sessions } from "../../identity/sessions";
import type { Mailer } from "../../mail/queue";
import { definition } from "../../settings/registry";
import type { endMySession, endOtherSessions, getMe, listMySessions, updateMe } from "./operations";
interface Row {
  id: string;
  name: string | null;
  email: string | null;
  email_verified: boolean;
  display_name: string | null;
  title: string | null;
  time_zone: string | null;
  last_organization_id: string | null;
  revision: number;
  created_at: Date;
  updated_at: Date;
}
// An organization the person has left is not offered as the last one.
const columns = `id,name,email,email_verified,display_name,title,time_zone,revision,created_at,updated_at,
 (SELECT g.organization_id FROM control.role_grants g WHERE g.principal_id=users.id
  AND g.scope_type='organization' AND g.organization_id=users.last_organization_id
  AND g.revoked_at IS NULL LIMIT 1) AS last_organization_id`;
const view = (r: Row) => ({
  ...r,
  id: external("usr", r.id),
  last_organization_id: r.last_organization_id && external("org", r.last_organization_id),
  created_at: r.created_at.toISOString(),
  updated_at: r.updated_at.toISOString(),
});
function timeZone(name: string) {
  try {
    if (!/^[A-Za-z_]+(\/[A-Za-z0-9_+-]+)*$/.test(name)) throw Error();
    return new Intl.DateTimeFormat("en", { timeZone: name }) && name;
  } catch {
    throw invalidField("/time_zone");
  }
}
export class Me {
  constructor(
    private readonly access: Access,
    private readonly sessions: Sessions,
    private readonly mail: Mailer,
  ) {}
  get(call: Call<typeof getMe>) {
    return this.access.own(call, async (s) => {
      const { rows } = await s.tx.query<Row>(
        "SELECT " + columns + " FROM control.users WHERE id=$1",
        [s.actor],
      );
      return view(rows[0]!);
    });
  }
  update(call: Call<typeof updateMe>) {
    const { body } = call;
    if (body.time_zone) timeZone(body.time_zone);
    return this.access.own(call, async (s) => {
      const organization = await this.mine(s, body.last_organization_id);
      const { rows } = await s.tx.query<Row>(
        `UPDATE control.users SET display_name=CASE WHEN $3 THEN $4 ELSE display_name END,
 title=CASE WHEN $5 THEN $6 ELSE title END,time_zone=CASE WHEN $7 THEN $8 ELSE time_zone END,
 last_organization_id=CASE WHEN $9 THEN $10::uuid ELSE last_organization_id END,
 revision=revision+1,updated_at=greatest(now(),updated_at) WHERE id=$1 AND revision=$2 RETURNING ` +
          columns,
        [
          s.actor,
          call.revision,
          ...[body.display_name, body.title, body.time_zone, organization].flatMap((v) => [
            v !== undefined,
            v ?? null,
          ]),
        ],
      );
      if (!rows[0]) throw new Problem("precondition.failed");
      await s.audit("account.updated", "user", external("usr", s.actor), {
        changed: Object.keys(body).sort(),
      });
      return view(rows[0]);
    });
  }
  private async mine(s: Own, wire: string | null | undefined) {
    if (!wire) return wire;
    const id = internal("org", wire) ?? null;
    const { rowCount } = await s.tx.query(
      `SELECT 1 FROM control.role_grants WHERE principal_id=$1 AND organization_id=$2
 AND scope_type='organization' AND revoked_at IS NULL`,
      [s.actor, id],
    );
    if (!rowCount) throw invalidField("/last_organization_id");
    return id;
  }
  // Only sessions that can still be alive: the provider ends the others by the same limits.
  list(call: Call<typeof listMySessions>) {
    return this.access.own(call, (s) =>
      paginate(
        this.access.cfg,
        call,
        async (after, limit) =>
          (
            await s.tx.query<{
              id: string;
              client_id: string;
              clients: string[];
              device: string | null;
              mfa_at: Date | null;
              first_seen_at: Date;
              last_seen_at: Date;
            }>(
              `SELECT id,client_id,clients,device,mfa_at,first_seen_at,last_seen_at FROM control.auth_sessions
 WHERE user_id=$1 AND revoked_at IS NULL AND ($2::uuid IS NULL OR id>$2)
  AND last_seen_at>now()-$4*interval '1 minute' AND first_seen_at>now()-$5*interval '1 hour'
 ORDER BY id LIMIT $3`,
              [
                s.actor,
                after,
                limit,
                definition("auth.session.idle_timeout").max,
                definition("auth.session.absolute_lifetime").max,
              ],
            )
          ).rows,
        (r) => r.id,
        (r) => ({
          id: external("ses", r.id),
          clients: r.clients.length ? r.clients : [r.client_id],
          device: r.device,
          second_factor: r.mfa_at !== null,
          signed_in_at: r.first_seen_at.toISOString(),
          last_active_at: r.last_seen_at.toISOString(),
          current: r.id === call.principal.session,
        }),
      ),
    );
  }
  end(call: Call<typeof endMySession>) {
    return this.access.own(call, async (s) => {
      const id = internal("ses", call.params.session_id);
      if (id && id === call.principal.session) throw refuse("resource.conflict", "current_session");
      if (!id || !(await this.stop(s, call, { only: [id] })))
        throw new Problem("resource.not_found");
    });
  }
  endOthers(call: Call<typeof endOtherSessions>) {
    return this.access.own(call, async (s) => {
      await this.stop(s, call, { except: call.principal.session });
    });
  }
  // One message for one decision, however many sessions it ended.
  private async stop(s: Own, { ctx }: Pick<Call, "ctx">, which: Parameters<Sessions["close"]>[2]) {
    const { ended, refresh } = await this.sessions.close(s.tx, s.actor, which, "user_revoked", ctx);
    if (ended.length)
      await this.mail.notify(s.tx, s.actor, {
        template: "account.session_ended",
        event: ctx.request_id,
        values: { sessions: ended.length, time: new Date().toISOString() },
      });
    s.after.push(async () => void (await this.sessions.farewell(refresh)));
    return ended.length;
  }
}
