import type { Pool, PoolClient } from "pg";
import type { Logger } from "pino";
import type { Config } from "../config/config";
import { withTenantTransaction } from "../db/transaction";
import { internal } from "../common/ids";
import { subject } from "../messaging/nats";
import { validate, type Published } from "./writer";
export async function consume(
  db: Pool,
  cfg: Config,
  log: Logger,
  consumer: string,
  scope: string,
  topic: string,
  event: Published,
  effect: (tx: PoolClient) => Promise<void>,
) {
  validate(event, true);
  if (
    (event.tenant_id && internal("tnt", event.tenant_id)) !== scope ||
    topic !== subject(cfg.stage, event.tenant_id, event.event_type)
  ) {
    log.warn({ event: "security.tenant_mismatch" });
    return "rejected";
  }
  return withTenantTransaction(db, cfg, scope, async (tx) => {
    const r = await tx.query(
      "INSERT INTO control.inbox_processed(tenant_id,consumer,event_id) VALUES($1,$2,$3) ON CONFLICT DO NOTHING",
      [scope, consumer, internal("evt", event.event_id)],
    );
    if (!r.rowCount) return "duplicate";
    await effect(tx);
    return "processed";
  });
}
