import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import Ajv2020 from "ajv/dist/2020";
import { describe, expect, it } from "vitest";
import {
  asArray,
  asObject,
  asString,
  canonicalize,
  scopeDigest,
  type Json,
  type JsonObject,
} from "./support/evidence-access";
import {
  checkpointHash,
  checkpointSignatureValid,
  entrySignatureValid,
  genesisHash,
  walkLog,
  type LogKind,
} from "./support/evidence-log";

// The vault's chained logs (Phase 2B): the hand-written bodies in fixtures/evidence-log/bodies/
// against the schemas, and the logs, tampering cases and signatures that
// native/evidence-integrity/tools/evidence_log_vectors.cpp makes from them, recomputed here.
// Limits of this check: both sides were written by the same project from the same rules. It tests
// contracts and pure functions. It says nothing about a running vault: none exists yet.

const contractsDir = fileURLToPath(new URL("..", import.meta.url));
const fixturesDir = join(contractsDir, "fixtures", "evidence-log");
const schemasDir = join(contractsDir, "schemas", "evidence");
const KINDS: readonly LogKind[] = ["evidence", "custody", "rejections", "registry"];

const readObject = (path: string): JsonObject =>
  asObject(JSON.parse(readFileSync(path, "utf8")) as Json);
const schemaFile = (name: string) => readObject(join(schemasDir, name));

const ajv = new Ajv2020({ allErrors: true, strict: true, allowUnionTypes: true });
for (const name of [
  "anchor-receipt",
  "checkpoint",
  "custody-record",
  "enrollment-record",
  "key-record",
  "ledger-entry",
  "registry-event",
  "rejection-record",
  "retention-policy",
  "service-key-record",
]) {
  ajv.addSchema(schemaFile(`${name}.v1.schema.json`));
}
const urn = (name: string) => `urn:agentforge:contracts:evidence:${name}:v1`;

function errorsOf(ref: string, value: Json | undefined): unknown {
  const validate = ajv.getSchema(ref);
  if (validate === undefined) throw new Error(`no schema ${ref}`);
  return validate(value) === true ? [] : validate.errors;
}

const LINE_SCHEMA: Readonly<Record<LogKind, string>> = {
  evidence: "ledger-entry",
  custody: "custody-record",
  rejections: "rejection-record",
  registry: "registry-event",
};

// How a log's open type registry names the definition that validates an entry.
const REGISTRIES = {
  evidence: { file: "ledger-entry-types.json", list: "entry_types", type: "entry_type" },
  custody: { file: "custody-actions.json", list: "actions", type: "action" },
  registry: { file: "registry-event-types.json", list: "event_types", type: "event_type" },
} as const;
type RegisteredKind = keyof typeof REGISTRIES;
const REGISTERED = Object.keys(REGISTRIES) as RegisteredKind[];

const registryOf = (kind: RegisteredKind) =>
  asObject(schemaFile(REGISTRIES[kind].file)[REGISTRIES[kind].list]);
const definitionMember = (kind: RegisteredKind) => (kind === "evidence" ? "body" : "details");
const bodiesOf = (kind: LogKind) =>
  asArray(readObject(join(fixturesDir, "bodies", `${kind}.json`)).bodies).map(asObject);
const logOf = (kind: LogKind) => readObject(join(fixturesDir, "generated", "logs", `${kind}.json`));
const linesOf = (document: JsonObject) => asArray(document.lines).map(asString);

describe("log type registries", () => {
  it.each(REGISTERED)("%s: every type names a definition, and none is left over", (kind) => {
    const member = definitionMember(kind);
    const named = Object.values(registryOf(kind)).map((entry) => asString(asObject(entry)[member]));
    const definitions = Object.keys(
      asObject(schemaFile(`${LINE_SCHEMA[kind]}.v1.schema.json`).$defs),
    ).filter((name) => name.endsWith(`_${member}`));
    expect([...named].sort()).toEqual(definitions.sort());
  });

  it.each(REGISTERED)("%s: the golden bodies show every type", (kind) => {
    const shown = new Set(bodiesOf(kind).map((body) => asString(body[REGISTRIES[kind].type])));
    expect([...shown].sort()).toEqual(Object.keys(registryOf(kind)).sort());
  });

  it("keep a copy only of refusals that may show contradiction or alteration", () => {
    const reasons = asObject(schemaFile("rejection-reasons.json").reasons);
    expect(Object.keys(reasons)).toHaveLength(24);
    const kept = Object.entries(reasons).filter(([, entry]) => asObject(entry).quarantine === true);
    expect(kept.map(([name]) => name).sort()).toEqual([
      "batch_conflict",
      "chain_break_in_batch",
      "content_hash_mismatch",
      "equivocation",
      "merkle_mismatch",
      "signature_invalid",
    ]);
  });
});

