import { readFileSync, readdirSync } from "node:fs";
import { createHash } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import { pool, transaction } from "./transaction";
import { configuration, reason, verify } from "../config/config";
const files = readdirSync("migrations")
  .filter((f) => f.endsWith(".sql"))
  .sort()
  .map((name, i) => {
    if (
      !/^\d{4}_[a-z0-9_]+\.sql$/.test(name) ||
      !name.startsWith(String(i + 1).padStart(4, "0") + "_")
    )
      throw Error("Migration numbering");
    const sql = readFileSync("migrations/" + name, "utf8");
    return { name, sql, digest: createHash("sha256").update(sql).digest("hex") };
  });
async function history(db: Pool | PoolClient) {
  const { rows } = await db.query<{ name: string; digest: string }>(
    "SELECT name,digest FROM control.migrations ORDER BY name",
  );
  if (rows.some((r, i) => files[i]?.name !== r.name || files[i]?.digest !== r.digest))
    throw Error("Incompatible migration history");
  return rows.length;
}
export async function current(db: Pool | PoolClient) {
  return files.length > 0 && (await history(db)) === files.length;
}
// All files, or the first so many of them, as an older release had them.
export async function migrate(db: Pool, count = files.length) {
  await transaction(db, async (tx) => {
    await tx.query("SELECT pg_advisory_xact_lock(hashtext('agentforge.control.migrate'))");
    await tx.query(
      "CREATE SCHEMA IF NOT EXISTS control; CREATE TABLE IF NOT EXISTS control.migrations(name text PRIMARY KEY,digest text NOT NULL,applied_at timestamptz NOT NULL DEFAULT now())",
    );
    for (const f of files.slice(await history(tx), count)) {
      await tx.query(f.sql).catch((e) => {
        throw Object.assign(e as Error, { migration: f.name });
      });
      await tx.query("INSERT INTO control.migrations(name,digest) VALUES($1,$2)", [
        f.name,
        f.digest,
      ]);
    }
  });
}
async function run() {
  verify(process.env, "migrate");
  const config = configuration(process.env, "owner");
  // A command can wait longer for a busy computer than a request does.
  const db = pool({ db: { ...config.db, connectionTimeoutMillis: 30000 } });
  try {
    const cmd = process.argv[2];
    if (cmd === "reset") {
      if (
        config.stage !== "test" ||
        config.db.host !== "127.0.0.1" ||
        process.env.CONFIRM_RESET !== "disposable-agentforge"
      )
        throw Error("Reset refused");
      await db.query(
        "DROP SCHEMA control CASCADE; DROP SCHEMA IF EXISTS platform CASCADE; DROP SCHEMA IF EXISTS policy CASCADE",
      );
    }
    if (cmd === "up" || cmd === "reset") await migrate(db);
    if (!(await current(db))) throw Error("Migrations pending");
    console.log("Migration history clean", files.length);
  } finally {
    await db.end();
  }
}
if (require.main === module)
  void run().catch((e) => {
    const silent =
      "PostgreSQL does not answer. Start it with `pnpm services:start`. If it runs and the computer is busy, wait a moment and run this command again.";
    const known: Readonly<Record<string, string>> = {
      ECONNREFUSED: silent,
      ECONNRESET: silent,
      // cannot_connect_now
      "57P03": silent,
      "28P01":
        "PostgreSQL refuses PG_OWNER_PASSWORD. Its volume was created with other passwords: use that checkout's .env, or give this one its own COMPOSE_PROJECT_NAME and ports.",
      // undefined_object
      "42704":
        "A database role is missing. Start the services with `pnpm services:start`, which creates it, and migrate again.",
      // lock_not_available
      "55P03":
        "Somebody uses a table that this step has to change, so nothing was changed. Wait a moment, or stop the backend, and run this command again.",
      // query_canceled
      "57014":
        "A step took longer than TIMEOUT_MS allows, so nothing was changed. Run this command again with a larger value.",
    };
    const { code, migration, message } = e as Error & { code?: string; migration?: string };
    const about = [migration, code].filter(Boolean).join(", ");
    console.error(
      (known[code ?? ""] ??
        (!code && /timeout|connection/i.test(message)
          ? silent
          : reason(
              e,
              "Migration failed or pending. Check local roles, reset guard and history.",
            ))) + (about ? ` (${about})` : ""),
    );
    process.exitCode = 1;
  });
