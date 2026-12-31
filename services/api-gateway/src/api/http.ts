// The one path every request takes: identify the caller, check the browser proof, validate every
// input against the operation's own schema, then call the handler. A route without an operation is
// refused, so nothing can be exposed by accident.
import {
  applyDecorators,
  createParamDecorator,
  HttpCode,
  RequestMapping,
  RequestMethod,
  SetMetadata,
  type CallHandler,
  type CanActivate,
  type ExecutionContext,
  type NestInterceptor,
} from "@nestjs/common";
import type { FastifyReply, FastifyRequest } from "fastify";
import Ajv, { type ValidateFunction } from "ajv/dist/2020";
import formats from "ajv-formats";
import { map } from "rxjs";
import type { Authenticator, Principal } from "../common/auth";
import type { Context } from "../common/correlation/context";
import { same } from "../common/crypto";
import { invalidField, Problem, slowDown, validation } from "../common/errors/problem";
import { keyOf } from "../common/idempotency/store";
import type { Limiter } from "../common/limiter";
import { ticketOf } from "../common/support";
import type { Config } from "../config/config";
import {
  nestPath,
  queryOf,
  unsafe,
  type BodyOf,
  type Operation,
  type ParamsOf,
  type QueryOf,
  type ResultOf,
} from "./operation";
import { position } from "./paging";
import type { Schema } from "./schema";
export interface Call<O extends Operation = Operation> {
  readonly op: O;
  // Undefined for public operations, where nobody has to sign in, and for those that a ticket opens.
  readonly principal: O extends { readonly access: "public" } ? Principal | undefined : Principal;
  // The digest of a ticket for support access. What it is worth is decided where it is used, in the
  // transaction that reads something with it.
  readonly ticket?: Buffer;
  readonly params: ParamsOf<O>;
  readonly query: QueryOf<O>;
  readonly body: BodyOf<O>;
  readonly key?: string;
  readonly revision?: number;
  // The last key of the previous page.
  readonly after?: string;
  readonly ctx: Context;
  readonly request: FastifyRequest;
}
declare module "fastify" {
  interface FastifyRequest {
    call?: Call;
    // Only in a process that has an operation with "raw".
    rawBody?: Buffer;
  }
}
export interface Meta {
  readonly location?: string;
  readonly cookies?: readonly string[];
  readonly replayed?: boolean;
  // Members shown once and never stored with the idempotency record.
  readonly once?: Readonly<Record<string, unknown>>;
}
export class Reply<T> {
  constructor(
    readonly body: T,
    readonly meta: Meta = {},
  ) {}
  // The first answer to a request, with the members that no repetition gets.
  first(): Reply<T> {
    const { once } = this.meta;
    return once ? new Reply({ ...this.body, ...once }, this.meta) : this;
  }
}
const OPERATION = "agentforge:operation";
type Answer<O extends Operation> = O extends { readonly response: object }
  ? ResultOf<O> | Reply<ResultOf<O>>
  : void | Reply<unknown>;
type Handler<O extends Operation> = (call: Call<O>) => Answer<O> | Promise<Answer<O>>;
// The compiler refuses a handler whose input or answer differs from the operation's schemas.
export const Op = <const O extends Operation>(op: O) =>
  applyDecorators(
    SetMetadata(OPERATION, op),
    RequestMapping({ path: nestPath(op.path), method: RequestMethod[op.method] }),
    HttpCode(op.status),
  ) as <F extends Handler<O>>(
    target: object,
    key: string,
    method: TypedPropertyDescriptor<F>,
  ) => void;
export const Input = createParamDecorator(
  (_: unknown, host: ExecutionContext) => host.switchToHttp().getRequest<FastifyRequest>().call,
);
const operationOf = (host: ExecutionContext) =>
  Reflect.getMetadata(OPERATION, host.getHandler()) as Operation | undefined;
