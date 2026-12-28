import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import Ajv2020 from "ajv/dist/2020";
import { describe, expect, it } from "vitest";
import {
  afterAppend,
  asArray,
  asObject,
  asString,
  canonicalize,
  caseScopeRulesHold,
  checkReadScope,
  confirmationIsAbout,
  decideRegistration,
  instant,
  queryHash,
  queryRulesHold,
  requestRulesHold,
  scopeDigest,
  signatureValid,
  type CaseState,
  type Json,
  type JsonObject,
} from "./support/evidence-access";

// Evidence access interface (Phase 2B): the golden vectors in fixtures/evidence-access/, written by
// native/evidence-integrity/tools/evidence_access_vectors.cpp, recomputed here from the protocol
// text. Limits of this check: both sides were written from the same document by the same project,
// so a rule that is wrong in the document is wrong in both. It tests contracts and pure rules. It
// says nothing about a running vault: none exists yet.

const contractsDir = fileURLToPath(new URL("..", import.meta.url));
const fixturesDir = join(contractsDir, "fixtures", "evidence-access");
const schemasDir = join(contractsDir, "schemas", "evidence-access");

const readJson = (path: string): Json => JSON.parse(readFileSync(path, "utf8")) as Json;
const schemaFile = (name: string): JsonObject => asObject(readJson(join(schemasDir, name)));

function vectors(...parts: string[]): [string, JsonObject][] {
  const dir = join(fixturesDir, ...parts);
  const names = readdirSync(dir).sort();
  expect(names.length).toBeGreaterThan(0);
  return names.map((name) => [name.replace(/\.json$/, ""), asObject(readJson(join(dir, name)))]);
}

const ajv = new Ajv2020({ allErrors: true, strict: true, allowUnionTypes: true });
const requestSchema = schemaFile("access-request.v1.schema.json");
const responseSchema = schemaFile("access-response.v1.schema.json");
const scopeSchema = schemaFile("case-scope.v1.schema.json");
const envelopeSchema = asObject(
  readJson(join(contractsDir, "schemas", "evidence", "envelope.v1.schema.json")),
);
for (const schema of [requestSchema, responseSchema, scopeSchema, envelopeSchema]) {
  ajv.addSchema(schema);
}
const requestUrn = asString(requestSchema.$id);
const responseUrn = asString(responseSchema.$id);
const operations = asObject(schemaFile("operations.json").operations);
const errorCodes = asObject(schemaFile("error-codes.json").error_codes);

function valid(ref: string, value: Json): boolean {
  const validate = ajv.getSchema(ref);
  if (validate === undefined) throw new Error(`no schema ${ref}`);
  return validate(value) === true;
}

describe("evidence access registries", () => {
  it("name a query definition for every operation, and nothing else", () => {
    const definitions = Object.keys(asObject(requestSchema.$defs)).filter((name) =>
      name.endsWith("_query"),
    );
    const named = Object.values(operations).map((entry) => asString(asObject(entry).query));
    expect([...named].sort()).toEqual(definitions.sort());
    const results = new Set(
      Object.values(operations).map((entry) => asString(asObject(entry).result)),
    );
    expect([...results].sort()).toEqual(
      Object.keys(asObject(responseSchema.$defs))
        .filter((name) => name.endsWith("_result"))
        .sort(),
    );
    const pattern = new RegExp(
      asString(
        asObject(
          asObject(asObject(asObject(requestSchema.properties).request).properties).operation,
        ).pattern,
      ),
    );
    for (const name of Object.keys(operations)) expect(name).toMatch(pattern);
  });

  it("state for every error how it is recorded, whether to retry and the exit code", () => {
    for (const [code, entry] of Object.entries(errorCodes)) {
      const { meaning, recorded_as, retry, exit_code } = asObject(entry);
      expect(code).toMatch(/^[a-z][a-z0-9_]*$/);
      expect(asString(meaning).length).toBeGreaterThan(0);
      expect(["rejection_log", "release_refused", "none"]).toContain(recorded_as);
      expect(["never", "new_attempt", "after_sync", "after_resolution"]).toContain(retry);
      expect([3, 4, 5]).toContain(exit_code);
    }
  });

  it("repeat case-scope.v1 inside the request schema without a difference", () => {
    const { $schema, $id, title, description, $comment, ...body } = scopeSchema;
    expect([$schema, $id, title, description, $comment].every((v) => typeof v === "string")).toBe(
      true,
    );
    expect(asObject(requestSchema.$defs).case_scope).toEqual(body);
  });
});

