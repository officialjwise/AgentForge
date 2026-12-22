// The OpenAPI document of a list of operations. The gateway serves the same list, so the document
// cannot describe a route that does not exist or miss one that does.
import { readFileSync } from "node:fs";
import { codesOf, queryOf, unsafe } from "../dist/api/operation.js";
import { nameOf } from "../dist/api/schema.js";
import { reasons } from "../dist/common/errors/problem.js";
import { limits } from "../dist/config/config.js";
export const registry = JSON.parse(
  readFileSync(
    new URL("../../../packages/contracts/errors/error-codes.v1.json", import.meta.url),
    "utf8",
  ),
);
const problem = {
  type: "object",
  required: ["type", "title", "status", "code", "retryable", "correlation_id"],
  properties: {
    type: { type: "string" },
    title: { type: "string" },
    status: { type: "integer" },
    code: { type: "string", enum: Object.keys(registry) },
    retryable: { type: "boolean" },
    correlation_id: { type: "string" },
    reason: {
      type: "string",
      enum: [...reasons],
      description: "Detail for the wording of a message. Expect values that are not listed here.",
    },
    failed: { type: "array", items: { type: "string" } },
    errors: {
      type: "array",
      items: {
        type: "object",
        required: ["pointer", "code"],
        properties: { pointer: { type: "string" }, code: { type: "string" } },
      },
    },
  },
};
const header = { schema: { type: "string" } };
const headers = { "X-Request-Id": header, traceparent: header };
const failure = (description, extra = {}) => ({
  description,
  headers: { ...headers, ...extra },
  content: { "application/problem+json": { schema: { $ref: "#/components/schemas/Problem" } } },
});
const idempotencyKey = {
  in: "header",
  name: "Idempotency-Key",
  required: true,
  schema: {
    type: "string",
    pattern: "^[!-~]+$",
    minLength: limits.keyMin,
    maxLength: limits.keyMax,
  },
};
const ifMatch = {
  in: "header",
  name: "If-Match",
  required: true,
  description: "The ETag of the version you read.",
  schema: { type: "string", pattern: '^"[1-9][0-9]{0,8}"$' },
};
export function document(operations, { title, description, components = {}, tags = [] }) {
  const schemas = { Problem: problem, ...components };
  // A named schema becomes a component; every other schema stays where it is.
  function wire(schema, top = false) {
    if (Array.isArray(schema)) return schema.map((s) => wire(s));
    if (!schema || typeof schema !== "object") return schema;
    const name = top ? undefined : nameOf(schema);
    if (name) {
      if (!schemas[name]) {
        schemas[name] = {};
        schemas[name] = wire(schema, true);
      }
      return { $ref: "#/components/schemas/" + name };
    }
    return Object.fromEntries(Object.entries(schema).map(([k, v]) => [k, wire(v)]));
  }
  const paths = {};
  for (const op of operations) {
    const session = unsafe(op.method) ? { session: [], csrf: [] } : { session: [] };
    const byStatus = {};
    for (const code of codesOf(op)) (byStatus[registry[code].status] ??= []).push(code);
    const parameters = [
      ...Object.entries(op.params ?? {}).map(([name, schema]) => ({
        in: "path",
        name,
        required: true,
        schema: wire(schema),
      })),
      ...Object.entries(queryOf(op)).map(([name, schema]) => ({
        in: "query",
        name,
        schema: wire(schema),
      })),
      ...(op.idempotent ? [idempotencyKey] : []),
      ...(op.revision ? [ifMatch] : []),
    ];
    const revised = op.response?.properties?.revision;
    const cookie = op.cookies ? { "Set-Cookie": header } : {};
    (paths[op.path] ??= {})[op.method.toLowerCase()] = {
      operationId: op.id,
      tags: [op.tag],
      summary: op.summary,
      ...(op.description ? { description: op.description } : {}),
      ...(op.action ? { "x-agentforge-action": op.action } : {}),
      ...(op.provisional ? { "x-agentforge-provisional": true } : {}),
      security:
        op.access === "public" ? [] : op.serviceOnly ? [{ bearer: [] }] : [{ bearer: [] }, session],
      parameters,
      ...(op.body
        ? {
            requestBody: {
              required: true,
              content: {
                [op.form ? "application/x-www-form-urlencoded" : "application/json"]: {
                  schema: wire(op.body),
                },
              },
            },
          }
        : {}),
      responses: {
        [op.status]: {
          description: op.status === 302 ? "Redirect" : "Success",
          headers: {
            ...headers,
            ...(op.status === 201 || op.status === 302 ? { Location: header } : {}),
            ...(op.idempotent ? { "Idempotent-Replayed": header } : {}),
            ...(revised ? { ETag: header } : {}),
            ...cookie,
          },
          ...(op.response
            ? { content: { "application/json": { schema: wire(op.response) } } }
            : {}),
        },
        ...Object.fromEntries(
          Object.entries(byStatus).map(([status, codes]) => [
            status,
            failure(
              codes.join(", "),
              status === "429"
                ? { "Retry-After": header }
                : status === "401"
                  ? { "WWW-Authenticate": header }
                  : {},
            ),
          ]),
        ),
        default: failure("Typed failure", { "Retry-After": header }),
      },
    };
  }
  return {
    openapi: "3.1.0",
    info: { title, version: "1.0.0", description },
    tags,
    paths,
    components: {
      securitySchemes: {
        bearer: {
          type: "http",
          scheme: "bearer",
          description:
            "Access token of the identity provider, issued for this API. OAuth scopes are not evaluated: the roles of the caller decide.",
        },
        session: {
          type: "apiKey",
          in: "cookie",
          name: "__Host-af_session",
          description: "Browser session. The value is random and cannot be read by a page.",
        },
        csrf: {
          type: "apiKey",
          in: "header",
          name: "X-CSRF-Token",
          description: "The csrf_token of GET /api/v1/auth/session, with every unsafe request.",
        },
      },
      schemas: Object.fromEntries(
        Object.entries(schemas).map(([k, v]) => [k, components[k] ? wire(v, true) : v]),
      ),
    },
  };
}
