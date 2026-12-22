import { AsyncLocalStorage } from "node:async_hooks";
import { randomBytes } from "node:crypto";
import { external } from "../ids";
import type { FastifyRequest } from "fastify";
export function parseParent(v?: string) {
  return v && /^00-(?!0{32})[\da-f]{32}-(?!0{16})[\da-f]{16}-[\da-f]{2}$/.test(v) ? v : undefined;
}
export function context(headers: FastifyRequest["headers"]) {
  const parent = parseParent(
    typeof headers.traceparent === "string" ? headers.traceparent : undefined,
  );
  const hint = headers["x-client-request-id"];
  const trace_id = randomBytes(16).toString("hex");
  return {
    request_id: external("req"),
    trace_id,
    traceparent: "00-" + trace_id + "-" + randomBytes(8).toString("hex") + "-00",
    remote_parent: parent,
    client_request_id:
      typeof hint === "string" &&
      /^(?:[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}|[0-7][0-9a-hjkmnp-tv-z]{25})$/i.test(hint)
        ? hint
        : undefined,
  };
}
export type Context = ReturnType<typeof context>;
export const requests = new AsyncLocalStorage<Context>();
declare module "fastify" {
  interface FastifyRequest {
    correlation: Context;
    problemCode?: string;
  }
}
