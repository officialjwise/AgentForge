// Published API contracts as a list of operations, and example values that fit their schemas.
// Nothing here reads the gateway's source: the collections come from what callers get to see.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

export const root = fileURLToPath(new URL("../", import.meta.url));
const require = createRequire(root + "services/api-gateway/package.json");
const Ajv = require("ajv").default;
const formats = require("ajv-formats").default;
export const published = (path) =>
  JSON.parse(readFileSync(root + "packages/contracts/" + path, "utf8"));
export const codes = published("errors/error-codes.v1.json");

// Postman checks answers with the 2019 dialect of JSON Schema and older. The contract is written so
// that both read it the same way.
export function validator(schemas) {
  const ajv = formats(new Ajv({ strict: false, allErrors: true }));
  const known = new Map();
  return (schema, value) => {
    const key = JSON.stringify(schema);
    if (!known.has(key)) known.set(key, ajv.compile({ ...schema, components: { schemas } }));
    const valid = known.get(key);
    return valid(value) ? undefined : ajv.errorsText(valid.errors);
  };
}

// How a caller may identify itself: nobody, a token, a browser session, or the ticket of support.
function credentials({ security = [] }) {
  const kinds = new Set(security.flatMap((s) => Object.keys(s)));
  if (!kinds.size) return "none";
  if (!kinds.has("bearer")) return kinds.has("ticket") ? "ticket" : "session";
  return kinds.has("session") ? "token or session" : "token";
}
// One collection can have the operations of several contracts, each at an address of its own.
// `examples` has values for the examples of this collection only.
export function contract(parts, examples = {}) {
  const schemas = {};
  for (const { document } of parts)
    for (const [name, schema] of Object.entries(document.components.schemas)) {
      schemas[name] ??= schema;
      if (JSON.stringify(schemas[name]) !== JSON.stringify(schema))
        throw Error(`Two contracts disagree about ${name}`);
    }
  const operations = parts.flatMap(({ document, address }) =>
    Object.entries(document.paths).flatMap(([path, methods]) =>
      Object.entries(methods).map(([method, o]) => ({ ...operation(path, method, o), address })),
    ),
  );
  return {
    schemas,
    operations,
    invalid: validator(schemas),
    sample: sampler(schemas, { ...named, ...examples }),
  };
}
function operation(path, method, o) {
  const answers = Object.entries(o.responses).filter(([status]) => status !== "default");
  const [status, success] = answers.find(([s]) => s < "400");
  const [type, body] = Object.entries(o.requestBody?.content ?? {})[0] ?? [];
  return {
    id: o.operationId,
    method: method.toUpperCase(),
    path,
    summary: o.summary,
    description: o.description ?? "",
    // A right of a customer's member, or what the platform matrix calls the same for its staff.
    action: o["x-agentforge-action"],
    duty: o["x-agentforge-duty"],
    credentials: credentials(o),
    parameters: o.parameters ?? [],
    body: body && { type, schema: body.schema },
    success: {
      status: Number(status),
      schema: Object.values(success.content ?? {})[0]?.schema,
      headers: Object.keys(success.headers ?? {}),
    },
    failures: answers
      .filter(([s]) => s >= "400")
      .map(([s, r]) => ({ status: Number(s), codes: r.description.split(", ") })),
  };
}

