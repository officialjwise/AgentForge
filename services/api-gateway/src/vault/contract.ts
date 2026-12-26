// What the contract with the evidence store says (evidence-access-v1.md), read from the contract itself:
// its operations, its error codes and the shape of every document.
import request from "@agentforge/contracts/schemas/evidence-access/access-request.v1.schema.json";
import response from "@agentforge/contracts/schemas/evidence-access/access-response.v1.schema.json";
import codes from "@agentforge/contracts/schemas/evidence-access/error-codes.json";
import registry from "@agentforge/contracts/schemas/evidence-access/operations.json";
import envelope from "@agentforge/contracts/schemas/evidence/envelope.v1.schema.json";
import Ajv, { type ValidateFunction } from "ajv/dist/2020";
import formats from "ajv-formats";
import type { Json } from "./document";
export type Operation = keyof typeof registry.operations;
export type Code = keyof typeof codes.error_codes;
export const requestBytes = 256 * 1024;
const ajv = formats(new Ajv({ allowUnionTypes: true }));
ajv.addSchema(request).addSchema(response);
export const isRequest = ajv.getSchema(request.$id)! as ValidateFunction<Json>;
export const isResponse = ajv.getSchema(response.$id)! as ValidateFunction<Response>;
export const isEnvelope = ajv.compile(envelope);
const definition = (schema: { readonly $id: string }, name: string) => {
  const found = ajv.getSchema(schema.$id + "#/$defs/" + name);
  if (!found) throw Error("The contract does not describe " + name);
  return found;
};
interface Described {
  // A read gives out evidence or its custody, and names the record of having done so.
  readonly read: boolean;
  readonly query: ValidateFunction;
  readonly result: ValidateFunction;
}
const operations = Object.fromEntries(
  Object.entries(registry.operations).map(([name, o]) => [
    name,
    {
      read: o.kind === "read",
      query: definition(request, o.query),
      result: definition(response, o.result),
    },
  ]),
) as Readonly<Record<Operation, Described>>;
export const described = (name: Operation) => operations[name];
// With which exit code the store says a code. Undefined: a code that this version does not know.
export const exitOf = (code: string): number | undefined =>
  Object.hasOwn(codes.error_codes, code) ? codes.error_codes[code as Code].exit_code : undefined;
export interface Response {
  readonly access_id: string | null;
  readonly attempt: number | null;
  readonly operation: string | null;
  readonly status: "served" | "refused";
  readonly custody_id: string | null;
  readonly error: {
    readonly code: string;
    readonly registered_scope_version: string | null;
  } | null;
  readonly result: Json;
}
