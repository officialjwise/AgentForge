import { matrix } from "../authz/engine";
import type { Code } from "../common/errors/problem";
import { limits } from "../config/config";
import { type Infer, type Schema } from "./schema";
// Who may call an operation before any resource is looked at:
// public: no credential; user: a signed-in person; principal: a person or a service identity;
// ticket: a member of staff of the platform, with an access to one customer's content.
export type Access = "public" | "user" | "principal" | "ticket";
export interface Operation {
  readonly id: string;
  readonly method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
  readonly path: string;
  readonly tag: string;
  readonly summary: string;
  readonly description?: string;
  readonly access: Access;
  // An action of the permission matrix. Without one the operation concerns only the caller.
  readonly action?: string;
  // Actions of the platform matrix, any of which opens the operation. Only the administration API has
  // them. Which one applies can depend on what is asked for.
  readonly duty?: string | readonly string[];
  readonly status: 200 | 201 | 202 | 204 | 302;
  readonly params?: Readonly<Record<string, Schema>>;
  readonly query?: Readonly<Record<string, Schema>>;
  readonly body?: Schema;
  readonly form?: boolean;
  // The handler gets the text of the body as it came and checks all of it by itself. For programs of the
  // platform only, because nothing here looks at what is in it.
  readonly raw?: boolean;
  readonly response?: Schema;
  readonly paged?: boolean;
  readonly idempotent?: boolean;
  readonly revision?: boolean;
  // Changes who belongs to an organization or what they may do. Such requests run one at a time
  // per organization, and the caller's roles are read once their turn has come.
  readonly exclusive?: boolean;
  // Says something about the request to agree to a step that the path names. The request is held first and
  // the organization after it, and the caller's session, roles and second factor are judged once their turn
  // has come. So two votes come one after the other, and a role that is taken away counts before the vote.
  readonly votes?: boolean;
  // Sets or clears a cookie.
  readonly cookies?: boolean;
  // A public operation that also recognizes a signed-in visitor.
  readonly optionalUser?: boolean;
  // A public operation without the per-address budget, such as a health check.
  readonly unmetered?: boolean;
  // Only a service can be allowed to call it, so a browser session is no way in.
  readonly serviceOnly?: boolean;
  // The caller must have proved who they are within the last 15 minutes.
  readonly recent?: boolean;
  // Asks the identity provider again whether the session still exists, instead of relying on an
  // answer from a moment ago.
  readonly fresh?: boolean;
  // Open to someone with a role in any case of the organization. The handler shows only those cases.
  readonly anyCase?: boolean;
  // About cases from the time when the organization was somebody's personal workspace, which stay
  // closed until their handover. For every other operation they do not exist.
  readonly historical?: boolean;
  // Skips query members it does not know. OAuth asks this of a callback address.
  readonly tolerant?: boolean;
  // Also works while the platform has paused changes: it ends an access, or changes nothing.
  readonly always?: boolean;
  // Nothing can fill the answer yet, so its members may still change.
  readonly provisional?: boolean;
  readonly errors?: readonly Code[];
}
export const paging = {
  limit: { type: "integer", minimum: 1, maximum: limits.maxPage, default: limits.page },
  cursor: { type: "string", maxLength: 512 },
} as const;
// Everything an operation accepts after the question mark. A list may set its own bound for the
// cursor.
export const queryOf = (op: Operation): Readonly<Record<string, Schema>> => ({
  ...op.query,
  ...(op.paged ? { ...paging, ...op.query } : {}),
});
type Fields<T> =
  T extends Readonly<Record<string, Schema>>
    ? { [K in keyof T]: Infer<T[K]> }
    : Record<never, never>;
export type ParamsOf<O> = O extends { readonly params: infer P } ? Fields<P> : Record<never, never>;
export type QueryOf<O> = (O extends { readonly query: infer Q }
  ? Partial<Fields<Q>>
  : Record<never, never>) &
  (O extends { readonly paged: true } ? { limit: number; cursor?: string } : Record<never, never>);
