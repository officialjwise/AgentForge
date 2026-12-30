// What an administrator has registered about a tool: the schema of its arguments, its risk, and what the
// arguments say about files. Of all this only the schema comes from the server that offers the tool, and
// the administrator has read it.
import { Ajv2020, type AnySchema } from "ajv/dist/2020.js";
import type { Risk, Way } from "@agentforge/contracts/policy/v1";
import {
  canonical,
  forArguments,
  forBundles,
  frozen,
  Refused,
  sha256,
  step,
  type Json,
} from "./canonical.ts";
import { id, only, reader, refusal } from "./check.ts";
import { length, name, type Name } from "./paths.ts";
// named: these files. If the tool goes below a folder, it leaves protected files out by itself.
// below: these files and everything below them.
// none: the arguments name no file.
// unknown: nobody can tell which files it is about.
export type PathUse = "named" | "below" | "none" | "unknown";
export interface ToolDefinition {
  readonly server_id: string;
  readonly server_version: string;
  readonly tool_name: string;
  readonly risk: Risk;
  readonly paths: PathUse;
  // How it starts programs, or that it starts none.
  readonly starts: Way | "none" | "unknown";
  readonly input_schema: Json;
}
export interface PinnedTool extends Omit<ToolDefinition, "input_schema"> {
  readonly schema_sha256: string;
}
export interface Checked {
  readonly arguments: Json;
  // In the order of their texts.
  readonly paths: readonly Name[];
}
type Schema = { readonly [word: string]: Json };
const isSchema = (v: Json | undefined): v is Schema =>
  typeof v === "object" && v !== null && !Array.isArray(v);

const isScalar = (items: Json | undefined) =>
  isSchema(items) &&
  items.type !== undefined &&
  (Array.isArray(items.type) ? items.type : [items.type]).every((t: Json) => scalars.includes(t));

// They do not change what is valid. The definitions are read where something refers to them.
const remarks = new Set(
  "$schema $comment $defs definitions title description examples deprecated readOnly writeOnly".split(
    " ",
  ),
);
const limits = new Set(
  (
    "type enum const multipleOf minimum maximum exclusiveMinimum exclusiveMaximum minLength maxLength " +
    "minItems maxItems uniqueItems minProperties maxProperties required"
  ).split(" "),
);
// Whoever uses one of these words says as well of which type the value is.
const typed: Readonly<Record<string, string>> = {
  properties: "object",
  additionalProperties: "object",
  unevaluatedProperties: "object",
  items: "array",
  prefixItems: "array",
  unevaluatedItems: "array",
  format: "string",
};
const dialects: readonly Json[] = [
  "https://json-schema.org/draft/2020-12/schema",
  "http://json-schema.org/draft-07/schema#",
];
const most = 500;
// How often a value may meet a part of the schema that is one of several forms, or one more statement about it.
const mostForms = 50_000;
const scalars: readonly Json[] = ["string", "number", "integer", "boolean", "null"];
// How many files one call can name, and how long all of their paths are together.
const mostPaths = 500,
  longestPaths = 64 * 1024;
