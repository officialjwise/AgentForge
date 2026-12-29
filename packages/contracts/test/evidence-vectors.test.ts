import { createHash, createPrivateKey, createPublicKey, sign, verify } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import Ajv2020, { type ValidateFunction } from "ajv/dist/2020";
import { describe, expect, it } from "vitest";
import {
  isPlaceholderTime,
  placeholderFields,
  rawReferenceAllowed,
} from "./support/envelope-values";

// Evidence golden vectors: TypeScript cross-check (Phase 2A, NFR-FOR-001).
//
// The vectors in fixtures/evidence/ are written by native/evidence-integrity/tools/
// evidence_vectors.cpp and checked by the C++ tests. This file recomputes them independently:
// its own canonicalizer for the agentforge-jcs-1 profile, tagged SHA-256 and Ed25519 through
// node:crypto, and its own RFC 9162 Merkle tree code. Nothing here calls the C++ library.
//
// Chain, stream, checkpoint and policy scenarios are also recomputed here, from the rules stated
// in ADR-0025, ADR-0026 and the verification report schema: a walk over the records, manifests
// and checkpoints, a policy v1 evaluation of each signature, the verdict, the verdict of each
// scope, and the order of the report's items. The expected reports in the fixtures are generator
// output, so each is compared with this file's own result and with a verdict table written by
// hand. Only (check, subject, status, reason) are recomputed: the detail text is wording, not
// contract. A branch no vector exercises throws instead of guessing an outcome.
//
// Negative vectors are checked by a strict parser written here for the agentforge-jcs-1 profile
// (JSON.parse cannot reject a duplicate member name, a lone surrogate or an integer out of
// range). It reads bytes, not a decoded string, so that invalid UTF-8 is its own to detect.
//
// Limits of this independence, stated so that nobody reads more into it:
//  - Both implementations were written from the same documents by the same project. A rule that
//    is wrong in the documents is wrong in both.
//  - The hand-written tables fix verdicts and policy outcomes, not every item of every report.
//  - Item details are not recomputed, so ties that only the detail breaks are taken from the
//    report as given; the order is otherwise reproduced.
//  - The inputs are the generator's. This file never builds a record, a manifest or a signature
//    of its own except to re-sign the golden vectors with the public test keys.
//  - Limits no vector reaches are not exercised: more than one boot_id in a stream, expired keys,
//    a signature key that differs from the signed object's key_id, anchors.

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

// ---- A strict parser for agentforge-jcs-1, written independently of the C++ code --------------
//
// The profile: UTF-8 without a byte order mark; no duplicate member names (compared after
// unescaping); no lone surrogates, escaped or encoded; integers only, within plus or minus
// 2^53 - 1, with no fraction and no exponent; at most 32 nested containers; strings of at most
// 65,536 bytes; documents of at most 1 MiB. The error names are the contract of the negative
// vectors (errors.hpp lists them; this file spells out only the ones a document can produce).

const MAX_DEPTH = 32;
const MAX_STRING_BYTES = 65_536;
const MAX_DOCUMENT_BYTES = 1_048_576;
const MAX_SAFE = 9_007_199_254_740_991n;

class StrictError extends Error {
  constructor(readonly code: string) {
    super(code);
  }
}

