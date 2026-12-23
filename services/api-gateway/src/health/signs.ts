// Signs of life. While a process runs it writes that down twice a minute, so the overview of the
// platform shows what is there. Only the programs themselves start it: an application that a test
// builds has none.
import type { Pool } from "pg";
import type { Logger } from "pino";
import { trace } from "../common/errors/problem";
import { uuid } from "../common/ids";
export type Kind = "customer_api" | "administration" | "relay";
// A process that has not been heard of for this many seconds is gone. That is three signs.
export const silence = 90;
const pause = 30000;
export class Signs {
  private readonly id = uuid();
  private timer: NodeJS.Timeout | undefined;
  constructor(
    private readonly db: Pick<Pool, "query">,
    private readonly kind: Kind,
    private readonly log: Logger,
  ) {}
  async start() {
    this.timer = setInterval(() => void this.beat(), pause).unref();
    await this.beat();
  }
  // A process works without it, so a failure is only written to the log.
  private async beat() {
    try {
      await this.db.query(
        `INSERT INTO control.processes (id,kind) VALUES ($1,$2)
 ON CONFLICT (id) DO UPDATE SET seen_at=now()`,
        [this.id, this.kind],
      );
    } catch (e) {
      this.log.warn({ event: "signs.failed", ...trace(e) });
    }
  }
  // A process that ends in order is not missed for the time that a lost one is.
  async stop() {
    if (!this.timer) return;
    clearInterval(this.timer);
    this.timer = undefined;
    await this.db
      .query("UPDATE control.processes SET stopped_at=now() WHERE id=$1", [this.id])
      .catch((e: unknown) => {
        this.log.warn({ event: "signs.failed", ...trace(e) });
      });
  }
}
