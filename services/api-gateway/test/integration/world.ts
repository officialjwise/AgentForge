// One organization with something behind every path parameter, so that a test can address every
// operation. A new parameter without an entry here stops the tests that use it.
import { generateKeyPairSync, randomBytes, randomUUID } from "node:crypto";
import Ajv from "ajv/dist/2020";
import formats from "ajv-formats";
import type { Operation } from "../../src/api/operation";
import type { Schema } from "../../src/api/schema";
import { external, uuid, type Prefix } from "../../src/common/ids";
import { scoped } from "../../src/db/transaction";
import { cfg, type Answer, type Asker, type Setup } from "./setup";
export type World = Awaited<ReturnType<typeof world>>;
export async function world(f: Setup, state: { readonly status?: string } = {}) {
  const owner = await f.person("Ama Mensah"),
    member = await f.person("Kofi Boateng");
  const place = await f.seeded(owner, state);
  await f.join(place, member, "member");
  const session = uuid(),
    team = uuid(),
    project = uuid(),
    environment = uuid(),
    invitation = uuid(),
    service = uuid();
  await scoped(f.db, cfg, { tenant: place.tenant }, async (tx) => {
    const add = (table: string, row: Record<string, unknown>) => {
      const all = { tenant_id: place.tenant, ...row };
      return tx.query(
        "INSERT INTO control." +
          table +
          " (" +
          Object.keys(all).join() +
          ") VALUES (" +
          Object.keys(all).map((_, i) => "$" + (i + 1)) +
          ")",
        Object.values(all),
      );
    };
    const organization_id = place.uuid;
    await add("teams", { id: team, organization_id, name: "Platform " + team });
    await add("team_members", { team_id: team, user_id: member.id, added_by: owner.id });
    await add("projects", {
      id: project,
      organization_id,
      slug: "p-" + project,
      name: "Atlas " + project,
      created_by: owner.id,
    });
    await add("role_grants", {
      id: uuid(),
      organization_id,
      principal_id: member.id,
      role: "project_viewer",
      scope_type: "project",
      scope_id: project,
      granted_by: owner.id,
    });
    await add("project_environments", {
      id: environment,
      project_id: project,
      name: "e-" + environment,
      class: "development",
    });
    await add("invitations", {
      id: invitation,
      organization_id,
      email: invitation + "@example.test",
      role: "member",
      token_hash: randomBytes(32),
      expires_at: new Date(Date.now() + 86400000),
      // Old enough to be sent again.
      sent_at: new Date(Date.now() - 120000),
      created_by: owner.id,
    });
    await add("service_identities", {
      id: service,
      organization_id,
      name: "Builder " + service,
      kind: "automation",
      status: "active",
      idp_client_id: "client-" + service,
      registration: randomBytes(40),
      secret_issued_at: new Date(),
      allowed_actions: ["project.read"],
      created_by: owner.id,
    });
  });
  // The owner's browser, so that others can try to reach it.
  await scoped(f.db, cfg, { actor: owner.id }, (tx) =>
    tx.query(
      `INSERT INTO control.auth_sessions (id,user_id,issuer,sid_hash,client_id)
 VALUES ($1,$2,'https://issuer.test/realm',$3,'forge-web')`,
      [session, owner.id, randomBytes(32)],
    ),
  );
  const ids: Record<string, string> = {
    session_id: external("ses", session),
    tenant_id: place.tenant_id,
    org_id: place.id,
    user_id: member.wire,
    team_id: external("team", team),
    project_id: external("prj", project),
    environment_id: external("env", environment),
    invitation_id: external("inv", invitation),
    service_identity_id: external("svc", service),
    setting_key: "auth.mfa.requirement",
  };
  return { ...place, owner, member, ids };
}
const ajv = formats(new Ajv({ strictTypes: false }));
const prefixOf = (pattern: unknown) => /^\^([a-z]+)_\[0-7\]/.exec(String(pattern))?.[1] as Prefix;
// A parameter that names a thing by its ID, unlike the key of a setting, which every organization has.
export const isId = (schema: Schema) => prefixOf(schema.pattern) !== undefined;
export const unknownId = (schema: Schema) =>
  isId(schema) ? external(prefixOf(schema.pattern)) : "synthetic.unknown";
const point = generateKeyPairSync("ec", { namedCurve: "P-256" }).publicKey.export({
  format: "jwk",
});
// A value that satisfies a schema. Only the shapes this API uses are covered; anything else fails.
export function sample(schema: Schema, name = ""): unknown {
  const s = schema as {
    type?: string;
    enum?: unknown[];
    anyOf?: Schema[];
    properties?: Record<string, Schema>;
    items?: Schema;
    minItems?: number;
    minimum?: number;
    format?: string;
    pattern?: string;
  };
  if (s.enum) return s.enum.at(-1);
  if (name === "public_key") return { ...point };
  if (name === "value") return "everyone";
  if (s.anyOf) return sample(s.anyOf[0]!, name);
  if (s.properties)
    return Object.fromEntries(Object.entries(s.properties).map(([k, v]) => [k, sample(v, k)]));
  if (s.type === "array") return s.items && s.minItems !== 0 ? [sample(s.items, name)] : [];
  if (s.type === "integer") return s.minimum ?? 1;
  if (s.type === "boolean") return true;
  if (s.format === "date-time") return new Date().toISOString();
  if (prefixOf(s.pattern)) return unknownId(schema);
  if (name === "token") return randomBytes(32).toString("base64url");
  if (name === "email") return randomUUID() + "@example.test";
  return "synthetic-" + randomUUID().slice(0, 8);
}
export function bodyOf(op: Operation) {
  if (!op.body) return;
  const value = sample(op.body);
  if (!ajv.validate(op.body, value))
    throw Error("No valid sample for " + op.id + ": " + ajv.errorsText());
  return value;
}
// Sends one valid request for an operation. Everything but the caller and the IDs is in order.
export function send(
  op: Operation,
  as: Asker,
  ids: Readonly<Record<string, string>>,
  body: unknown = bodyOf(op),
): Promise<Answer> {
  const url = op.path.replace(/\{(\w+)\}/g, (_, name: string) => {
    const value = ids[name];
    if (!value) throw Error("world.ts has nothing for the parameter " + name);
    return value;
  });
  return as(op.method, url, {
    ...(body === undefined ? {} : { body }),
    ...(op.revision ? { revision: 1 } : {}),
  });
}