function strictParse(bytes: Buffer): Json {
  if (bytes.length > MAX_DOCUMENT_BYTES) throw new StrictError("json_document_too_large");
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    throw new StrictError("json_byte_order_mark");
  }
  let at = 0;
  const end = (): never => {
    throw new StrictError("json_unexpected_end");
  };
  const syntax = (): never => {
    throw new StrictError("json_invalid_syntax");
  };
  const peek = (): number => bytes[at] ?? end();
  const space = () => {
    while (at < bytes.length && [0x20, 0x09, 0x0a, 0x0d].includes(bytes[at] ?? 0)) at += 1;
  };

  // One code point of well-formed UTF-8 starting at a byte of 0x80 or above, or an error:
  // overlong forms, encoded surrogates, values above U+10FFFF and truncated sequences.
  const utf8Sequence = (): Buffer => {
    const first = peek();
    const length = first >= 0xf0 ? 4 : first >= 0xe0 ? 3 : first >= 0xc2 ? 2 : 0;
    if (length === 0 || first > 0xf4) throw new StrictError("json_invalid_utf8");
    if (at + length > bytes.length) throw new StrictError("json_invalid_utf8");
    let point = first & (length === 2 ? 0x1f : length === 3 ? 0x0f : 0x07);
    for (let index = 1; index < length; index += 1) {
      const next = bytes[at + index] ?? 0;
      if ((next & 0xc0) !== 0x80) throw new StrictError("json_invalid_utf8");
      point = (point << 6) | (next & 0x3f);
    }
    const least = length === 2 ? 0x80 : length === 3 ? 0x800 : 0x10000;
    if (point < least || point > 0x10ffff || (point >= 0xd800 && point <= 0xdfff)) {
      throw new StrictError("json_invalid_utf8");
    }
    const sequence = bytes.subarray(at, at + length);
    at += length;
    return Buffer.from(sequence);
  };

  const hex4 = (): number => {
    let value = 0;
    for (let index = 0; index < 4; index += 1) {
      const digit = Number.parseInt(String.fromCharCode(peek()), 16);
      if (Number.isNaN(digit)) throw new StrictError("json_invalid_escape");
      value = value * 16 + digit;
      at += 1;
    }
    return value;
  };

  const escape = (): Buffer => {
    const kind = String.fromCharCode(peek());
    at += 1;
    const simple: Record<string, string> = {
      '"': '"',
      "\\": "\\",
      "/": "/",
      b: "\b",
      f: "\f",
      n: "\n",
      r: "\r",
      t: "\t",
    };
    const plain = simple[kind];
    if (plain !== undefined) return Buffer.from(plain, "utf8");
    if (kind !== "u") throw new StrictError("json_invalid_escape");
    const unit = hex4();
    if (unit >= 0xdc00 && unit <= 0xdfff) throw new StrictError("json_lone_surrogate");
    if (unit < 0xd800 || unit > 0xdbff) return Buffer.from(String.fromCodePoint(unit), "utf8");
    // A high surrogate needs an escaped low surrogate right after it.
    if (bytes[at] !== 0x5c || bytes[at + 1] !== 0x75) throw new StrictError("json_lone_surrogate");
    at += 2;
    const low = hex4();
    if (low < 0xdc00 || low > 0xdfff) throw new StrictError("json_lone_surrogate");
    const point = 0x10000 + ((unit - 0xd800) << 10) + (low - 0xdc00);
    return Buffer.from(String.fromCodePoint(point), "utf8");
  };

  const string = (): string => {
    at += 1; // the opening quote
    const parts: Buffer[] = [];
    let length = 0;
    const push = (part: Buffer) => {
      length += part.length;
      if (length > MAX_STRING_BYTES) throw new StrictError("json_string_too_long");
      parts.push(part);
    };
    for (;;) {
      const byte = peek();
      if (byte === 0x22) {
        at += 1;
        return Buffer.concat(parts).toString("utf8");
      }
      if (byte < 0x20) throw new StrictError("json_control_character");
      if (byte === 0x5c) {
        at += 1;
        push(escape());
      } else if (byte < 0x80) {
        at += 1;
        push(Buffer.from([byte]));
      } else {
        push(utf8Sequence());
      }
    }
  };

  const isDigit = (byte: number | undefined) => byte !== undefined && byte >= 0x30 && byte <= 0x39;

  const number = (): number => {
    const start = at;
    if (peek() === 0x2d) at += 1;
    if (!isDigit(peek())) throw new StrictError("json_invalid_number");
    if (bytes[at] === 0x30 && isDigit(bytes[at + 1])) throw new StrictError("json_invalid_number");
    while (isDigit(bytes[at])) at += 1;
    if (bytes[at] === 0x2e) throw new StrictError("json_number_fraction");
    if (bytes[at] === 0x65 || bytes[at] === 0x45) throw new StrictError("json_number_exponent");
    const value = BigInt(bytes.subarray(start, at).toString("ascii"));
    if (value > MAX_SAFE || value < -MAX_SAFE) throw new StrictError("json_number_out_of_range");
    return value === 0n ? 0 : Number(value);
  };

  const literal = (text: string, value: Json): Json => {
    for (const character of text) {
      if (peek() !== character.charCodeAt(0)) syntax();
      at += 1;
    }
    return value;
  };

  const value = (depth: number): Json => {
    const byte = peek();
    if (byte === 0x7b || byte === 0x5b) {
      if (depth + 1 > MAX_DEPTH) throw new StrictError("json_depth_exceeded");
      return byte === 0x7b ? object(depth + 1) : array(depth + 1);
    }
    if (byte === 0x22) return string();
    if (byte === 0x2d || isDigit(byte)) return number();
    if (byte === 0x74) return literal("true", true);
    if (byte === 0x66) return literal("false", false);
    if (byte === 0x6e) return literal("null", null);
    return syntax();
  };

  const array = (depth: number): Json => {
    at += 1;
    const items: Json[] = [];
    space();
    if (peek() === 0x5d) {
      at += 1;
      return items;
    }
    for (;;) {
      space();
      items.push(value(depth));
      space();
      const next = peek();
      at += 1;
      if (next === 0x5d) return items;
      if (next !== 0x2c) syntax();
    }
  };

  const object = (depth: number): Json => {
    at += 1;
    const members: JsonObject = {};
    const names = new Set<string>();
    space();
    if (peek() === 0x7d) {
      at += 1;
      return members;
    }
    for (;;) {
      space();
      if (peek() !== 0x22) syntax();
      const name = string();
      if (names.has(name)) throw new StrictError("json_duplicate_key");
      names.add(name);
      space();
      if (peek() !== 0x3a) syntax();
      at += 1;
      space();
      // defineProperty, so that a member named __proto__ is an ordinary member.
      Object.defineProperty(members, name, {
        value: value(depth),
        enumerable: true,
        writable: true,
        configurable: true,
      });
      space();
      const next = peek();
      at += 1;
      if (next === 0x7d) return members;
      if (next !== 0x2c) syntax();
    }
  };

  space();
  const parsed = value(0);
  space();
  if (at < bytes.length) throw new StrictError("json_trailing_data");
  return parsed;
}

