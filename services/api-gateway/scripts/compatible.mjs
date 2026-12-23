// Whether everybody who relies on a published contract can rely on the next one as well.
import { isDeepStrictEqual } from "node:util";
const constraints = [
  "required",
  "pattern",
  "minimum",
  "maximum",
  "maxLength",
  "minLength",
  "enum",
  "additionalProperties",
];
export function compatible(a, b, path) {
  if (isDeepStrictEqual(a, b)) return;
  if (path.endsWith("/enum") && Array.isArray(b) && a.every((item) => b.includes(item))) return;
  // A value that may be null: the same alternatives in the same order, each compatible.
  if (path.endsWith("/anyOf") && Array.isArray(b) && a.length === b.length)
    return a.forEach((item, i) => compatible(item, b[i], path + "/" + i));
  // A further way to authenticate breaks no client. Requiring it where nothing was needed does.
  if (path.endsWith("/security") && a.length && Array.isArray(b))
    if (a.every((item) => b.some((other) => isDeepStrictEqual(item, other)))) return;
  if (!a || !b || typeof a !== "object" || typeof b !== "object" || Array.isArray(a))
    throw Error("Breaking change at " + path);
  for (const k of Object.keys(a))
    if (!["description", "summary"].includes(k)) compatible(a[k], b[k], path + "/" + k);
  for (const k of constraints) if (k in b && !(k in a)) throw Error("New constraint at " + path);
}
const marker = "x-agentforge-provisional";
// The answer of a provisional operation is no promise yet. Everything else about it is.
function promised({ [marker]: _, ...op }) {
  const responses = Object.entries(op.responses).map(([status, { content, ...r }]) => [
    status,
    status.startsWith("2") ? r : { ...r, content },
  ]);
  return { ...op, responses: Object.fromEntries(responses) };
}
// A parameter for identifiers of several kinds. One that takes further kinds still takes the others.
const kinds = (pattern) => /^\^\(?(?<of>[a-z|]+)\)?(?<rest>_.+)$/.exec(pattern ?? "")?.groups;
function widened(a, b) {
  const [x, y] = [kinds(a.schema?.pattern), kinds(b.schema?.pattern)];
  const more = y?.of.split("|") ?? [];
  if (!x || x.rest !== y?.rest || !x.of.split("|").every((k) => more.includes(k))) return b;
  return { ...b, schema: { ...b.schema, pattern: a.schema.pattern } };
}
// Parameters count by their name. A further one breaks no client unless every request needs it.
function compareParameters(before, after, at) {
  const named = (list) => new Map(list.map((p) => [p.in + " " + p.name, p]));
  const [was, is] = [named(before), named(after)];
  for (const [name, p] of was) {
    if (!is.has(name)) throw Error(`Breaking change at ${at}: no ${name}`);
    compatible(p, widened(p, is.get(name)), `${at}/parameters/${name}`);
  }
  for (const [name, p] of is)
    if (p.required && !was.has(name)) throw Error(`Breaking change at ${at}: ${name} is required`);
}
export function comparePaths(before, after) {
  for (const [path, operations] of Object.entries(before))
    for (const [method, op] of Object.entries(operations)) {
      const at = method + " " + path,
        next = after[path]?.[method];
      if (!next) throw Error("Breaking change at " + at);
      if (next[marker] && !op[marker]) throw Error("No longer promised: " + at);
      const { parameters = [], ...was } = op[marker] ? promised(op) : op;
      compareParameters(parameters, next.parameters ?? [], at);
      compatible(was, next, at);
    }
}
