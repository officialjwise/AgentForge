// The process that programs of the platform ask whether a step may happen (ADR-0062). It is the same code
// base as the customer API and the administration API, with a database role, a port and a way of signing in of
// its own. It reads what a decision depends on and changes nothing that belongs to a customer.
import type { Logger } from "pino";
import type { Inspect } from "../api/http";
import { check } from "../api/operation";
import { Vault } from "../common/crypto";
import { Limiter } from "../common/limiter";
import { logger } from "../common/logging";
import type { Judging } from "../config/config";
import { current } from "../db/migrate";
import { pool } from "../db/transaction";
import { Health, Readiness } from "../health/health.controller";
import { provide, serve } from "../serve";
import { undecided, type Evidence } from "./evidence";
import { operations } from "./operations";
import { Programs } from "./programs";
import { QuestionsController } from "./questions.controller";
import { Questions } from "./questions.service";
import { Rules } from "./rules";
import { shares, Turns, type Shares } from "./turns";
import { Waiting } from "./waiting.service";
// For tests only: the program passes none of them.
export interface Options {
  readonly inspect?: Inspect;
  readonly log?: Logger;
  readonly now?: () => number;
  readonly evidence?: Evidence;
  readonly shares?: Partial<Shares>;
}
export async function createPolicy(cfg: Judging, options: Options = {}) {
  const { log = logger(), now = Date.now, evidence = undecided } = options;
  const db = pool(cfg);
  const turns = new Turns({ ...shares(cfg.db.max, cfg.timeout), ...options.shares }, now);
  const vault = new Vault([cfg.approvalSecret]);
  const checks = new Readiness({
    postgres: async () => !!(await db.query("SELECT 1")).rowCount,
    migrations: () => current(db),
    // Without rules of the platform every question would fail.
    rules: async () =>
      !!(await db.query("SELECT 1 FROM policy.active_rules WHERE tenant_id IS NULL")).rowCount,
  });
  return serve({
    cfg,
    log,
    trustProxy: false,
    operations: check(operations),
    controllers: [Health, QuestionsController],
    providers: [
      provide(Readiness, checks),
      provide(Questions, new Questions(db, cfg, new Rules(), turns, evidence, vault, log)),
      provide(Waiting, new Waiting(db, cfg, turns, log, now)),
    ],
    rules: {
      auth: new Programs(db, cfg, now),
      // No browser belongs here.
      origin: "",
      callers: new Limiter(cfg.rate, now),
      visitors: new Limiter(cfg.rate, now),
      paging: { cursor: "", cursorTtl: 0 },
      now,
    },
    inspect: options.inspect,
    close: () => db.end(),
  });
}
