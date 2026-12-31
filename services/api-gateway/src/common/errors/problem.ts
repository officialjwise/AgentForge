import { Catch, type ArgumentsHost, type ExceptionFilter, HttpException } from "@nestjs/common";
import { STATUS_CODES } from "node:http";
import type { FastifyReply, FastifyRequest } from "fastify";
import registry from "@agentforge/contracts/errors/error-codes.v1.json";
import type { ErrorObject } from "ajv";
import type { Logger } from "pino";
export type Code = keyof typeof registry;
// Machine-readable detail for a refusal. Screens branch on the code and use this for the wording.
export const reasons = [
  "account_disabled",
  "address_reserved",
  "already_decided",
  "already_invited",
  "already_member",
  "already_voted",
  "archived",
  "case_closed",
  "content_unavailable",
  "current_session",
  "email_unverified",
  "exceeds_restriction",
  "feature_off",
  "historical_evidence",
  "invitation_account_mismatch",
  "last_owner",
  "lead_left",
  "locked",
  "maintenance",
  "personal_owner_present",
  "personal_workspace",
  "personal_workspace_exists",
  "request_changed",
  "request_expired",
  "request_over",
  "requester_left",
  "scope_changed",
  "scope_not_permitted",
  "sign_in_again",
] as const;
// The same for the administration API and for support access, which publish contracts of their own.
export const staffReasons = [
  "account_disabled",
  "already_decided",
  "already_done",
  "already_invited",
  "already_requested",
  "current_session",
  "feature_off",
  "grant_ended",
  "grant_expired",
  "last_authenticator",
  "last_owner",
  "legal_hold_unchecked",
  "maintenance",
  "no_consent",
  "no_independent_approver",
  "out_of_scope",
  "owner_decision_pending",
  "own_action",
  "own_request",
  "prohibited",
  "request_expired",
  "requester_left",
  "role_conflict",
  "self_grant",
  "single_operator_ended",
  "target_changed",
  "unknown_role",
] as const;
export type Detail = (typeof reasons)[number] | (typeof staffReasons)[number];
export interface Extra {
  readonly reason?: Detail;
  readonly retryAfter?: number;
  // RFC 9470: which sign-in would satisfy the request.
  readonly challenge?: { readonly acr?: string; readonly maxAge: number };
}
export class Problem extends Error {
  constructor(
    readonly code: Code,
    readonly fields?: { pointer: string; code: string }[],
    readonly failed?: string[],
    readonly extra: Extra = {},
  ) {
    super(code);
  }
}
export const refuse = (code: Code, reason: Detail) =>
  new Problem(code, undefined, undefined, { reason });
export const slowDown = (seconds: number) =>
  new Problem("rate_limit.exceeded", undefined, undefined, { retryAfter: seconds });
export function invalidField(pointer: string) {
  return new Problem("request.validation_failed", [{ pointer, code: "invalid" }]);
}
// A member that may be null also fails for not being null. Only what is wrong with its value helps.
const helps = ({ keyword, params }: ErrorObject) =>
  keyword !== "anyOf" && !(keyword === "type" && params.type === "null");
export function validation(errors: ErrorObject[]) {
  const fields = new Map<string, { pointer: string; code: string }>();
  for (const e of errors.filter(helps)) {
    const property = e.params.additionalProperty ?? e.params.missingProperty;
    const pointer =
      e.instancePath +
      (property === undefined
        ? ""
        : "/" + String(property).replaceAll("~", "~0").replaceAll("/", "~1"));
    fields.set(pointer + " " + e.keyword, { pointer, code: e.keyword });
  }
  return new Problem("request.validation_failed", [...fields.values()]);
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
// What an unexpected error leaves in the log: its kind and where it happened. The message can
// contain data, so it stays out.
export function trace(e: unknown) {
  if (!(e instanceof Error)) return { error: typeof e };
  const names = Object.fromEntries(
    ["code", "constraint", "table"].flatMap((k) => {
      const v = (e as unknown as Record<string, unknown>)[k];
      return typeof v === "string" && /^\w{1,63}$/.test(v) ? [["error_" + k, v]] : [];
    }),
  );
  const stack = e.stack ?? "";
  const frames = stack.slice(stack.indexOf(e.message) + e.message.length).split("\n    at ");
  return { error: e.name, ...names, at: frames.slice(1, 6) };
}
@Catch()
export class Filter implements ExceptionFilter {
  constructor(private readonly log: Logger) {}
  catch(e: unknown, host: ArgumentsHost) {
    const http = host.switchToHttp();
    const req = http.getRequest<FastifyRequest>();
    if (mapped(e).code === "internal.error")
      this.log.error({
        event: "http.internal_error",
        request_id: req.correlation.request_id,
        operation: req.call?.op.id,
        ...trace(e),
      });
    return sendProblem(req, http.getResponse(), e);
  }
}
declare module "fastify" {
  interface FastifyRequest {
    staleCookies?: string[];
  }
}
export function sendProblem(req: FastifyRequest, res: FastifyReply, e: unknown) {
  const { code, fields, failed, extra } = mapped(e);
  const { status, retryable } = registry[code];
  req.problemCode = code;
  const wait = extra.retryAfter ?? (status === 429 ? 60 : undefined);
  if (wait !== undefined) res.header("Retry-After", String(wait));
  if (extra.challenge) {
    const { acr, maxAge } = extra.challenge;
    res.header(
      "WWW-Authenticate",
      'Bearer error="insufficient_user_authentication"' +
        (acr ? `, acr_values="${acr}"` : "") +
        `, max_age="${maxAge}"`,
    );
  } else if (code === "auth.unauthenticated" || code === "auth.session_revoked")
    res.header(
      "WWW-Authenticate",
      req.headers.authorization ? 'Bearer error="invalid_token"' : "Bearer",
    );
  // A browser session that no longer works is removed from the browser as well.
  if (req.staleCookies?.length) res.header("Set-Cookie", req.staleCookies);
  return res.status(status).type("application/problem+json").send({
    type: "about:blank",
    title: STATUS_CODES[status],
    status,
    code,
    retryable,
    correlation_id: req.correlation.request_id,
    reason: extra.reason,
    errors: fields,
    failed,
  });
}
