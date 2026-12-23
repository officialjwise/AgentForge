import { createHash, createPrivateKey, createPublicKey, verify } from "node:crypto";
import {
  asObject,
  asString,
  canonicalize,
  framed,
  taggedHash,
  type JsonObject,
} from "./evidence-access";

// The vault's chained logs, written in TypeScript from the schema descriptions and ADR-0040
// section 3, independently of the C++ library (nothing here calls it). A test reference, not a
// verifier: a verifier that reads untrusted bytes needs a parser that refuses duplicate names.

export type LogKind = "evidence" | "custody" | "rejections" | "registry";

const TAGS: Readonly<Record<LogKind, { body: string; entry: string; signature: string | null }>> = {
  evidence: { body: "ledger-entry-body", entry: "ledger-entry", signature: null },
  custody: { body: "custody-record", entry: "custody-entry", signature: "sig/custody-record" },
  rejections: { body: "rejection-record", entry: "rejection-entry", signature: null },
  registry: { body: "registry-event", entry: "registry-entry", signature: "sig/registry-event" },
};
const tag = (name: string) => `agentforge/evidence/v1/${name}`;

function digestBytes(text: string): Buffer {
  const match = /^sha256:([0-9a-f]{64})$/.exec(text);
  if (match?.[1] === undefined) throw new Error("expected a sha256 hash string");
  return Buffer.from(match[1], "hex");
}

export const genesisHash = (ledgerId: string): string => taggedHash(tag("log-genesis"), ledgerId);

/** The hashes an entry should carry: of its body, and of its predecessor and stated body hash. */
export function entryHashes(kind: LogKind, entry: JsonObject): { body: string; entry: string } {
  const linked = Buffer.concat([
    digestBytes(asString(entry.prev_entry_hash)),
    digestBytes(asString(entry.body_hash)),
  ]);
  return {
    body: taggedHash(tag(TAGS[kind].body), canonicalize(entry.body ?? null)),
    entry: taggedHash(tag(TAGS[kind].entry), linked),
  };
}

/** The first entry that does not continue the log, or "ok" and the number of entries. */
export function walkLog(
  kind: LogKind,
  ledgerId: string,
  lines: readonly string[],
): { finding: string; index: number } {
  let position = 0n;
  let previous = genesisHash(ledgerId);
  for (const [index, line] of lines.entries()) {
    const entry = asObject(JSON.parse(line));
    const expected = entryHashes(kind, entry);
    if (entry.ledger_id !== ledgerId) return { finding: "wrong_log", index };
    if (BigInt(asString(entry.position)) !== position + 1n) {
      return { finding: "wrong_position", index };
    }
    if (entry.prev_entry_hash !== previous) return { finding: "chain_break", index };
    if (entry.body_hash !== expected.body) return { finding: "body_hash_mismatch", index };
    if (entry.entry_hash !== expected.entry) return { finding: "entry_hash_mismatch", index };
    position += 1n;
    previous = expected.entry;
  }
  return { finding: "ok", index: lines.length };
}

/** Whether the entry carries a valid signature by this key, under its log's signature tag. */
export function entrySignatureValid(
  kind: LogKind,
  entry: JsonObject,
  keyId: string,
  publicKey: string,
): boolean {
  const signatureTag = TAGS[kind].signature;
  if (signatureTag === null || entry.signature === undefined) return false;
  const signature = asObject(entry.signature);
  if (signature.key_id !== keyId || signature.alg !== "ed25519") return false;
  const key = createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: publicKey }, format: "jwk" });
  const message = framed(tag(signatureTag), digestBytes(asString(entry.entry_hash)));
  return verify(null, message, key, Buffer.from(asString(signature.value), "base64url"));
}

export const checkpointHash = (checkpoint: JsonObject): string =>
  taggedHash(tag("checkpoint"), canonicalize(checkpoint));

/** Whether the signature is one by the public test key that the golden checkpoint is made with. */
export function checkpointSignatureValid(checkpoint: JsonObject, signature: JsonObject): boolean {
  const label = "agentforge/evidence/test-key/v1/vault-checkpoint-a";
  const seed = createHash("sha256").update(label).digest();
  const der = Buffer.concat([Buffer.from("302e020100300506032b657004220420", "hex"), seed]);
  const key = createPublicKey(createPrivateKey({ key: der, format: "der", type: "pkcs8" }));
  const raw = Buffer.from(asString(key.export({ format: "jwk" }).x), "base64url");
  const keyId = taggedHash(tag("key-id"), Buffer.concat([Buffer.from("ed25519\0"), raw]));
  if (signature.key_id !== `kid_${keyId.slice("sha256:".length)}`) return false;
  const message = framed(tag("sig/checkpoint"), canonicalize(checkpoint));
  return verify(null, message, key, Buffer.from(asString(signature.value), "base64url"));
}
