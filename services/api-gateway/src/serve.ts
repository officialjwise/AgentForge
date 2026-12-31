// What every HTTP process of the control plane has in common: how a request is counted, logged,
// checked and answered. The customer API and the administration API each bring their own operations,
// controllers and way of signing in, and share nothing at run time.
import "reflect-metadata";
import { Module, type Provider, type Type } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import type { FastifyReply, FastifyRequest } from "fastify";
import type { Logger } from "pino";
import { Pipeline, Replies, type Inspect, type Rules } from "./api/http";
import type { Operation } from "./api/operation";
import { context, requests } from "./common/correlation/context";
import { Filter, Problem, sendProblem } from "./common/errors/problem";
import { Limiter } from "./common/limiter";
import { Unread } from "./common/unread";
import type { Config } from "./config/config";
@Module({})
class Process {}
export interface Serving {
  readonly cfg: Pick<Config, "body" | "shutdown" | "rate">;
  readonly log: Logger;
  readonly trustProxy: boolean;
  readonly operations: readonly Operation[];
  readonly controllers: Type[];
  readonly providers: Provider[];
  readonly rules: Rules;
  readonly inspect: Inspect | undefined;
  // What has to end with the process.
  readonly close: () => Promise<unknown>;
}
export const provide = <T>(token: abstract new (...args: never[]) => T, useValue: T) => ({
  provide: token,
  useValue,
});
export async function serve(s: Serving) {
  const { cfg, log } = s;
  const adapter = new FastifyAdapter({
    bodyLimit: cfg.body,
    requestTimeout: cfg.shutdown,
    logger: false,
    trustProxy: s.trustProxy ? "loopback" : false,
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
  const answered = (req: FastifyRequest, res: FastifyReply) => {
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
  };
  // The connection closes after a refusal of the body, and whenever the client asked for it. Eight
  // times the largest body is enough for a file sent by mistake. Half of the time that a whole request
  // may take, for 32 connections at once, is less than anybody can hold with bodies that are accepted.
  const unread = new Unread({ bytes: 8 * cfg.body, ms: cfg.shutdown / 2, together: 32 });
  server.addHook("onSend", async (req, res) => {
    const { socket } = req.raw;
    if (res.getHeader("connection") !== "close" && res.raw.shouldKeepAlive) return;
    if (socket.destroyed) return;
    await unread.discard(req.raw);
    // The client left meanwhile, so onResponse never comes. The refusal is on record all the same.
    if (socket.destroyed) answered(req, res);
  });
  server.addHook("preClose", async () => unread.close());
  server.addHook("onResponse", (req, res, next) => {
    answered(req, res);
    next();
  });
  server.addHook("onClose", async () => {
    await s.close();
  });
  const routes = new Set<string>();
  // For the check of the Postman collections, which has to see what is really served.
  server.decorate("served", routes);
  server.addHook("onRoute", ({ method, url }) => {
    for (const m of [method].flat()) if (m !== "HEAD") routes.add(m + " " + url);
  });
  const app = await NestFactory.create<NestFastifyApplication>(
    { module: Process, controllers: s.controllers, providers: s.providers },
    adapter,
    { logger: false, abortOnError: false, rawBody: s.operations.some((o) => o.raw) },
  );
  app.useGlobalFilters(new Filter(log));
  app.useGlobalInterceptors(new Replies(s.inspect));
  app.useGlobalGuards(new Pipeline(s.rules));
  await app.init();
  await server.ready();
  // What is served and what is documented are the same list, or the process does not start.
  const documented = s.operations.map((o) => o.method + " " + o.path.replace(/\{(\w+)\}/g, ":$1"));
  const differing = [
    ...documented.filter((r) => !routes.has(r)),
    ...[...routes].filter((r) => !documented.includes(r)),
  ];
  if (differing.length) throw Error("Routes and operations differ: " + differing.join(", "));
  return app;
}
// Listens on this machine only and stops cleanly. A proxy decides what the outside can reach.
export async function listen(app: NestFastifyApplication, port: number, patience: number) {
  let closing = false;
  async function stop() {
    if (closing) return;
    closing = true;
    const timer = setTimeout(() => process.exit(1), patience);
    timer.unref();
    await app.close();
    clearTimeout(timer);
  }
  // Not once: a repeated signal must not end a process that is already closing.
  for (const s of ["SIGTERM", "SIGINT"]) process.on(s, () => void stop());
  try {
    await app.listen(port, "127.0.0.1");
  } catch (e) {
    await stop();
    throw e;
  }
}