export type BodyOf<O> = O extends { readonly body: infer B } ? Infer<B> : undefined;
export type ResultOf<O> = O extends { readonly response: infer R } ? Infer<R> : undefined;
export const unsafe = (method: string) => method !== "GET" && method !== "HEAD";
// Every error an operation can answer with. The contract publishes this list, and the tests hold
// every answer to it.
export function codesOf(op: Operation) {
  const codes = new Set<Code>(["request.malformed", "rate_limit.exceeded", "internal.error"]);
  const add = (when: unknown, ...more: Code[]) => {
    if (when) for (const c of more) codes.add(c);
  };
  // Also for a body where none belongs.
  add(op.params || op.query || op.paged || unsafe(op.method), "request.validation_failed");
  add(unsafe(op.method), "request.too_large");
  add(op.body || op.raw, "request.unsupported_media_type");
  add(unsafe(op.method) && !op.form, "auth.csrf_invalid");
  add(op.access !== "public", "auth.unauthenticated", "auth.session_revoked");
  add(op.access === "user" || op.action, "auth.forbidden");
  add(op.action, "resource.not_found", "tenant.suspended", "auth.step_up_required");
  // Refused because of who governs the organization, whatever the caller's role is.
  const asked = (op.action && matrix.actions[op.action]?.conditions) || [];
  add(asked.includes("managed_organization"), "policy.denied");
  add(asked.includes("personal_owner_gone"), "policy.denied");
  add(op.recent, "auth.step_up_required");
  if (op.duty) {
    const { params = {} } = op;
    add(true, "auth.forbidden");
    add(Object.keys(params).length, "resource.not_found");
    // Whatever changes something is governed: it needs a recent second factor and can be refused by
    // a rule that has nothing to do with the caller's roles.
    add(unsafe(op.method), "auth.step_up_required", "policy.denied", "resource.not_found");
    add(unsafe(op.method), "policy.self_elevation", "policy.separation_of_duties");
    add(unsafe(op.method), "resource.conflict");
  }
  // The administration has no pause: somebody has to end it.
  add(unsafe(op.method) && !op.always && !op.path.startsWith("/admin/"), "service.unavailable");
  add(op.access === "ticket", "approval.invalid", "tenant.suspended");
  add(op.access === "ticket" && op.params, "resource.not_found");
  add(op.idempotent, "precondition.required", "idempotency.key_reused", "idempotency.in_progress");
  add(op.revision, "precondition.required", "precondition.failed");
  add(!op.unmetered, "dependency.unavailable");
  add(true, ...(op.errors ?? []));
  return [...codes].sort();
}
export const nestPath = (path: string) => path.slice(1).replace(/\{(\w+)\}/g, ":$1");
// Fails at start-up, so a route that breaks a rule never serves a request.
export function check(operations: readonly Operation[]) {
  const ids = new Set<string>(),
    routes = new Set<string>();
  for (const o of operations) {
    const at = "Operation " + o.id + ": ";
    const route = o.method + " " + o.path.replace(/\{\w+\}/g, "{}");
    if (ids.has(o.id) || routes.has(route)) throw Error(at + "duplicate");
    ids.add(o.id);
    routes.add(route);
    const params = [...o.path.matchAll(/\{(\w+)\}/g)].map((m) => m[1]!);
    if (params.join() !== Object.keys(o.params ?? {}).join()) throw Error(at + "path parameters");
    if (o.paged && (o.method !== "GET" || !o.response)) throw Error(at + "paging");
    if (o.revision && !["PATCH", "PUT", "DELETE", "POST"].includes(o.method))
      throw Error(at + "revision");
    if (o.status === 204 && o.response) throw Error(at + "204 has no body");
    if (o.path.includes("{org_id}") && !o.action && !o.duty) throw Error(at + "needs an action");
    if (o.access === "public" && o.action) throw Error(at + "a public operation has no action");
    if (o.method === "GET" && (o.idempotent || o.body)) throw Error(at + "GET has no effects");
    if (o.exclusive && !o.path.includes("{org_id}")) throw Error(at + "exclusive in what");
    if (o.votes && (o.exclusive || !o.path.includes("{approval_id}")))
      throw Error(at + "a vote is about one request");
    if (o.anyCase && (!o.path.includes("{org_id}") || o.path.includes("{case_id}")))
      throw Error(at + "any case of what");
    if (o.historical !== (o.path.includes("/historical-cases") || undefined))
      throw Error(at + "historical cases");
    if (o.fresh && o.access === "public") throw Error(at + "a public operation has no session");
    if (o.raw && (o.body || !o.path.startsWith("/policy/v1/")))
      throw Error(at + "only programs that ask about a step send a text of their own");
    if (o.duty && (o.action || o.access !== "user")) throw Error(at + "a duty belongs to staff");
    if ((o.access === "ticket") !== o.path.startsWith("/support/v1/"))
      throw Error(at + "a ticket opens the addresses under /support/v1, and nothing else does");
    if (o.access === "ticket" && o.method !== "GET") throw Error(at + "support only reads");
  }
  return operations;
}
