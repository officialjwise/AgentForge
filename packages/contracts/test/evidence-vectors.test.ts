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
// Chain and policy scenarios are also recomputed here, from the rules stated in ADR-0025,
// ADR-0026 and the verification report schema: a chain walk over the records and manifests, a
// policy v1 evaluation of the signature, and the verdict. The expected reports in the fixtures
// are generator output, so each is compared with this file's own result and with a verdict
// table written by hand from the Phase 2A prompt. Only (check, subject, status, reason) are
// compared: the detail text is wording, not contract. A branch no vector exercises throws
// instead of guessing an outcome.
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
    const report = asObject(scenario.expected_report);
    checkReportCounts(report);

    // Recomputed here: the items, then the verdict from them, then the hand-written table.
    const records = asArray(scenario.records);
    const manifests = asArray(scenario.manifests).map(
      (signed) => asObject(signed).manifest ?? null,
    );
    const declared = declaredLosses(records);
    const walked = [
      ...walkRecordChains(records, declared),
      ...walkManifestChains(manifests, declared),
    ];
    expect(itemKeys(walked)).toEqual(itemKeys(reportItems(report)));
    expect(verdictOf(walked, false)).toBe(report.verdict);
    expect(report.verdict, `${file} oracle`).toBe(CHAIN_VERDICTS[file]);
  });

  it("has a hand-written verdict for every chain scenario and no other", () => {
    expect(Object.keys(CHAIN_VERDICTS).sort()).toEqual(filesIn("chains"));
  });

  it.each(filesIn("streams"))("streams/%s: stream ends, scopes and expected report", (file) => {
    const scenario = fixture("streams", file);
    for (const record of asArray(scenario.records)) {
      expectValid("source-record", record, `${file} record`);
    }
    for (const manifest of asArray(scenario.manifests)) {
      expectValid("batch-manifest", manifest, `${file} manifest`);
    }
    expectValid("verification-report", scenario.expected_report ?? null, `${file} report`);
    const report = asObject(scenario.expected_report);
    checkReportCounts(report);
    const allowWarnings = scenario.allow_warnings === true;
    expect(asObject(report.policy).allow_warnings).toBe(allowWarnings);

    // Recomputed here: every item, the verdict of the whole, and the verdict of each scope.
    const records = asArray(scenario.records);
    const manifests = asArray(scenario.manifests).map(
      (signed) => asObject(signed).manifest ?? null,
    );
    const declared = declaredLosses(records);
    const walked = [
      ...walkRecordChains(records, declared),
      ...walkManifestChains(manifests, declared),
      ...walkStreamEnds(records, manifests, streamEnds(asArray(scenario.stream_ends)), declared),
    ];
    expect(itemKeys(walked)).toEqual(itemKeys(reportItems(report)));
    expect(verdictOf(walked, allowWarnings)).toBe(report.verdict);
    const scopes = scopesOf(walked, allowWarnings);
    expect(scopes).toEqual(report.scopes);

    const oracle = STREAM_VERDICTS[file];
    expect(oracle, `${file} has no hand-written verdict`).toBeDefined();
    if (oracle === undefined) return;
    expect(report.verdict, `${file} oracle`).toBe(oracle[0]);
    const verdicts = Object.fromEntries(scopes.map((scope) => [scope.scope, scope.verdict]));
    for (const [scope, verdict] of Object.entries(oracle[1])) {
      expect(verdicts[scope], `${file} ${scope}`).toBe(verdict);
    }
    // A scope the oracle does not list is the declared first epoch's link, which passes.
    for (const scope of scopes) {
      if (!(scope.scope in oracle[1])) {
        expect([scope.scope, scope.verdict]).toEqual(["continuity:golden-source/1", "pass"]);
      }
    }
  });

  it("has a hand-written verdict for every stream scenario and no other", () => {
    expect(Object.keys(STREAM_VERDICTS).sort()).toEqual(filesIn("streams"));
  });

  it("never lets an incomplete epoch lower a healthy one, or a failure become incomplete", () => {
    const ok = (stream: string): Item => ({
      check: "record_chain",
      subject: `record:${stream}/1`,
      status: "verified",
      reason: "first_record_of_epoch",
      stream,
    });
    const unclean: Item = {
      check: "stream_end",
      subject: "stream:s/1",
      status: "warning",
      reason: "stream_end_unclean",
      stream: "s/1",
    };
    const lost: Item = {
      check: "epoch_link",
      subject: "manifest:x",
      status: "unverifiable",
      reason: "epoch_link_missing",
      stream: "s/2",
    };
    const broken: Item = { ...ok("s/2"), status: "failed", reason: "chain_break" };
    // An unclean end is incomplete under either policy.
    expect(verdictOf([ok("s/1"), unclean], true)).toBe("incomplete");
    expect(verdictOf([ok("s/1"), unclean], false)).toBe("incomplete");
    const verdicts = (items: Item[]) =>
      Object.fromEntries(scopesOf(items, true).map((scope) => [scope.scope, scope.verdict]));
    expect(verdicts([ok("s/1"), unclean, ok("s/2"), lost])).toEqual({
      "continuity:s/2": "incomplete",
      "stream:s/1": "incomplete",
      "stream:s/2": "pass",
    });
    expect(verdicts([ok("s/1"), unclean, broken])).toEqual({
      "stream:s/1": "incomplete",
      "stream:s/2": "fail",
    });
    expect(verdictOf([ok("s/1"), unclean, broken], true)).toBe("fail");
    // A failed link counts against the epoch whose manifest makes the claim.
    const mismatch: Item = { ...lost, status: "failed", reason: "epoch_link_mismatch" };
    expect(verdicts([ok("s/1"), ok("s/2"), mismatch])).toEqual({
      "continuity:s/2": "fail",
      "stream:s/1": "pass",
      "stream:s/2": "fail",
    });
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
    const report = asObject(scenario.expected_report);
    checkReportCounts(report);

    // Recomputed here: policy v1 over the trust set, the signature through node:crypto.
    const outcome = evaluateSignature(
      asObject(scenario.signed_manifest),
      asArray(scenario.trust).map((keyRecord) => asObject(keyRecord)),
      asObject(scenario.policy),
      asObject(scenario.context),
    );
    expect(itemKeys([outcome])).toEqual(itemKeys(reportItems(report)));
    expect(verdictOf([outcome], asObject(scenario.policy).allow_warnings === true)).toBe(
      report.verdict,
    );
    const oracle = POLICY_OUTCOMES[file];
    expect([outcome.status, outcome.reason, report.verdict], `${file} oracle`).toEqual(oracle);
    // The context and policy the report echoes are the ones the scenario states.
    expect(report.policy).toEqual(scenario.policy);
    expect(asObject(report.inputs).mode).toBe(asObject(scenario.context).mode);
  });

  it("has a hand-written outcome for every policy scenario and no other", () => {
    expect(Object.keys(POLICY_OUTCOMES).sort()).toEqual(filesIn("policy"));
  });

  it("never lets a revocation improve an outcome (policy v1 precedence)", () => {
    // Built from a golden scenario: the trust record is not signed, so the signature stays valid.
    const scenario = fixture("policy", "retired-historical-unproven.json");
    const signed = asObject(scenario.signed_manifest);
    const policy = asObject(scenario.policy);
    const retired = asObject(asArray(scenario.trust)[0]);
    const revokedLater: JsonObject = {
      ...retired,
      status: "revoked",
      revocation: {
        effective_from_utc: "2026-08-01T00:00:00Z",
        reason: "key_compromise",
        revoked_at_utc: "2026-08-02T00:00:00Z",
      },
    };
    expectValid("key-record", revokedLater, "retired then revoked");
    const at = (anchored: string): JsonObject => ({
      existence: { anchored_utc: anchored, independent: true },
      mode: "historical",
      verification_time_utc: null,
    });
    const status = (key: JsonObject, anchored: string) => {
      const outcome = evaluateSignature(signed, [key], policy, at(anchored));
      return [outcome.status, outcome.reason];
    };
    // Anchored after accept_until (2026-06-02) and before the revocation takes effect: without
    // the revocation this is unverifiable, so with it the outcome is no better.
    expect(status(retired, "2026-07-01T00:00:00Z")).toEqual([
      "unverifiable",
      "key_validity_unproven",
    ]);
    expect(status(revokedLater, "2026-07-01T00:00:00Z")).toEqual([
      "unverifiable",
      "key_validity_unproven",
    ]);
    // Anchored while the key was still acceptable: the later revocation is stated as a warning.
    expect(status(revokedLater, "2026-03-01T00:00:00Z")).toEqual(["warning", "key_revoked_later"]);
    // Anchored at or after effective_from: failed, whatever else the record says.
    expect(status(revokedLater, "2026-08-01T00:00:00Z")).toEqual(["failed", "key_revoked"]);
    // A dependent anchor proves nothing unless the policy allows it.
    const dependent: JsonObject = {
      existence: { anchored_utc: "2026-03-01T00:00:00Z", independent: false },
      mode: "historical",
      verification_time_utc: null,
    };
    expect(evaluateSignature(signed, [retired], policy, dependent).status).toBe("unverifiable");
    expect(evaluateSignature(signed, [revokedLater], policy, dependent).status).toBe("failed");
  });

  it("applies the retirement grace inclusively at accept_until_utc and not after", () => {
    const scenario = fixture("policy", "retired-within-grace.json");
    const signed = asObject(scenario.signed_manifest);
    const trust = asArray(scenario.trust).map((keyRecord) => asObject(keyRecord));
    const policy = asObject(scenario.policy);
    const submit = (now: string) => {
      const outcome = evaluateSignature(signed, trust, policy, {
        existence: null,
        mode: "submission",
        verification_time_utc: now,
      });
      return [outcome.status, outcome.reason];
    };
    expect(submit("2026-06-02T00:00:00Z")).toEqual(["verified", "key_retired_within_grace"]);
    expect(submit("2026-06-02T00:00:00.000000001Z")).toEqual(["failed", "key_retired"]);
  });
});

