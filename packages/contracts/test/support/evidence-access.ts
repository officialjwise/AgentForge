import { createHash, createPublicKey, verify } from "node:crypto";

// The evidence access interface, written in TypeScript from evidence-access-v1.md, independently of
// the C++ library (nothing here calls it). It exists to cross-check the golden vectors. It is a
// test reference, not a client: a client that reads untrusted bytes needs a strict parser that
// refuses duplicate member names, which JSON.parse does not.

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
export type JsonObject = { [key: string]: Json };

export function asObject(value: Json | undefined): JsonObject {
  if (value === null || value === undefined || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("expected a JSON object");
  }
  return value;
}

export function asString(value: Json | undefined): string {
  if (typeof value !== "string") {
    throw new Error("expected a JSON string");
  }
  return value;
}

export function asArray(value: Json | undefined): Json[] {
  if (!Array.isArray(value)) {
    throw new Error("expected a JSON array");
  }
  return value;
}

// ---- agentforge-jcs-1 and the tagged framing (ADR-0024) ------------------------------------------

export function canonicalize(value: Json): string {
  if (typeof value === "number") {
    if (!Number.isSafeInteger(value)) {
      throw new Error("not a safe-range integer");
    }
    return JSON.stringify(value === 0 ? 0 : value);
  }
  if (Array.isArray(value)) {
    return `[${value.map(canonicalize).join(",")}]`;
  }
  if (value !== null && typeof value === "object") {
    const names = Object.keys(value).sort();
    return `{${names.map((name) => `${JSON.stringify(name)}:${canonicalize(value[name] ?? null)}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

export function framed(tag: string, message: string | Buffer): Buffer {
  const tagBytes = Buffer.from(tag, "ascii");
  const body = typeof message === "string" ? Buffer.from(message, "utf8") : message;
  const tagLength = Buffer.alloc(4);
  tagLength.writeUInt32BE(tagBytes.length);
  const bodyLength = Buffer.alloc(8);
  bodyLength.writeBigUInt64BE(BigInt(body.length));
  return Buffer.concat([tagLength, tagBytes, bodyLength, body]);
}

export function taggedHash(tag: string, message: string | Buffer): string {
  return `sha256:${createHash("sha256").update(framed(tag, message)).digest("hex")}`;
}

export const scopeDigest = (scope: Json): string =>
  taggedHash("agentforge/evidence/v1/case-scope", canonicalize(scope));
export const queryHash = (query: Json): string =>
  taggedHash("agentforge/evidence/v1/access-query", canonicalize(query));

export function signatureValid(request: Json, value: string, publicKey: string): boolean {
  const key = createPublicKey({
    key: { kty: "OKP", crv: "Ed25519", x: publicKey },
    format: "jwk",
  });
  const message = framed("agentforge/evidence/v1/sig/access-request", canonicalize(request));
  return verify(null, message, key, Buffer.from(value, "base64url"));
}

// ---- Time: nanoseconds since the epoch, or undefined for a date that does not exist ---------------

export function instant(text: string): bigint | undefined {
  const match = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{1,9}))?Z$/.exec(text);
  if (match?.[1] === undefined) {
    return undefined;
  }
  const milliseconds = Date.parse(`${match[1]}Z`);
  // Date.parse accepts 30 February and rolls it over; the round trip shows it.
  if (Number.isNaN(milliseconds) || new Date(milliseconds).toISOString() !== `${match[1]}.000Z`) {
    return undefined;
  }
  return BigInt(milliseconds) * 1_000_000n + BigInt((match[2] ?? "").padEnd(9, "0"));
}

// ---- What a schema cannot express -------------------------------------------------------------------

const MAX_U64 = 18_446_744_073_709_551_615n;
const isU64 = (text: string) => BigInt(text) <= MAX_U64;
const ascending = (values: string[]) =>
  values.every((value, index) => index === 0 || (values[index - 1] ?? "") < value);

