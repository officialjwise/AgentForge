import { Pool, type PoolClient } from "pg";
import { setTimeout as delay } from "node:timers/promises";
import { Problem } from "../common/errors/problem";
import { ahead } from "../common/time";
import type { Config } from "../config/config";
export function pool(config: Pick<Config, "db">) {
  const db = new Pool(config.db);
  const report = (event: string) => () => process.stderr.write(JSON.stringify({ event }) + "\n");
  db.on("error", report("db.idle_connection_lost"));
  // The pool itself listens to idle connections only. Whoever uses one learns of its end from the
  // statement, and everybody else goes on.
  const lost = report("db.connection_lost");
  db.on("acquire", (client) => client.on("error", lost));
  db.on("release", (_, client) => client.off("error", lost));
  return db;
}
export async function transaction<T>(db: Pool, fn: (tx: PoolClient) => Promise<T>) {
  const tx = await db.connect();
  let broken = false;
  try {
    await tx.query("BEGIN");
    const result = await fn(tx);
    // After a statement that failed and was caught, COMMIT undoes everything and reports no error.
    const { command } = await tx.query("COMMIT");
    if (command === "ROLLBACK") throw Error("Nothing was committed");
    return result;
  } catch (e) {
    try {
      await tx.query("ROLLBACK");
    } catch {
      broken = true;
    }
    throw e;
  } finally {
    tx.release(broken);
  }
}
// What a transaction may see. Row policies compare these with every row, so a query that forgets
// a condition returns nothing instead of another tenant's data.
export interface Visibility {
  readonly tenant?: string;
  readonly actor?: string;
  // Issuer and subject, or a service client's name, while a caller is being identified.
  readonly login?: string;
  // Hex digest of a session cookie, a provider session or an invitation token.
  readonly handle?: string;
}
const settings = {
  tenant: "app.tenant_id",
  actor: "app.actor_id",
  login: "app.login",
  handle: "app.handle",
} as const;
export async function see(tx: PoolClient, visibility: Visibility) {
  const entries = Object.entries(visibility) as [keyof Visibility, string][];
  await tx.query("SELECT set_config(k,v,true) FROM unnest($1::text[],$2::text[]) AS s(k,v)", [
    entries.map(([k]) => settings[k]),
    entries.map(([, v]) => v),
  ]);
}
// When this transaction began, by the database's clock. The times that decide something were written
// by that clock, so it also says whether one has come: two machines never agree exactly.
export async function moment(tx: PoolClient, now: () => number) {
  const { rows } = await tx.query<{ now: Date }>("SELECT now()+$1*interval '1 second' AS now", [
    ahead(now),
  ]);
  return rows[0]!.now;
}
export type Retry = Pick<Config, "retries" | "retryBase">;
export function withTenantTransaction<T>(
  db: Pool,
  config: Retry,
  id: string,
  fn: (tx: PoolClient) => Promise<T>,
) {
  return scoped(db, config, { tenant: id }, fn);
}
export async function scoped<T>(
  db: Pool,
  config: Retry,
  visibility: Visibility,
  fn: (tx: PoolClient) => Promise<T>,
): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await transaction(db, async (tx) => {
        await see(tx, visibility);
        return fn(tx);
      });
    } catch (e) {
      if (e instanceof Problem) throw e;
      const code = (e as { code?: string }).code ?? "";
      if (code === "23505") throw new Problem("resource.conflict");
      if (["40001", "40P01"].includes(code) && attempt < config.retries) {
        await delay(Math.random() * config.retryBase * 2 ** attempt);
        continue;
      }
      if (
        /^(08|53|57|ECONN|EPIPE|ETIMEDOUT|40001|40P01)/.test(code) ||
        (!code && e instanceof Error && /timeout|connection/i.test(e.message))
      )
        throw new Problem("dependency.unavailable");
      throw e;
    }
  }
}
