// Small JSON Schema builders. The published contract, request validation, response checks and
// the TypeScript types of every operation all come from the same objects.
import { limits } from "../config/config";
import { suffix } from "../common/ids";
import { unseen } from "../common/text";
export interface Schema {
  readonly [key: string]: unknown;
}
type Text = { readonly type: "string" };
type Plain = { string: string; integer: number; boolean: boolean };
type Flatten<T> = { [K in keyof T]: T[K] };
export type Infer<S> = S extends { readonly anyOf: readonly [infer A, { readonly type: "null" }] }
  ? Infer<A> | null
  : S extends { readonly enum: readonly (infer E)[] }
    ? E
    : S extends { readonly const: infer C }
      ? C
      : S extends Text
        ? string
        : S extends { readonly type: "integer" }
          ? number
          : S extends { readonly type: "boolean" }
            ? boolean
            : S extends { readonly type: "array"; readonly items: infer I }
              ? Infer<I>[]
              : S extends {
                    readonly properties: infer P;
                    readonly required: readonly (infer R)[];
                  }
                ? Flatten<
                    { [K in keyof P as K extends R ? K : never]: Infer<P[K]> } & {
                      [K in keyof P as K extends R ? never : K]?: Infer<P[K]>;
                    }
                  >
                : S extends { readonly type: readonly (infer N extends keyof Plain)[] }
                  ? Plain[N]
                  : unknown;
// Everything that can be seen is data, never markup. A leading blank is refused.
const printable = "^(?!.*[" + unseen + "])\\S.*$";
export const text = (maxLength: number, minLength = 1) =>
  ({ type: "string", pattern: printable, minLength, maxLength }) as const;
export const note = (maxLength: number) =>
  ({ type: "string", pattern: "^(\\n|[^" + unseen + "])*$", maxLength }) as const;
export const slug = {
  type: "string",
  pattern: "^[a-z0-9][a-z0-9-]+$",
  minLength: 2,
  maxLength: limits.slug,
} as const;
export const email = {
  type: "string",
  pattern: '^[^\\s@"<>(),:;\\\\\\u0000-\\u001f]{1,64}@[A-Za-z0-9.-]{1,190}\\.[A-Za-z0-9-]{2,63}$',
  minLength: 6,
  maxLength: 254,
} as const;
export const time = { type: "string", format: "date-time" } as const;
export const hash = { type: "string", pattern: "^sha256:[0-9a-f]{64}$" } as const;
export const flag = { type: "boolean" } as const;
export const integer = (minimum: number, maximum: number) =>
  ({ type: "integer", minimum, maximum }) as const;
export const revision = integer(1, 2147483647);
export const id = <const P extends string>(prefix: P) =>
  ({
    type: "string",
    pattern: "^" + prefix + "_" + suffix + "$",
    maxLength: prefix.length + 27,
  }) as const;
export const oneOf = <const E extends readonly string[]>(...values: E) =>
  ({ type: "string", enum: values }) as const;
export const nullable = <const S extends Schema>(schema: S) =>
  ({ anyOf: [schema, { type: "null" }] }) as const;
export const list = <const S extends Schema>(items: S, maxItems: number = limits.maxPage) =>
  ({ type: "array", items, maxItems }) as const;
export const set = <const S extends Schema>(items: S, maxItems: number, minItems = 0) =>
  ({ type: "array", items, minItems, maxItems, uniqueItems: true }) as const;
// A request body: unknown members are refused.
export function body<
  const P extends Readonly<Record<string, Schema>>,
  const O extends keyof P & string = never,
>(properties: P, optional: readonly O[] = []) {
  return {
    type: "object",
    additionalProperties: false,
    required: Object.keys(properties).filter((k) => !(optional as readonly string[]).includes(k)),
    properties,
  } as unknown as {
    readonly type: "object";
    readonly additionalProperties: false;
    readonly required: readonly Exclude<keyof P & string, O>[];
    readonly properties: P;
  };
}
// The body of a PATCH: any of the members, and at least one.
export const change = <const P extends Readonly<Record<string, Schema>>>(properties: P) => ({
  ...body(properties, Object.keys(properties) as (keyof P & string)[]),
  minProperties: 1,
});
// A response body: clients must tolerate members added later, so none are ruled out here.
export function record<
  const P extends Readonly<Record<string, Schema>>,
  const O extends keyof P & string = never,
>(properties: P, optional: readonly O[] = []) {
  return {
    type: "object",
    required: Object.keys(properties).filter((k) => !(optional as readonly string[]).includes(k)),
    properties,
  } as unknown as {
    readonly type: "object";
    readonly required: readonly Exclude<keyof P & string, O>[];
    readonly properties: P;
  };
}
// Someone who did something. The name is null when the account has none.
export const person = record({ user_id: id("usr"), name: nullable(text(200)) });
const names = new Map<object, string>();
export function named<S extends Schema>(name: string, schema: S): S {
  if ([...names.values()].includes(name)) throw Error("Duplicate schema name " + name);
  names.set(schema, name);
  return schema;
}
export const nameOf = (schema: object) => names.get(schema);
export const pageInfo = record({ next_cursor: nullable({ type: "string" }), has_more: flag });
export const page = <const S extends Schema>(name: string, item: S) =>
  named(name, record({ data: list(item), page: pageInfo }));
// The same schema with every object closed. Tests use it to prove that responses contain
// exactly the documented members.
export function closed(schema: unknown): unknown {
  if (Array.isArray(schema)) return schema.map(closed);
  if (!schema || typeof schema !== "object") return schema;
  const out = Object.fromEntries(
    Object.entries(schema).map(([k, v]) => [
      k,
      k === "properties"
        ? Object.fromEntries(Object.entries(v as object).map(([n, s]) => [n, closed(s)]))
        : closed(v),
    ]),
  );
  if (out.properties && !("additionalProperties" in out)) out.additionalProperties = false;
  return out;
}
