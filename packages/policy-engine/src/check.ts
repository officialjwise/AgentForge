// The schemas with which the engine checks what it is given.
import { Ajv2020, type AnySchema, type ErrorObject } from "ajv/dist/2020.js";
import answer from "@agentforge/contracts/policy/answer.v1.schema.json" with { type: "json" };
import approval from "@agentforge/contracts/policy/approval-request.v1.schema.json" with { type: "json" };
import bundle from "@agentforge/contracts/policy/bundle.v1.schema.json" with { type: "json" };
import common from "@agentforge/contracts/policy/common.v1.schema.json" with { type: "json" };
import decision from "@agentforge/contracts/policy/decision.v1.schema.json" with { type: "json" };
import permission from "@agentforge/contracts/policy/permission.v1.schema.json" with { type: "json" };
import { canonical, frozen, Refused, step, type Limits } from "./canonical.ts";
const codes: Readonly<Record<string, string>> = {
  additionalProperties: "unknown_member",
  unevaluatedProperties: "unknown_member",
  unevaluatedItems: "unknown_member",
  required: "missing_member",
  dependentRequired: "missing_member",
  format: "path_not_plain",
};
// The last error speaks about the value as a whole, where several forms were possible.
export function refusal(errors: readonly ErrorObject[] | null | undefined, from: string) {
  const error = errors?.at(-1);
  const p = (error?.params ?? {}) as Record<string, string | undefined>;
  const name = p.additionalProperty ?? p.unevaluatedProperty ?? p.missingProperty;
  const at = from + (error?.instancePath ?? "");
  return new Refused(
    codes[error?.keyword ?? ""] ?? "invalid_value",
    name === undefined ? at : step(at, name),
  );
}
const ajv = new Ajv2020({ strictTypes: false, logger: false });
// They refer to each other.
ajv.addSchema([common, bundle, decision, permission, answer, approval] as AnySchema[]);
// Gives back a copy that nobody can change, or says what is wrong.
export function reader<T>(schema: object, from = "") {
  const valid = ajv.compile(schema as AnySchema);
  return (value: unknown, limits: Limits): { readonly text: string; readonly value: T } => {
    const text = canonical(value, limits, from);
    const copy = frozen<T>(text);
    if (!valid(copy)) throw refusal(valid.errors, from);
    return { text, value: copy };
  };
}
// Small helpers for the schemas that are no contract.
export const id = (...prefixes: readonly string[]) => ({
  type: "string",
  pattern: `^(?:${prefixes.join("|")})_[0-7][0-9a-hjkmnp-tv-z]{25}$`,
});
export const only = (properties: Readonly<Record<string, object>>, optional: string[] = []) => ({
  type: "object",
  additionalProperties: false,
  required: Object.keys(properties).filter((name) => !optional.includes(name)),
  properties,
});
