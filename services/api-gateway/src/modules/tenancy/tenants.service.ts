import type { PoolClient } from "pg";
import type { Call } from "../../api/http";
import { paginate } from "../../api/paging";
import type { Access, Own } from "../../authz/access";
import { Problem } from "../../common/errors/problem";
import { external, internal, uuid } from "../../common/ids";
import { enqueue } from "../../outbox/writer";
import type { createTenant, getTenant, listTenants } from "./operations";
interface Row {
  id: string;
  slug: string;
  display_name: string;
  status: "active" | "suspended" | "pending_deletion";
  created_at: Date;
}
const wire = (r: Row) => ({
  ...r,
  id: external("tnt", r.id),
  created_at: r.created_at.toISOString(),
});
export async function insertTenant(
  tx: PoolClient,
  id: string,
  { slug, display_name }: { slug: string; display_name: string },
) {
  const { rows } = await tx.query<Row>(
    "INSERT INTO control.tenants(id,slug,display_name) VALUES ($1,$2,$3) RETURNING id,slug,display_name,status,created_at",
    [id, slug, display_name],
  );
  return wire(rows[0]!);
}
// The tenants a caller belongs to. A tenant ID in a request never adds to this list.
async function own(s: Own) {
  const { rows } = await s.tx.query<{ tenant_id: string }>(
    s.call.principal.type === "user"
      ? `SELECT DISTINCT tenant_id FROM control.role_grants WHERE principal_id=$1
 AND scope_type='organization' AND revoked_at IS NULL AND (valid_until IS NULL OR valid_until>now())`
      : "SELECT tenant_id FROM control.service_identities WHERE id=$1 AND status='active'",
    [s.actor],
  );
  const ids = rows.map((r) => r.tenant_id);
  if (s.call.principal.type === "service" && ids[0]) await s.enter(ids[0]);
  return ids;
}
export class Tenants {
  constructor(private readonly access: Access) {}
  create(call: Call<typeof createTenant>) {
    if (!call.principal.provision) throw new Problem("auth.forbidden");
    return this.access.own(call, async (s) => {
      const id = uuid();
      await s.enter(id);
      const tenant = await insertTenant(s.tx, id, call.body);
      await s.tenantAudit(id, "tenant.created", "tenant", tenant.id);
      await enqueue(s.tx, id, call.ctx);
      return tenant;
    });
  }
  get(call: Call<typeof getTenant>) {
    const id = internal("tnt", call.params.tenant_id);
    return this.access.own(call, async (s) => {
      const { rows } = await s.tx.query<Row>(
        "SELECT id,slug,display_name,status,created_at FROM control.tenants WHERE id=$1 AND id=ANY($2)",
        [id, await own(s)],
      );
      if (!rows[0]) throw new Problem("resource.not_found");
      return wire(rows[0]);
    });
  }
  list(call: Call<typeof listTenants>) {
    return this.access.own(call, async (s) => {
      const ids = await own(s);
      const page = async (after: string | undefined, limit: number) =>
        (
          await s.tx.query<Row>(
            `SELECT id,slug,display_name,status,created_at FROM control.tenants
 WHERE id=ANY($1) AND ($2::uuid IS NULL OR id>$2) ORDER BY id LIMIT $3`,
            [ids, after, limit],
          )
        ).rows;
      return paginate(this.access.cfg, call, page, (r) => r.id, wire);
    });
  }
}
