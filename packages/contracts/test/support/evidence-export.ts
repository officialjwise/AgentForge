import { createPublicKey, verify } from "node:crypto";
import {
  asArray,
  asObject,
  asString,
  canonicalize,
  framed,
  taggedHash,
  type Json,
  type JsonObject,
} from "./evidence-access";
import { entryHashes, genesisHash, type LogKind } from "./evidence-log";

// The reader rules of an export bundle, written in TypeScript from the schema descriptions, the
// registry export-contents.json and ADR-0040 section 10A, independently of the C++ library
// (nothing here calls it). A test reference, not a verifier.

const MAX_U64 = 18446744073709551615n;
const FILE_TAG = "agentforge/evidence/v1/raw-object";
const MANIFEST_TAG = "agentforge/evidence/v1/export-manifest";
const SIGNATURE_TAG = "agentforge/evidence/v1/sig/export-manifest";

export interface FileRole {
  path: string;
  mode: "any" | "full" | "redacted";
  required: boolean;
}

export const fileHash = (bytes: string): string => taggedHash(FILE_TAG, bytes);
export const manifestHash = (manifest: Json): string =>
  taggedHash(MANIFEST_TAG, canonicalize(manifest));

/** The first line that is not part of the stated excerpt, or "ok" and the number of lines. */
export function walkExcerpt(
  kind: LogKind,
  excerpt: JsonObject,
  lines: readonly string[],
  lineIsValid: (elided: boolean, line: JsonObject) => boolean,
): { finding: string; index: number } {
  let position = BigInt(asString(excerpt.after_position));
  let previous = asString(excerpt.after_entry_hash);
  let elidedCount = 0n;
  for (const [index, line] of lines.entries()) {
    const entry = asObject(JSON.parse(line) as Json);
    const elided = "elided" in entry;
    if (canonicalize(entry) !== line || !lineIsValid(elided, entry)) {
      return { finding: "not_an_entry", index };
    }
    if (entry.ledger_id !== excerpt.ledger_id) return { finding: "wrong_log", index };
    if (BigInt(asString(entry.position)) !== position + 1n) {
      return { finding: "wrong_position", index };
    }
    if (entry.prev_entry_hash !== previous) return { finding: "chain_break", index };
    const expected = entryHashes(kind, entry);
    if (!elided && entry.body_hash !== expected.body) {
      return { finding: "body_hash_mismatch", index };
    }
    if (!elided && entry.entry_hash !== expected.entry) {
      return { finding: "entry_hash_mismatch", index };
    }
    position += 1n;
    previous = expected.entry;
    elidedCount += elided ? 1n : 0n;
  }
  const index = lines.length;
  if (
    position !== BigInt(asString(excerpt.last_position)) ||
    previous !== excerpt.last_entry_hash
  ) {
    return { finding: "wrong_end", index };
  }
  return {
    finding: elidedCount === BigInt(asString(excerpt.elided_count)) ? "ok" : "wrong_elided_count",
    index,
  };
}

const sortedAndUnique = (texts: readonly string[]) =>
  texts.every((text, index) => index === 0 || (texts[index - 1] ?? "") < text);

function filesFollowTheRoles(manifest: JsonObject, roles: Readonly<Record<string, FileRole>>) {
  const files = asArray(manifest.files).map(asObject);
  if (!sortedAndUnique(files.map((file) => asString(file.path)))) return false;
  const fixedPart = (role: FileRole) => role.path.split("{hash}");
  for (const file of files) {
    const path = asString(file.path);
    const role = roles[asString(file.role)];
    if (role === undefined) {
      const taken = Object.values(roles).some((known) => {
        const [start = "", ...rest] = fixedPart(known);
        return rest.length === 0 ? path === start : path.startsWith(start);
      });
      if (taken || path === "export-manifest.json") return false;
      continue;
    }
    if (path !== role.path.replace("{hash}", asString(file.file_hash).slice("sha256:".length))) {
      return false;
    }
    if (role.mode !== "any" && role.mode !== manifest.mode) return false;
  }
  return Object.entries(roles).every(
    ([name, role]) => !role.required || files.filter((file) => file.role === name).length === 1,
  );
}

function excerptIsPossible(manifest: JsonObject, kind: "evidence" | "custody"): boolean {
  const excerpt = asObject(asObject(manifest.excerpts)[kind]);
  const ledgerId = `${kind}:${asString(manifest.vault_id)}:${asString(manifest.tenant_id)}`;
  const after = BigInt(asString(excerpt.after_position));
  const last = BigInt(asString(excerpt.last_position));
  const elided = BigInt(asString(excerpt.elided_count));
  return (
    excerpt.ledger_id === ledgerId &&
    last <= MAX_U64 &&
    last > after &&
    elided <= last - after &&
    (after !== 0n || excerpt.after_entry_hash === genesisHash(ledgerId))
  );
}

