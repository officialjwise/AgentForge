// JSON in the one spelling that RFC 8785 defines, so that the same content always has the same hash. What
// has no such spelling is refused and never repaired. Otherwise something else would be judged than what is
// carried out in the end.
import { createHash } from "node:crypto";
export type Json =
  null | boolean | number | string | readonly Json[] | { readonly [name: string]: Json };
// Says what is wrong and where, as a JSON pointer. It never contains a value: arguments can hold secrets.
export class Refused extends Error {
  readonly code: string;
  readonly at: string;
  constructor(code: string, at = "") {
    super(code + (at && " at " + at));
    this.code = code;
    this.at = at;
  }
}
export interface Limits {
  readonly depth: number;
  // Of the canonical text, in UTF-8.
  readonly bytes: number;
  // Lists and objects count as well as what is in them.
  readonly values: number;
}
const deepest = 32;
export const forArguments: Limits = { depth: deepest, bytes: 256 * 1024, values: 20_000 };
// For the platform's rules, and for what an administrator registers. An organization's rules have less room.
export const forBundles: Limits = { depth: deepest, bytes: 1024 * 1024, values: 50_000 };
export const forTheirs: Limits = { depth: deepest, bytes: 256 * 1024, values: 20_000 };
export const step = (at: string, name: string | number) =>
  at + "/" + String(name).slice(0, 100).replaceAll("~", "~0").replaceAll("/", "~1");
// Half of a character that needs two units. It has no UTF-8 form.
const broken = /\p{Surrogate}/u;
// `from` says where the value stands, for the pointer in a refusal.
export function canonical(value: unknown, limits: Limits, from = ""): string {
  let bytes = 0,
    values = 0;
  const parts: string[] = [];
  const put = (text: string, at: string) => {
    bytes += Buffer.byteLength(text);
    if (bytes > limits.bytes) throw new Refused("too_large", at);
    parts.push(text);
  };
  const quoted = (text: string, at: string) => {
    if (broken.test(text)) throw new Refused("broken_text", at);
    return JSON.stringify(text);
  };
  const write = (v: unknown, at: string, depth: number) => {
    // This also ends what contains itself.
    if (depth > limits.depth) throw new Refused("too_deep", at);
    if (++values > limits.values) throw new Refused("too_large", at);
    if (v === null || typeof v === "boolean") return put(String(v), at);
    if (typeof v === "string") return put(quoted(v, at), at);
    if (typeof v === "number") {
      if (!Number.isFinite(v)) throw new Refused("not_finite", at);
      return put(JSON.stringify(v), at);
    }
    if (typeof v !== "object") throw new Refused("not_json", at);
    // Each member is read once. One that is computed could say something else the next time. It has no value
    // here, so it is refused like a member without one.
    const read = (name: string) => {
      const member = Object.getOwnPropertyDescriptor(v, name);
      if (!member?.enumerable) throw new Refused("not_json", step(at, name));
      return member.value as unknown;
    };
    if (Object.getOwnPropertySymbols(v).length) throw new Refused("not_json", at);
    const list = Array.isArray(v),
      length = list ? v.length : 0;
    // Before their names are written down.
    if (length > limits.values) throw new Refused("too_large", at);
    const names = Object.getOwnPropertyNames(v);
    if (list) {
      // The other one is the length. A gap or a member with a name has no place in JSON.
      if (names.length !== length + 1) throw new Refused("not_json", at);
      put("[", at);
      for (let i = 0; i < length; i++) {
        if (i) put(",", at);
        write(read(String(i)), step(at, i), depth + 1);
      }
      return put("]", at);
    }
    const kind = Object.getPrototypeOf(v) as unknown;
    if (kind !== Object.prototype && kind !== null) throw new Refused("not_json", at);
    put("{", at);
    // Sorted by UTF-16 units, as the RFC wants it. That is how JavaScript compares texts.
    for (const [i, name] of names.sort().entries()) {
      put((i ? "," : "") + quoted(name, at) + ":", at);
      write(read(name), step(at, name), depth + 1);
    }
    put("}", at);
  };
  write(value, from, 1);
  return parts.join("");
}
export const sha256 = (text: string) =>
  "sha256:" + createHash("sha256").update(text, "utf8").digest("hex");
// A copy that nobody can change any more.
export function frozen<T>(text: string): T {
  const freeze = (v: unknown) => {
    if (typeof v !== "object" || v === null) return;
    Object.values(v).forEach(freeze);
    Object.freeze(v);
  };
  const copy = JSON.parse(text) as T;
  freeze(copy);
  return copy;
}