interface Spot {
  // A member that can be missing, another value, or one more statement about the same value.
  readonly place: "member" | "value" | "same";
  // Whether it holds for every call, and not only in one of several forms.
  readonly always: boolean;
  // Whether another part can be about the same value.
  readonly repeated: boolean;
  readonly inside: readonly string[];
}
// Writes the schema out: without references, and closed wherever it says nothing about further members or
// items. Words that are not listed here are refused. A pattern, for example, can take so long that nobody
// else gets an answer, and one that somebody believes to be checked must not be left out in silence.
function writeOut(root: Schema, from: string) {
  let parts = 0,
    paths = 0,
    forms = 0;
  const definition = (ref: Json, at: string) => {
    const [, list, name] = /^#\/(\$defs|definitions)\/([^/~%]+)$/.exec(String(ref)) ?? [];
    const known = list ? root[list] : undefined;
    if (!name || !isSchema(known) || !Object.hasOwn(known, name))
      throw new Refused("schema_reference", at);
    return known[name]!;
  };
  const write = (schema: Json, at: string, spot: Spot): Json => {
    if (++parts > most) throw new Refused("schema_too_large", at);
    // Every other part is about a value of its own.
    if (spot.place === "same" || spot.repeated) forms++;
    if (schema === false) return false;
    const said = schema === true ? {} : schema;
    if (!isSchema(said)) throw new Refused("schema_invalid", at);
    const types = Array.isArray(said.type) ? (said.type as readonly Json[]) : [said.type];
    const out: Record<string, Json> = {},
      together: Json[] = [];
    const { always, inside } = spot,
      repeated = spot.repeated || spot.place === "same";
    const value = { place: "value", always, repeated, inside } as const,
      same = { place: "same", always, repeated, inside } as const;
    const list = (v: Json, at: string, spot: Spot) => {
      if (!Array.isArray(v)) throw new Refused("schema_invalid", at);
      return v.map((s: Json, i) => write(s, step(at, i), spot));
    };
    for (const [word, v] of Object.entries(said)) {
      const here = step(at, word),
        needed = typed[word];
      if (needed && !types.includes(needed)) throw new Refused("schema_type_missing", here);
      if (remarks.has(word)) continue;
      if (limits.has(word)) {
        out[word] = v;
        // Each is compared with the value. That takes longer for a list or an object.
        if (word === "enum" && Array.isArray(v))
          forms += v.some((x) => typeof x === "object") ? v.length : Math.floor(v.length / 20);
      } else
        switch (word) {
          case "properties":
            if (!isSchema(v)) throw new Refused("schema_invalid", here);
            out[word] = Object.fromEntries(
              Object.entries(v).map(([name, s]) => {
                // Every object in JavaScript has these already, so they would never count as missing.
                if (name in {}) throw new Refused("schema_reserved_name", step(here, name));
                return [name, write(s, step(here, name), { ...value, place: "member" })];
              }),
            );
            break;
          case "additionalProperties":
          case "unevaluatedProperties":
          case "items":
          case "unevaluatedItems":
            out[word] = write(v, here, value);
            break;
          case "prefixItems":
            out[word] = list(v, here, value);
            break;
          case "allOf":
            together.push(...list(v, here, same));
            break;
          case "anyOf":
          case "oneOf":
            out[word] = list(v, here, { ...same, always: false });
            break;
          case "$ref": {
            const ref = String(v);
            if (inside.includes(ref)) throw new Refused("schema_recursive", here);
            together.push(write(definition(v, here), here, { ...same, inside: [...inside, ref] }));
            break;
          }
          case "default":
            // Nothing else is ever missing, so nobody would fill it in.
            if (spot.place !== "member" || !always) throw new Refused("schema_default", here);
            out[word] = v;
            break;
          case "format":
            // A path is read in every call that has it, or the rules would miss it.
            if (
              v !== "workspace-path" ||
              !always ||
              types.some((t) => t !== "string" && t !== "null")
            )
              throw new Refused("schema_format", here);
            out[word] = v;
            paths++;
            break;
          default:
            throw new Refused("schema_word", here);
        }
    }
    // Of lists and objects, every one would be compared with every other one. And Ajv passes over whatever is
    // not of the type of the other items, so among the first ones it would not notice two that are the same.
    if (said.uniqueItems === true && (!isScalar(out.items) || "prefixItems" in out))
      throw new Refused("schema_costly", step(at, "uniqueItems"));
    if (together.length) out.allOf = together;
    if (spot.place !== "same" && !("enum" in out) && !("const" in out)) {
      // Both mean the same where nothing else speaks about the members, and one of them is faster.
      const alone = !["allOf", "anyOf", "oneOf"].some((word) => word in out);
      if (!("additionalProperties" in out || "unevaluatedProperties" in out))
        out[alone ? "additionalProperties" : "unevaluatedProperties"] = false;
      if (!("items" in out)) out.unevaluatedItems ??= false;
    }
    return out;
  };
  const written = write(root, from, { place: "value", always: true, repeated: false, inside: [] });
  return { written, paths, forms };
}

