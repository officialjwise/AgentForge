import "reflect-metadata";
import type { Logger } from "pino";
import type { Inspect } from "./api/http";
import { check } from "./api/operation";
import { Access } from "./authz/access";
import type { Authenticator } from "./common/auth";
import { Vault } from "./common/crypto";
import { trace } from "./common/errors/problem";
import { Limiter } from "./common/limiter";
import { logger } from "./common/logging";
import type { Config, Identity } from "./config/config";
import { current } from "./db/migrate";
import { pool } from "./db/transaction";
import { ManualDevProvider } from "./entitlements/provider";
import { Health, Readiness } from "./health/health.controller";
import { healthOperations } from "./health/operations";
import { Signs } from "./health/signs";
import { assemble } from "./identity/assemble";
import { customerServices, IdentityAuthenticator } from "./identity/authenticator";
import { customers } from "./identity/realm";
import { Registrar } from "./identity/registrar";
import { Mailer } from "./mail/queue";
import { Broker } from "./messaging/nats";
import { ApprovalsController } from "./modules/approvals/approvals.controller";
import { Approvals } from "./modules/approvals/approvals.service";
import { approvalOperations } from "./modules/approvals/operations";
import { StepsController } from "./modules/approvals/steps.controller";
import { Steps } from "./modules/approvals/steps.service";
import { AuditController } from "./modules/audit/audit.controller";
import { Audit } from "./modules/audit/audit.service";
import { auditOperations } from "./modules/audit/operations";
import { DelegatedController } from "./modules/delegated/delegated.controller";
import { Delegated } from "./modules/delegated/delegated.service";
import { delegatedOperations as delegated } from "./modules/delegated/operations";
import { EntitlementsController } from "./modules/entitlements/entitlements.controller";
import { Entitlements } from "./modules/entitlements/entitlements.service";
import { entitlementOperations } from "./modules/entitlements/operations";
import { Accesses } from "./modules/evidence/accesses";
import { CasesController } from "./modules/evidence/cases.controller";
import { Cases } from "./modules/evidence/cases.service";
import { EvidenceController } from "./modules/evidence/evidence.controller";
import { Evidence } from "./modules/evidence/evidence.service";
import { ExportsController } from "./modules/evidence/exports.controller";
import { Exports } from "./modules/evidence/exports.service";
import { HandoversController } from "./modules/evidence/handovers.controller";
import { Handovers } from "./modules/evidence/handovers.service";
import { evidenceOperations } from "./modules/evidence/operations";
import { connected } from "./modules/evidence/connected";
import { Statements } from "./modules/evidence/statements";
import { unavailable, type ForensicStore } from "./modules/evidence/store";
import { Accounts } from "./modules/identity/accounts";
import { MeController } from "./modules/identity/me.controller";
import { Me } from "./modules/identity/me.service";
import { identityOperations } from "./modules/identity/operations";
import { SignInController } from "./modules/identity/signin.controller";
import { SignIn } from "./modules/identity/signin.service";
import { Notices } from "./modules/notices/notices";
import { NoticesController } from "./modules/notices/notices.controller";
import { noticeOperations } from "./modules/notices/operations";
import { serviceIdentityOperations } from "./modules/service-identity/operations";
import { ServiceIdentitiesController } from "./modules/service-identity/service-identities.controller";
import { ServiceIdentities } from "./modules/service-identity/service-identities.service";
import { settingOperations } from "./modules/settings/operations";
import { SettingsController } from "./modules/settings/settings.controller";
import { Settings } from "./modules/settings/settings.service";
import { supportOperations } from "./modules/support/operations";
import { SupportAccessController } from "./modules/support/support.controller";
import { SupportAccess } from "./modules/support/support.service";
import { InvitationsController } from "./modules/tenancy/invitations.controller";
import { Invitations } from "./modules/tenancy/invitations.service";
import { MembersController } from "./modules/tenancy/members.controller";
import { Members } from "./modules/tenancy/members.service";
import { tenancyOperations } from "./modules/tenancy/operations";
import { OrganizationsController } from "./modules/tenancy/organizations.controller";
import { Organizations } from "./modules/tenancy/organizations.service";
import { ProjectsController } from "./modules/tenancy/projects.controller";
import { Projects } from "./modules/tenancy/projects.service";
import { TeamsController } from "./modules/tenancy/teams.controller";
import { Teams } from "./modules/tenancy/teams.service";
import { TenantsController } from "./modules/tenancy/tenants.controller";
import { Tenants } from "./modules/tenancy/tenants.service";
import { provide, serve } from "./serve";
import { paused } from "./settings/features";
import { EvidenceVault, type Connection } from "./vault/client";
import { Watch } from "./vault/watch";
import type { Limits } from "./vault/limits";
// Everything the customer API can do. The contract, the client library, the Postman collection and
// the isolation tests are all derived from this list.
export const operations = check([
  ...healthOperations,
  ...identityOperations,
  ...tenancyOperations,
  ...serviceIdentityOperations,
  ...settingOperations,
  ...entitlementOperations,
  ...auditOperations,
  ...supportOperations,
  ...noticeOperations,
  ...evidenceOperations,
  ...approvalOperations,
]);
// What the platform's support can read with a ticket. It has a contract and a client of its own, so
// nothing of it reaches a customer's client.
export const delegatedOperations = check([...delegated]);
export interface Options {
  // Tests replace the authenticator. The start-up code never does.
  readonly auth?: Authenticator;
  readonly log?: Logger;
  // Tests inspect every answer before undocumented members are removed from it.
  readonly inspect?: Inspect;
  // Tests let time pass for tokens, keys and remembered answers without waiting.
  readonly now?: () => number;
  // The vault, where the settings name one. Without it every request for evidence says that it is
  // unavailable.
  readonly evidence?: Connection | undefined;
  // Tests do not wait as long as a program does.
  readonly evidenceLimits?: Partial<Limits>;
  // Tests bring synthetic evidence without a vault. The start-up code never does.
  readonly store?: ForensicStore;
  // Tests without a database say themselves whether the platform has paused changes.
  readonly paused?: () => Promise<boolean>;
}
export async function createApp(cfg: Config, id: Identity, options: Options = {}) {
  const { log = logger(), now = Date.now, evidence } = options;
  const db = pool(cfg),
    broker = new Broker(cfg);
  const vault = new Vault(id.secrets);
  const mail = new Mailer(new Vault(cfg.mailSecrets), id.webOrigin);
  const realm = customers(id);
  const { provider, keys, tokens, sessions, login } = assemble(realm, {
    db,
    retry: cfg,
    vault,
    observer: new Accounts(vault, mail),
    log,
    now,
  });
  const auth =
    options.auth ??
    new IdentityAuthenticator(realm, tokens, sessions, customerServices(db, cfg, id));
  const checks = new Readiness(
    {
      postgres: async () => !!(await db.query("SELECT 1")).rowCount,
      migrations: () => current(db),
      jetstream: () => broker.ready(),
    },
    // Signed-in people keep working for a while without it, so its failure takes nothing down.
    { identity: () => keys.healthy() },
  );
  const signs = new Signs(db, "customer_api", log);
  const access = new Access(db, cfg, log, now);
  const entitlements = new ManualDevProvider();
  const reading = evidence && new EvidenceVault(evidence, log, options.evidenceLimits),
    store = options.store ?? (reading ? connected(reading) : unavailable),
    statements = reading && new Statements(db, cfg, reading, evidence.signer.service, log),
    watch = new Watch(db, reading, log);
  const accesses = new Accesses(access, store, log),
    copies = new Exports(access);
  const upkeep = async () => {
    try {
      await accesses.closeInterrupted();
      await statements?.tell();
    } catch (e) {
      log.error({ event: "evidence.interrupted_failed", ...trace(e) });
    }
  };
  const minutely = setInterval(() => void upkeep(), 60000).unref();
  return serve({
    cfg,
    log,
    trustProxy: id.trustProxy,
    operations: check([...operations, ...delegatedOperations]),
    controllers: [
      Health,
      SignInController,
      MeController,
      TenantsController,
      OrganizationsController,
      MembersController,
      TeamsController,
      InvitationsController,
      ProjectsController,
      ServiceIdentitiesController,
      SettingsController,
      EntitlementsController,
      AuditController,
      SupportAccessController,
      NoticesController,
      DelegatedController,
      CasesController,
      EvidenceController,
      ExportsController,
      HandoversController,
      StepsController,
      ApprovalsController,
    ],
    providers: [
      provide(Readiness, checks),
      provide(Signs, signs),
      provide(SignIn, new SignIn(id, realm, login, sessions, tokens, provider, access)),
      provide(Me, new Me(access, sessions, mail)),
      provide(Tenants, new Tenants(access)),
      provide(Organizations, new Organizations(access, entitlements, (s) => copies.withdrawAll(s))),
      provide(Members, new Members(access, mail)),
      provide(Teams, new Teams(access, mail)),
      provide(Invitations, new Invitations(access, mail, entitlements, vault)),
      provide(Projects, new Projects(access, mail, entitlements)),
      provide(
        ServiceIdentities,
        new ServiceIdentities(access, entitlements, new Registrar(id, provider), vault, id.issuer),
      ),
      provide(Settings, new Settings(access)),
      provide(Entitlements, new Entitlements(access, entitlements)),
      provide(Audit, new Audit(access, log)),
      provide(SupportAccess, new SupportAccess(access, mail)),
      provide(Notices, new Notices(access)),
      provide(Delegated, new Delegated(db, cfg, log)),
      provide(Accesses, accesses),
      ...(statements ? [provide(Statements, statements)] : []),
      ...(reading ? [provide(EvidenceVault, reading)] : []),
      provide(Watch, watch),
      provide(Cases, new Cases(access, entitlements)),
      provide(Evidence, new Evidence(access, accesses)),
      provide(Exports, copies),
      provide(Handovers, new Handovers(access)),
      provide(Steps, new Steps(access)),
      provide(Approvals, new Approvals(access, new Vault(cfg.approvalSecrets))),
    ],
    rules: {
      auth,
      origin: id.webOrigin,
      callers: new Limiter(cfg.callerRate),
      visitors: new Limiter(cfg.visitorRate),
      paging: cfg,
      now,
      paused: options.paused ?? (() => paused(db)),
    },
    inspect: options.inspect,
    close: async () => {
      clearInterval(minutely);
      await Promise.all([signs.stop(), watch.stop(), statements?.stop()]);
      await Promise.all([db.end(), broker.close()]);
    },
  });
}
