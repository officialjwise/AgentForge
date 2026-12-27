// The form in which this service and the evidence store exchange documents (ADR-0024): JSON with one
// spelling for each content, and digests that say what they are a digest of. JSON.parse alone will not
// do for what arrives. It keeps the last of two members with one name, so two readers could take
// different things from the same bytes.
import { createHash } from "node:crypto";
export type Json =
  null | boolean | number | string | readonly Json[] | { readonly [name: string]: Json };
// Names what is wrong and never repeats what the document says.
export class NotADocument extends Error {}
const refuse = (what: string): never => {
  throw new NotADocument(what);
};
export const largest = 1024 * 1024;
const deepest = 32,
  longest = 65536;
const utf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
// Half of a character that needs two units. It has no form in UTF-8.
const broken = /\p{Surrogate}/u;
const number = /-?[0-9][0-9.eE+-]*/y;
const integer = /^-?(0|[1-9][0-9]*)$/;
export function read(bytes: Uint8Array): Json {
  if (bytes.length > largest) refuse("too_large");
  let text;
  try {
    text = utf8.decode(bytes);
  } catch {
    return refuse("not_utf8");
  }
  inspect(text);
  try {
    return JSON.parse(text) as Json;
  } catch {
    return refuse("not_json");
  }
}
// What JSON.parse lets pass. It says nothing about whether the text is JSON at all.
function inspect(text: string) {
  // The names in each object that is open. An array has none.
  const open: (Set<string> | undefined)[] = [];
  let i = 0;
  while (i < text.length) {
    const c = text[i]!;
    if (c === '"') {
      const from = i++;
      while (i < text.length && text[i] !== '"') i += text[i] === "\\" ? 2 : 1;
      const word = unescaped(text.slice(from, ++i));
      if (Buffer.byteLength(word) > longest) refuse("text_too_long");
      while (" \t\n\r".includes(text[i] ?? "-")) i++;
      const names = open.at(-1);
      if (names && text[i] === ":") {
        if (names.has(word)) refuse("name_twice");
        names.add(word);
      }
      continue;
    }
    if (c === "-" || (c >= "0" && c <= "9")) {
      number.lastIndex = i;
      const [digits] = number.exec(text) ?? [c];
      if (!integer.test(digits) || !Number.isSafeInteger(Number(digits))) refuse("not_an_integer");
      i += digits.length;
      continue;
    }
    if (c === "{" || c === "[") {
      open.push(c === "{" ? new Set() : undefined);
      if (open.length > deepest) refuse("too_deep");
    } else if (c === "}" || c === "]") open.pop();
    i++;
  }
}
function unescaped(quoted: string) {
  if (!quoted.includes("\\")) return quoted.slice(1, -1);
  let word;
  try {
    word = JSON.parse(quoted) as string;
  } catch {
    return refuse("not_json");
  }
  return broken.test(word) ? refuse("broken_text") : word;
}
// The one spelling: names in the order of their UTF-16 units, no space, whole numbers only.
export function canonical(value: Json): string {
  const write = (v: Json, depth: number): string => {
    if (depth > deepest) refuse("too_deep");
    if (typeof v === "string")
      return broken.test(v) || Buffer.byteLength(v) > longest
        ? refuse("broken_text")
        : JSON.stringify(v);
    if (typeof v === "number")
      return Number.isSafeInteger(v) ? JSON.stringify(v) : refuse("not_an_integer");
    if (v === null || typeof v === "boolean") return String(v);
    if (Array.isArray(v)) return "[" + v.map((x: Json) => write(x, depth + 1)).join(",") + "]";
    if (typeof v !== "object") return refuse("not_json");
    const members = Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1));
    return (
      "{" +
      members.map(([name, x]) => write(name, depth) + ":" + write(x, depth + 1)).join(",") +
      "}"
    );
  };
  const text = write(value, 1);
  return Buffer.byteLength(text) > largest ? refuse("too_large") : text;
}
// The lengths stand in front, so no tag can be moved into what it marks.
export function framed(tag: string, message: string | Uint8Array) {
  const body = Buffer.from(message as string),
    lengths = Buffer.alloc(12);
  lengths.writeUInt32BE(tag.length);
  lengths.writeBigUInt64BE(BigInt(body.length), 4);
  return Buffer.concat([lengths.subarray(0, 4), Buffer.from(tag), lengths.subarray(4), body]);
}
const hash = (tag: string, message: string | Uint8Array) =>
  createHash("sha256").update(framed(tag, message)).digest("hex");
export const digest = (tag: string, value: Json) => "sha256:" + hash(tag, canonical(value));
export const scopeDigest = (scope: Json) => digest("agentforge/evidence/v1/case-scope", scope);
export const queryHash = (query: Json) => digest("agentforge/evidence/v1/access-query", query);
export const keyId = (raw: Uint8Array) =>
  "kid_" + hash("agentforge/evidence/v1/key-id", Buffer.concat([Buffer.from("ed25519\0"), raw]));