const ulid = "01k4z6m8n0p2q4r6s8t0v2w4y6";
export const exampleId = (prefix) => `${prefix}_${ulid}`;
const digest = "sha256:" + "4f8a1c37".repeat(8);
const at = "2026-12-22T09:30:00.000Z";
// Values by the name of a member. A pattern decides when the name says nothing.
const named = {
  name: "Ama Mensah",
  display_name: "Ama",
  title: "Unexpected sign-ins on the build server",
  organization_name: "Acme Robotics",
  inviter_name: "Olivia Owner",
  slug: "acme-robotics",
  description: "An example with synthetic data.",
  reason: "Needed for the monthly review.",
  time_zone: "Africa/Accra",
  source_id: "example-build-server",
  source_ids: ["example-build-server"],
  lane: "example-build-server",
  source_type: "collector",
  event_type: "process.exec",
  client_id: "svc-example",
  decision_id: "dec_example",
  correlation_id: exampleId("req"),
  permissions: ["organization.read", "member.read"],
  policy_version: published("authz/permission-matrix.v1.json").policy_version,
  allowed_actions: ["project.read"],
  units: "hours",
  key: "auth.session.absolute_lifetime",
  value: 8,
  default_value: 12,
  plan_code: "dev",
  unit: "projects",
  action: "organization.updated",
  end_session_url:
    "http://localhost:58080/realms/agentforge-customer/protocol/openid-connect/logout",
  issuer: "http://localhost:58080/realms/agentforge-customer",
  details: {},
  metadata: {},
};
const patterns = [
  [/^\^\(?(usr|svc)\|/, () => exampleId("usr")],
  [/^\^afs_/, () => "afs_" + "x".repeat(43)],
  [/\^sha256:/, () => digest],
  [/\^kid_/, () => "kid_" + "4f8a1c37".repeat(8)],
  [/\^bat_/, () => exampleId("bat")],
  [/\{86\}/, () => "A".repeat(86)],
  [/\{43\}/, () => "x".repeat(43)],
  [/\[0-9a-f\]\{8\}-/, () => "3f2b8c1e-5a77-4d0e-9c41-6b1f0e2d9a34"],
  [/\[0-9a-f\]\{32\}/, () => "4bf92f3577b34da6a3ce929d0e0e4736"],
  [/\[0-9a-f\]\{16\}/, () => "00f067aa0ba902b7"],
  [/\[0-9a-f\]\{40\}/, () => "4f8a1c37".repeat(5)],
  [/^\^\[0-9\]\{4\}-/, () => "2026-12-22T09:30:00Z"],
  [/^\^\(0\|\[1-9\]|^\^\[1-9\]/, () => "1"],
  [/^\^1\\\./, () => "1.0"],
  [/@/, () => "max.member@northwind.test"],
  [/\\\.\[a-z\]/, () => "process.exec"],
];
// One value that fits a schema. Every example is checked against its schema afterwards.
const sampler = (schemas, values) =>
  function sample(schema, name = "") {
    if (schema.$ref) return sample(schemas[schema.$ref.split("/").at(-1)], name);
    if ("const" in schema) return schema.const;
    // What the name suggests, unless this member asks for something else under the same name.
    const given = values[name];
    if (schema.enum)
      return schema.enum.find((v) => v === given || (!given && v !== null)) ?? schema.enum[0];
    if (schema.anyOf)
      return sample(
        schema.anyOf.find((s) => s.type !== "null"),
        name,
      );
    const type = [schema.type].flat().find((t) => t !== "null");
    const prefix = /^\^(\w+)_\[0-7\]/.exec(schema.pattern ?? "")?.[1];
    if (prefix) return exampleId(prefix);
    const kind = Array.isArray(given) ? "array" : typeof given;
    const wanted = [schema.type].flat().map((t) => (t === "integer" ? "number" : t));
    if (wanted.includes(kind) && !(schema.pattern && !new RegExp(schema.pattern).test(given)))
      return given;
    if (type === "object" || schema.properties)
      return Object.fromEntries(
        Object.entries(schema.properties ?? {}).map(([k, v]) => [k, sample(v, k)]),
      );
    if (type === "array") return schema.items ? [sample(schema.items, name)] : [];
    if (type === "integer") return Math.max(schema.minimum ?? 1, 1);
    if (type === "boolean") return true;
    if (schema.format === "date-time") return at;
    if (schema.format === "uri") return values.issuer;
    const pattern = patterns.find(([p]) => p.test(schema.pattern ?? ""));
    return pattern ? pattern[1]() : "example";
  };