describe("case scope vectors", () => {
  it.each(vectors("case-scope", "valid"))("%s: canonical form and digest", (_name, vector) => {
    const scope = asObject(vector.case_scope);
    expect(valid(asString(scopeSchema.$id), scope)).toBe(true);
    expect(caseScopeRulesHold(scope)).toBe(true);
    expect(canonicalize(scope)).toBe(vector.canonical);
    expect(scopeDigest(scope)).toBe(vector.scope_digest);
  });

  it.each(vectors("case-scope", "invalid"))("%s is refused", (_name, vector) => {
    const scope = asObject(vector.case_scope);
    const schemaAccepts = valid(asString(scopeSchema.$id), scope);
    expect(schemaAccepts).toBe(!vector.schema_rejects);
    expect(schemaAccepts && caseScopeRulesHold(scope)).toBe(false);
  });
});

interface TrustedKey {
  service: string;
  publicKey: string;
  from: bigint;
  until: bigint | null;
  revoked: boolean;
  testOnly: boolean;
}

function time(value: Json | undefined): bigint {
  const parsed = instant(asString(value));
  if (parsed === undefined) throw new Error("not a time");
  return parsed;
}

const trustedKeys = new Map<string, TrustedKey>(
  asArray(asObject(readJson(join(fixturesDir, "access-request", "keys.json"))).keys).map(
    (entry) => {
      const key = asObject(entry);
      const publicKey = asString(key.public_key);
      // key_id is derived from the algorithm and the key, never trusted as given (ADR-0025).
      const input = Buffer.concat([
        Buffer.from("ed25519\0", "ascii"),
        Buffer.from(publicKey, "base64url"),
      ]);
      const tag = Buffer.from("agentforge/evidence/v1/key-id", "ascii");
      const lengths = [Buffer.alloc(4), Buffer.alloc(8)] as const;
      lengths[0].writeUInt32BE(tag.length);
      lengths[1].writeBigUInt64BE(BigInt(input.length));
      const digest = createHash("sha256")
        .update(Buffer.concat([lengths[0], tag, lengths[1], input]))
        .digest("hex");
      expect(key.key_id).toBe(`kid_${digest}`);
      return [
        `kid_${digest}`,
        {
          service: asString(key.service_id),
          publicKey,
          from: time(key.valid_from_utc),
          until: key.valid_until_utc === null ? null : time(key.valid_until_utc),
          revoked: key.revoked_at_utc !== null,
          testOnly: key.test_only === true,
        },
      ];
    },
  ),
);

// The checks of evidence-access-v1.md section 4, in its order.
function verifyRequest(text: string, policy: JsonObject, receivedAt: bigint): string {
  let document: Json;
  try {
    document = JSON.parse(text) as Json;
    // The vectors' documents are canonical, so a duplicate member shows as a difference.
    if (canonicalize(document) !== text) return "request_invalid";
  } catch {
    return "request_invalid";
  }
  if (!valid(requestUrn, document) || !requestRulesHold(asObject(document))) {
    return "request_invalid";
  }
  const request = asObject(asObject(document).request);
  const key = trustedKeys.get(asString(request.key_id));
  if (
    key === undefined ||
    key.service !== request.service_id ||
    (key.testOnly && policy.allow_test_keys !== true) ||
    key.revoked ||
    receivedAt < key.from ||
    (key.until !== null && receivedAt >= key.until) ||
    !signatureValid(request, asString(asObject(asObject(document).signature).value), key.publicKey)
  ) {
    return "caller_not_authenticated";
  }
  const second = 1_000_000_000n;
  const issued = time(request.issued_at_utc);
  const expires = time(request.expires_at_utc);
  if (
    request.audience !== policy.vault_id ||
    expires > issued + BigInt(Number(policy.request_max_lifetime_seconds)) * second ||
    issued > receivedAt + BigInt(Number(policy.clock_skew_allowance_seconds)) * second
  ) {
    return "request_invalid";
  }
  if (receivedAt >= expires) return "request_expired";
  const query = asObject(request.query);
  if (queryHash(query) !== request.query_hash) return "request_invalid";
  const operation = operations[asString(request.operation)];
  if (operation === undefined) return "operation_unsupported";
  const definition = `${requestUrn}#/$defs/${asString(asObject(operation).query)}`;
  return valid(definition, query) && queryRulesHold(request) ? "accepted" : "request_invalid";
}

