// The administration API. It is the same code base as the customer API and another process: its own
// realm, cookies, secrets, database role, port and contract. Neither can do the other's work.
import type { Logger } from "pino";
import authenticators from "@agentforge/contracts/authz/staff-authenticators.v1.json";
import type { Inspect } from "../api/http";
import { check, type Operation } from "../api/operation";
import type { Authenticator } from "../common/auth";
import { Vault } from "../common/crypto";
import { trace } from "../common/errors/problem";
import { Limiter } from "../common/limiter";
import { logger } from "../common/logging";
import type { Shared, Staff } from "../config/config";
import { current } from "../db/migrate";
import { pool } from "../db/transaction";
import { Health, Readiness } from "../health/health.controller";
import { healthOperations } from "../health/operations";
import { Signs } from "../health/signs";
import { assemble } from "../identity/assemble";
import { IdentityAuthenticator } from "../identity/authenticator";
import type { Realm } from "../identity/realm";
import { Mailer } from "../mail/queue";
import { provide, serve } from "../serve";
import { ApprovalsController } from "./approvals/approvals.controller";
import { ApprovalsService } from "./approvals/approvals.service";
import { approvalOperations } from "./approvals/operations";
import { Desk } from "./authz/desk";
import { labelled } from "./authz/labels";
import { ConfigurationController } from "./configuration/configuration.controller";
import { ConfigurationService } from "./configuration/configuration.service";
import { configurationHandlers } from "./configuration/handlers";
import { configurationOperations } from "./configuration/operations";
import { CustomersController } from "./customers/customers.controller";
import { CustomersService } from "./customers/customers.service";
import { customerHandlers } from "./customers/handlers";
import { customerOperations } from "./customers/operations";
import { Decisions } from "./decisions";
import { Governance } from "./governance";
import { Messages } from "./mail";
import { controls, registered } from "./overview/controls";
import { overviewOperations } from "./overview/operations";
import { OverviewController } from "./overview/overview.controller";
import { OverviewService } from "./overview/overview.service";
import { recoveryHandlers } from "./recovery/handlers";
import { recoveryOperations } from "./recovery/operations";
import { RecoveryController } from "./recovery/recovery.controller";
import { RecoveryService } from "./recovery/recovery.service";
import { StaffSessionController } from "./session/session.controller";
import { sessionOperations } from "./session/operations";
import { StaffSession } from "./session/session.service";
import { StaffAccounts } from "./session/staff";
import { staffHandlers } from "./staff/handlers";
import { staffOperations } from "./staff/operations";
import { StaffController } from "./staff/staff.controller";
import { StaffService } from "./staff/staff.service";
import { supportHandlers } from "./support/handlers";
import { supportOperations } from "./support/operations";
import { SupportController } from "./support/support.controller";
import { SupportService } from "./support/support.service";
import { trailHandlers } from "./trail/handlers";
import { trailOperations } from "./trail/operations";
import { TrailController } from "./trail/trail.controller";
import { TrailService } from "./trail/trail.service";
export const operations: readonly Operation[] = labelled(
  check([
    ...healthOperations,
    ...sessionOperations,
    ...staffOperations,
    ...approvalOperations,
    ...customerOperations,
    ...configurationOperations,
    ...trailOperations,
    ...supportOperations,
    ...overviewOperations,
    ...recoveryOperations,
  ]),
);
export const staffRealm = (id: Staff): Realm => ({
  ...id,
  // A token is no way in: staff work in the console, and no program acts for the platform here.
  userClients: [],
  paths: {
    callback: "/admin/v1/auth/callback",
    signIn: "/auth/sign-in",
    signedOut: "/auth/signed-out",
  },
  cookies: { session: "af_staff_session", login: "af_staff_login_", others: [] },
  demand: id.factor === "phishing_resistant" ? "phr" : "mfa",
  resistant: authenticators.phishing_resistant,
});
export interface Options {
  // Tests check every answer against the contract.
  readonly inspect?: Inspect;
  readonly auth?: Authenticator;
  readonly log?: Logger;
  readonly now?: () => number;
}
export async function createAdministration(cfg: Shared, id: Staff, options: Options = {}) {
  const { log = logger(), now = Date.now } = options;
  const db = pool(cfg);
  const vault = new Vault(id.secrets);
  const messages = new Messages(
    new Mailer(new Vault(id.mailSecrets), id.webOrigin),
    id.customerOrigin,
    log,
  );
  const realm = staffRealm(id);
  const { provider, keys, tokens, sessions, login } = assemble(realm, {
    db,
    retry: cfg,
    vault,
    observer: new StaffAccounts(vault, messages, now),
    log,
    now,
  });
  const auth =
    options.auth ??
    new IdentityAuthenticator(realm, tokens, sessions, () => Promise.resolve(undefined));
  const checks = new Readiness(
    {
      postgres: async () => !!(await db.query("SELECT 1")).rowCount,
      migrations: () => current(db),
    },
    { identity: () => keys.healthy() },
  );
  const paging = { ...cfg, cursor: id.cursor };
  const desk = new Desk(db, paging, id.factor, log, now);
  const decisions = new Decisions(desk, id.decided);
  const governance = new Governance(desk, messages, decisions, [
    ...staffHandlers({ issuer: id.issuer, sessions, messages }),
    ...customerHandlers(messages),
    ...configurationHandlers,
    ...trailHandlers,
    ...supportHandlers(messages, decisions, log),
    ...recoveryHandlers,
  ]);
  const support = new SupportService(desk, governance, messages, log);
  const signs = new Signs(db, "administration", log);
  const minutely = setInterval(() => {
    for (const [name, work] of [
      ["decisions", () => decisions.announce()],
      ["governance", () => governance.due()],
      ["support", () => support.due()],
    ] as const)
      work().catch((e: unknown) => {
        log.error({ event: name + ".due_failed", ...trace(e) });
      });
  }, 60000).unref();
  return serve({
    cfg,
    log,
    trustProxy: id.trustProxy,
    operations,
    controllers: [
      Health,
      StaffSessionController,
      StaffController,
      ApprovalsController,
      CustomersController,
      ConfigurationController,
      TrailController,
      SupportController,
      OverviewController,
      RecoveryController,
    ],
    providers: [
      provide(Readiness, checks),
      provide(StaffSession, new StaffSession(realm, login, sessions, tokens, provider, desk)),
      provide(Decisions, decisions),
      provide(Governance, governance),
      provide(StaffService, new StaffService(desk, governance)),
      provide(ApprovalsService, new ApprovalsService(desk, governance)),
      provide(CustomersService, new CustomersService(desk, governance)),
      provide(ConfigurationService, new ConfigurationService(desk, governance, decisions)),
      provide(TrailService, new TrailService(desk, governance, log)),
      provide(SupportService, support),
      provide(Signs, signs),
      provide(OverviewService, new OverviewService(desk, checks, registered(controls, operations))),
      provide(RecoveryService, new RecoveryService(desk, governance, decisions)),
    ],
    rules: {
      auth,
      origin: id.webOrigin,
      callers: new Limiter(cfg.callerRate),
      visitors: new Limiter(cfg.visitorRate),
      paging,
      now,
    },
    inspect: options.inspect,
    close: async () => {
      clearInterval(minutely);
      await signs.stop();
      await db.end();
    },
  });
}
