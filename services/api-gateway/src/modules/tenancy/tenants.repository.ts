import type { PoolClient } from "pg";
import { external } from "../../common/ids";
import type { Create } from "./schema";
type Row = Create & {
  id: string;
  status: "active" | "suspended" | "pending_deletion";
  created_at: Date;
};
export function wire(row: Row) {
  return { ...row, id: external("tnt", row.id), created_at: row.created_at.toISOString() };
}
export async function insert(tx: PoolClient, id: string, input: Create) {
  const result = await tx.query<Row>(
    "INSERT INTO control.tenants(id,slug,display_name) VALUES ($1,$2,$3) RETURNING id,slug,display_name,status,created_at",
    [id, input.slug, input.display_name],
  );
  return wire(result.rows[0]!);
}
export async function find(tx: PoolClient, id: string) {
  const row = (
    await tx.query<Row>(
      "SELECT id,slug,display_name,status,created_at FROM control.tenants WHERE id=$1",
      [id],
    )
  ).rows[0];
  return row && wire(row);
}
