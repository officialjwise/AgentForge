import { Pool, type PoolClient } from "pg";
import { setTimeout as delay } from "node:timers/promises";
import { Problem } from "../common/errors/problem";
import type { Config } from "../config/config";
export function pool(config: Config) {
  const db = new Pool(config.db);
  db.on("error", () => process.stderr.write('{"event":"db.idle_connection_lost"}\n'));
  return db;
}
export async function transaction<T>(db: Pool, fn: (tx: PoolClient) => Promise<T>) {
  const tx = await db.connect();
  let broken = false;
  try {
    await tx.query("BEGIN");
    const result = await fn(tx);
    await tx.query("COMMIT");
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
export async function withTenantTransaction<T>(
  db: Pool,
  config: Config,
  id: string,
  fn: (tx: PoolClient) => Promise<T>,
) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await transaction(db, async (tx) => {
        await tx.query("SELECT set_config('app.tenant_id',$1,true)", [id]);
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