function batchesAddUp(manifest: JsonObject): boolean {
  const records = Number(manifest.evidence_count);
  const batches = Number(manifest.batch_count);
  const withheld = asArray(manifest.withheld).map(asObject);
  if (batches > records || (batches === 0) !== (records === 0)) return false;
  if (!sortedAndUnique(withheld.map((item) => asString(item.reason)))) return false;
  if (manifest.mode === "redacted") return withheld.length === 0;
  const included = asArray(manifest.files).filter(
    (file) => asObject(file).role === "acquired_object",
  ).length;
  const counts = withheld.map((item) => BigInt(Number(item.batch_count)));
  const named = withheld.filter((item) => item.batch_ids !== undefined);
  const idsOf = (item: JsonObject) => asArray(item.batch_ids).map(asString);
  if (named.some((item) => idsOf(item).length !== Number(item.batch_count))) return false;
  if (named.some((item) => !sortedAndUnique(idsOf(item)))) return false;
  if (!sortedAndUnique(named.flatMap(idsOf).sort())) return false;
  return counts.reduce((sum, count) => sum + count, BigInt(included)) === BigInt(batches);
}

/** Whether a manifest that satisfies the schema also satisfies the rules a schema cannot state. */
/** Schema 1.2: what no redaction touched, sorted. The schema checks the names and that none is twice. */
function notRedactedIsSorted(manifest: JsonObject): boolean {
  if (manifest.not_redacted === undefined) return true;
  return sortedAndUnique(asArray(manifest.not_redacted).map(asString));
}

/** The newest minor version of schema v1 that this reader knows. */
const KNOWN_MINOR = 2;

function minorIsKnown(manifest: JsonObject): boolean {
  return manifest.schema_minor === undefined || Number(manifest.schema_minor) <= KNOWN_MINOR;
}

export function readerAccepts(
  manifest: JsonObject,
  roles: Readonly<Record<string, FileRole>>,
): boolean {
  const policy = manifest.redaction_policy ?? null;
  const decimals = [
    manifest.scope_version,
    ...asArray(manifest.files).map((f) => asObject(f).bytes),
  ];
  if (policy !== null) decimals.push(asObject(policy).policy_version);
  return (
    decimals.every((text) => BigInt(asString(text)) <= MAX_U64) &&
    (policy !== null) === (manifest.mode === "redacted") &&
    batchesAddUp(manifest) &&
    notRedactedIsSorted(manifest) &&
    minorIsKnown(manifest) &&
    excerptIsPossible(manifest, "evidence") &&
    excerptIsPossible(manifest, "custody") &&
    filesFollowTheRoles(manifest, roles)
  );
}

export function exportSignatureValid(document: JsonObject, keyId: string, publicKey: string) {
  const manifest = asObject(document.manifest);
  const signature = asObject(document.signature);
  if (signature.key_id !== keyId || manifest.key_id !== keyId) return false;
  const key = createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: publicKey }, format: "jwk" });
  const message = framed(SIGNATURE_TAG, canonicalize(manifest));
  return verify(null, message, key, Buffer.from(asString(signature.value), "base64url"));
}

/** The rules a redaction policy has for one object. */
export interface RedactionRules {
  readonly keep: ReadonlySet<string>;
  readonly remove: ReadonlySet<string>;
  readonly mask: ReadonlySet<string>;
  readonly mark: Readonly<Record<string, string>>;
}

const isObject = (value: Json): value is JsonObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** What a policy leaves of an object. A member without a rule is not in the result. */
export function redact(rules: RedactionRules, value: JsonObject, path = ""): JsonObject {
  const named = [...rules.keep, ...rules.remove, ...rules.mask];
  const result: Record<string, Json> = {};
  for (const [name, member] of Object.entries(value)) {
    const place = path === "" ? name : `${path}.${name}`;
    if (rules.keep.has(place)) result[name] = member;
    else if (rules.remove.has(place)) result[name] = null;
    else if (rules.mask.has(place)) {
      result[name] = typeof member === "string" && member !== "" ? "<redacted>" : member;
    } else if (
      named.some((rule) => rule.startsWith(`${place}.`) || rule.startsWith(`${place}[]`))
    ) {
      if (Array.isArray(member)) {
        result[name] = member.filter(isObject).map((item) => redact(rules, item, `${place}[]`));
      } else result[name] = isObject(member) ? redact(rules, member, place) : null;
    }
  }
  for (const [marked, removed] of Object.entries(path === "" ? rules.mark : {})) {
    if ((value[removed] ?? null) !== null) result[marked] = "redacted";
  }
  return result;
}