describe("access request vectors", () => {
  it.each(vectors("access-request", "valid"))("%s: canonical forms and hash", (_name, vector) => {
    const request = asObject(asObject(vector.document).request);
    expect(canonicalize(request)).toBe(vector.canonical_request);
    expect(canonicalize(asObject(request.query))).toBe(vector.canonical_query);
    expect(queryHash(asObject(request.query))).toBe(request.query_hash);
  });

  it("cover every operation of the registry", () => {
    const covered = new Set(
      vectors("access-request", "valid").map(([, vector]) =>
        asString(asObject(asObject(vector.document).request).operation),
      ),
    );
    expect([...covered].sort()).toEqual(Object.keys(operations).sort());
  });

  it.each(vectors("access-request", "verification"))("%s: same outcome", (_name, vector) => {
    const outcome = verifyRequest(
      asString(vector.document_text),
      asObject(vector.policy),
      time(vector.received_at_utc),
    );
    expect(outcome).toBe(vector.expected);
    if (outcome !== "accepted") expect(Object.keys(errorCodes)).toContain(outcome);
  });
});

const OWN = ["access_id", "attempt", "operation"] as const;

// What a caller checks before it uses a response (evidence-access-v1.md, section 6). A false answer
// is treated like exit code 1. request: what the caller sent.
function usable(response: JsonObject, exitCode: number, request: JsonObject): boolean {
  if (!valid(responseUrn, response)) return false;
  const echoed = OWN.every((name) => response[name] === request[name]);
  if (response.status === "refused") {
    const registered = errorCodes[asString(asObject(response.error).code)];
    const codeFits =
      registered === undefined
        ? [3, 4, 5].includes(exitCode)
        : asObject(registered).exit_code === exitCode;
    return codeFits && (echoed || OWN.every((name) => response[name] === null));
  }
  if (exitCode !== 0 || !echoed) return false;
  const operation = operations[asString(response.operation)];
  if (operation === undefined) return false;
  const { kind, result } = asObject(operation);
  if (kind === "read" && response.custody_id === null) return false;
  const body = asObject(response.result);
  if (!valid(`${responseUrn}#/$defs/${asString(result)}`, body)) return false;
  const items = body.items === undefined ? [body.item] : asArray(body.items);
  return items
    .filter((item) => item !== undefined)
    .every((item) => valid(asString(envelopeSchema.$id), asObject(item).envelope ?? null));
}

// The exit code and the request that belong to a vector's response.
function callOf(response: JsonObject): { exitCode: number; request: JsonObject } {
  const code = response.error === null ? undefined : asObject(response.error).code;
  const exitCode = code === undefined ? 0 : asObject(errorCodes[asString(code)]).exit_code;
  const request =
    response.access_id === null
      ? { access_id: "acc_01j0000000e008000000000001", attempt: 1, operation: "evidence.get" }
      : response;
  return { exitCode: Number(exitCode), request };
}
const validResponse = (name: string): JsonObject =>
  asObject(
    vectors("access-response", "valid").find(([candidate]) => candidate === name)?.[1].response,
  );