// ---- Independent verification: verdict, chains and policy v1 --------------------------------

// `stream` is the stream ("<source_id>/<epoch>") the item was found in; `absentIn` is set on an
// epoch-link item that shows records of an earlier epoch absent. Both are this file's own
// bookkeeping for scopes and are not part of a report item.
type Item = {
  check: string;
  subject: string;
  status: string;
  reason: string;
  stream?: string | undefined;
  absentIn?: string | undefined;
};

const GAP_REASONS = new Set(["sequence_gap_declared", "sequence_gap_undeclared"]);
// Records known to be absent, or possibly absent after an unclean end: never a pass.
const ABSENCE_REASONS = new Set([...GAP_REASONS, "stream_end_unclean"]);

// Verdict rules of the verification report: fail when anything failed; otherwise incomplete
// when anything is unverifiable, when any item reports a sequence gap or an unclean stream end
// (whatever the policy allows for other warnings), when warnings are present and not allowed,
// or when there are no items; otherwise pass. Nothing turns a fail into incomplete.
function verdictOf(items: Item[], allowWarnings: boolean): string {
  if (items.some((item) => item.status === "failed")) return "fail";
  if (items.length === 0) return "incomplete";
  if (items.some((item) => item.status === "unverifiable")) return "incomplete";
  if (items.some((item) => ABSENCE_REASONS.has(item.reason))) return "incomplete";
  if (items.some((item) => item.status === "warning") && !allowWarnings) return "incomplete";
  return "pass";
}

