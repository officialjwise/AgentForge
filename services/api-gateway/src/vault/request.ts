// One request to the evidence store, signed for one attempt and for a few seconds. The store
// authenticates this service by the signature. Who asks and why is what this service attests.
import { randomBytes, sign } from "node:crypto";
import { described, isRequest, requestBytes, type Operation } from "./contract";
import { canonical, framed, queryHash, type Json } from "./document";
import type { Signer } from "./keys";
// How long the store accepts it. Provisional, for local development: the longest that the store takes
// unless somebody sets another limit there.
export const lifetime = 10_000;
export interface Asker {
  readonly type: "user" | "service";
  readonly id: string;
  // Opaque. A user always has one, a service never.
  readonly session_ref: string | null;
  readonly client_id: string;
  readonly auth_time_utc: string | null;
  readonly mfa: { readonly fresh: boolean; readonly method_class: string } | null;
}
export interface Question {
  readonly operation: Operation;
  readonly tenant_id: string;
  readonly case_id: string;
  readonly scope_version: string;
  readonly scope_digest: string;
  readonly principal: Asker;
  readonly decision: {
    readonly decision_id: string;
    readonly policy_version: string;
    readonly approval_id: string | null;
  };
  readonly purpose: string;
  readonly reason: string | null;
  readonly correlation_id: string;
  readonly access_id: string;
  // The same for every attempt of one access.
  readonly idempotency_key: string;
  readonly attempt: number;
  readonly query: { readonly [name: string]: Json };
}
// As the contract writes a moment: no zero at the end of a fraction.
export const utc = (at: number) => new Date(at).toISOString().replace(/\.?0+Z$/, "Z");
// The moment and the nonce are parameters for the tests alone.
export function signed(
  vault: string,
  by: Signer,
  asked: Question,
  now = Date.now(),
  nonce = randomBytes(16),
): Buffer {
  const request = {
    access_request_version: "1",
    audience: vault,
    service_id: by.service,
    ...asked,
    query_hash: queryHash(asked.query),
    issued_at_utc: utc(now),
    expires_at_utc: utc(now + lifetime),
    nonce: nonce.toString("base64url"),
    key_id: by.id,
    alg: "ed25519",
  };
  const text = canonical(request as unknown as Json);
  const value = sign(null, framed("agentforge/evidence/v1/sig/access-request", text), by.key);
  const signature = { key_id: by.id, alg: "ed25519", value: value.toString("base64url") };
  const document = { request, signature };
  // The store would refuse it, and its refusal could not say what is wrong. Neither does this.
  const query = described(asked.operation).query;
  if (!isRequest(document) || !query(asked.query)) throw Error("Not a request of the contract");
  const bytes = Buffer.from(canonical(document as unknown as Json));
  if (bytes.length > requestBytes) throw Error("A request over the limit of the contract");
  return bytes;
}