describe("access response vectors", () => {
  it.each(vectors("access-response", "valid"))("%s is usable", (_name, vector) => {
    const response = asObject(vector.response);
    const { exitCode, request } = callOf(response);
    expect(usable(response, exitCode, request)).toBe(true);
    if (response.error !== null) {
      expect(Object.keys(errorCodes)).toContain(asObject(response.error).code);
    }
    // Every other exit code contradicts the document, a crash included.
    for (const other of [0, 1, 2, 3, 4, 5, 137].filter((code) => code !== exitCode)) {
      expect(usable(response, other, request), `exit code ${other}`).toBe(false);
    }
  });

  it("only the caller's own request, or none at all in a refusal, is answered", () => {
    const served = validResponse("evidence-get");
    const refused = validResponse("refused-scope-stale");
    for (const change of [
      { access_id: "acc_01j0000000e008000000000009" },
      { attempt: 2 },
      { operation: "evidence.list" },
    ]) {
      expect(usable(served, 0, { ...served, ...change })).toBe(false);
      expect(usable(refused, 3, { ...refused, ...change })).toBe(false);
    }
    // Null in some of the three only: neither an echo nor an unauthenticated refusal.
    expect(usable({ ...refused, access_id: null }, 3, refused)).toBe(false);
    expect(usable({ ...refused, access_id: null, attempt: null }, 3, refused)).toBe(false);
  });

  it("a refusal with a code of a later registry is still a refusal", () => {
    const response = validResponse("refused-scope-stale");
    const later = { ...response, error: { code: "a_later_code", registered_scope_version: null } };
    expect(Object.keys(errorCodes)).not.toContain("a_later_code");
    for (const exitCode of [3, 4, 5]) expect(usable(later, exitCode, response)).toBe(true);
    for (const exitCode of [0, 1, 2]) expect(usable(later, exitCode, response)).toBe(false);
  });

  it("a confirmation counts only for exactly the scope that was asked about", () => {
    const register = vectors("access-request", "valid").find(
      ([name]) => name === "case-scope-register",
    );
    const query = asObject(asObject(asObject(register?.[1].document).request).query);
    const scope = asObject(query.case_scope);
    const result = asObject(validResponse("case-scope-confirm-sources").result);
    const sources = asArray(result.sources);
    const registered = asObject(result.registered);
    expect(confirmationIsAbout(scope, result)).toBe(true);
    for (const change of [
      { registered: { ...registered, scope_version: "2" } },
      { registered: { ...registered, scope_digest: `sha256:${"0".repeat(64)}` } },
      { sources: sources.slice(1) },
      { sources: [...sources].reverse() },
      { sources: [...sources, { source_id: "sensor-golden-3", enrolled: true }] },
    ]) {
      expect(confirmationIsAbout(scope, { ...result, ...change })).toBe(false);
    }
  });

  it("cover every operation of the registry", () => {
    const covered = new Set(
      vectors("access-response", "valid")
        .map(([, vector]) => asObject(vector.response))
        .filter((response) => response.status === "served")
        .map((response) => asString(response.operation)),
    );
    expect([...covered].sort()).toEqual(Object.keys(operations).sort());
  });

  it.each(vectors("access-response", "invalid"))("%s is not usable", (_name, vector) => {
    const response = asObject(vector.response);
    expect(valid(responseUrn, response)).toBe(!vector.schema_rejects);
    const exitCode = response.status === "refused" ? 3 : 0;
    expect(usable(response, exitCode, response)).toBe(false);
  });
});

describe("scope registration vectors", () => {
  const decimalOrNull = (value: bigint | null): string | null =>
    value === null ? null : value.toString();

  it.each(vectors("scope-rules"))("%s: same decision at every step", (_name, vector) => {
    const cases = new Map<string, CaseState>();
    const recordConflict = (caseId: string, step: JsonObject) => {
      const state = cases.get(caseId);
      if (state === undefined) throw new Error("a conflict needs a registered case");
      cases.set(caseId, { ...state, conflict: asString(step.conflict_id_if_recorded) });
    };
    asArray(vector.steps).forEach((entry, index) => {
      const step = asObject(entry);
      const label = `step ${index + 1}`;
      if (step.step === "register") {
        const query = asObject(step.query);
        expect(valid(`${requestUrn}#/$defs/case_scope_register_query`, query), label).toBe(true);
        const scope = asObject(query.case_scope);
        const resolution = query.resolution ?? null;
        const caseId = asString(scope.case_id);
        expect(scopeDigest(scope), label).toBe(step.scope_digest);
        const answer = decideRegistration(cases.get(caseId), scope, resolution);
        expect(
          {
            action: answer.action,
            code: answer.code,
            registered_scope_version: decimalOrNull(answer.registered),
            operator_alert: answer.alert,
          },
          label,
        ).toEqual(step.expected);
        if (answer.action === "append") {
          cases.set(caseId, afterAppend(cases.get(caseId), scope, resolution));
        } else if (answer.action === "record_conflict") {
          recordConflict(caseId, step);
        }
        return;
      }
      expect(step.step, label).toBe("read");
      const caseId = asString(step.case_id);
      const answer = checkReadScope(
        cases.get(caseId),
        asString(step.tenant_id),
        BigInt(asString(step.scope_version)),
        asString(step.scope_digest),
        asString(step.purpose),
      );
      expect(
        {
          code: answer.code,
          registered_scope_version: decimalOrNull(answer.registered),
          record_conflict: answer.recordConflict,
        },
        label,
      ).toEqual(step.expected);
      if (answer.recordConflict) recordConflict(caseId, step);
    });
  });

  it("answer a foreign case exactly like an unknown one on a read", () => {
    const known: CaseState = {
      tenant: "tnt_a",
      versions: [{ version: 1n, digest: "d", status: "open", purpose: "p", resolution: "null" }],
      conflict: null,
    };
    expect(checkReadScope(known, "tnt_b", 1n, "d", "p")).toEqual(
      checkReadScope(undefined, "tnt_b", 1n, "d", "p"),
    );
  });
});
