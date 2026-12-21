import { Pool } from "pg";
import { withTenantTransaction } from "../../db/transaction";
import { audit } from "../../db/audit";
import { type Config } from "../../config/config";
import { type Principal } from "../../common/auth";
import { type Context } from "../../common/correlation/context";
import { Problem, invalidField } from "../../common/errors/problem";
import { uuid, internal } from "../../common/ids";
import { once, fingerprint } from "../../common/idempotency/store";
import { cursor } from "../../common/cursor";
import { enqueue } from "../../outbox/writer";
import type { Create } from "./schema";
import { find, insert } from "./tenants.repository";
export class Tenants {
  constructor(
    private db: Pool,
    private config: Config,
  ) {}
  create(user: Principal, ctx: Context, key: string, input: Create) {
    if (!user.provision) throw new Problem("auth.forbidden");
    const id = uuid();
    return withTenantTransaction(this.db, this.config, id, (tx) =>
      once(
        tx,
        JSON.stringify(["platform", user.id, "POST /api/v1/tenants"]),
        key,
        fingerprint(input),
        this.config.retention,
        async () => {
          const tenant = await insert(tx, id, input);
          await audit(tx, id, user.id, ctx.request_id, "tenant.created");
          await enqueue(tx, id, ctx);
          return tenant;
        },
      ),
    );
  }
  async get(user: Principal, value: string) {
    const id = internal("tnt", value);
    if (!id) throw invalidField("/tenant_id");
    const tenant =
      user.tenants.includes(id) &&
      (await withTenantTransaction(this.db, this.config, id, (tx) => find(tx, id)));
    if (!tenant) throw new Problem("resource.not_found");
    return tenant;
  }
  async list(user: Principal, limit: number, token?: string) {
    const ids = [...new Set(user.tenants)].sort();
    const c = cursor(this.config, JSON.stringify([user.id, ids]), limit);
    const after = token === undefined ? "" : c.decode(token);
    const selected = ids.filter((id) => id > after).slice(0, limit + 1);
    const more = selected.length > limit;
    const data = [];
    for (const id of selected.slice(0, limit)) {
      const row = await withTenantTransaction(this.db, this.config, id, (tx) => find(tx, id));
      if (row) data.push(row);
    }
    return {
      data,
      page: { has_more: more, next_cursor: more ? c.encode(selected[limit - 1]!) : null },
    };
  }
}