function reportItems(report: JsonObject): Item[] {
  return asArray(report.items).map((value) => {
    const item = asObject(value);
    return {
      check: asString(item.check),
      subject: asString(item.subject),
      status: asString(item.status),
      reason: asString(item.reason),
    };
  });
}

// Order is not compared: reports sort their items, and this file does not reproduce that sort.
function itemKeys(items: Item[]): string[] {
  return items.map((item) => `${item.subject} ${item.check} ${item.status} ${item.reason}`).sort();
}

// The report schema cannot compare counts with items; this does, with the verdict rules.
function checkReportCounts(report: JsonObject): void {
  const counts: Record<string, number> = { verified: 0, warning: 0, unverifiable: 0, failed: 0 };
  const items = reportItems(report);
  for (const item of items) {
    counts[item.status] = (counts[item.status] ?? 0) + 1;
  }
  expect(report.summary).toEqual(counts);
  expect(report.verdict).toBe(verdictOf(items, asObject(report.policy).allow_warnings === true));
}

// Written by hand from the Phase 2A prompt (sections 9.6, 9.7 and 9.11), not from any output.
const CHAIN_VERDICTS: Record<string, string> = {
  "chain-break.json": "fail",
  "duplicate.json": "incomplete",
  "epoch-link-missing.json": "incomplete",
  "epoch-link.json": "pass",
  "equivocation.json": "fail",
  "gap-declared.json": "incomplete",
  "gap-undeclared.json": "incomplete",
  "intact.json": "pass",
  "manifest-equivocation.json": "fail",
  "manifest-gap.json": "incomplete",
  "reordered-supply.json": "pass",
};

// Written by hand from policy v1 (ADR-0025): status and reason of the signature, then verdict.
const POLICY_OUTCOMES: Record<string, [string, string, string]> = {
  "active-verified.json": ["verified", "signature_valid", "pass"],
  "algorithm-not-allowed.json": ["failed", "algorithm_not_allowed", "fail"],
  "purpose-mismatch.json": ["failed", "key_purpose_mismatch", "fail"],
  "retired-after-grace.json": ["failed", "key_retired", "fail"],
  "retired-historical-proven.json": ["verified", "key_retired_proven_before", "pass"],
  "retired-historical-unproven.json": ["unverifiable", "key_validity_unproven", "incomplete"],
  "retired-within-grace.json": ["verified", "key_retired_within_grace", "pass"],
  "revoked-after-effective.json": ["failed", "key_revoked", "fail"],
  "revoked-before-effective.json": ["warning", "key_revoked_later", "incomplete"],
  "revoked-submission.json": ["failed", "key_revoked", "fail"],
  "test-key-rejected.json": ["failed", "test_key_rejected", "fail"],
  "unknown-key-failed.json": ["failed", "key_untrusted", "fail"],
  "unknown-key-unverifiable.json": ["unverifiable", "key_untrusted", "incomplete"],
};

function notExercised(what: string): never {
  throw new Error(`no vector exercises this branch, so this file states no outcome: ${what}`);
}

type Range = { from: bigint; to: bigint };

function streamOf(ordering: JsonObject): string {
  return `${asString(ordering.source_id)}/${asString(ordering.stream_epoch)}`;
}

// Loss ranges a source declared: sensor.lifecycle records of lifecycle_type loss_marker that
// state both ends of the range. A marker with only a count covers no specific gap.
function declaredLosses(records: Json[]): Map<string, Range[]> {
  const declared = new Map<string, Range[]>();
  for (const value of records) {
    const record = asObject(value);
    if (record.event_type !== "sensor.lifecycle") continue;
    const event = asObject(record.event);
    if (event.lifecycle_type !== "loss_marker") continue;
    const marker = asObject(event.loss_marker);
    if (typeof marker.from_sequence !== "string" || typeof marker.to_sequence !== "string")
      continue;
    const stream = streamOf(asObject(record.ordering));
    const ranges = declared.get(stream) ?? [];
    ranges.push({ from: BigInt(marker.from_sequence), to: BigInt(marker.to_sequence) });
    declared.set(stream, ranges);
  }
  return declared;
}

// Every number from first to last, inclusive, lies inside some declared range.
function covered(ranges: Range[], first: bigint, last: bigint): boolean {
  for (let n = first; n <= last; n += 1n) {
    if (!ranges.some((range) => range.from <= n && n <= range.to)) return false;
  }
  return true;
}

function gapItem(ranges: Range[], first: bigint, last: bigint): [string, string] {
  return covered(ranges, first, last)
    ? ["warning", "sequence_gap_declared"]
    : ["unverifiable", "sequence_gap_undeclared"];
}