/** The rules case-scope.v1 states beyond its schema. The document already satisfies the schema. */
export function caseScopeRulesHold(document: JsonObject): boolean {
  const scope = asObject(document.scope);
  const from = scope.ingest_from_utc === null ? null : instant(asString(scope.ingest_from_utc));
  const until = scope.ingest_until_utc === null ? null : instant(asString(scope.ingest_until_utc));
  if (from === undefined || until === undefined) {
    return false;
  }
  if (from !== null && until !== null && until <= from) {
    return false;
  }
  const ranges = scope.evidence_ranges === null ? [] : asArray(scope.evidence_ranges).map(asObject);
  let previousLast = "";
  for (const range of ranges) {
    const first = asString(range.first_evidence_id);
    const last = asString(range.last_evidence_id);
    if (last < first || first <= previousLast) {
      return false;
    }
    previousLast = last;
  }
  return (
    isU64(asString(document.scope_version)) && ascending(asArray(scope.source_ids).map(asString))
  );
}

/** The rules access-request.v1 states beyond its schema, apart from the query and the signature. */
export function requestRulesHold(document: JsonObject): boolean {
  const request = asObject(document.request);
  const signature = asObject(document.signature);
  const principal = asObject(request.principal);
  const issued = instant(asString(request.issued_at_utc));
  const expires = instant(asString(request.expires_at_utc));
  const user = principal.type === "user";
  if (signature.key_id !== request.key_id || signature.alg !== request.alg) return false;
  if (!asString(principal.id).startsWith(user ? "usr_" : "svc_")) return false;
  if (user !== (principal.session_ref !== null)) return false;
  if (user && principal.auth_time_utc === null) return false;
  if (
    principal.auth_time_utc !== null &&
    instant(asString(principal.auth_time_utc)) === undefined
  ) {
    return false;
  }
  if (issued === undefined || expires === undefined || expires <= issued) return false;
  return isU64(asString(request.scope_version));
}

/** Two version numbers, the first at most the last. */
function rangeHolds(range: JsonObject): boolean {
  const [first, last] = [asString(range.first), asString(range.last)];
  return isU64(first) && isU64(last) && BigInt(first) <= BigInt(last);
}

/** The rules of each operation's query beyond its schema. */
export function queryRulesHold(request: JsonObject): boolean {
  const query = asObject(request.query);
  switch (request.operation) {
    case "evidence.list": {
      const [from, until] = [query.ingest_from_utc, query.ingest_until_utc].map((bound) =>
        bound === null ? null : instant(asString(bound)),
      );
      if (from === undefined || until === undefined) return false;
      if (from !== null && until !== null && until <= from) return false;
      return [query.source_ids, query.event_types].every(
        (filter) => filter === null || ascending(asArray(filter).map(asString)),
      );
    }
    case "custody.record_access":
      return (
        ascending(asArray(query.evidence_ids).map(asString)) &&
        instant(asString(query.occurred_at_utc)) !== undefined
      );
    case "custody.record_outcome":
      return instant(asString(query.observed_at_utc)) !== undefined;
    case "case_scope.register": {
      const scope = asObject(query.case_scope);
      const superseded = query.resolution === null ? null : asObject(query.resolution).superseded;
      return (
        caseScopeRulesHold(scope) &&
        (superseded === null || rangeHolds(asObject(superseded))) &&
        scope.tenant_id === request.tenant_id &&
        scope.case_id === request.case_id &&
        scope.scope_version === request.scope_version &&
        scopeDigest(scope) === request.scope_digest
      );
    }
    default:
      return true;
  }
}

// Is this result of case_scope.confirm_sources about the scope that the caller asked with? If not,
// the caller learned nothing (evidence-access-v1.md, section 6, rule 6).
export function confirmationIsAbout(scope: JsonObject, result: JsonObject): boolean {
  const registered = asObject(result.registered);
  const answered = asArray(result.sources).map((source) => asString(asObject(source).source_id));
  const named = asArray(asObject(scope.scope).source_ids).map(asString);
  return (
    registered.scope_version === scope.scope_version &&
    registered.scope_digest === scopeDigest(scope) &&
    answered.length === named.length &&
    answered.every((source, index) => source === named[index])
  );
}

// ---- Scope registration (evidence-access-v1.md, section 5) ---------------------------------------

