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
export function comparePaths(before, after) {
  for (const [path, operations] of Object.entries(before))
    for (const [method, op] of Object.entries(operations)) {
      const at = method + " " + path,
        next = after[path]?.[method];
      if (next?.[marker] && !op[marker]) throw Error("No longer promised: " + at);
      compatible(op[marker] ? promised(op) : op, next, at);
    }
}