// Per-stream record chains (FR-FOR-003): each stream in sequence order, whatever order the
// records were supplied in.
function walkRecordChains(records: Json[], declared: Map<string, Range[]>): Item[] {
  type Entry = { hash: string; predecessor: string | null; copies: number };
  type Stream = { boots: Set<string>; bySequence: Map<bigint, Entry[]> };
  const streams = new Map<string, Stream>();
  for (const value of records) {
    const record = asObject(value);
    const ordering = asObject(record.ordering);
    const key = streamOf(ordering);
    const stream: Stream = streams.get(key) ?? { boots: new Set(), bySequence: new Map() };
    streams.set(key, stream);
    stream.boots.add(asString(ordering.boot_id));
    const sequence = BigInt(asString(ordering.source_sequence));
    const entries = stream.bySequence.get(sequence) ?? [];
    stream.bySequence.set(sequence, entries);
    const hash = contentHash(record);
    const same = entries.find((entry) => entry.hash === hash);
    if (same) {
      same.copies += 1;
    } else {
      const predecessor = record.predecessor_hash ?? null;
      if (predecessor !== null && typeof predecessor !== "string") notExercised("predecessor type");
      entries.push({ hash, predecessor, copies: 1 });
    }
  }

  const items: Item[] = [];
  for (const [key, stream] of streams) {
    if (stream.boots.size !== 1) notExercised("more than one boot_id in a stream");
    const ranges = declared.get(key) ?? [];
    const sequences = [...stream.bySequence.keys()].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    let previous: bigint | undefined;
    for (const sequence of sequences) {
      const entries = stream.bySequence.get(sequence) ?? [];
      const subject = `record:${key}/${sequence.toString()}`;
      const add = (status: string, reason: string) =>
        items.push({ check: "record_chain", subject, status, reason, stream: key });
      for (const entry of entries) {
        if (sequence === 1n) {
          if (entry.predecessor === null) add("verified", "first_record_of_epoch");
          else add("failed", "chain_break");
        } else if (entry.predecessor === null) {
          add("failed", "chain_break");
        } else if (previous === undefined || previous < sequence - 1n) {
          add(...gapItem(ranges, (previous ?? 0n) + 1n, sequence - 1n));
        } else {
          const before = stream.bySequence.get(previous) ?? [];
          if (before.some((candidate) => candidate.hash === entry.predecessor)) {
            add("verified", "link_verified");
          } else {
            add("failed", "chain_break");
          }
        }
        if (entry.copies > 1) add("warning", "duplicate");
      }
      if (entries.length > 1) add("failed", "equivocation");
      previous = sequence;
    }
  }
  return items;
}

function manifestHash(manifest: Json): string {
  return digestText(taggedHash(TAG.batchManifest, utf8(canonicalize(manifest))));
}

// Per-stream manifest chains and epoch links, manifests ordered by first_sequence.
function walkManifestChains(manifests: Json[], declared: Map<string, Range[]>): Item[] {
  type Entry = { hash: string; manifest: JsonObject; first: bigint; last: bigint };
  const streams = new Map<string, Entry[]>();
  for (const value of manifests) {
    const manifest = asObject(value);
    const key = streamOf(manifest);
    const entries = streams.get(key) ?? [];
    streams.set(key, entries);
    entries.push({
      hash: manifestHash(manifest),
      manifest,
      first: BigInt(asString(manifest.first_sequence)),
      last: BigInt(asString(manifest.last_sequence)),
    });
  }
  const items: Item[] = [];
  for (const [key, entries] of streams) {
    entries.sort((a, b) => (a.first < b.first ? -1 : a.first > b.first ? 1 : 0));
    const ranges = declared.get(key) ?? [];
    entries.forEach((entry, index) => {
      const subject = `manifest:${entry.hash}`;
      const add = (check: string, status: string, reason: string, absentIn?: string) =>
        items.push({ check, subject, status, reason, stream: key, absentIn });
      const previous = index === 0 ? undefined : entries[index - 1];
      if (previous === undefined) {
        // The first manifest of the epoch: no predecessor manifest, and it carries the epoch link.
        if (entry.manifest.prev_manifest_hash !== null)
          notExercised("first manifest with a predecessor");
        add("manifest_chain", "verified", "link_verified");
        const reason = entry.manifest.previous_epoch_reason;
        const link = entry.manifest.previous_epoch;
        if (link === null || link === undefined) {
          if (reason === "first_epoch_of_source")
            add("epoch_link", "verified", "first_epoch_declared");
          else if (reason === "source_state_lost")
            add("epoch_link", "unverifiable", "epoch_link_missing");
          else notExercised(`previous_epoch_reason ${String(reason)}`);
          return;
        }
        const named = asObject(link);
        const earlierKey = `${asString(entry.manifest.source_id)}/${asString(named.stream_epoch)}`;
        const earlier = streams.get(earlierKey);
        if (earlier === undefined || earlier.length === 0) {
          add("epoch_link", "unverifiable", "epoch_link_missing");
          return;
        }
        const end = earlier.reduce((a, b) => (b.last > a.last ? b : a));
        const namedLast = BigInt(asString(named.last_sequence));
        if (end.last < namedLast) {
          // The link names a record beyond the manifests supplied: the tail of the earlier epoch
          // is absent. Missing data, never a mismatch (owner decision 1 of 2026-12-21).
          const earlierRanges = declared.get(earlierKey) ?? [];
          add("epoch_link", ...gapItem(earlierRanges, end.last + 1n, namedLast), earlierKey);
          return;
        }
        const matches =
          end.manifest.last_sequence === named.last_sequence &&
          end.manifest.last_record_hash === named.last_record_hash;
        if (matches) add("epoch_link", "verified", "epoch_link_verified");
        else add("epoch_link", "failed", "epoch_link_mismatch");
        return;
      }
      if (entry.hash === previous.hash) {
        add("manifest_chain", "warning", "duplicate");
      } else if (entry.first <= previous.last) {
        add("manifest_chain", "failed", "equivocation");
      } else if (entry.first > previous.last + 1n) {
        add("manifest_chain", ...gapItem(ranges, previous.last + 1n, entry.first - 1n));
      } else if (
        entry.manifest.prev_manifest_hash === previous.hash &&
        entry.manifest.first_predecessor_hash === previous.manifest.last_record_hash
      ) {
        add("manifest_chain", "verified", "link_verified");
      } else {
        add("manifest_chain", "failed", "chain_break");
      }
    });
  }
  return items;
}

