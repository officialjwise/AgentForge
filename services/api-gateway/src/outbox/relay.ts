import type { Pool } from "pg";
import type { Logger } from "pino";
import type { Config } from "../config/config";
import type { Broker } from "../messaging/nats";
import { transaction } from "../db/transaction";
import { internal } from "../common/ids";
import { validate, type DomainEvent } from "./writer";
interface Row {
  id: string;
  tenant_id: string | null;
  event: DomainEvent;
  attempts: number;
  occurred_at: Date;
}
export function retrySeconds(attempt: number, cap: number) {
  return Math.min(2 ** attempt, cap) * (0.75 + Math.random() * 0.25);
}
export class Relay {
  readonly metrics = { published: 0, retried: 0, dead_lettered: 0, lag_ms: 0 };
  constructor(
    private db: Pool,
    private cfg: Config,
    private broker: Pick<Broker, "publish">,
    private log: Logger,
  ) {}
  async step() {
    const outcome = await transaction(this.db, async (tx) => {
      const row = (
        await tx.query<Row>(`SELECT id,tenant_id,event,attempts,occurred_at FROM control.outbox_events
 WHERE published_at IS NULL AND dead_lettered_at IS NULL AND available_at<=now()
 ORDER BY available_at,id LIMIT 1 FOR UPDATE SKIP LOCKED`)
      ).rows[0];
      if (!row) return;
      const event = { ...row.event, published_at: new Date().toISOString() };
      let code = "EVENT_INVALID";
      try {
        validate(event);
        if (
          internal("evt", event.event_id) !== row.id ||
          (event.tenant_id && internal("tnt", event.tenant_id)) !== row.tenant_id
        )
          throw Error("Scope mismatch");
        code = "PUBLISH_FAILED";
        await this.broker.publish(event);
      } catch {
        const attempts = row.attempts + 1,
          dead = attempts >= this.cfg.attempts;
        await tx.query(
          `UPDATE control.outbox_events SET attempts=$2,last_error_code=$3,
 available_at=clock_timestamp()+$4*interval '1 second',
 dead_lettered_at=CASE WHEN $5 THEN clock_timestamp() END WHERE id=$1`,
          [row.id, attempts, code, retrySeconds(attempts, this.cfg.retryCap), dead],
        );
        return { kind: dead ? ("dead_lettered" as const) : ("retried" as const), code };
      }
      await tx.query(
        "UPDATE control.outbox_events SET published_at=clock_timestamp(),last_error_code=NULL WHERE id=$1",
        [row.id],
      );
      return { kind: "published" as const, lag: Date.now() - row.occurred_at.getTime() };
    });
    if (!outcome) return false;
    this.metrics[outcome.kind]++;
    if (outcome.kind === "published") this.metrics.lag_ms = outcome.lag;
    else
      this.log[outcome.kind === "dead_lettered" ? "error" : "warn"]({
        event: "relay." + outcome.kind,
        last_error_code: outcome.code,
      });
    return true;
  }
}