function strictError(bytes: Buffer): string | undefined {
  try {
    strictParse(bytes);
    return undefined;
  } catch (error) {
    if (error instanceof StrictError) return error.code;
    throw error;
  }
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
  "custody-record",
  "elided-entry",
  "enrollment-record",
  "envelope",
  "export-manifest",
  "export-proof",
  "inclusion-proof",
  "key-record",
  "ledger-entry",
  "provenance-graph",
  "registry-event",
  "rejection-record",
  "retention-policy",
  "service-key-record",
  "source-record",
  "timeline",
  "trust",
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
    // The strict parser accepts every positive vector and reads the same value.
    expect(canonicalize(strictParse(Buffer.from(input, "utf8"))), name).toBe(
      expected.toString("utf8"),
    );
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
    expect(keysInReportOrder(walked)).toEqual(reportKeys(report));
    expectReportOrder(report, file);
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
    expect(keysInReportOrder(walked)).toEqual(reportKeys(report));
    expectReportOrder(report, file);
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
    expect(keysInReportOrder([outcome])).toEqual(reportKeys(report));
    expectReportOrder(report, file);
    expect(verdictOf([outcome], asObject(scenario.policy).allow_warnings === true)).toBe(
      report.verdict,
    );
    const oracle = POLICY_OUTCOMES[file];
    expect([outcome.status, outcome.reason, report.verdict], `${file} oracle`).toEqual(oracle);
    // The context and policy the report echoes are the ones the scenario states.
    expect(report.policy).toEqual(scenario.policy);
    expect(asObject(report.inputs).mode).toBe(asObject(scenario.context).mode);
  });

  it.each(filesIn("checkpoints"))("checkpoints/%s: signatures, chain and report", (file) => {
    const scenario = fixture("checkpoints", file);
    const checkpoints = asArray(scenario.checkpoints).map((value) => asObject(value));
    for (const signed of checkpoints) {
      expectValid("checkpoint", signed, `${file} checkpoint`);
    }
    const trust = asArray(scenario.trust).map((keyRecord) => asObject(keyRecord));
    for (const keyRecord of trust) {
      expectValid("key-record", keyRecord, `${file} key`);
    }
    expectValid("verification-report", scenario.expected_report ?? null, `${file} report`);
    const report = asObject(scenario.expected_report);
    checkReportCounts(report);

    const policy = asObject(scenario.policy);
    const walked = walkCheckpoints(checkpoints, trust, policy, asObject(scenario.context));
    expect(keysInReportOrder(walked)).toEqual(reportKeys(report));
    expectReportOrder(report, file);
    expect(verdictOf(walked, policy.allow_warnings === true)).toBe(report.verdict);
    expect(report.verdict, `${file} oracle`).toBe(CHECKPOINT_VERDICTS[file]);
    expect(report.policy).toEqual(policy);
  });

  it("has a hand-written verdict for every checkpoint scenario and no other", () => {
    expect(Object.keys(CHECKPOINT_VERDICTS).sort()).toEqual(filesIn("checkpoints"));
  });

  it("keeps the reason-code registry equal to the library's list, and append-only", () => {
    const generated = fixture("report", "order.json");
    expect(STATUS_ORDER).toEqual(generated.statuses);
    expect(REASON_ORDER).toEqual(generated.reasons);
    expect(generated.sort_key).toEqual(["subject", "check", "status", "reason", "detail"]);
    expect(new Set(REASON_ORDER).size).toBe(REASON_ORDER.length);
    // The first 49 codes, in order, as they stood when stream ends were added (2026-12-21). A
    // later code is appended; this prefix never changes.
    const prefix = REASON_ORDER.slice(0, 49).join("\n");
    expect(createHash("sha256").update(prefix, "utf8").digest("hex")).toBe(
      "2635b6088fe7d6717c699fd8d31bb2cc0a616b04807dd136f857797b6d8f3220",
    );
    // The reasons that can never pass are the ones this file's verdict rule uses.
    expect([...asArray(reasonRegistry.never_pass).map(asString)].sort()).toEqual(
      [...ABSENCE_REASONS].sort(),
    );
    // Every reason a golden report uses is registered.
    for (const directory of ["chains", "streams", "checkpoints", "policy"]) {
      for (const file of filesIn(directory)) {
        for (const item of reportItems(asObject(fixture(directory, file).expected_report))) {
          expect(REASON_ORDER, `${directory}/${file}`).toContain(item.reason);
        }
      }
    }
  });

  it("orders items by status and reason position, not by spelling", () => {
    const item = (status: string, reason: string): Item => ({
      check: "record_chain",
      subject: "record:s/1/2",
      status,
      reason,
    });
    // "failed" sorts before "verified" alphabetically, and after it in a report.
    const mixed = [item("failed", "chain_break"), item("verified", "link_verified")];
    expect(keysInReportOrder(mixed)).toEqual([
      "record:s/1/2 record_chain verified link_verified",
      "record:s/1/2 record_chain failed chain_break",
    ]);
    // Within one status, reasons follow the registry: duplicate was registered before
    // stream_end_unclean, though "stream..." would also sort after "duplicate" by spelling;
    // sequence_gap_declared comes before duplicate, which spelling would reverse.
    const warnings = [item("warning", "duplicate"), item("warning", "sequence_gap_declared")];
    expect(keysInReportOrder(warnings).map((key) => key.split(" ")[3])).toEqual([
      "sequence_gap_declared",
      "duplicate",
    ]);
    // Subjects and checks compare as bytes.
    const subjects: Item[] = [
      { ...item("verified", "link_verified"), subject: "record:s/1/10" },
      { ...item("verified", "link_verified"), subject: "record:s/1/2" },
    ];
    expect(keysInReportOrder(subjects)[0]).toContain("record:s/1/10");
    // A reason that is not registered has no position: an error, never a guessed order.
    expect(() =>
      keysInReportOrder([item("verified", "no_such_reason"), item("verified", "link_verified")]),
    ).toThrow();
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

// ---- Checkpoint consistency ---------------------------------------------------------------------

// Each signature under policy v1 (checkpoint_signing keys), then per ledger in position order:
// the first checkpoint names no predecessor; each later one names the previous checkpoint's
// hash; two different checkpoints at one position are a fork; a predecessor that is not among
// those supplied may be a checkpoint left out, which is unverifiable and not a failure.
function walkCheckpoints(
  checkpoints: JsonObject[],
  trust: JsonObject[],
  policy: JsonObject,
  context: JsonObject,
): Item[] {
  type Entry = { hash: string; position: bigint; previous: string | null };
  const items: Item[] = [];
  const ledgers = new Map<string, Entry[]>();
  for (const signed of checkpoints) {
    const checkpoint = asObject(signed.checkpoint);
    const signature = asObject(signed.signature);
    const hash = digestText(taggedHash(TAG.checkpoint, utf8(canonicalize(checkpoint))));
    if (signature.alg !== checkpoint.alg)
      notExercised("checkpoint and signature algorithms differ");
    items.push(
      evaluateSigned(
        {
          subject: `checkpoint:${hash}`,
          body: checkpoint,
          signature,
          purpose: "checkpoint_signing",
          tag: TAG.sigCheckpoint,
        },
        trust,
        policy,
        context,
      ),
    );
    const previous = checkpoint.prev_checkpoint_hash ?? null;
    if (previous !== null && typeof previous !== "string") notExercised("predecessor type");
    const ledger = asString(checkpoint.ledger_id);
    ledgers.set(ledger, [
      ...(ledgers.get(ledger) ?? []),
      { hash, position: BigInt(asString(checkpoint.position)), previous },
    ]);
  }
  for (const entries of ledgers.values()) {
    entries.sort((a, b) =>
      a.position !== b.position ? (a.position < b.position ? -1 : 1) : a.hash < b.hash ? -1 : 1,
    );
    const supplied = new Set(entries.map((entry) => entry.hash));
    let previous: Entry | undefined;
    for (const entry of entries) {
      const add = (status: string, reason: string) =>
        items.push({
          check: "checkpoint_chain",
          subject: `checkpoint:${entry.hash}`,
          status,
          reason,
        });
      if (previous !== undefined && previous.position === entry.position) {
        if (previous.hash === entry.hash) add("warning", "duplicate");
        else add("failed", "checkpoint_inconsistent");
        continue;
      }
      if (previous === undefined) {
        if (entry.previous === null) add("verified", "checkpoint_consistent");
        else add("unverifiable", "checkpoint_inconsistent");
      } else if (entry.previous === null) {
        add("failed", "checkpoint_inconsistent");
      } else if (entry.previous === previous.hash) {
        add("verified", "checkpoint_consistent");
      } else if (supplied.has(entry.previous)) {
        add("failed", "checkpoint_inconsistent");
      } else {
        add("unverifiable", "checkpoint_inconsistent");
      }
      previous = entry;
    }
  }
  return items;
}

// Written by hand from the Phase 2A prompt (section 9.8) and ADR-0026 section 2, not from any
// output.
const CHECKPOINT_VERDICTS: Record<string, string> = {
  "altered.json": "fail",
  "duplicate.json": "incomplete",
  "first-missing.json": "incomplete",
  "fork-by-link.json": "fail",
  "fork-same-position.json": "fail",
  "intact.json": "pass",
  "later-without-link.json": "fail",
  "omitted.json": "incomplete",
  "wrong-key-purpose.json": "fail",
};

// ---- Report order -------------------------------------------------------------------------------

// A report sorts its items by subject, check, status, reason and detail: status and reason by
// their position in the registry (schemas/evidence/reason-codes.json), the others as byte
// strings. The registry is maintained by hand and is append-only.
const reasonRegistry = asObject(readJson(join(schemasDir, "evidence", "reason-codes.json")));
const STATUS_ORDER = asArray(reasonRegistry.statuses).map(asString);
const REASON_ORDER = asArray(reasonRegistry.reasons).map(asString);

function rank(order: string[], name: string): number {
  const index = order.indexOf(name);
  if (index < 0) throw new Error(`${name} is not in the registry`);
  return index;
}

function compareItems(a: Item & { detail?: string }, b: Item & { detail?: string }): number {
  return (
    Buffer.compare(utf8(a.subject), utf8(b.subject)) ||
    Buffer.compare(utf8(a.check), utf8(b.check)) ||
    rank(STATUS_ORDER, a.status) - rank(STATUS_ORDER, b.status) ||
    rank(REASON_ORDER, a.reason) - rank(REASON_ORDER, b.reason) ||
    Buffer.compare(utf8(a.detail ?? ""), utf8(b.detail ?? ""))
  );
}

function itemKey(item: Item): string {
  return `${item.subject} ${item.check} ${item.status} ${item.reason}`;
}

// The keys of recomputed items in the order a report would give them. Items that differ only
// in detail have the same key, so the missing detail cannot change this list.
function keysInReportOrder(items: Item[]): string[] {
  return [...items].sort(compareItems).map(itemKey);
}

// The report's own items, in the order the file gives them.
function reportKeys(report: JsonObject): string[] {
  return reportItems(report).map(itemKey);
}

// The items of a golden report are in the order this file computes for them, detail included.
function expectReportOrder(report: JsonObject, label: string): void {
  const given = asArray(report.items).map((value) => {
    const item = asObject(value);
    return {
      check: asString(item.check),
      subject: asString(item.subject),
      status: asString(item.status),
      reason: asString(item.reason),
      detail: asString(item.detail),
    };
  });
  expect([...given].sort(compareItems), `${label} item order`).toEqual(given);
}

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
  return evaluateSigned(
    {
      subject: `manifest:${manifestHash(manifest)}`,
      body: manifest,
      signature: asObject(signed.signature),
      purpose: "batch_signing",
      tag: TAG.sigBatchManifest,
    },
    trust,
    policy,
    context,
  );
}

type Signed = {
  subject: string;
  body: JsonObject;
  signature: JsonObject;
  purpose: string;
  tag: string;
};

// Policy v1 over one signed object. The order of the checks is the contract (ADR-0025):
// algorithm, trust set, key algorithm, purpose, test-only keys, the signature itself, and only
// then the key's status for the mode.
function evaluateSigned(
  signed: Signed,
  trust: JsonObject[],
  policy: JsonObject,
  context: JsonObject,
): Item {
  const { subject, body, signature } = signed;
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
  if (key.purpose !== signed.purpose) return item("failed", "key_purpose_mismatch");
  if (key.test_only === true && policy.allow_test_keys !== true) {
    return item("failed", "test_key_rejected");
  }
  if (body.key_id !== signature.key_id)
    notExercised("the signed object and its signature name different keys");
  const message = framed(signed.tag, utf8(canonicalize(body)));
  const publicKey = publicKeyFromRaw(fromBase64url(asString(key.public_key)));
  if (!verify(null, message, publicKey, fromBase64url(asString(signature.value)))) {
    return item("failed", "signature_invalid");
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

// ---- Correlation fields and values a receiver refuses (FR-EVD-005 to FR-EVD-007) --------------

const CORRELATION_FIELDS = [
  "actor",
  "workload",
  "identity_resolution_method",
  "session_id",
  "task_id",
  "run_id",
  "step_id",
  "attempt_id",
  "tool_call_id",
  "trace_id",
  "span_id",
  "policy_decision_id",
  "approval_id",
  "resource_refs",
];

describe("correlation fields (FR-EVD-005)", () => {
  const load = (name: string) => ({
    envelope: fixture("envelope", "correlation", `${name}.envelope.json`),
    record: fixture("envelope", "correlation", `${name}.record.json`),
    signed: fixture("envelope", "correlation", `${name}.manifest.json`),
  });

  it.each(["all-fields", "workload-only"])("%s: schemas, record, hash and batch agree", (name) => {
    const { envelope, record, signed } = load(name);
    expectValid("envelope", envelope, name);
    expectValid("source-record", record, name);
    expectValid("batch-manifest", signed, name);
    expect(envelope.content_hash).toBe(contentHash(record));
    expect(canonicalize(envelope.metadata ?? null)).toBe(canonicalize(record.event ?? null));
    expect(envelope.signed_batch_ref).toBe(asObject(signed.manifest).batch_id);
    expect(placeholderFields(envelope)).toEqual([]);
    expect(rawReferenceAllowed(envelope, false)).toBe(true);
  });

  it("all-fields: every field and every nested member is populated, from the signed event", () => {
    const { envelope, record } = load("all-fields");
    const event = asObject(record.event);
    for (const name of [...CORRELATION_FIELDS, "coverage"]) {
      expect(envelope[name], name).not.toBeNull();
      expect(envelope[name], name).toEqual(event[name]);
    }
    for (const object of ["actor", "workload", "resource_refs", "coverage"]) {
      const required = asArray(
        asObject(
          asObject(
            asObject(readJson(join(schemasDir, "evidence", "envelope.v1.schema.json"))).$defs,
          )[object],
        ).required,
      ).map(asString);
      const value = asObject(envelope[object]);
      expect(Object.keys(value).sort(), object).toEqual([...required].sort());
      for (const member of required) {
        expect(value[member], `${object}.${member}`).not.toBeNull();
      }
    }
  });

  it("workload-only: what the sensor event states is there, everything else is null", () => {
    const { envelope, record } = load("workload-only");
    const event = asObject(record.event);
    const process = asObject(event.process);
    const workload = asObject(event.workload);
    expect(envelope.workload).toEqual({
      type: workload.workload_class,
      id: workload.id,
      cgroup_id: event.cgroup_id,
      container_id: null,
      pid: process.pid,
      process_start_time: process.start_time_ns,
      uid: process.uid,
    });
    expect(envelope.identity_resolution_method).toBe(workload.resolution_method);
    for (const name of CORRELATION_FIELDS) {
      if (name !== "workload" && name !== "identity_resolution_method") {
        expect(envelope[name], name).toBeNull();
      }
    }
  });
});

// Refused by schema 1.0 as well, because another field contradicts the changed one. Written by
// hand: for every other refused value the schema is not enough, which is why the check exists.
const REFUSED_BY_THE_SCHEMA_TOO = [
  "derived-from-empty-suffix",
  "event-time-unix-zero",
  "transformation-version-unknown",
];

describe("values a receiver refuses (FR-EVD-006, FR-EVD-007)", () => {
  const vectors = fixture("envelope", "value-cases.json");
  const base = fixture("envelope", "correlation", "all-fields.envelope.json");
  const cases = asArray(vectors.cases).map(asObject);

  function changed(vector: JsonObject): JsonObject {
    const path = asArray(vector.path).map(asString);
    const [first, second] = path;
    if (first === undefined || path.length > 2) {
      throw new Error("a path has one or two parts");
    }
    const value = vector.value ?? null;
    return second === undefined
      ? { ...base, [first]: value }
      : { ...base, [first]: { ...asObject(base[first]), [second]: value } };
  }

  it("starts from an envelope with nothing to refuse", () => {
    expect(vectors.base).toBe("envelope/correlation/all-fields.envelope.json");
    expect(placeholderFields(base)).toEqual([]);
    expect(cases.length).toBeGreaterThanOrEqual(60);
    expect(new Set(cases.map((c) => c.name)).size).toBe(cases.length);
  });

  it.each(cases.map((c) => [asString(c.name), c] as const))("%s", (name, vector) => {
    const envelope = changed(vector);
    const refused = placeholderFields(envelope);
    expect(refused.length === 0 ? "verified" : "failed").toBe(vector.placeholders);
    if (vector.placeholders === "failed") {
      const path = asArray(vector.path).map(asString);
      const field = path.join(".");
      // The one changed field is the one refused, and nothing else is.
      expect(refused.every((f) => f === field || f.startsWith(`${field}.`))).toBe(true);
      expect(validator("envelope")(envelope)).toBe(!REFUSED_BY_THE_SCHEMA_TOO.includes(name));
    }
    const authorized = vector.raw_capture_authorized === true;
    expect(rawReferenceAllowed(envelope, authorized) ? "verified" : "failed").toBe(
      vector.raw_reference,
    );
  });

  it("refuses no envelope that an earlier fixture holds", () => {
    const names = filesIn("envelope", "valid").filter((name) => name.endsWith(".envelope.json"));
    expect(names.length).toBe(6);
    for (const name of names) {
      const envelope = fixture("envelope", "valid", name);
      expect(placeholderFields(envelope), name).toEqual([]);
      expect(rawReferenceAllowed(envelope, false), name).toBe(true);
    }
  });

  it("covers every identifier and time field of the envelope with a refused value", () => {
    const covered = new Set(
      cases
        .filter((c) => c.placeholders === "failed")
        .map((c) => asArray(c.path).map(asString).join(".")),
    );
    const everyField = JSON.parse(
      JSON.stringify(base, (_key, value: Json) => (typeof value === "string" ? "unknown" : value)),
    ) as JsonObject;
    everyField.collector_binary_digest = "unknown";
    everyField.raw_object_ref = "unknown";
    everyField.event_time_utc = "unknown";
    const missing = placeholderFields(everyField).filter((field) => !covered.has(field));
    expect(missing).toEqual([]);
  });

  it("does not take a wrong but possible time for a placeholder", () => {
    expect(isPlaceholderTime("1970-01-01T00:00:00Z")).toBe(true);
    expect(isPlaceholderTime("1970-01-01T00:00:00.5Z")).toBe(false);
    expect(isPlaceholderTime("1970-01-01T00:00:01Z")).toBe(false);
    expect(isPlaceholderTime("2024-02-29T00:00:00Z")).toBe(false);
    expect(isPlaceholderTime("2026-02-29T00:00:00Z")).toBe(true);
  });
});

// The conventions list the envelope's fields for people. This keeps the list and the schema the
// same: names, and whether null is allowed (FR-EVD-001).
describe("the published field list (docs/api/conventions.md, section 9)", () => {
  const text = readFileSync(
    join(contractsDir, "..", "..", "docs", "api", "conventions.md"),
    "utf8",
  );
  const section = text.split(/^## 9\. /m)[1]?.split(/^## 10\. /m)[0] ?? "";
  const rows = section
    .split("\n")
    .filter((line) => /^\| [A-Z][a-z]+ +\| `/.test(line))
    .map((line) => line.split("|").map((cell) => cell.trim()));
  const listed = new Map<string, string>();
  for (const [, , fields, , nullable] of rows) {
    for (const match of (fields ?? "").matchAll(/`([a-z_]+)`/g)) {
      listed.set(match[1] ?? "", nullable ?? "");
    }
  }
  const schema = asObject(readJson(join(schemasDir, "evidence", "envelope.v1.schema.json")));

  function allowsNull(property: JsonObject): boolean {
    if (Array.isArray(property.type)) {
      return property.type.includes("null");
    }
    if (Array.isArray(property.oneOf)) {
      return property.oneOf.some((option) => asObject(option).type === "null");
    }
    if (typeof property.$ref === "string") {
      const name = property.$ref.replace("#/$defs/", "");
      return allowsNull(asObject(asObject(schema.$defs)[name]));
    }
    return false;
  }

  it("names exactly the fields of the envelope schema", () => {
    expect([...listed.keys()].sort()).toEqual(Object.keys(asObject(schema.properties)).sort());
  });

  it("says correctly for each field whether null is allowed", () => {
    for (const [name, property] of Object.entries(asObject(schema.properties))) {
      expect(listed.get(name), name).toBe(allowsNull(asObject(property)) ? "Yes" : "No");
    }
  });
});

// Written by hand from the profile (ADR-0024 and the Phase 2A prompt, section 9.1), not from any
// output: what each malformed document is rejected for.
const NEGATIVE_ERRORS: Record<string, string> = {
  "byte-order-mark.json": "json_byte_order_mark",
  "control-character.json": "json_control_character",
  "depth-33.json": "json_depth_exceeded",
  "document-too-large.json": "json_document_too_large",
  "duplicate-key-after-unescaping.json": "json_duplicate_key",
  "duplicate-key.json": "json_duplicate_key",
  "encoded-surrogate.json": "json_invalid_utf8",
  "exponent.json": "json_number_exponent",
  "fraction-zero.json": "json_number_fraction",
  "fraction.json": "json_number_fraction",
  "integer-above-range.json": "json_number_out_of_range",
  "integer-below-range.json": "json_number_out_of_range",
  "invalid-escape.json": "json_invalid_escape",
  "invalid-utf8.json": "json_invalid_utf8",
  "leading-zero.json": "json_invalid_number",
  "lone-high-surrogate.json": "json_lone_surrogate",
  "lone-low-surrogate.json": "json_lone_surrogate",
  "overlong-utf8.json": "json_invalid_utf8",
  "string-too-long.json": "json_string_too_long",
  "trailing-comma.json": "json_invalid_syntax",
  "trailing-data.json": "json_trailing_data",
  "unterminated.json": "json_unexpected_end",
};

// The input of a negative vector: the bytes themselves, or a prefix, a repeated unit and a
// suffix for the two vectors too large to store.
function negativeInput(vector: JsonObject): Buffer {
  if (typeof vector.input_base64url === "string") {
    return Buffer.from(vector.input_base64url, "base64url");
  }
  const repeat = asObject(vector.input_repeat);
  if (typeof repeat.count !== "number") throw new Error("input_repeat.count");
  return Buffer.from(
    asString(repeat.prefix) + asString(repeat.unit).repeat(repeat.count) + asString(repeat.suffix),
    "utf8",
  );
}

describe("negative vectors", () => {
  it.each(filesIn("negative"))("negative/%s is rejected for the stated reason", (file) => {
    const vector = fixture("negative", file);
    const error = strictError(negativeInput(vector));
    expect(error, `${file} generator`).toBe(vector.expected_error);
    expect(error, `${file} oracle`).toBe(NEGATIVE_ERRORS[file]);
  });

  it("has a hand-written error for every negative vector and no other", () => {
    expect(Object.keys(NEGATIVE_ERRORS).sort()).toEqual(filesIn("negative"));
  });

  it("holds the limits exactly: the last accepted size and the first rejected one", () => {
    const nested = (depth: number) => Buffer.from("[".repeat(depth) + "]".repeat(depth), "utf8");
    expect(strictError(nested(32))).toBeUndefined();
    expect(strictError(nested(33))).toBe("json_depth_exceeded");
    const text = (bytes: number) => Buffer.from(`"${"a".repeat(bytes)}"`, "utf8");
    expect(strictError(text(65_536))).toBeUndefined();
    expect(strictError(text(65_537))).toBe("json_string_too_long");
    // A string is measured in bytes after unescaping, not in characters.
    expect(strictError(Buffer.from(`"${"\u00e9".repeat(32_768)}"`, "utf8"))).toBeUndefined();
    expect(strictError(Buffer.from(`"${"\u00e9".repeat(32_769)}"`, "utf8"))).toBe(
      "json_string_too_long",
    );
    const integers = (text: string) => strictError(Buffer.from(`[${text}]`, "utf8"));
    expect(integers("9007199254740991")).toBeUndefined();
    expect(integers("-9007199254740991")).toBeUndefined();
    expect(integers("9007199254740992")).toBe("json_number_out_of_range");
    expect(integers("-0")).toBeUndefined();
    expect(strictParse(Buffer.from("[-0]", "utf8"))).toEqual([0]);
    const document = (bytes: number) => Buffer.from(`[${" ".repeat(bytes - 2)}]`, "utf8");
    expect(strictError(document(1_048_576))).toBeUndefined();
    expect(strictError(document(1_048_577))).toBe("json_document_too_large");
  });

  it("accepts what the profile accepts: escaped pairs, every escape, astral characters", () => {
    const parsed = strictParse(
      Buffer.from(
        '{"a":"\\ud83d\\ude00","b":"\\"\\\\\\/\\b\\f\\n\\r\\t","c":"\u{1f600}","__proto__":1}',
        "utf8",
      ),
    );
    expect(asObject(parsed).a).toBe("\u{1f600}");
    expect(asObject(parsed).b).toBe('"\\/\b\f\n\r\t');
    expect(asObject(parsed).c).toBe("\u{1f600}");
    expect(Object.keys(asObject(parsed))).toEqual(["a", "b", "c", "__proto__"]);
  });

  it("shows why JSON.parse cannot do this: it keeps the last duplicate member silently", () => {
    const vector = fixture("negative", "duplicate-key.json");
    const input = negativeInput(vector).toString("utf8");
    expect(() => JSON.parse(input) as Json).not.toThrow();
    expect(strictError(negativeInput(vector))).toBe("json_duplicate_key");
  });
});