// Canonical UTC text (seconds, with up to nine fractional digits) as nanoseconds since the epoch.
// ---- Stream ends and scopes (ADR-0026 section 5; owner decision 1 of 2026-12-21) -------------

type StreamEnd = { state: string; final: { sequence: bigint; hash: string } | undefined };

// The statements of a streams/ vector. This is the vector format, not a wire contract.
function streamEnds(values: Json[]): Map<string, StreamEnd> {
  const ends = new Map<string, StreamEnd>();
  for (const value of values) {
    const statement = asObject(value);
    const key = streamOf(statement);
    if (ends.has(key)) throw new Error(`two end statements for ${key}`);
    const final = statement.final_record;
    ends.set(key, {
      state: asString(statement.state),
      final:
        final === null || final === undefined
          ? undefined
          : {
              sequence: BigInt(asString(asObject(final).sequence)),
              hash: asString(asObject(final).record_hash),
            },
    });
  }
  return ends;
}

// How each stream ended, for every stream among the records, the manifests and the statements.
function walkStreamEnds(
  records: Json[],
  manifests: Json[],
  ends: Map<string, StreamEnd>,
  declared: Map<string, Range[]>,
): Item[] {
  type Held = { records: Map<bigint, Set<string>>; manifestEnds: [bigint, string][] };
  const held = new Map<string, Held>();
  const heldOf = (key: string): Held => {
    const entry = held.get(key) ?? { records: new Map(), manifestEnds: [] };
    held.set(key, entry);
    return entry;
  };
  for (const value of records) {
    const record = asObject(value);
    const ordering = asObject(record.ordering);
    const sequence = BigInt(asString(ordering.source_sequence));
    const byHash = heldOf(streamOf(ordering)).records;
    byHash.set(sequence, (byHash.get(sequence) ?? new Set()).add(contentHash(record)));
  }
  for (const value of manifests) {
    const manifest = asObject(value);
    heldOf(streamOf(manifest)).manifestEnds.push([
      BigInt(asString(manifest.last_sequence)),
      asString(manifest.last_record_hash),
    ]);
  }
  for (const key of ends.keys()) heldOf(key);

  const items: Item[] = [];
  for (const [key, stream] of held) {
    const add = (status: string, reason: string) =>
      items.push({ check: "stream_end", subject: `stream:${key}`, status, reason, stream: key });
    const end = ends.get(key);
    if (end?.final === undefined) {
      // Nothing the source signed bounds the tail.
      if (end === undefined || end.state === "not_reported" || end.state === "clean")
        add("warning", "stream_end_not_reported");
      else if (end.state === "unclean") add("warning", "stream_end_unclean");
      else if (end.state === "unknown") add("unverifiable", "stream_end_unknown");
      else notExercised(`stream end state ${end.state}`);
      continue;
    }
    if (end.state === "not_reported") notExercised("a final record without a reported state");
    const final = end.final;
    let highestAtOrBelow = 0n;
    let present = false;
    let failed = false;
    let differs = false;
    const recordsAbove = [...stream.records.keys()].some((sequence) => sequence > final.sequence);
    const manifestAbove = stream.manifestEnds.some(([last]) => last > final.sequence);
    if (recordsAbove) add("failed", "record_after_stream_end");
    if (manifestAbove) add("failed", "record_after_stream_end");
    failed = recordsAbove || manifestAbove;
    for (const [sequence, hashes] of stream.records) {
      if (sequence > final.sequence) continue;
      if (sequence > highestAtOrBelow) highestAtOrBelow = sequence;
      if (sequence !== final.sequence) continue;
      if (hashes.has(final.hash)) present = true;
      if ([...hashes].some((hash) => hash !== final.hash)) {
        add("failed", "stream_end_mismatch");
        differs = true;
      }
    }
    let manifestDiffers = false;
    for (const [last, hash] of stream.manifestEnds) {
      if (last > final.sequence) continue;
      if (last > highestAtOrBelow) highestAtOrBelow = last;
      if (last !== final.sequence) continue;
      if (hash === final.hash) present = true;
      else manifestDiffers = true;
    }
    if (manifestDiffers) add("failed", "stream_end_mismatch");
    if (differs || manifestDiffers) continue;
    if (!present) {
      add(...gapItem(declared.get(key) ?? [], highestAtOrBelow + 1n, final.sequence));
    } else if (!failed) {
      add("verified", "stream_end_verified");
    }
  }
  return items;
}

type Scope = { scope: string; verdict: string; summary: Record<string, number> };

// One verdict per scope. A stream's scope: its own record_chain, manifest_chain and stream_end
// items, a failed epoch_link item of its own first manifest, and an epoch_link gap item of a
// later epoch that shows this epoch's records absent. A continuity scope: the epoch_link item
// into that epoch. Sorted by scope name.
function scopesOf(items: Item[], allowWarnings: boolean): Scope[] {
  const members = new Map<string, Item[]>();
  const put = (scope: string, item: Item) => {
    members.set(scope, [...(members.get(scope) ?? []), item]);
  };
  for (const item of items) {
    if (item.stream === undefined) throw new Error(`an item without a stream: ${item.subject}`);
    if (item.check !== "epoch_link") {
      put(`stream:${item.stream}`, item);
      continue;
    }
    put(`continuity:${item.stream}`, item);
    if (item.status === "failed") put(`stream:${item.stream}`, item);
    if (item.absentIn !== undefined) put(`stream:${item.absentIn}`, item);
  }
  return [...members.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([scope, scoped]) => {
      const summary: Record<string, number> = {
        verified: 0,
        warning: 0,
        unverifiable: 0,
        failed: 0,
      };
      for (const item of scoped) summary[item.status] = (summary[item.status] ?? 0) + 1;
      return { scope, verdict: verdictOf(scoped, allowWarnings), summary };
    });
}