// Every number, every list and every object, with everything in them.
const count = (v: Json): number =>
  typeof v === "object" && v !== null
    ? Object.values(v).reduce<number>((sum, x) => sum + count(x as Json), 1)
    : 1;
const checks = new WeakMap<object, (value: unknown) => Checked>();
const read = reader<ToolDefinition>(
  only({
    server_id: id("[a-z]{3,4}"),
    server_version: { type: "string", pattern: "^[A-Za-z0-9][A-Za-z0-9._+-]{0,63}$" },
    tool_name: { type: "string", pattern: "^[A-Za-z0-9_./-]{1,128}$" },
    risk: {
      enum: [
        "read_only",
        "workspace_write",
        "process_exec",
        "external_side_effect",
        "destructive",
        "credential_use",
        "evidence_read",
      ],
    },
    paths: { enum: ["named", "below", "none", "unknown"] },
    starts: { enum: ["program", "shell", "terminal", "none", "unknown"] },
    input_schema: { type: "object" },
  }),
);
// Refuses what it cannot check completely, so that this shows when a tool is registered and not later.
export function pinTool(definition: ToolDefinition): PinnedTool {
  const { input_schema, ...tool } = read(definition, forBundles).value;
  const root = input_schema as Schema,
    from = "/input_schema";
  if (root.type !== "object") throw new Refused("schema_type_missing", from);
  if (root.$schema !== undefined && !dialects.includes(root.$schema))
    throw new Refused("schema_dialect", step(from, "$schema"));
  const { written, paths, forms } = writeOut(root, from);
  // A program can touch every file, whatever its arguments say.
  const fits =
    tool.risk === "process_exec"
      ? tool.paths === "unknown"
      : tool.paths === "unknown" || (tool.paths === "none") === !paths;
  if (!fits) throw new Refused("paths_contradict", "/paths");
  if (tool.risk === "process_exec" && tool.starts === "none")
    throw new Refused("starts_contradict", "/starts");
  const found = new Map<string, Name>();
  let together = 0;
  const at = "/arguments";
  // Reads each path once and counts on the way, so that nobody has to read more than what is allowed.
  const isPath = (path: string) => {
    if (found.has(path)) return true;
    const read = name(path);
    if (!read) return false;
    together += length(read);
    if (found.size === mostPaths || together > longestPaths)
      throw new Refused("too_many_paths", at);
    found.set(path, read);
    return true;
  };
  const ajv = new Ajv2020({
    strictTypes: false,
    ownProperties: true,
    useDefaults: true,
    logger: false,
    formats: { "workspace-path": isPath },
  });
  let valid: ReturnType<typeof ajv.compile>;
  try {
    valid = ajv.compile(written as AnySchema);
  } catch {
    throw new Refused("schema_invalid", from);
  }
  const check = (value: unknown): Checked => {
    let text = canonical(value, forArguments, at);
    // Once more after a default was filled in, because that can make something else wrong.
    for (let round = 0; round < 2; round++) {
      const copy = JSON.parse(text) as Json;
      if (forms && forms * count(copy) > mostForms) throw new Refused("arguments_costly", at);
      found.clear();
      together = 0;
      if (!valid(copy)) throw refusal(valid.errors, at);
      const after = canonical(copy, forArguments, at);
      if (after === text)
        return {
          arguments: frozen(text),
          paths: [...found.keys()].sort().map((path) => found.get(path)!),
        };
      text = after;
    }
    throw new Refused("defaults_unstable", at);
  };
  const pinned = Object.freeze({
    ...tool,
    schema_sha256: sha256(canonical(input_schema, forBundles, from)),
  });
  checks.set(pinned, check);
  return pinned;
}
// Nothing but a tool that was pinned here has a check.
export const checkOf = (tool: unknown) =>
  typeof tool === "object" && tool !== null ? checks.get(tool) : undefined;
