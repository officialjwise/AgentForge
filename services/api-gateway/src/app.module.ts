import "reflect-metadata";
import { Module } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { Authenticator } from "./common/auth";
import { context, requests } from "./common/correlation/context";
import { Filter, Problem, sendProblem } from "./common/errors/problem";
import { logger } from "./common/logging";
import type { Config } from "./config/config";
import { pool } from "./db/transaction";
import { current } from "./db/migrate";
import { Broker } from "./messaging/nats";
import { Health, Readiness } from "./health/health.controller";
import { TenantsController } from "./modules/tenancy/tenants.controller";
import { Tenants } from "./modules/tenancy/tenants.service";
@Module({})
class AppModule {}
export async function createApp(
  cfg: Config,
  auth: Authenticator = { authenticate: async () => undefined },
  log = logger(),
) {
  const db = pool(cfg),
    broker = new Broker(cfg);
  const checks = new Readiness({
    postgres: async () => !!(await db.query("SELECT 1")).rowCount,
    migrations: () => current(db),
    jetstream: () => broker.ready(),
  });
  const adapter = new FastifyAdapter({
    bodyLimit: cfg.body,
    requestTimeout: cfg.shutdown,
    logger: false,
    trustProxy: false,
  });
  const server = adapter.getInstance();
  // The only supported listener is loopback, so there is a single IP budget.
  let start = Date.now(),
    count = 0;
  server.addHook("onRequest", (req, res, next) => {
    const ctx = context(req.headers);
    req.correlation = ctx;
    res
      .header("X-Request-Id", ctx.request_id)
      .header("traceparent", ctx.traceparent)
      .header("Cache-Control", "no-store");
    if (Date.now() - start >= 60000) {
      start = Date.now();
      count = 0;
    }
    if (++count > cfg.rate) {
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
      status: res.statusCode,
      code: req.problemCode,
    });
    next();
  });
  server.addHook("onClose", async () => {
    await Promise.all([db.end(), broker.close()]);
  });
  const app = await NestFactory.create<NestFastifyApplication>(
    {
      module: AppModule,
      controllers: [Health, TenantsController],
      providers: [
        { provide: Authenticator, useValue: auth },
        { provide: Readiness, useValue: checks },
        { provide: Tenants, useValue: new Tenants(db, cfg) },
      ],
    },
    adapter,
    { logger: false, abortOnError: false },
  );
  app.useGlobalFilters(new Filter());
  await app.init();
  await server.ready();
  return app;
}
