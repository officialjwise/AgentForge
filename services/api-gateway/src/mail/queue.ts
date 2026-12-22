// Writes a message into the queue, in the same transaction as the change it announces. The relay
// process renders and delivers it. Links and addresses are stored sealed and never logged.
import type { PoolClient } from "pg";
import type { Vault } from "../common/crypto";
import { uuid } from "../common/ids";
import { see } from "../db/transaction";
export interface Mail {
  // A key of the email catalogue.
  readonly template: string;
  readonly to: Recipient;
  readonly tenant?: string;
  readonly user?: string;
  // Names the business event. The same event never sends a second message to the same person.
  readonly event: string;
  // Nothing is sent after this moment, for example because the link inside has expired.
  readonly expires?: Date;
  readonly values: Readonly<Record<string, unknown>>;
}
export interface Recipient {
  readonly email: string;
  readonly name?: string | null;
  readonly time_zone?: string | null;
}
export interface Sealed {
  readonly to: Recipient;
  readonly values: Readonly<Record<string, unknown>>;
}
const day = 86400000;
export class Mailer {
  constructor(private readonly vault: Vault) {}
  private recipient(email: string) {
    return Buffer.from(this.vault.mac("recipient", email.toLowerCase()), "base64url");
  }
  async send(tx: PoolClient, mail: Mail) {
    const id = uuid();
    const content: Sealed = { to: mail.to, values: mail.values };
    const { rowCount } = await tx.query(
      `INSERT INTO control.mail_messages (id,template,tenant_id,user_id,recipient_hash,dedupe_key,payload,expires_at)
 VALUES ($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT (dedupe_key) DO NOTHING`,
      [
        id,
        mail.template,
        mail.tenant ?? null,
        mail.user ?? null,
        this.recipient(mail.to.email),
        [mail.template, mail.event, mail.user ?? "address"].join(":"),
        this.vault.seal("mail", id, content),
        mail.expires ?? new Date(Date.now() + day),
      ],
    );
    return rowCount ? id : undefined;
  }
  // Tells a person about something that happened to their account or membership. An address nobody
  // has confirmed gets nothing.
  async notify(
    tx: PoolClient,
    user: string,
    mail: Pick<Mail, "template" | "event" | "values" | "tenant">,
  ) {
    const { rows } = await tx.query<Recipient & { email_verified: boolean }>(
      `SELECT email,email_verified,coalesce(display_name,name) AS name,time_zone
 FROM control.users WHERE id=$1 AND status='active'`,
      [user],
    );
    const { email, email_verified, name, time_zone } = rows[0] ?? {};
    if (email && email_verified)
      await this.send(tx, { ...mail, user, to: { email, name, time_zone } } as Mail);
  }
  async cancel(tx: PoolClient, id: string | null) {
    if (id)
      await tx.query(
        `UPDATE control.mail_messages SET status='cancelled',payload=NULL,finished_at=now()
 WHERE id=$1 AND status='queued'`,
        [id],
      );
  }
  // Seconds until this address may get another message of this kind, or 0. It counts messages from
  // every organization, so nobody can use invitations to flood a mailbox.
  async wait(tx: PoolClient, email: string, template: string, max: number, seconds: number) {
    const hash = this.recipient(email);
    await see(tx, { handle: hash.toString("hex") });
    const { rows } = await tx.query<{ sent: number; wait: number | null }>(
      `SELECT count(*)::int AS sent,
  ceil(extract(epoch FROM min(created_at)+$3*interval '1 second'-now()))::int AS wait
 FROM control.mail_messages WHERE recipient_hash=$1 AND template=$2
  AND created_at>now()-$3*interval '1 second'`,
      [hash, template, seconds],
    );
    const { sent, wait } = rows[0]!;
    return sent >= max ? Math.max(1, wait ?? seconds) : 0;
  }
}
