// The rules that count now, read from the database for every question. Only their text is not read again: a
// version never changes, so its hash says whether it is known already.
import { loadBundle, type LoadedBundle } from "@agentforge/policy-engine";
import type { PoolClient } from "pg";
import { Problem } from "../common/errors/problem";
import type { Bill } from "./turns";
const most = 50;
export interface Active {
  readonly platform: LoadedBundle;
  readonly tenant?: LoadedBundle;
}
export class Rules {
  private readonly loaded = new Map<string, LoadedBundle>();
  async active(tx: PoolClient, bill: Bill): Promise<Active> {
    const known = new Map(this.loaded);
    const { rows } = await tx.query<{ platform: boolean; hash: string; bundle: string | null }>(
      `SELECT v.tenant_id IS NULL AS platform,v.hash,
 CASE WHEN v.hash=ANY($1) THEN NULL ELSE v.bundle END AS bundle
 FROM policy.active_rules a JOIN policy.rule_versions v
  ON v.id=a.rule_id AND v.tenant_id IS NOT DISTINCT FROM a.tenant_id`,
      [[...known.keys()]],
    );
    const read = (platform: boolean) => {
      const row = rows.find((r) => r.platform === platform);
      if (!row) return;
      const found =
        known.get(row.hash) ?? bill.time(() => loadBundle(JSON.parse(row.bundle!) as unknown));
      if (found.hash !== row.hash || (found.bundle.scope === "platform") !== platform)
        throw Error("These rules are not what they were");
      this.keep(found);
      return found;
    };
    const platform = read(true),
      tenant = read(false);
    if (!platform) throw new Problem("service.unavailable");
    return { platform, ...(tenant ? { tenant } : {}) };
  }
  private keep(rules: LoadedBundle) {
    this.loaded.delete(rules.hash);
    this.loaded.set(rules.hash, rules);
    if (this.loaded.size > most) this.loaded.delete(this.loaded.keys().next().value!);
  }
}