const ajv = formats(new Ajv({ allErrors: true, useDefaults: true, strictTypes: false }));
const compiled = new WeakMap<object, ValidateFunction>();
function validator(schema: object) {
  let v = compiled.get(schema);
  if (!v) compiled.set(schema, (v = ajv.compile(schema)));
  return v;
}
function closedObject(properties: Readonly<Record<string, Schema>>) {
  return { type: "object", additionalProperties: false, properties };
}
const shapes = new WeakMap<Operation, { params: object; query: object }>();
function shape(op: Operation) {
  let s = shapes.get(op);
  if (!s) {
    s = {
      params: closedObject(op.params ?? {}),
      query: closedObject(queryOf(op)),
    };
    shapes.set(op, s);
  }
  return s;
}
// Validation reports every error, so the amount of input it may look at is bounded first.
function bounded(value: unknown) {
  let left = 512;
  const queue: [unknown, number][] = [[value, 0]];
  for (let item; (item = queue.pop());) {
    const [v, depth] = item;
    if (!v || typeof v !== "object") continue;
    const members = Object.values(v);
    left -= members.length + 1;
    if (left < 0 || depth > 6) throw invalidField("");
    for (const m of members) queue.push([m, depth + 1]);
  }
}
function query(op: Operation, raw: Record<string, unknown>) {
  const { query: schema } = shape(op) as { query: { properties: Record<string, Schema> } };
  const out: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(raw)) {
    const type = Object.hasOwn(schema.properties, name) && schema.properties[name]!.type;
    if (!type && op.tolerant) continue;
    if (!type) throw new Problem("request.malformed");
    if (typeof value !== "string") throw invalidField("/" + name);
    out[name] =
      type === "integer" && /^-?\d{1,15}$/.test(value)
        ? Number(value)
        : type === "boolean" && /^(true|false)$/.test(value)
          ? value === "true"
          : value;
  }
  const valid = validator(schema);
  if (!valid(out)) throw validation(valid.errors ?? []);
  return out;
}
function body(op: Operation, req: FastifyRequest) {
  const type = req.headers["content-type"]?.split(";")[0]?.trim().toLowerCase();
  if (op.raw) {
    if (type !== "application/json") throw new Problem("request.unsupported_media_type");
    return;
  }
  if (!op.body) {
    const extra = req.body;
    if (extra && (typeof extra !== "object" || Object.keys(extra).length)) throw invalidField("");
    return;
  }
  if (type !== (op.form ? "application/x-www-form-urlencoded" : "application/json"))
    throw new Problem("request.unsupported_media_type");
  bounded(req.body);
  const valid = validator(op.body);
  if (!valid(req.body)) throw validation(valid.errors ?? []);
  return req.body;
}
export const etag = (revision: number) => '"' + revision + '"';
function revision(value: unknown) {
  if (value === undefined) throw new Problem("precondition.required");
  const m = typeof value === "string" && /^"([1-9]\d{0,8})"$/.exec(value);
  if (!m) throw invalidField("/If-Match");
  return Number(m[1]);
}
// A browser attaches the session cookie to requests that other sites cause. The token and the
// origin together prove that our own page made this one.
function csrf(req: FastifyRequest, principal: Principal, origin: string) {
  const token = req.headers["x-csrf-token"];
  const from = req.headers.origin;
  if (
    typeof token !== "string" ||
    !principal.csrf ||
    !same(token, principal.csrf) ||
    (from === undefined ? req.headers["sec-fetch-site"] !== "same-origin" : from !== origin)
  )
    throw new Problem("auth.csrf_invalid");
}
const recently = 15 * 60;
function recent({ authTime = 0, mfaAt = 0 }: Principal, now: number) {
  if (now / 1000 - Math.max(authTime, mfaAt) > recently)
    throw new Problem("auth.step_up_required", undefined, undefined, {
      reason: "sign_in_again",
      challenge: { maxAge: recently },
    });
}
export interface Rules {
  readonly auth: Authenticator;
  readonly origin: string;
  readonly callers: Limiter;
  readonly visitors: Limiter;
  readonly paging: Pick<Config, "cursor" | "cursorTtl">;
  readonly now: () => number;
  // Whether the platform has paused changes of customers. The administration has no such rule.
  readonly paused?: () => Promise<boolean>;
}
export class Pipeline implements CanActivate {
  constructor(private readonly rules: Rules) {}
  async canActivate(host: ExecutionContext) {
    const op = operationOf(host);
    if (!op) throw new Problem("resource.not_found");
    const req = host.switchToHttp().getRequest<FastifyRequest>();
    let principal: Principal | undefined, ticket: Buffer | undefined;
    if (op.access === "ticket") {
      ticket = ticketOf(req);
      if (!ticket) throw new Problem("auth.unauthenticated");
      const wait = this.rules.callers.hit("ticket " + ticket.toString("hex"));
      if (wait) throw slowDown(wait);
    } else if (op.access === "public") {
      if (!op.unmetered) {
        const wait = this.rules.visitors.hit(op.id + " " + req.ip);
        if (wait) throw slowDown(wait);
      }
      // Some public operations answer differently for someone who is signed in. A stale session
      // must not stop a visitor, so a refused credential counts as none.
      if (op.optionalUser) principal = await this.visitor(req);
    } else {
      principal = await this.rules.auth.authenticate(req, op.fresh);
      if (!principal) throw new Problem("auth.unauthenticated");
      if (op.access === "user" && principal.type !== "user") throw new Problem("auth.forbidden");
      const wait = this.rules.callers.hit(principal.id);
      if (wait) throw slowDown(wait);
    }
    if (principal?.via === "cookie" && unsafe(op.method))
      if (op.access !== "public") csrf(req, principal, this.rules.origin);
    if (op.access === "public" && unsafe(op.method) && !op.form)
      if (req.headers.origin !== undefined && req.headers.origin !== this.rules.origin)
        throw new Problem("auth.csrf_invalid");
    if (op.recent && principal) recent(principal, this.rules.now());
    const params = { ...(req.params as object) };
    const values = query(op, req.query as Record<string, unknown>);
    const { params: schema } = shape(op);
    const valid = validator(schema);
    if (!valid(params)) throw validation(valid.errors ?? []);
    const input = body(op, req);
    const call: Call = {
      op,
      principal: principal as Principal,
      ...(ticket ? { ticket } : {}),
      params,
      query: values as Call["query"],
      body: input as Call["body"],
      ...(op.idempotent ? { key: keyOf(req.headers["idempotency-key"]) } : {}),
      ...(op.revision ? { revision: revision(req.headers["if-match"]) } : {}),
      ctx: req.correlation,
      request: req,
    };
    const { cursor } = values as { cursor?: string };
    req.call =
      op.paged && cursor !== undefined
        ? { ...call, after: position(this.rules.paging, call).decode(cursor) }
        : call;
    // The last question, because it is the only one that costs a query.
    if (unsafe(op.method) && !op.always && (await this.rules.paused?.()))
      throw new Problem("service.unavailable", undefined, undefined, {
        reason: "maintenance",
        retryAfter: 60,
      });
    return true;
  }
  private async visitor(req: FastifyRequest) {
    try {
      return await this.rules.auth.authenticate(req);
    } catch (e) {
      if (e instanceof Problem && e.code.startsWith("auth.")) return;
      throw e;
    }
  }
}
// Copies only the members the contract names. A column added to a query can never reach a client
// by accident.
export function project(schema: unknown, value: unknown): unknown {
  const s = schema as {
    properties?: Record<string, unknown>;
    items?: unknown;
    anyOf?: unknown[];
  };
  if (value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return s.items ? value.map((v) => project(s.items, v)) : value;
  if (s.anyOf) return project(s.anyOf[0], value);
  if (!s.properties) return value;
  const out: Record<string, unknown> = {};
  for (const [k, member] of Object.entries(s.properties)) {
    const v = (value as Record<string, unknown>)[k];
    if (v !== undefined) out[k] = project(member, v);
  }
  return out;
}
export type Inspect = (op: Operation, body: unknown) => void;
export class Replies implements NestInterceptor {
  constructor(private readonly inspect?: Inspect) {}
  intercept(host: ExecutionContext, next: CallHandler) {
    const op = operationOf(host);
    if (!op) return next.handle();
    const http = host.switchToHttp();
    const req = http.getRequest<FastifyRequest>(),
      res = http.getResponse<FastifyReply>();
    return next.handle().pipe(
      map((value: unknown) => {
        const { body, meta } = value instanceof Reply ? value : new Reply(value);
        if (meta.cookies?.length) res.header("Set-Cookie", [...meta.cookies]);
        if (meta.replayed) res.header("Idempotent-Replayed", "true");
        if (!op.response) {
          if (meta.location) res.header("Location", meta.location);
          return undefined;
        }
        this.inspect?.(op, body);
        const out = project(op.response, body) as { id?: unknown; revision?: unknown };
        if (typeof out.revision === "number") res.header("ETag", etag(out.revision));
        if (op.status === 201)
          res.header(
            "Location",
            meta.location ?? req.url.split("?")[0] + "/" + encodeURIComponent(String(out.id)),
          );
        return out;
      }),
    );
  }
}
