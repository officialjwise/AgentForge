import "reflect-metadata";
import { Module } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import type { Logger } from "pino";
import { Pipeline, Replies, type Inspect } from "./api/http";
import { check } from "./api/operation";
import { Access } from "./authz/access";
import type { Authenticator } from "./common/auth";
import { context, requests } from "./common/correlation/context";
import { Vault } from "./common/crypto";
import { Filter, Problem, sendProblem, trace } from "./common/errors/problem";
import { Limiter } from "./common/limiter";
import { logger } from "./common/logging";
import type { Config, Identity } from "./config/config";
import { current } from "./db/migrate";
import { pool } from "./db/transaction";
import { ManualDevProvider } from "./entitlements/provider";
import { Health, Readiness } from "./health/health.controller";
import { healthOperations } from "./health/operations";
import { assemble } from "./identity/assemble";
import { customerServices, IdentityAuthenticator } from "./identity/authenticator";
import { customers } from "./identity/realm";
import { Registrar } from "./identity/registrar";
import { Mailer } from "./mail/queue";
import { Broker } from "./messaging/nats";
import { AuditController } from "./modules/audit/audit.controller";
import { Audit } from "./modules/audit/audit.service";
import { auditOperations } from "./modules/audit/operations";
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
import { unavailable, type ForensicStore } from "./modules/evidence/store";
import { Accounts } from "./modules/identity/accounts";
import { MeController } from "./modules/identity/me.controller";
import { Me } from "./modules/identity/me.service";
import { identityOperations } from "./modules/identity/operations";
import { SignInController } from "./modules/identity/signin.controller";
import { SignIn } from "./modules/identity/signin.service";
import { serviceIdentityOperations } from "./modules/service-identity/operations";
import { ServiceIdentitiesController } from "./modules/service-identity/service-identities.controller";
import { ServiceIdentities } from "./modules/service-identity/service-identities.service";
import { settingOperations } from "./modules/settings/operations";
import { SettingsController } from "./modules/settings/settings.controller";
import { Settings } from "./modules/settings/settings.service";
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
  ...evidenceOperations,
]);
@Module({})
class AppModule {}
export interface Options {
  // Tests replace the authenticator. The start-up code never does.
  readonly auth?: Authenticator;
  readonly log?: Logger;
  // Tests inspect every answer before undocumented members are removed from it.
  readonly inspect?: Inspect;
  // Tests let time pass for tokens, keys and remembered answers without waiting.
  readonly now?: () => number;
  // Tests bring synthetic evidence. No evidence store is connected yet, so the start-up code brings
  // none and every request for evidence says that it is unavailable.
  readonly store?: ForensicStore;
}
export async function createApp(cfg: Config, id: Identity, options: Options = {}) {
  const { log = logger(), now = Date.now, store = unavailable } = options;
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
  const access = new Access(db, cfg, log, now);
  const entitlements = new ManualDevProvider();
  const accesses = new Accesses(access, store, log),
    copies = new Exports(access);
  const adapter = new FastifyAdapter({
    bodyLimit: cfg.body,
    requestTimeout: cfg.shutdown,
    logger: false,
    trustProxy: id.trustProxy ? "loopback" : false,
  });
  const server = adapter.getInstance();
  const everyone = new Limiter(cfg.rate);
  server.addHook("onRequest", (req, res, next) => {
    const ctx = context(req.headers);
    req.correlation = ctx;
    res
      .header("X-Request-Id", ctx.request_id)
      .header("traceparent", ctx.traceparent)
      .header("Cache-Control", "no-store");
    if (everyone.hit("process")) {
      void sendProblem(req, res, new Problem("rate_limit.exceeded"));
      return;
    }
    requests.run(ctx, next);
  });
  server.addHook("onResponse", (req, res, next) => {
    const { request_id, trace_id, client_request_id, remote_parent } = req.correlation;
    log.info({
      request_id,
      trace_id,
      client_request_id,
      remote_parent,
      event: "http.response",
      operation: req.call?.op.id,
      status: res.statusCode,
      code: req.problemCode,
    });
    next();
  });
  const minutely = setInterval(() => {
    accesses.closeInterrupted().catch((e: unknown) => {
      log.error({ event: "evidence.interrupted_failed", ...trace(e) });
    });
  }, 60000).unref();
  server.addHook("onClose", async () => {
    clearInterval(minutely);
    await Promise.all([db.end(), broker.close()]);
  });
  const routes = new Set<string>();
  server.addHook("onRoute", ({ method, url }) => {
    for (const m of [method].flat()) if (m !== "HEAD") routes.add(m + " " + url);
  });
  const provide = <T>(token: abstract new (...args: never[]) => T, useValue: T) => ({
    provide: token,
    useValue,
  });
  const app = await NestFactory.create<NestFastifyApplication>(
    {
      module: AppModule,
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
        CasesController,
        EvidenceController,
        ExportsController,
        HandoversController,
      ],
      providers: [
        provide(Readiness, checks),
        provide(SignIn, new SignIn(id, realm, login, sessions, tokens, provider, access)),
        provide(Me, new Me(access, sessions, mail)),
        provide(Tenants, new Tenants(access)),
        provide(
          Organizations,
          new Organizations(access, entitlements, (s) => copies.withdrawAll(s)),
        ),
        provide(Members, new Members(access, mail)),
        provide(Teams, new Teams(access, mail)),
        provide(Invitations, new Invitations(access, mail, entitlements, vault)),
        provide(Projects, new Projects(access, mail, entitlements)),
        provide(
          ServiceIdentities,
          new ServiceIdentities(
            access,
            entitlements,
            new Registrar(id, provider),
            vault,
            id.issuer,
          ),
        ),
        provide(Settings, new Settings(access)),
        provide(Entitlements, new Entitlements(access, entitlements)),
        provide(Audit, new Audit(access, log)),
        provide(Accesses, accesses),
        provide(Cases, new Cases(access, entitlements)),
        provide(Evidence, new Evidence(access, accesses)),
        provide(Exports, copies),
        provide(Handovers, new Handovers(access)),
      ],
    },
    adapter,
    { logger: false, abortOnError: false },
  );
  app.useGlobalFilters(new Filter(log));
  app.useGlobalInterceptors(new Replies(options.inspect));
  app.useGlobalGuards(
    new Pipeline({
      auth,
      origin: id.webOrigin,
      callers: new Limiter(cfg.callerRate),
      visitors: new Limiter(cfg.visitorRate),
      paging: cfg,
      now,
    }),
  );
  await app.init();
  await server.ready();
  // What is served and what is documented are the same list, or the process does not start.
  const documented = operations.map((o) => o.method + " " + o.path.replace(/\{(\w+)\}/g, ":$1"));
  const differing = [
    ...documented.filter((r) => !routes.has(r)),
    ...[...routes].filter((r) => !documented.includes(r)),
  ];
  if (differing.length) throw Error("Routes and operations differ: " + differing.join(", "));
  return app;
}
