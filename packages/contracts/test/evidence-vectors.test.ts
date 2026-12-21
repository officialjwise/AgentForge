import { createHash, createPrivateKey, createPublicKey, sign, verify } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import Ajv2020, { type ValidateFunction } from "ajv/dist/2020";
import { describe, expect, it } from "vitest";

// Evidence golden vectors: TypeScript cross-check (Phase 2A, NFR-FOR-001).
//
// The vectors in fixtures/evidence/ are written by native/evidence-integrity/tools/
// evidence_vectors.cpp and checked by the C++ tests. This file recomputes them independently:
// its own canonicalizer for the agentforge-jcs-1 profile, tagged SHA-256 and Ed25519 through
// node:crypto, and its own RFC 9162 Merkle tree code. Nothing here calls the C++ library.
//
// Scope: positive vectors only. JSON.parse keeps the last of two duplicate member names without
// an error, and does not report lone surrogates or out-of-range integers, so it cannot reproduce
// the strict parser's rejections; the negative vectors (fixtures/evidence/negative/) are checked
// by the C++ parser alone. The test at the end shows the duplicate-key case.

const contractsDir = fileURLToPath(new URL("..", import.meta.url));
const fixturesDir = join(contractsDir, "fixtures", "evidence");
const schemasDir = join(contractsDir, "schemas");

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
type JsonObject = { [key: string]: Json };

function readJson(path: string): Json {
  return JSON.parse(readFileSync(path, "utf8")) as Json;
}

function fixture(...parts: string[]): JsonObject {
  return asObject(readJson(join(fixturesDir, ...parts)));
}

function asObject(value: Json | undefined): JsonObject {
  if (value === null || value === undefined || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("expected a JSON object");
  }
  return value;
}

function asArray(value: Json | undefined): Json[] {
  if (!Array.isArray(value)) {
    throw new Error("expected a JSON array");
  }
  return value;
}

function asString(value: Json | undefined): string {
  if (typeof value !== "string") {
    throw new Error("expected a JSON string");
  }
  return value;
}

function filesIn(...parts: string[]): string[] {
  return readdirSync(join(fixturesDir, ...parts))
    .filter((name) => name.endsWith(".json"))
    .sort();
}

// ---- agentforge-jcs-1, written independently of the C++ code ---------------------------------
//
// RFC 8785: members sorted by the UTF-16 code units of their names (JavaScript's default string
// comparison), no whitespace, strings and integers serialized as ECMAScript JSON.stringify does
// (RFC 8785 section 3.2.2 defines them that way). The profile accepts integers only, within
// plus or minus 2^53 - 1; -0 serializes as 0.

