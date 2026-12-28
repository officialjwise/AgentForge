// A database for one test, on the same server as the one that the other tests share.
import { randomUUID } from "node:crypto";
import type { Config } from "../../src/config/config";
import { pool } from "../../src/db/transaction";
import { cfg, owner, superuser, worker } from "./setup";
export const at = (config: Config, database: string, extra = {}) =>
  pool({ ...config, db: { ...config.db, ...extra, database } });
export async function database() {
  const name = "upgrade_" + randomUUID().replaceAll("-", "");
  // Copying a database can take longer than one statement of the gateway may.
  const server = at(owner, owner.db.database, { ...superuser, statement_timeout: 30000 });
  await server.query("CREATE DATABASE " + name);
  await server.query("GRANT CREATE ON DATABASE " + name + " TO af_owner");
  return {
    name,
    async drop() {
      await server.query("DROP DATABASE " + name);
      await server.end();
    },
  };
}
// From here on everything in this process uses that database.
export function move(name: string) {
  for (const { db } of [cfg, worker, owner]) Object.assign(db, { database: name });
}
