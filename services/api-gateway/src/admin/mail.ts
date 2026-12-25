// What the administration says by email: to staff about its own work, and to customers whom a decision
// concerns. The relay process delivers it.
import type { PoolClient } from "pg";
import type { Logger } from "pino";
import { external } from "../common/ids";
import type { Mailer, Recipient } from "../mail/queue";
import { contacts } from "./ports/customers";
export interface Message {
  readonly template: string;
  // Names the business event, so nobody hears of it twice.
  readonly event: string;
  readonly values: Readonly<Record<string, unknown>>;
  readonly expires?: Date;
}
// So many messages of one kind reach a member of staff within an hour.
const perHour = 30;
// Except for those with which somebody finds out that an account is misused. Whoever has taken one over
// could ask for thirty harmless things first, and nobody would hear of the next one.
const always = (template: string) => template === "approval.held" || template.startsWith("staff.");
export class Messages {
  constructor(
    private readonly mailer: Mailer,
    // Origin of the customers' web application, for whoever writes to customers.
    private readonly customers?: string,
    private readonly log?: Logger,
  ) {}
  // An address inside the console.
  to(...path: readonly string[]) {
    return this.mailer.to(...path);
  }
  // An address inside the customers' web application.
  web(...path: readonly string[]) {
    if (!this.customers) throw Error("Nothing here writes to customers");
    return [this.customers, ...path.map(encodeURIComponent)].join("/");
  }
  // Suspended staff hear nothing.
  async staff(tx: PoolClient, who: readonly string[], message: Message) {
    const { rows } = await tx.query<Recipient & { id: string }>(
      `SELECT id,email,coalesce(display_name,name) AS name,time_zone FROM platform.users
 WHERE id=ANY($1) AND status='active' AND email IS NOT NULL ORDER BY id`,
      [[...new Set(who)]],
    );
    const { template } = message;
    for (const { id: staff, ...to } of rows)
      if (always(template) || !(await this.mailer.wait(tx, to.email, template, perHour, 3600)))
        await this.mailer.send(tx, { ...message, staff, to });
      else this.log?.warn({ event: "mail.staff_limit", template, staff: external("stf", staff) });
  }
  // The address that somebody of the staff had until now.
  async former(tx: PoolClient, staff: string, to: Recipient, message: Message) {
    await this.mailer.send(tx, { ...message, staff, to });
  }
  // People outside of the staff whom the owner of the platform named. Only news of a recovery goes to them.
  async contacts(tx: PoolClient, addresses: readonly string[], message: Message) {
    for (const [i, email] of addresses.entries())
      await this.mailer.send(tx, {
        ...message,
        event: `${message.event}:contact:${i}`,
        to: { email },
      });
  }
  // Says whether they hear of it. Whoever is disabled hears only of what says so.
  customer(
    tx: PoolClient,
    user: string,
    message: Message & { readonly tenant?: string; readonly disabled?: boolean },
  ) {
    return this.mailer.notify(tx, user, message);
  }
  // Those who answer for an organization: its owners, and its security administrators where they are
  // named as well. Somebody whom the message is about already has one of their own. Says how many hear
  // of it.
  async organization(
    tx: PoolClient,
    tenant: string,
    roles: readonly string[],
    message: Message,
    except?: string,
  ) {
    let reached = 0;
    for (const { id } of await contacts(tx, tenant, roles))
      if (id !== except && (await this.customer(tx, id, { ...message, tenant }))) reached++;
    return reached;
  }
}
