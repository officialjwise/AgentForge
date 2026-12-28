// What the store's process says about itself. It verifies the whole of what it holds from time to time
// and not for each request, so this service has to know when that was last done.
import { read, type Json } from "./document";
export interface State {
  readonly vault: string;
  // How long the store gives a call, in milliseconds.
  readonly limit: number;
  // Whether it also takes what this service has to tell it.
  readonly listens: boolean;
  // Its word for itself as a whole. Only a store that says "ready" serves anybody.
  readonly word: Json | undefined;
  // When everything about an organization was last verified. Null: not since the store was started, or
  // the store does not call the organization "ready". It goes on giving the old time when it has closed
  // one, so the time alone says nothing.
  readonly verified: ReadonlyMap<string, number | null>;
  // The organizations that it refuses to serve, for example because a log has changed.
  readonly refused: ReadonlySet<string>;
}
const member = (value: Json, name: string): Json | undefined =>
  value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as { readonly [name: string]: Json })[name]
    : undefined;
// Undefined when it does not say what is needed. Members that this version does not know are no reason.
export function stateOf(output: Uint8Array): State | undefined {
  let said: Json;
  try {
    said = read(output);
  } catch {
    return;
  }
  const vault = member(said, "vault_id"),
    seconds = member(said, "time_limit_seconds"),
    tenants = member(said, "tenants");
  if (typeof vault !== "string" || typeof seconds !== "number" || !Array.isArray(tenants)) return;
  const verified = new Map<string, number | null>(),
    refused = new Set<string>();
  for (const tenant of tenants as readonly Json[]) {
    const id = member(tenant, "tenant_id"),
      word = member(tenant, "state"),
      at = member(tenant, "verified_at_utc");
    if (typeof id !== "string" || (at !== null && typeof at !== "string")) return;
    const time = at === null ? null : Date.parse(at);
    if (Number.isNaN(time)) return;
    // A word that this version does not know, or none, is no "ready" either.
    verified.set(id, word === "ready" ? time : null);
    if (word === "refusing") refused.add(id);
  }
  return {
    vault,
    limit: seconds * 1000,
    listens: member(said, "serves") === "reads_and_statements",
    word: member(said, "state"),
    verified,
    refused,
  };
}
