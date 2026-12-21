import { Catch, type ArgumentsHost, type ExceptionFilter, HttpException } from "@nestjs/common";
import { STATUS_CODES } from "node:http";
import type { FastifyReply, FastifyRequest } from "fastify";
import registry from "@agentforge/contracts/errors/error-codes.v1.json";
import type { ErrorObject } from "ajv";
export type Code = keyof typeof registry;
export class Problem extends Error {
  constructor(
    readonly code: Code,
    readonly fields?: { pointer: string; code: string }[],
    readonly failed?: string[],
  ) {
    super(code);
  }
}
export function invalidField(pointer: string) {
  return new Problem("request.validation_failed", [{ pointer, code: "invalid" }]);
}
export function validation(errors: ErrorObject[]) {
  return new Problem(
    "request.validation_failed",
    errors.map((e) => {
      const property = e.params.additionalProperty ?? e.params.missingProperty;
      return {
        pointer:
          e.instancePath +
          (property === undefined
            ? ""
            : "/" + String(property).replaceAll("~", "~0").replaceAll("/", "~1")),
        code: e.keyword,
      };
    }),
  );
}
export function mapped(e: unknown) {
  if (e instanceof Problem) return e;
  const status =
    e instanceof HttpException ? e.getStatus() : (e as { statusCode?: number } | null)?.statusCode;
  const codes: Record<number, Code> = {
    400: "request.malformed",
    401: "auth.unauthenticated",
    403: "auth.forbidden",
    404: "resource.not_found",
    413: "request.too_large",
    415: "request.unsupported_media_type",
    429: "rate_limit.exceeded",
  };
  return new Problem(codes[status ?? 500] ?? "internal.error");
}
@Catch()
export class Filter implements ExceptionFilter {
  catch(e: unknown, host: ArgumentsHost) {
    const http = host.switchToHttp();
    return sendProblem(http.getRequest(), http.getResponse(), e);
  }
}
export function sendProblem(req: FastifyRequest, res: FastifyReply, e: unknown) {
  const { code, fields, failed } = mapped(e);
  const { status, retryable } = registry[code];
  req.problemCode = code;
  if (status === 429) res.header("Retry-After", "60");
  return res.status(status).type("application/problem+json").send({
    type: "about:blank",
    title: STATUS_CODES[status],
    status,
    code,
    retryable,
    correlation_id: req.correlation.request_id,
    errors: fields,
    failed,
  });
}
