// What the administration publishes for the customer API: settings that count for every customer, and
// announcements. The customer API reads both and can change neither.
import type { PoolClient } from "pg";
import type { PublishedKey } from "../../settings/platform";
export async function publish(
  tx: PoolClient,
  key: PublishedKey,
  revision: number,
  value: number | boolean,
  at: Date,
) {
  await tx.query(
    `INSERT INTO control.platform_settings (key,revision,value,updated_at) VALUES ($1,$2,$3::jsonb,$4)
 ON CONFLICT (key) DO UPDATE SET revision=EXCLUDED.revision,value=EXCLUDED.value,
  updated_at=EXCLUDED.updated_at`,
    [key, revision, JSON.stringify(value), at],
  );
}
export interface Notice {
  readonly id: string;
  readonly kind: "announcement" | "maintenance" | "incident";
  readonly title: string;
  readonly message: string;
  readonly starts_at: Date;
  readonly ends_at: Date | null;
  readonly withdrawn_at: Date | null;
  readonly created_at: Date;
}
const columns = "id,kind,title,message,starts_at,ends_at,withdrawn_at,created_at";
export async function notices(tx: PoolClient, before: string, limit: number) {
  const { rows } = await tx.query<Notice>(
    `SELECT ${columns} FROM control.notices WHERE id<$1 ORDER BY id DESC LIMIT $2`,
    [before, limit],
  );
  return rows;
}
export async function notice(tx: PoolClient, id: string) {
  const { rows } = await tx.query<Notice>(`SELECT ${columns} FROM control.notices WHERE id=$1`, [
    id,
  ]);
  return rows[0];
}
export async function announce(tx: PoolClient, n: Omit<Notice, "withdrawn_at">) {
  await tx.query(
    `INSERT INTO control.notices (id,kind,title,message,starts_at,ends_at,created_at)
 VALUES ($1,$2,$3,$4,$5,$6,$7)`,
    [n.id, n.kind, n.title, n.message, n.starts_at, n.ends_at, n.created_at],
  );
}
export async function withdraw(tx: PoolClient, id: string, at: Date) {
  await tx.query(
    "UPDATE control.notices SET withdrawn_at=$2 WHERE id=$1 AND withdrawn_at IS NULL",
    [id, at],
  );
}
