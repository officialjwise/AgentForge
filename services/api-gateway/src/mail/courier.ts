// Hands queued messages to the mail server. A message is claimed in a short transaction of its own,
// so nothing stays locked while the server answers. If this process stops after the server took a
// message and before that is written down, the message goes out again under the same Message-ID:
// one can arrive twice, and none is lost.
import type { Pool } from "pg";
import type { Logger } from "pino";
import {
  active,
  document,
  letter,
  MailError,
  type Address,
  type Message,
  type Setting,
  type Transport,
} from "@agentforge/email";
import type { Vault } from "../common/crypto";
import { retrySeconds } from "../outbox/relay";
import type { Sealed } from "./queue";
interface Row {
  readonly id: string;
  readonly template: string;
  readonly payload: Buffer;
  readonly attempts: number;
  readonly last_error_code: string | null;
  readonly late: boolean;
}
export interface Sender {
  readonly from: Address;
  readonly reply_to?: Address;
  readonly setting: Setting;
}
// Longer than one delivery can take, so nobody else picks the message up meanwhile.
const lease = 60;
const maxAttempts = 100;
const longest = { retry: 900, pause: 60 } as const;
// These concern one message. Every other failure would meet the next message too.
const single = /^(content|recipient|message)_/;
export class Courier {
  readonly metrics = { sent: 0, retried: 0, failed: 0, lag_ms: 0 };
  private until = 0;
  private faults = 0;
  constructor(
    private readonly db: Pool,
    private readonly vault: Vault,
    private readonly transport: Transport,
    private readonly sender: Sender,
    private readonly log: Logger,
    private readonly now: () => number = Date.now,
  ) {}
  // Delivers the message that has waited longest. False when there is nothing to do now.
  async step(): Promise<boolean> {
    if (this.now() < this.until) return false;
    const { rows } = await this.db.query<Row>(
      `UPDATE control.mail_messages SET attempts=attempts+1,available_at=now()+$1*interval '1 second'
 WHERE id=(SELECT id FROM control.mail_messages WHERE status='queued' AND available_at<=now()
  ORDER BY available_at,id LIMIT 1 FOR UPDATE SKIP LOCKED)
 RETURNING id,template,payload,attempts,last_error_code,expires_at<=now() AS late`,
      [lease],
    );
    const row = rows[0];
    if (!row) return false;
    // Too late: whatever held it up is the reason, if anything did.
    const fault = row.late
      ? new MailError(row.last_error_code ?? "expired", true)
      : await this.deliver(row);
    if (!fault || single.test(fault.code) || row.late) this.until = this.faults = 0;
    else this.until = this.now() + Math.min(2 ** this.faults++, longest.pause) * 1000;
    await this.record(row, fault);
    return true;
  }
  private async deliver(row: Row): Promise<MailError | undefined> {
    const content = this.vault.open<Sealed>("mail", row.id, row.payload);
    if (!content) return new MailError("content_unreadable");
    let message: Message;
    try {
      if (!active.has(row.template)) throw Error("Nothing sends " + row.template);
      message = letter(document(row.template, content.values, content.to, this.sender.setting));
    } catch {
      // The error may repeat a value, and a value may be a link that lets its holder in.
      return new MailError("content_invalid");
    }
    const { from, reply_to } = this.sender;
    const { email: address, name } = content.to;
    try {
      await this.transport.send({
        ...message,
        id: row.id,
        from,
        to: name ? { address, name } : { address },
        ...(reply_to ? { reply_to } : {}),
      });
      return undefined;
    } catch (e) {
      return e instanceof MailError ? e : new MailError("unexpected_error");
    }
  }
  private async record({ id, template, attempts }: Row, fault: MailError | undefined) {
    const again = fault && !fault.permanent && attempts < maxAttempts;
    // A message that was withdrawn meanwhile stays withdrawn.
    if (again)
      await this.db.query(
        `UPDATE control.mail_messages SET last_error_code=$2,
 available_at=now()+$3*interval '1 second' WHERE id=$1 AND status='queued'`,
        [id, fault.code, retrySeconds(attempts, longest.retry)],
      );
    else {
      const { rows } = await this.db.query<{ lag: number }>(
        `UPDATE control.mail_messages SET status=$2,last_error_code=$3,payload=NULL,finished_at=now()
 WHERE id=$1 AND status='queued'
 RETURNING (extract(epoch FROM now()-created_at)*1000)::int AS lag`,
        [id, fault ? "failed" : "sent", fault?.code ?? null],
      );
      if (!fault && rows[0]) this.metrics.lag_ms = rows[0].lag;
    }
    const outcome = again ? "retried" : fault ? "failed" : "sent";
    this.metrics[outcome]++;
    if (fault)
      this.log[again ? "warn" : "error"]({
        event: "mail." + outcome,
        message_id: id,
        template,
        attempts,
        last_error_code: fault.code,
        reply: fault.reply,
      });
  }
}