describe("log entries against their contracts", () => {
  it.each(KINDS)("%s: every line is canonical and satisfies the schema", (kind) => {
    for (const line of linesOf(logOf(kind))) {
      const entry = asObject(JSON.parse(line) as Json);
      expect(canonicalize(entry)).toBe(line);
      expect(errorsOf(urn(LINE_SCHEMA[kind]), entry)).toEqual([]);
    }
  });

  it.each(REGISTERED)("%s: every body satisfies the definition of its type", (kind) => {
    const member = definitionMember(kind);
    for (const body of bodiesOf(kind)) {
      const type = asString(body[REGISTRIES[kind].type]);
      const definition = asString(asObject(registryOf(kind)[type])[member]);
      const value = kind === "evidence" ? body : body.details;
      expect(errorsOf(`${urn(LINE_SCHEMA[kind])}#/$defs/${definition}`, value), type).toEqual([]);
    }
  });

  it("custody: phase, access, reason and approval are set as the action requires", () => {
    const actions = registryOf("custody");
    const phases = asArray(schemaFile("custody-actions.json").phases);
    for (const body of bodiesOf("custody")) {
      const rule = asObject(actions[asString(body.action)]);
      expect(body.phase !== null).toBe(rule.phase === "required");
      if (body.phase !== null) expect(phases).toContain(body.phase);
      if (rule.access !== "optional") expect(body.access !== null).toBe(rule.access === "required");
      if (rule.reason === "required") expect(body.reason).not.toBeNull();
      // The one exception: the record that an action was refused because it named no approval.
      const missing = body.outcome_code === "approval_missing";
      if (rule.approval === "required") expect(body.approval_id !== null).toBe(!missing);
      if (missing) expect(body.approval_id).toBeNull();
    }
  });

  it("custody: an access names the records it concerns, once and in order", () => {
    const seen = new Set<string>();
    for (const body of bodiesOf("custody")) {
      if (body.action !== "access") continue;
      const operation = asString(asObject(body.access).operation);
      const ids = asObject(body.details).evidence_ids;
      const releasesRecords =
        body.phase === "release_attempted" && ["evidence.list", "evidence.get"].includes(operation);
      expect(ids !== null, `${asString(body.phase)} ${operation}`).toBe(
        releasesRecords || body.phase === "access_recorded",
      );
      seen.add(`${asString(body.phase)} ${operation}`);
      if (ids === null) continue;
      const names = asArray(ids).map(asString);
      expect(names).toEqual([...new Set(names)].sort());
      expect(body.evidence_count).toBe(names.length);
    }
    for (const shown of [
      "release_attempted evidence.get",
      "release_attempted evidence.list",
      "release_attempted custody.history",
      "access_recorded custody.record_access",
    ]) {
      expect(seen).toContain(shown);
    }
  });

  it("a key for access requests and a key for evidence are never the same contract", () => {
    const documents = asObject(readObject(join(fixturesDir, "bodies", "documents.json")).documents);
    const service = asObject(asArray(documents["service-key-record"])[0]);
    const registered = bodiesOf("registry").find((body) => body.event_type === "key_registered");
    const evidence = asObject(asObject(registered?.details).key_record);
    const swapped: [string, JsonObject][] = [
      ["key-record", service],
      ["service-key-record", evidence],
      ["key-record", { ...evidence, purpose: "access_request_signing" }],
      ["service-key-record", { ...service, purpose: "batch_signing" }],
    ];
    for (const [name, document] of swapped) {
      expect(errorsOf(urn(name), document), name).not.toEqual([]);
    }
  });

  it("documents inside entries satisfy their own contracts", () => {
    for (const body of bodiesOf("evidence")) {
      if (body.entry_type !== "checkpoint_written") continue;
      expect(errorsOf(urn("checkpoint"), body.signed_checkpoint)).toEqual([]);
      for (const receipt of asArray(body.anchor_receipts)) {
        expect(errorsOf(urn("anchor-receipt"), receipt)).toEqual([]);
      }
    }
    for (const body of bodiesOf("registry")) {
      const { key_record, service_key_record, enrollment } = asObject(body.details);
      if (key_record !== undefined) expect(errorsOf(urn("key-record"), key_record)).toEqual([]);
      if (service_key_record !== undefined) {
        expect(errorsOf(urn("service-key-record"), service_key_record)).toEqual([]);
      }
      if (enrollment !== undefined) {
        expect(errorsOf(urn("enrollment-record"), enrollment)).toEqual([]);
      }
    }
    const documents = asObject(readObject(join(fixturesDir, "bodies", "documents.json")).documents);
    for (const [name, values] of Object.entries(documents)) {
      for (const value of asArray(values)) expect(errorsOf(urn(name), value), name).toEqual([]);
    }
  });

  it("refuse what would hide or invent a statement", () => {
    const tombstone = bodiesOf("evidence").find((b) => b.entry_type === "disposition_tombstone");
    const definition = `${urn("ledger-entry")}#/$defs/disposition_tombstone_body`;
    expect(errorsOf(definition, { ...tombstone, erasure: true })).not.toEqual([]);
    const rejection = bodiesOf("rejections")[0] ?? {};
    const rejectionBody = `${urn("rejection-record")}#/$defs/rejection`;
    expect(errorsOf(rejectionBody, { ...rejection, detail: "line\nbreak" })).not.toEqual([]);
    expect(errorsOf(rejectionBody, { ...rejection, payload: "x" })).not.toEqual([]);
    const documents = asObject(readObject(join(fixturesDir, "bodies", "documents.json")).documents);
    const vaultPolicy = asObject(asArray(documents["retention-policy"])[0]);
    const disposition = asObject(vaultPolicy.disposition);
    expect(
      errorsOf(urn("retention-policy"), {
        ...vaultPolicy,
        disposition: { ...disposition, approval_required: false },
      }),
    ).not.toEqual([]);
  });
});

