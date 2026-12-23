// The register of every message: who sends it, when, to whom and with which values. The file also
// lists designs that nothing sends yet; only an active entry can be queued.
import file from "./catalogue.v1.json" with { type: "json" };
import type { Audience, Family } from "./document.ts";
import type { VariableType } from "./format.ts";

export interface Variable {
  readonly name: string;
  readonly type: VariableType;
  readonly required: boolean;
  // The only values it can have, when it is one of a fixed list.
  readonly values?: readonly string[];
}
export interface Entry {
  readonly id: string;
  readonly key: string;
  readonly name: string;
  readonly category: string;
  readonly purpose: string;
  readonly family: Family;
  readonly audience: Audience;
  readonly recipient: string;
  readonly sensitivity: "account" | "security" | "link";
  readonly channels: readonly ("email" | "in_app")[];
  // The service that sends it. There is exactly one.
  readonly owner: string;
  readonly trigger: string;
  // The permission used by the change that triggers it, when there is one.
  readonly action?: string;
  readonly status: "active" | "prepared" | "design_only";
  readonly dependency?: string;
  readonly subject: string;
  readonly preview: string;
  readonly variables: readonly Variable[];
}
export const catalogue = file.templates as unknown as readonly Entry[];
const byKey = new Map(catalogue.map((e) => [e.key, e]));

export function entry(key: string): Entry {
  const found = byKey.get(key);
  if (!found) throw Error("Unknown message " + key);
  return found;
}
// Names what is wrong and never repeats a value: a value may be a link that lets its holder in.
export function check(e: Entry, values: Readonly<Record<string, unknown>>): void {
  const known = new Map(e.variables.map((v) => [v.name, v]));
  const missing = e.variables.filter((v) => v.required && (values[v.name] ?? null) === null);
  const unknown = Object.keys(values).filter((name) => !known.has(name));
  const outside = e.variables.filter(
    (v) =>
      v.values && (values[v.name] ?? null) !== null && !v.values.includes(String(values[v.name])),
  );
  const problems = [
    ...missing.map((v) => v.name + " is missing"),
    ...unknown.map((name) => name + " is unknown"),
    ...outside.map((v) => v.name + " has an unknown value"),
  ];
  if (problems.length) throw Error(e.key + ": " + problems.join(", "));
}
