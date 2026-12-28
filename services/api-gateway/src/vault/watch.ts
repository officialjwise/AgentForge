// Writes down what the evidence store says about itself, each time the customer API has asked it, so that
// the staff can see it. The administration has no way to the store and no key for it. Only the program
// itself starts this: an application that a test builds has none.
import type { Pool } from "pg";
import type { Logger } from "pino";
import { trace } from "../common/errors/problem";
import type { EvidenceVault } from "./client";
export class Watch {
  private noting: Promise<void> | undefined;
  constructor(
    private readonly db: Pick<Pool, "query">,
    private readonly vault: EvidenceVault | undefined,
    private readonly log: Logger,
  ) {}
  async start() {
    const { vault } = this;
    if (vault) return vault.start(() => (this.noting = this.note(vault)));
    // What another store said before does not count any more.
    return (this.noting = this.written(
      this.db.query("DELETE FROM control.evidence_store_state WHERE one"),
    ));
  }
  // A look that is still under way ends first, so nothing is written once the database is closed.
  async stop() {
    await this.vault?.stop();
    await this.noting;
  }
  private note(vault: EvidenceVault) {
    const { usable, listens, unverified, verified_at } = vault.report();
    return this.written(
      this.db.query(
        `INSERT INTO control.evidence_store_state (vault_id,usable,listens,unverified,verified_at)
 VALUES ($1,$2,$3,$4,$5) ON CONFLICT (one) DO UPDATE SET vault_id=$1,looked_at=now(),usable=$2,
 listens=$3,unverified=$4,verified_at=$5`,
        [vault.id, usable, listens, unverified, verified_at],
      ),
    );
  }
  // Reading evidence works without it, so a failure is only written to the log.
  private async written(statement: Promise<unknown>) {
    try {
      await statement;
    } catch (e) {
      this.log.warn({ event: "evidence.state_not_noted", ...trace(e) });
    }
  }
}