interface Version {
  version: bigint;
  digest: string;
  status: string;
  purpose: string;
  resolution: string; // canonical, "null" when none
}

export interface CaseState {
  tenant: string;
  versions: Version[];
  conflict: string | null;
}

export interface RegistrationAnswer {
  action: "append" | "acknowledge" | "record_conflict" | "refuse";
  code: string | null;
  registered: bigint | null;
  alert: boolean;
}

const lastOf = (state: CaseState): Version => {
  const last = state.versions.at(-1);
  if (last === undefined) throw new Error("a registered case has a version");
  return last;
};

export function decideRegistration(
  state: CaseState | undefined,
  scope: JsonObject,
  resolution: Json,
): RegistrationAnswer {
  const answer = (
    action: RegistrationAnswer["action"],
    code: string | null = null,
    registered: bigint | null = null,
    alert = false,
  ): RegistrationAnswer => ({ action, code, registered, alert });
  const version = BigInt(asString(scope.scope_version));
  if (state === undefined) {
    if (version !== 1n) return answer("refuse", "scope_version_unregistered");
    return resolution === null ? answer("append") : answer("refuse", "request_invalid");
  }
  if (state.tenant !== scope.tenant_id) return answer("refuse", "not_found", null, true);
  const last = lastOf(state);
  const digest = scopeDigest(scope);
  const known = state.versions.find((entry) => entry.version === version);
  const repeat =
    known?.digest === digest &&
    (resolution === null || known.resolution === canonicalize(resolution));
  if (last.status === "revoked") {
    return repeat ? answer("acknowledge") : answer("refuse", "scope_revoked", last.version);
  }
  if (state.conflict !== null) {
    const stated = resolution === null ? null : asObject(resolution);
    const skipped =
      version - last.version > 1n
        ? { first: String(last.version + 1n), last: String(version - 1n) }
        : null;
    const resolves =
      stated !== null &&
      stated.conflict_id === state.conflict &&
      version > last.version &&
      canonicalize(stated.superseded ?? null) === canonicalize(skipped);
    return resolves ? answer("append") : answer("refuse", "scope_conflict", last.version);
  }
  if (repeat) return answer("acknowledge");
  if (known !== undefined) {
    return known.digest === digest
      ? answer("refuse", "request_invalid", last.version)
      : answer("record_conflict", "scope_conflict", last.version);
  }
  if (version < last.version) return answer("refuse", "scope_stale", last.version);
  if (version > last.version + 1n) {
    return answer("refuse", "scope_version_unregistered", last.version);
  }
  return resolution === null ? answer("append") : answer("refuse", "request_invalid", last.version);
}

export function afterAppend(
  state: CaseState | undefined,
  scope: JsonObject,
  resolution: Json,
): CaseState {
  return {
    tenant: asString(scope.tenant_id),
    versions: [
      ...(state?.versions ?? []),
      {
        version: BigInt(asString(scope.scope_version)),
        digest: scopeDigest(scope),
        status: asString(scope.status),
        purpose: asString(scope.purpose),
        resolution: canonicalize(resolution),
      },
    ],
    conflict: null,
  };
}

export interface ReadAnswer {
  code: string | null;
  registered: bigint | null;
  recordConflict: boolean;
}

export function checkReadScope(
  state: CaseState | undefined,
  tenant: string,
  version: bigint,
  digest: string,
  purpose: string,
): ReadAnswer {
  if (state === undefined || state.tenant !== tenant) {
    return { code: "case_not_registered", registered: null, recordConflict: false };
  }
  const last = lastOf(state);
  const refused = (code: string, recordConflict = false): ReadAnswer => ({
    code,
    registered: last.version,
    recordConflict,
  });
  if (last.status === "revoked") return refused("scope_revoked");
  if (state.conflict !== null) return refused("scope_conflict");
  if (version < last.version) return refused("scope_stale");
  if (version > last.version) return refused("scope_version_unregistered");
  if (digest !== last.digest) return refused("scope_conflict", true);
  if (purpose !== last.purpose) return refused("scope_outside_case");
  return { code: null, registered: null, recordConflict: false };
}
