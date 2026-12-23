// The switches of the platform. A feature that is off is not offered any more. What was begun with it
// goes on, and nothing that decides about a person, a role or a case may ask here.
import type { Pool, PoolClient } from "pg";
import { Problem, refuse } from "../common/errors/problem";
import { published, type Switch } from "./platform";
type Feature = {
  [K in keyof typeof published]: K extends `feature.${string}` ? K : never;
}[keyof typeof published];
export async function on(tx: PoolClient, feature: Feature) {
  const { rows } = await tx.query<{ value: unknown }>(
    "SELECT value FROM control.platform_settings WHERE key=$1",
    [feature],
  );
  const value = rows[0]?.value;
  return typeof value === "boolean" ? value : (published[feature] as Switch).default_value;
}
export async function offered(tx: PoolClient, feature: Feature) {
  if (!(await on(tx, feature))) throw refuse("policy.denied", "feature_off");
}
// Whether customers cannot change anything at the moment. Every request that wants to asks, so a pause
// counts from the moment on which somebody orders it, and what is already under way goes on.
export async function paused(db: Pool | PoolClient) {
  const key: keyof typeof published = "maintenance.customer_changes";
  const { rows } = await db
    .query<{ value: unknown }>("SELECT value FROM control.platform_settings WHERE key=$1", [key])
    .catch(() => {
      throw new Problem("dependency.unavailable");
    });
  return rows[0]?.value === true;
}