function canonicalize(value: Json): string {
  if (value === null || typeof value === "boolean") {
    return JSON.stringify(value);
  }
  if (typeof value === "number") {
    if (!Number.isSafeInteger(value)) {
      throw new Error(`not a safe-range integer: ${String(value)}`);
    }
    return JSON.stringify(value === 0 ? 0 : value);
  }
  if (typeof value === "string") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map(canonicalize).join(",")}]`;
  }
  const names = Object.keys(value).sort((left, right) =>
    left < right ? -1 : left > right ? 1 : 0,
  );
  return `{${names
    .map((name) => `${JSON.stringify(name)}:${canonicalize(value[name] ?? null)}`)
    .join(",")}}`;
}

// ---- Tagged hashing: H(tag, m) = SHA-256(u32be(len tag) || tag || u64be(len m) || m) ---------

const TAG = {
  sourceRecord: "agentforge/evidence/v1/source-record",
  merkleLeaf: "agentforge/evidence/v1/merkle-leaf",
  merkleNode: "agentforge/evidence/v1/merkle-node",
  batchManifest: "agentforge/evidence/v1/batch-manifest",
  checkpoint: "agentforge/evidence/v1/checkpoint",
  rawObject: "agentforge/evidence/v1/raw-object",
  keyId: "agentforge/evidence/v1/key-id",
  sigBatchManifest: "agentforge/evidence/v1/sig/batch-manifest",
  sigCheckpoint: "agentforge/evidence/v1/sig/checkpoint",
} as const;

function framed(tag: string, message: Buffer): Buffer {
  const tagBytes = Buffer.from(tag, "ascii");
  const tagLength = Buffer.alloc(4);
  tagLength.writeUInt32BE(tagBytes.length);
  const messageLength = Buffer.alloc(8);
  messageLength.writeBigUInt64BE(BigInt(message.length));
  return Buffer.concat([tagLength, tagBytes, messageLength, message]);
}

function taggedHash(tag: string, message: Buffer): Buffer {
  return createHash("sha256").update(framed(tag, message)).digest();
}

function digestText(digest: Buffer): string {
  return `sha256:${digest.toString("hex")}`;
}

function digestBytes(text: string): Buffer {
  expect(text).toMatch(/^sha256:[0-9a-f]{64}$/);
  return Buffer.from(text.slice("sha256:".length), "hex");
}

function utf8(text: string): Buffer {
  return Buffer.from(text, "utf8");
}

function contentHash(record: Json): string {
  return digestText(taggedHash(TAG.sourceRecord, utf8(canonicalize(record))));
}

// ---- RFC 9162 section 2.1 Merkle tree with AgentForge's tagged leaf and node hashes ----------

function largestPowerOfTwoBelow(n: number): number {
  let k = 1;
  while (k * 2 < n) {
    k *= 2;
  }
  return k;
}

function leafHash(content: Buffer): Buffer {
  return taggedHash(TAG.merkleLeaf, content);
}

function nodeHash(left: Buffer, right: Buffer): Buffer {
  return taggedHash(TAG.merkleNode, Buffer.concat([left, right]));
}

function treeHash(leaves: Buffer[]): Buffer {
  if (leaves.length === 1) {
    return leafHash(leaves[0] as Buffer);
  }
  const k = largestPowerOfTwoBelow(leaves.length);
  return nodeHash(treeHash(leaves.slice(0, k)), treeHash(leaves.slice(k)));
}

function auditPath(index: number, leaves: Buffer[]): Buffer[] {
  if (leaves.length === 1) {
    return [];
  }
  const k = largestPowerOfTwoBelow(leaves.length);
  return index < k
    ? [...auditPath(index, leaves.slice(0, k)), treeHash(leaves.slice(k))]
    : [...auditPath(index - k, leaves.slice(k)), treeHash(leaves.slice(0, k))];
}

// RFC 9162 section 2.1.3.2, verifying an inclusion proof against a root.
function verifyInclusion(
  index: number,
  size: number,
  content: Buffer,
  path: Buffer[],
  root: Buffer,
): boolean {
  if (index >= size) {
    return false;
  }
  let fn = index;
  let sn = size - 1;
  let r = leafHash(content);
  for (const p of path) {
    if (sn === 0) {
      return false;
    }
    if (fn % 2 === 1 || fn === sn) {
      r = nodeHash(p, r);
      if (fn % 2 === 0) {
        while (fn % 2 === 0 && fn !== 0) {
          fn = Math.floor(fn / 2);
          sn = Math.floor(sn / 2);
        }
      }
    } else {
      r = nodeHash(r, p);
    }
    fn = Math.floor(fn / 2);
    sn = Math.floor(sn / 2);
  }
  return sn === 0 && r.equals(root);
}

// ---- Ed25519 through node:crypto -------------------------------------------------------------

const ED25519_SPKI_PREFIX = Buffer.from("302a300506032b6570032100", "hex");
const ED25519_PKCS8_PREFIX = Buffer.from("302e020100300506032b657004220420", "hex");

function publicKeyFromRaw(raw: Buffer) {
  expect(raw.length).toBe(32);
  return createPublicKey({
    key: Buffer.concat([ED25519_SPKI_PREFIX, raw]),
    format: "der",
    type: "spki",
  });
}

function rawPublicKey(key: ReturnType<typeof createPublicKey>): Buffer {
  const der = key.export({ format: "der", type: "spki" });
  return der.subarray(ED25519_SPKI_PREFIX.length);
}

// Test keys only: seed = SHA-256("agentforge/evidence/test-key/v1/" + label), the rule the
// fixtures state in seed_rule. No private key is stored anywhere.
function testKey(label: string) {
  const seed = createHash("sha256").update(`agentforge/evidence/test-key/v1/${label}`).digest();
  const privateKey = createPrivateKey({
    key: Buffer.concat([ED25519_PKCS8_PREFIX, seed]),
    format: "der",
    type: "pkcs8",
  });
  return { privateKey, publicKey: createPublicKey(privateKey) };
}

function keyId(alg: string, rawKey: Buffer): string {
  const message = Buffer.concat([Buffer.from(alg, "ascii"), Buffer.from([0]), rawKey]);
  return `kid_${taggedHash(TAG.keyId, message).toString("hex")}`;
}

function fromBase64url(text: string): Buffer {
  expect(text).toMatch(/^[A-Za-z0-9_-]*$/);
  return Buffer.from(text, "base64url");
}

// ---- Schemas ---------------------------------------------------------------------------------

const EVIDENCE_SCHEMAS = [
  "anchor-receipt",
  "batch-manifest",
  "checkpoint",
  "envelope",
  "inclusion-proof",
  "key-record",
  "source-record",
  "verification-report",
] as const;
type EvidenceSchema = (typeof EVIDENCE_SCHEMAS)[number];

function createAjv(): Ajv2020 {
  const ajv = new Ajv2020({ allErrors: true, strict: true, allowUnionTypes: true });
  for (const area of ["sensor", "evidence"]) {
    for (const name of readdirSync(join(schemasDir, area)).sort()) {
      if (name.endsWith(".v1.schema.json")) {
        ajv.addSchema(readJson(join(schemasDir, area, name)) as object);
      }
    }
  }
  return ajv;
}

const ajv = createAjv();

function validator(name: EvidenceSchema): ValidateFunction {
  const validate = ajv.getSchema(`urn:agentforge:contracts:evidence:${name}:v1`);
  if (validate === undefined) {
    throw new Error(`schema ${name} not found`);
  }
  return validate;
}

function expectValid(name: EvidenceSchema, value: Json, label: string): void {
  const validate = validator(name);
  const valid = validate(value);
  expect(valid ? [] : validate.errors, `${name}: ${label}`).toEqual([]);
}

const registry = asObject(
  asObject(readJson(join(schemasDir, "evidence", "event-types.json"))).event_types,
);

function metadataValidator(eventType: string): ValidateFunction | undefined {
  const entry = registry[eventType];
  if (entry === undefined) {
    return undefined;
  }
  return ajv.getSchema(asString(asObject(entry).metadata_schema));
}

// ---- Tests -----------------------------------------------------------------------------------

describe("evidence schemas", () => {
  it("compile in strict JSON Schema draft 2020-12 mode", () => {
    for (const name of EVIDENCE_SCHEMAS) {
      const schema = asObject(readJson(join(schemasDir, "evidence", `${name}.v1.schema.json`)));
      expect(schema.$id).toBe(`urn:agentforge:contracts:evidence:${name}:v1`);
      expect(() =>
        new Ajv2020({ strict: true, allowUnionTypes: true }).compile(
          // The envelope and source record schemas are self-contained.
          schema as object,
        ),
      ).not.toThrow();
    }
  });

  it("list exactly the evidence schema files present", () => {
    const present = readdirSync(join(schemasDir, "evidence"))
      .filter((name) => name.endsWith(".v1.schema.json"))
      .map((name) => name.replace(".v1.schema.json", ""))
      .sort();
    expect(present).toEqual([...EVIDENCE_SCHEMAS]);
  });

  it("accept an anchor receipt and reject a non-boolean independence flag", () => {
    const receipt: JsonObject = {
      receipt_version: "1",
      checkpoint_hash: `sha256:${"a".repeat(64)}`,
      anchor_type: "local_file",
      location: "anchors/ledger-golden/1.json",
      anchored_utc: "2026-01-01T00:10:00Z",
      independent: false,
    };
    expectValid("anchor-receipt", receipt, "local file receipt");
    expect(validator("anchor-receipt")({ ...receipt, independent: "no" })).toBe(false);
  });
});

describe("canonicalization vectors (agentforge-jcs-1)", () => {
  const cases = readdirSync(join(fixturesDir, "canonical"))
    .filter((name) => name.endsWith(".input.json"))
    .map((name) => name.slice(0, -".input.json".length))
    .sort();

  it("finds the canonical cases", () => {
    expect(cases.length).toBeGreaterThanOrEqual(15);
    expect(cases).toContain("utf16-order-astral");
    expect(cases).toContain("source-record-process");
  });

  it.each(cases)("%s: identical canonical bytes and tagged hashes", (name) => {
    const input = readFileSync(join(fixturesDir, "canonical", `${name}.input.json`), "utf8");
    const expected = readFileSync(join(fixturesDir, "canonical", `${name}.canonical`));
    const canonical = utf8(canonicalize(JSON.parse(input) as Json));
    expect(canonical.equals(expected), name).toBe(true);
    // The canonical form is a fixed point.
    expect(canonicalize(JSON.parse(expected.toString("utf8")) as Json)).toBe(
      expected.toString("utf8"),
    );
    const hashes = fixture("canonical", `${name}.hashes.json`);
    expect(hashes.profile).toBe("agentforge-jcs-1");
    for (const entry of asArray(hashes.hashes)) {
      const { tag, hash } = asObject(entry);
      expect(digestText(taggedHash(asString(tag), expected)), `${name} ${String(tag)}`).toBe(hash);
    }
  });

  it("validates the source record cases against the source record schema", () => {
    for (const name of cases.filter((n) => n.startsWith("source-record-"))) {
      const record = readJson(join(fixturesDir, "canonical", `${name}.input.json`));
      expectValid("source-record", record, name);
      const eventType = asString(asObject(record).event_type);
      const validate = metadataValidator(eventType);
      expect(validate, eventType).toBeDefined();
      expect(validate?.(asObject(record).event) ? [] : validate?.errors, name).toEqual([]);
    }
  });

  it("separates tags: the same bytes give different hashes under different tags", () => {
    const bytes = utf8("{}");
    const digests = new Set(Object.values(TAG).map((tag) => digestText(taggedHash(tag, bytes))));
    expect(digests.size).toBe(Object.values(TAG).length);
  });
});

describe("Merkle vectors (RFC 9162 shape)", () => {
  it.each(filesIn("merkle"))("%s: leaves, root and every inclusion proof", (file) => {
    const vector = fixture("merkle", file);
    const size = Number(asString(vector.tree_size));
    const leaves = asArray(vector.leaves).map((leaf) => digestBytes(asString(leaf)));
    expect(leaves.length).toBe(size);
    leaves.forEach((leaf, index) => {
      expect(leaf.equals(taggedHash(TAG.rawObject, utf8(String(index)))), `leaf ${index}`).toBe(
        true,
      );
    });
    const root = digestBytes(asString(vector.root));
    expect(treeHash(leaves).equals(root)).toBe(true);
    for (const entry of asArray(vector.proofs)) {
      const proof = asObject(entry);
      expectValid("inclusion-proof", proof, `${file} proof`);
      const index = Number(proof.leaf_index);
      const path = asArray(proof.path).map((step) => digestBytes(asString(step)));
      expect(proof.tree_size).toBe(size);
      expect(auditPath(index, leaves).map(digestText)).toEqual(path.map(digestText));
      const leaf = leaves[index] as Buffer;
      expect(verifyInclusion(index, size, leaf, path, root), `${file} index ${index}`).toBe(true);
      // A different leaf does not verify with the same path.
      const other = leaves[(index + 1) % size] as Buffer;
      if (size > 1) {
        expect(verifyInclusion(index, size, other, path, root)).toBe(false);
      }
    }
  });
});

describe("signing vectors (Ed25519)", () => {
  it("verifies RFC 8032 section 7.1 TEST 1, 2, 3 and SHA(abc) with node:crypto", () => {
    const vectors = asArray(fixture("signing", "rfc8032-section-7.1.json").vectors);
    expect(vectors.length).toBe(4);
    for (const entry of vectors) {
      const vector = asObject(entry);
      const key = publicKeyFromRaw(Buffer.from(asString(vector.public_key_hex), "hex"));
      const message = Buffer.from(asString(vector.message_hex), "hex");
      const signature = Buffer.from(asString(vector.signature_hex), "hex");
      expect(verify(null, message, key, signature), String(vector.name)).toBe(true);
      const altered = Buffer.from(signature);
      altered[0] = (altered[0] ?? 0) ^ 1;
      expect(verify(null, message, key, altered)).toBe(false);
    }
  });

  it("reproduces the signed batch manifest: records, root, hash, key ID and signature", () => {
    const vector = fixture("signing", "batch-manifest.json");
    const signed = asObject(vector.signed_manifest);
    expectValid("batch-manifest", signed, "signing vector");
    const manifest = asObject(signed.manifest);
    const records = asArray(vector.records);
    for (const record of records) {
      expectValid("source-record", record, "signing vector record");
    }
    const leaves = records.map((record) => digestBytes(contentHash(record)));
    expect(digestText(treeHash(leaves))).toBe(manifest.merkle_root);
    expect(contentHash(records.at(-1) ?? null)).toBe(manifest.last_record_hash);

    const canonical = canonicalize(manifest);
    expect(canonical).toBe(vector.canonical_manifest);
    expect(digestText(taggedHash(TAG.batchManifest, utf8(canonical)))).toBe(vector.manifest_hash);

    const keyRecord = asObject(vector.key_record);
    expectValid("key-record", keyRecord, "signing vector key");
    const rawKey = fromBase64url(asString(keyRecord.public_key));
    expect(keyId("ed25519", rawKey)).toBe(keyRecord.key_id);
    expect(manifest.key_id).toBe(keyRecord.key_id);

    expect(vector.signature_tag).toBe(TAG.sigBatchManifest);
    const message = framed(TAG.sigBatchManifest, utf8(canonical));
    const signature = fromBase64url(asString(asObject(signed.signature).value));
    expect(verify(null, message, publicKeyFromRaw(rawKey), signature)).toBe(true);
    // The bare document, or the wrong tag, does not verify: the tag is part of the input.
    expect(verify(null, utf8(canonical), publicKeyFromRaw(rawKey), signature)).toBe(false);
    expect(
      verify(null, framed(TAG.sigCheckpoint, utf8(canonical)), publicKeyFromRaw(rawKey), signature),
    ).toBe(false);

    // Ed25519 is deterministic: the documented test seed reproduces the exact signature.
    const key = testKey(asString(vector.key_label));
    expect(rawPublicKey(key.publicKey).equals(rawKey)).toBe(true);
    expect(sign(null, message, key.privateKey).toString("base64url")).toBe(
      asObject(signed.signature).value,
    );
  });

  it("reproduces the signed checkpoint: hash, key ID and signature", () => {
    const vector = fixture("signing", "checkpoint.json");
    const signed = asObject(vector.signed_checkpoint);
    expectValid("checkpoint", signed, "signing vector");
    const checkpoint = asObject(signed.checkpoint);
    const canonical = canonicalize(checkpoint);
    expect(canonical).toBe(vector.canonical_checkpoint);
    expect(digestText(taggedHash(TAG.checkpoint, utf8(canonical)))).toBe(vector.checkpoint_hash);

    const keyRecord = asObject(vector.key_record);
    expectValid("key-record", keyRecord, "checkpoint key");
    expect(keyRecord.purpose).toBe("checkpoint_signing");
    const rawKey = fromBase64url(asString(keyRecord.public_key));
    expect(keyId("ed25519", rawKey)).toBe(checkpoint.key_id);

    expect(vector.signature_tag).toBe(TAG.sigCheckpoint);
    const message = framed(TAG.sigCheckpoint, utf8(canonical));
    const signature = fromBase64url(asString(asObject(signed.signature).value));
    expect(verify(null, message, publicKeyFromRaw(rawKey), signature)).toBe(true);
    const key = testKey(asString(vector.key_label));
    expect(sign(null, message, key.privateKey).toString("base64url")).toBe(
      asObject(signed.signature).value,
    );
  });
});

describe("chain and policy scenarios", () => {
  it.each(filesIn("chains"))("chains/%s: records, manifests and expected report", (file) => {
    const scenario = fixture("chains", file);
    for (const record of asArray(scenario.records)) {
      expectValid("source-record", record, `${file} record`);
    }
    for (const manifest of asArray(scenario.manifests)) {
      expectValid("batch-manifest", manifest, `${file} manifest`);
    }
    expectValid("verification-report", scenario.expected_report ?? null, `${file} report`);
    checkReportCounts(asObject(scenario.expected_report));
  });

  it.each(filesIn("policy"))("policy/%s: trust, manifest and expected report", (file) => {
    const scenario = fixture("policy", file);
    for (const keyRecord of asArray(scenario.trust)) {
      expectValid("key-record", keyRecord, `${file} key`);
      const raw = fromBase64url(asString(asObject(keyRecord).public_key));
      expect(keyId("ed25519", raw)).toBe(asObject(keyRecord).key_id);
    }
    if (file === "algorithm-not-allowed.json") {
      // A hostile substitution: the C++ verifier reports algorithm_not_allowed, and the v1
      // schema, Ed25519 only, rejects the document at the same member.
      const validate = validator("batch-manifest");
      expect(validate(scenario.signed_manifest)).toBe(false);
      expect(validate.errors?.map((error) => error.instancePath)).toEqual(["/signature/alg"]);
    } else {
      expectValid("batch-manifest", scenario.signed_manifest ?? null, `${file} manifest`);
    }
    expectValid("verification-report", scenario.expected_report ?? null, `${file} report`);
    checkReportCounts(asObject(scenario.expected_report));
  });
});

// The report schema cannot compare counts with items; this does, with the verdict rules.
function checkReportCounts(report: JsonObject): void {
  const counts: Record<string, number> = { verified: 0, warning: 0, unverifiable: 0, failed: 0 };
  for (const item of asArray(report.items)) {
    const status = asString(asObject(item).status);
    counts[status] = (counts[status] ?? 0) + 1;
  }
  expect(report.summary).toEqual(counts);
  const allowWarnings = asObject(report.policy).allow_warnings === true;
  const expected =
    (counts.failed ?? 0) > 0
      ? "fail"
      : (counts.unverifiable ?? 0) > 0 ||
          ((counts.warning ?? 0) > 0 && !allowWarnings) ||
          asArray(report.items).length === 0
        ? "incomplete"
        : "pass";
  expect(report.verdict).toBe(expected);
}

describe("envelope v1", () => {
  const kinds = ["file", "lifecycle", "network", "process"];

  it.each(kinds)("valid/%s: schema, metadata, record fields, content hash and batch", (kind) => {
    const envelope = fixture("envelope", "valid", `${kind}.envelope.json`);
    const record = fixture("envelope", "valid", `${kind}.record.json`);
    const signed = fixture("envelope", "valid", `${kind}.manifest.json`);
    expectValid("envelope", envelope, kind);
    expectValid("source-record", record, kind);
    expectValid("batch-manifest", signed, kind);

    // Metadata is validated by the schema the registry names for the event type.
    const validate = metadataValidator(asString(envelope.event_type));
    expect(validate, `${kind} registry entry`).toBeDefined();
    expect(validate?.(envelope.metadata) ? [] : validate?.errors, kind).toEqual([]);

    // Source-asserted fields equal the record's.
    const ordering = asObject(record.ordering);
    expect(envelope.source_id).toBe(ordering.source_id);
    expect(envelope.stream_epoch).toBe(ordering.stream_epoch);
    expect(envelope.source_sequence).toBe(ordering.source_sequence);
    expect(envelope.boot_id).toBe(ordering.boot_id);
    expect(envelope.predecessor_hash).toBe(record.predecessor_hash);
    expect(envelope.event_type).toBe(record.event_type);
    expect(canonicalize(envelope.metadata ?? null)).toBe(canonicalize(record.event ?? null));
    expect(envelope.content_hash).toBe(contentHash(record));

    // The batch covers the record: a one-record tree whose root is the record's leaf hash.
    const manifest = asObject(signed.manifest);
    expect(envelope.signed_batch_ref).toBe(manifest.batch_id);
    expect(envelope.signed_batch_leaf_index).toBe("0");
    expect(manifest.record_count).toBe(1);
    const leaf = digestBytes(asString(envelope.content_hash));
    expect(verifyInclusion(0, 1, leaf, [], digestBytes(asString(manifest.merkle_root)))).toBe(true);
    const rawKey = testKey("golden-collector").publicKey;
    expect(keyId("ed25519", rawPublicKey(rawKey))).toBe(manifest.key_id);
    const message = framed(TAG.sigBatchManifest, utf8(canonicalize(manifest)));
    const signature = fromBase64url(asString(asObject(signed.signature).value));
    expect(verify(null, message, rawKey, signature)).toBe(true);
  });

  const invalid = filesIn("envelope", "invalid");

  it("has invalid variants", () => {
    expect(invalid.length).toBeGreaterThanOrEqual(14);
  });

  it.each(invalid)("invalid/%s is rejected by the envelope schema", (file) => {
    const vector = fixture("envelope", "invalid", file);
    expect(typeof vector.violation).toBe("string");
    expect(validator("envelope")(vector.envelope), String(vector.violation)).toBe(false);
  });

  it("rejects a tenant member at any depth of metadata, and nowhere else adds one", () => {
    const envelope = fixture("envelope", "valid", "process.envelope.json");
    const metadata = asObject(envelope.metadata);
    for (const name of ["tenant_id", "tenant"]) {
      expect(validator("envelope")({ ...envelope, metadata: { ...metadata, [name]: "x" } })).toBe(
        false,
      );
      expect(
        validator("envelope")({
          ...envelope,
          metadata: { ...metadata, list: [{ nested: { [name]: "x" } }] },
        }),
      ).toBe(false);
    }
  });

  it("keeps the event type registry open: an unregistered type is valid and unvalidated", () => {
    const envelope = fixture("envelope", "valid", "process.envelope.json");
    const later = { ...envelope, event_type: "sensor.future_kind", metadata: { any: "shape" } };
    expectValid("envelope", later, "unregistered event type");
    expect(metadataValidator("sensor.future_kind")).toBeUndefined();
  });

  it("names schema files that exist, with the $id the registry states", () => {
    expect(Object.keys(registry).sort()).toEqual([
      "sensor.file",
      "sensor.lifecycle",
      "sensor.network",
      "sensor.process",
    ]);
    for (const [eventType, entry] of Object.entries(registry)) {
      const { metadata_schema: id, schema_file: file } = asObject(entry);
      const path = join(schemasDir, "evidence", asString(file));
      expect(existsSync(path), eventType).toBe(true);
      expect(asObject(readJson(path)).$id).toBe(id);
    }
  });

  it("states uncertainty consistently: a bound of at least 1, or null with a reason", () => {
    const envelope = fixture("envelope", "valid", "process.envelope.json");
    const check = validator("envelope");
    expect(check({ ...envelope, time_uncertainty_ms: 5, time_uncertainty_reason: null })).toBe(
      true,
    );
    expect(
      check({ ...envelope, time_uncertainty_ms: 5, time_uncertainty_reason: "event_time_unknown" }),
    ).toBe(false);
    expect(
      check({
        ...envelope,
        time_uncertainty_ms: null,
        time_uncertainty_reason: "source_detected_clock_discontinuity",
      }),
    ).toBe(true);
  });

  it("pairs derived_from with transformation", () => {
    const envelope = fixture("envelope", "valid", "process.envelope.json");
    const check = validator("envelope");
    const derived = ["evd_01j0000000e008000000000002"];
    const transformation = { name: "normalize_process", version: "1" };
    expect(check({ ...envelope, derived_from: derived, transformation })).toBe(true);
    expect(check({ ...envelope, derived_from: derived })).toBe(false);
    expect(check({ ...envelope, transformation })).toBe(false);
  });
});

describe("negative vectors", () => {
  it("are C++-only: JSON.parse silently keeps the last duplicate member", () => {
    const vector = fixture("negative", "duplicate-key.json");
    expect(vector.expected_error).toBe("json_duplicate_key");
    const input = Buffer.from(asString(vector.input_base64url), "base64url").toString("utf8");
    // The strict C++ parser rejects this input; JavaScript accepts it without a signal.
    expect(() => JSON.parse(input) as Json).not.toThrow();
  });
});