// Written by hand from owner decision 1 of 2026-12-21 and ADR-0026 section 5, not from any
// output: the verdict of the whole report, then the verdict of each stream and of each
// continuity the scenario is about. (The link of a first epoch is not listed: it always passes.)
const STREAM_VERDICTS: Record<string, [string, Record<string, string>]> = {
  "clean-end.json": ["pass", { "stream:golden-source/1": "pass" }],
  "drain-incomplete.json": ["incomplete", { "stream:golden-source/1": "incomplete" }],
  "end-mismatch.json": ["fail", { "stream:golden-source/1": "fail" }],
  "failure-not-downgraded.json": [
    "fail",
    { "stream:golden-source/1": "incomplete", "stream:golden-source/2": "fail" },
  ],
  "legacy-allowed.json": ["pass", { "stream:golden-source/1": "pass" }],
  "legacy-strict.json": ["incomplete", { "stream:golden-source/1": "incomplete" }],
  "link-tail-absent.json": [
    "incomplete",
    {
      "continuity:golden-source/2": "incomplete",
      "stream:golden-source/1": "incomplete",
      "stream:golden-source/2": "pass",
    },
  ],
  "record-after-end.json": ["fail", { "stream:golden-source/1": "fail" }],
  "state-lost-then-healthy.json": [
    "incomplete",
    {
      "continuity:golden-source/2": "incomplete",
      "stream:golden-source/1": "incomplete",
      "stream:golden-source/2": "pass",
    },
  ],
  "unclean-end.json": ["incomplete", { "stream:golden-source/1": "incomplete" }],
  "unclean-then-healthy.json": [
    "incomplete",
    {
      "continuity:golden-source/2": "pass",
      "stream:golden-source/1": "incomplete",
      "stream:golden-source/2": "pass",
    },
  ],
};

function utcNanos(text: string): bigint {
  const match = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{1,9}))?Z$/.exec(text);
  if (!match) throw new Error(`not a canonical UTC time: ${text}`);
  const seconds = Date.parse(`${match[1] ?? ""}Z`);
  expect(Number.isNaN(seconds)).toBe(false);
  return BigInt(seconds / 1000) * 1_000_000_000n + BigInt((match[2] ?? "").padEnd(9, "0"));
}

function optionalNanos(value: Json | undefined): bigint | undefined {
  return typeof value === "string" ? utcNanos(value) : undefined;
}

// Policy v1 for a batch signature (ADR-0025), checks in the documented order: algorithm
// allowlist, trust set, purpose, test-only keys, the signature itself, then key status by mode.
// Revocation is decided before retirement and expiry, and never improves an outcome.
function evaluateSignature(
  signed: JsonObject,
  trust: JsonObject[],
  policy: JsonObject,
  context: JsonObject,
): Item {
  const manifest = asObject(signed.manifest);
  const signature = asObject(signed.signature);
  const subject = `manifest:${manifestHash(manifest)}`;
  const item = (status: string, reason: string): Item => ({
    check: "signature",
    subject,
    status,
    reason,
  });

  if (signature.alg !== "ed25519") return item("failed", "algorithm_not_allowed");
  const key = trust.find((candidate) => candidate.key_id === signature.key_id);
  if (key === undefined) return item(asString(policy.unknown_key_outcome), "key_untrusted");
  if (key.alg !== signature.alg) notExercised("key algorithm differs from the signature's");
  if (key.purpose !== "batch_signing") return item("failed", "key_purpose_mismatch");
  if (key.test_only === true && policy.allow_test_keys !== true) {
    return item("failed", "test_key_rejected");
  }
  if (manifest.key_id !== signature.key_id)
    notExercised("manifest and signature name different keys");
  const message = framed(TAG.sigBatchManifest, utf8(canonicalize(manifest)));
  const publicKey = publicKeyFromRaw(fromBase64url(asString(key.public_key)));
  if (!verify(null, message, publicKey, fromBase64url(asString(signature.value)))) {
    notExercised("an invalid signature under a trusted key");
  }

  const revocation = key.revocation === null ? undefined : asObject(key.revocation);
  const retirement = key.retirement === null ? undefined : asObject(key.retirement);
  const acceptUntil = optionalNanos(retirement?.accept_until_utc);
  const validUntil = optionalNanos(key.valid_until_utc);

  if (context.mode === "submission") {
    const now = utcNanos(asString(context.verification_time_utc));
    if (revocation !== undefined) return item("failed", "key_revoked");
    if (validUntil !== undefined) notExercised("submission under a key with valid_until_utc");
    if (acceptUntil !== undefined) {
      return now <= acceptUntil
        ? item("verified", "key_retired_within_grace")
        : item("failed", "key_retired");
    }
    return item("verified", "signature_valid");
  }

  // Historical: the key's status at the time the evidence is proven to have existed.
  const existence = context.existence === null ? undefined : asObject(context.existence);
  const usable =
    existence !== undefined &&
    (existence.independent === true || policy.allow_non_independent_anchors === true);
  const anchored = usable ? utcNanos(asString(existence.anchored_utc)) : undefined;
  if (validUntil !== undefined) notExercised("historical check of an expired key");
  const deadline = acceptUntil;
  const withinDeadline = deadline === undefined || (anchored !== undefined && anchored <= deadline);
  if (revocation !== undefined) {
    const effectiveFrom = utcNanos(asString(revocation.effective_from_utc));
    if (anchored === undefined || anchored >= effectiveFrom) return item("failed", "key_revoked");
    if (!withinDeadline) return item("unverifiable", "key_validity_unproven");
    return item("warning", "key_revoked_later");
  }
  if (deadline === undefined) return item("verified", "signature_valid");
  return withinDeadline
    ? item("verified", "key_retired_proven_before")
    : item("unverifiable", "key_validity_unproven");
}