describe("log vectors", () => {
  it.each(KINDS)("%s: the log verifies and holds the bodies unchanged", (kind) => {
    const log = logOf(kind);
    const lines = linesOf(log);
    const ledgerId = asString(log.ledger_id);
    expect(genesisHash(ledgerId)).toBe(log.genesis_hash);
    expect(walkLog(kind, ledgerId, lines)).toEqual({ finding: "ok", index: lines.length });
    const last = asObject(JSON.parse(lines.at(-1) ?? "null") as Json);
    expect([last.position, last.entry_hash]).toEqual([log.head_position, log.head_hash]);
    expect(lines.map((line) => asObject(JSON.parse(line) as Json).body)).toEqual(bodiesOf(kind));
  });

  const walksDir = join(fixturesDir, "generated", "walks");
  it.each(readdirSync(walksDir).sort())("%s", (name) => {
    const walk = readObject(join(walksDir, name));
    expect(walkLog(asString(walk.log) as LogKind, asString(walk.ledger_id), linesOf(walk))).toEqual(
      {
        finding: walk.expected_finding,
        index: walk.expected_index,
      },
    );
  });

  it("the golden checkpoint is of its own ledger and names the ends of the other logs", () => {
    const log = logOf("evidence");
    const entries = linesOf(log).map((line) => asObject(JSON.parse(line) as Json));
    const index = entries.findIndex((e) => asObject(e.body).entry_type === "checkpoint_written");
    const body = asObject(entries[index]?.body);
    const { checkpoint, signature } = asObject(body.signed_checkpoint);
    const before = entries[index - 1];
    expect(asObject(checkpoint)).toMatchObject({
      ledger_id: log.ledger_id,
      position: before?.position,
      head_hash: before?.entry_hash,
    });
    expect(body.checkpoint_hash).toBe(checkpointHash(asObject(checkpoint)));
    expect(checkpointSignatureValid(asObject(checkpoint), asObject(signature))).toBe(true);
    for (const kind of ["custody", "rejections"] as const) {
      const head = asObject(body[`${kind}_head`]);
      const named = linesOf(logOf(kind))[Number(head.position) - 1];
      expect(asObject(JSON.parse(named ?? "null") as Json).entry_hash).toBe(head.entry_hash);
    }
  });

  it("the golden custody records could have happened in this order", () => {
    const outcomes = ["release_completed", "release_failed", "outcome_indeterminate"];
    const waiting = new Set<string>();
    const used = new Set<string>();
    let registered: Json = null;
    for (const body of bodiesOf("custody")) {
      const details = asObject(body.details);
      if (body.action === "case_scope_registered") {
        registered = details.scope_digest ?? null;
        expect(scopeDigest(details.case_scope ?? null)).toBe(registered);
      }
      if (body.action === "case_scope_conflict") {
        expect(details.registered_digest).toBe(registered);
      }
      if (body.access === null || body.action === "case_scope_conflict") continue;
      const access = asObject(body.access);
      const own = `${asString(access.access_id)} ${String(access.attempt)}`;
      const reported = typeof details.target_access_id === "string";
      if (outcomes.includes(String(body.phase))) {
        const target = `${String(details.target_access_id)} ${String(details.target_attempt)}`;
        expect(waiting.delete(reported ? target : own), own).toBe(true);
        if (!reported) continue;
      }
      expect(used.has(own), own).toBe(false);
      used.add(own);
      if (body.phase === "release_attempted") waiting.add(own);
    }
  });

  it("signatures bind the entry, the key and the log", () => {
    const document = readObject(join(fixturesDir, "generated", "signatures.json"));
    const cases = asArray(document.cases).map(asObject);
    expect(cases.filter((entry) => entry.expected_valid === true)).toHaveLength(1);
    for (const entry of cases) {
      const line = asObject(JSON.parse(asString(entry.line)) as Json);
      expect(
        entrySignatureValid(
          "custody",
          line,
          asString(document.key_id),
          asString(document.public_key),
        ),
        asString(entry.name),
      ).toBe(entry.expected_valid);
    }
    const custody = linesOf(logOf("custody")).map((line) => asObject(JSON.parse(line) as Json));
    for (const line of custody) {
      expect(
        entrySignatureValid(
          "custody",
          line,
          asString(document.key_id),
          asString(document.public_key),
        ),
      ).toBe(true);
    }
  });
});
