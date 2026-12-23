// What the relay process does for the administration. None of these waits for the others.
import type { Pool } from "pg";
import type { Logger } from "pino";
import { Vault } from "../../common/crypto";
import type { Config, Operations } from "../../config/config";
import { Mailer } from "../../mail/queue";
import { Messages } from "../mail";
import { Anchors } from "./anchors";
import { Checks } from "./checks";
import { Copies } from "./copies";
import { Jobs } from "./jobs";
import { Operator } from "./operator";
export function workers(db: Pool, cfg: Config, id: Operations, log: Logger) {
  const side = ({ issuer, operator }: Operations["customers"]) => ({
    issuer,
    operator: new Operator({ issuer, timeout: id.timeout }, operator, log),
  });
  const staff = { ...side(id.staff), console: id.staff.console };
  const messages = new Messages(new Mailer(new Vault(id.mailSecrets), id.webOrigin));
  if (!id.anchors) log.warn({ event: "anchors.off" });
  return {
    provider_jobs: new Jobs(db, cfg, { staff, customers: side(id.customers) }, messages, log),
    trail_records: new Copies(db, cfg, log),
    comparison: new Checks(db, log),
    ...(id.anchors ? { anchors: new Anchors(db, id.anchors, log) } : {}),
  };
}