// What a ForgeSensor event states about its observed time, as the envelope may repeat it:
// the time in the shortest canonical form or null; the bound in milliseconds, rounded up, or
// null with the reason. Written from the envelope schema's field descriptions.
function sensorTimes(event: JsonObject): {
  observed: string | null;
  boundMs: number | null;
  reason: string | null;
} {
  const text = event.observed_time_utc;
  if (text === null || text === undefined) {
    return { observed: null, boundMs: null, reason: "observed_time_unknown" };
  }
  // Shortest canonical form: no trailing zeros in the fraction, no fraction when it is zero.
  const observed = asString(text)
    .replace(/(\.[0-9]*?)0+Z$/, "$1Z")
    .replace(/\.Z$/, "Z");
  const bound = event.time_uncertainty_ns;
  if (typeof bound === "string" && BigInt(bound) > 0n) {
    const nanoseconds = BigInt(bound);
    const milliseconds = (nanoseconds + 999_999n) / 1_000_000n;
    return { observed, boundMs: Number(milliseconds), reason: null };
  }
  return { observed, boundMs: null, reason: "source_states_no_uncertainty" };
}

describe("envelope v1", () => {
  const kinds = filesIn("envelope", "valid")
    .filter((name) => name.endsWith(".envelope.json"))
    .map((name) => name.slice(0, -".envelope.json".length))
    .sort();

  it("has the four sensor event types and the two time cases", () => {
    expect(kinds).toEqual([
      "file",
      "lifecycle",
      "network",
      "process",
      "process-bounded-time",
      "process-unknown-time",
    ]);
  });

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

    // Time fields repeat what the signed event states and nothing more (DEC-1D-135): a null
    // observed time stays null, the monotonic value is kept, and a bound in nanoseconds is
    // rounded up to milliseconds or stays null with a reason. Recomputed here from the event.
    const event = asObject(record.event);
    const stated = sensorTimes(event);
    expect(envelope.observed_time_utc).toBe(stated.observed);
    expect(envelope.monotonic_time_ns).toBe(event.monotonic_ns ?? null);
    expect(envelope.observed_time_uncertainty_ms).toBe(stated.boundMs);
    expect(envelope.observed_time_uncertainty_reason).toBe(stated.reason);
    expect(envelope.observed_time_utc).not.toBe(envelope.ingest_time_utc);
    // Sensor events state no separate event time, so none is given and nothing bounds it.
    expect(envelope.event_time_utc).toBeNull();
    expect(envelope.time_uncertainty_ms).toBeNull();
    expect(envelope.time_uncertainty_reason).toBe("event_time_unknown");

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
    expect(invalid.length).toBeGreaterThanOrEqual(21);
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
    // The golden envelopes carry no event time, so a bound needs one stated first.
    const envelope: JsonObject = {
      ...fixture("envelope", "valid", "process.envelope.json"),
      event_time_utc: "2026-01-01T00:00:01Z",
    };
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

  it("keeps unknown distinct from zero, empty and absent", () => {
    const envelope = fixture("envelope", "valid", "process.envelope.json");
    const check = validator("envelope");
    const coverage = (drop: Json): JsonObject => ({
      hooks: null,
      scope: null,
      degraded: null,
      unsupported: null,
      drop_count_since_last: drop,
    });
    // Not reported at all, and reported with every member unknown: both valid, both unknown.
    expect(check({ ...envelope, coverage: null })).toBe(true);
    expect(check({ ...envelope, coverage: coverage(null) })).toBe(true);
    // An exact zero is a statement; it is a decimal string, never a JSON number.
    expect(check({ ...envelope, coverage: coverage("0") })).toBe(true);
    expect(check({ ...envelope, coverage: coverage(0) })).toBe(false);
    expect(check({ ...envelope, coverage: coverage("") })).toBe(false);
    // No hooks observing (an empty list) is a different statement from an unknown hook state.
    expect(check({ ...envelope, coverage: { ...coverage(null), hooks: [] } })).toBe(true);
    // A member may be null; it may not be left out, so a reader never infers it from absence.
    const withoutHooks: JsonObject = { ...coverage(null) };
    delete withoutHooks.hooks;
    expect(check({ ...envelope, coverage: withoutHooks })).toBe(false);
    const withoutCoverage: JsonObject = { ...envelope };
    delete withoutCoverage.coverage;
    expect(check(withoutCoverage)).toBe(false);
  });

  it("never states a bound on an unreliable clock or an unknown event time", () => {
    const envelope = fixture("envelope", "valid", "process.envelope.json");
    const check = validator("envelope");
    const withTime = (bound: Json, reason: Json, eventTime: Json = "2026-01-01T00:00:01Z") =>
      check({
        ...envelope,
        event_time_utc: eventTime,
        time_uncertainty_ms: bound,
        time_uncertainty_reason: reason,
      });
    // Each party that can detect a discontinuity has its own reason; none carries a bound.
    for (const reason of [
      "source_clock_unsynchronized",
      "source_detected_clock_discontinuity",
      "ingestion_detected_clock_discontinuity",
      "external_reference_detected_clock_discontinuity",
      "source_states_no_uncertainty",
    ]) {
      expect(withTime(null, reason), reason).toBe(true);
      expect(withTime(250, reason), reason).toBe(false);
    }
    // No bound and no reason is not a statement; zero is not a bound.
    expect(withTime(null, null)).toBe(false);
    expect(withTime(0, null)).toBe(false);
    // An unknown event time has no error bound, and says so.
    expect(withTime(null, "event_time_unknown", null)).toBe(true);
    expect(withTime(250, null, null)).toBe(false);
    // A known event time is not described as unknown.
    expect(withTime(null, "event_time_unknown")).toBe(false);
    // An unknown event time is explained by that and by nothing about a clock.
    expect(withTime(null, "source_clock_unsynchronized", null)).toBe(false);
  });

  it("accepts an unknown observed time and keeps what the source did state", () => {
    const envelope = fixture("envelope", "valid", "process-unknown-time.envelope.json");
    const record = fixture("envelope", "valid", "process-unknown-time.record.json");
    expect(asObject(record.event).observed_time_utc).toBeNull();
    expect(envelope.observed_time_utc).toBeNull();
    // The reason, the clock provenance and the monotonic value are all still there.
    expect(envelope.observed_time_uncertainty_reason).toBe("observed_time_unknown");
    expect(typeof envelope.clock_source).toBe("string");
    expect(typeof envelope.clock_sync_state).toBe("string");
    expect(envelope.monotonic_time_ns).toBe(asObject(record.event).monotonic_ns);
    expect(typeof envelope.monotonic_time_ns).toBe("string");
    // The ingestion time is a different field and was not put in its place.
    expect(typeof envelope.ingest_time_utc).toBe("string");

    const check = validator("envelope");
    // The member may be null; it may not be left out.
    for (const name of [
      "observed_time_utc",
      "observed_time_uncertainty_ms",
      "observed_time_uncertainty_reason",
    ]) {
      const without: JsonObject = { ...envelope };
      delete without[name];
      expect(check(without), name).toBe(false);
    }
    // An empty string is not an unknown time.
    expect(check({ ...envelope, observed_time_utc: "" })).toBe(false);
  });

  it("bounds each timestamp separately and only the one it describes", () => {
    const envelope = fixture("envelope", "valid", "process-bounded-time.envelope.json");
    const check = validator("envelope");
    // The source bounded its observed time; the event time is unknown and has no bound.
    expect(envelope.observed_time_uncertainty_ms).toBe(2);
    expect(envelope.time_uncertainty_ms).toBeNull();
    // The observed bound does not become a bound on the event time.
    expect(check({ ...envelope, time_uncertainty_ms: 2, time_uncertainty_reason: null })).toBe(
      false,
    );
    const observed = (time: Json, bound: Json, reason: Json) =>
      check({
        ...envelope,
        observed_time_utc: time,
        observed_time_uncertainty_ms: bound,
        observed_time_uncertainty_reason: reason,
      });
    const known = "2026-01-01T00:00:01Z";
    expect(observed(known, 5, null)).toBe(true);
    for (const reason of [
      "source_clock_unsynchronized",
      "source_detected_clock_discontinuity",
      "ingestion_detected_clock_discontinuity",
      "external_reference_detected_clock_discontinuity",
      "source_states_no_uncertainty",
    ]) {
      expect(observed(known, null, reason), reason).toBe(true);
      expect(observed(known, 5, reason), reason).toBe(false);
      // A reason about a clock does not explain a time that is not there.
      expect(observed(null, null, reason), reason).toBe(false);
    }
    // Missing information is not zero uncertainty, and zero is not a bound.
    expect(observed(known, null, null)).toBe(false);
    expect(observed(known, 0, null)).toBe(false);
    // An unknown observed time has no bound and says so; a known one is not called unknown.
    expect(observed(null, null, "observed_time_unknown")).toBe(true);
    expect(observed(null, 5, null)).toBe(false);
    expect(observed(known, null, "observed_time_unknown")).toBe(false);
    // Each reason belongs to its own timestamp.
    expect(observed(null, null, "event_time_unknown")).toBe(false);
    expect(check({ ...envelope, time_uncertainty_reason: "observed_time_unknown" })).toBe(false);
  });

  it("rounds a source bound up to milliseconds and never reads zero or absence as a bound", () => {
    const at = (bound: Json | undefined): JsonObject => {
      const event: JsonObject = { observed_time_utc: "2026-01-01T00:00:01Z" };
      if (bound !== undefined) event.time_uncertainty_ns = bound;
      return event;
    };
    expect(sensorTimes(at("1")).boundMs).toBe(1);
    expect(sensorTimes(at("1000000")).boundMs).toBe(1);
    expect(sensorTimes(at("1000001")).boundMs).toBe(2);
    expect(sensorTimes(at("18446744073709551615")).boundMs).toBe(18446744073710);
    for (const none of [undefined, null, "0"]) {
      expect(sensorTimes(at(none))).toEqual({
        observed: "2026-01-01T00:00:01Z",
        boundMs: null,
        reason: "source_states_no_uncertainty",
      });
    }
    // A bound stated for a time that is unknown bounds nothing.
    expect(sensorTimes({ observed_time_utc: null, time_uncertainty_ns: "5000000" })).toEqual({
      observed: null,
      boundMs: null,
      reason: "observed_time_unknown",
    });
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
