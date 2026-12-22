import type { Operation } from "../../api/operation";
import {
  body,
  change,
  id,
  list,
  named,
  nullable,
  oneOf,
  page,
  record,
  revision,
  set,
  text,
  time,
} from "../../api/schema";
import { matrix } from "../../authz/engine";
const tag = "Service identities";
const org = { org_id: id("org") } as const;
const service = { ...org, service_identity_id: id("svc") } as const;
const status = oneOf("active", "disabled");
// What a program may be allowed to do. People get roles instead.
const actions = set(oneOf(...matrix.service_actions), 50, 1);
const coordinate = { type: "string", pattern: "^[A-Za-z0-9_-]{43}$" } as const;
const publicKey = named(
  "ServicePublicKey",
  body({ kty: oneOf("EC"), crv: oneOf("P-256"), x: coordinate, y: coordinate }),
);
const fields = {
  id: id("svc"),
  name: text(100),
  kind: oneOf("runtime_worker", "collector", "automation", "integration", "internal"),
  status,
  // The name under which the program asks the identity provider for tokens. A new credential
  // changes it.
  client_id: { type: "string", maxLength: 255 },
  credential: oneOf("client_secret", "private_key"),
  credential_issued_at: time,
  allowed_actions: list({ type: "string", maxLength: 60 } as const, 50),
  created_by: record({ user_id: id("usr"), name: nullable(text(200)) }),
  revision,
  created_at: time,
  updated_at: time,
} as const;
export const serviceIdentity = named("ServiceIdentity", record(fields));
const issued = named(
  "IssuedServiceIdentity",
  record({
    ...fields,
    // Where the program gets its tokens: an OpenID Connect issuer.
    issuer: { type: "string", format: "uri" } as const,
    client_secret: nullable({ type: "string", maxLength: 512 } as const),
  }),
);
export const listServiceIdentities = {
  id: "listServiceIdentities",
  method: "GET",
  path: "/api/v1/orgs/{org_id}/service-identities",
  tag,
  summary: "List service identities",
  access: "user",
  action: "service_identity.read",
  status: 200,
  params: org,
  query: { q: text(100), status },
  paged: true,
  response: page("ServiceIdentityPage", serviceIdentity),
} as const satisfies Operation;
export const createServiceIdentity = {
  id: "createServiceIdentity",
  method: "POST",
  path: "/api/v1/orgs/{org_id}/service-identities",
  tag,
  summary: "Create a service identity",
  description:
    "Gives a program its own access. Send public_key, and the program signs its requests for tokens with a key that never leaves it. Without one the answer carries a client_secret, once: it is not stored, and a repeated request answers with null.",
  access: "user",
  action: "service_identity.manage",
  status: 201,
  exclusive: true,
  params: org,
  body: named(
    "CreateServiceIdentity",
    body(
      {
        name: text(100),
        kind: oneOf("runtime_worker", "collector", "automation", "integration"),
        allowed_actions: actions,
        public_key: publicKey,
      },
      ["public_key"],
    ),
  ),
  response: issued,
  idempotent: true,
  errors: [
    "resource.conflict",
    "quota.exceeded",
    "entitlement.required",
    "entitlement.limit_reached",
  ],
} as const satisfies Operation;
export const getServiceIdentity = {
  id: "getServiceIdentity",
  method: "GET",
  path: "/api/v1/orgs/{org_id}/service-identities/{service_identity_id}",
  tag,
  summary: "Read one service identity",
  access: "user",
  action: "service_identity.read",
  status: 200,
  params: service,
  response: serviceIdentity,
} as const satisfies Operation;
export const updateServiceIdentity = {
  id: "updateServiceIdentity",
  method: "PATCH",
  path: "/api/v1/orgs/{org_id}/service-identities/{service_identity_id}",
  tag,
  summary: "Rename a service identity or change what it may do",
  description: "The new list of actions applies to its next request.",
  access: "user",
  action: "service_identity.manage",
  status: 200,
  params: service,
  body: named("UpdateServiceIdentity", change({ name: text(100), allowed_actions: actions })),
  response: serviceIdentity,
  revision: true,
  errors: ["resource.conflict"],
} as const satisfies Operation;
export const rotateServiceIdentity = {
  id: "rotateServiceIdentity",
  method: "POST",
  path: "/api/v1/orgs/{org_id}/service-identities/{service_identity_id}/rotate",
  tag,
  summary: "Issue a new credential",
  description:
    "The answer has a new client_id. The former credential and its tokens stop working at once. A disabled service identity becomes active again.",
  access: "user",
  action: "service_identity.manage",
  status: 200,
  exclusive: true,
  params: service,
  body: named("RotateServiceIdentity", body({ public_key: publicKey }, ["public_key"])),
  response: issued,
  idempotent: true,
  errors: ["quota.exceeded", "entitlement.required", "entitlement.limit_reached"],
} as const satisfies Operation;
export const disableServiceIdentity = {
  id: "disableServiceIdentity",
  method: "POST",
  path: "/api/v1/orgs/{org_id}/service-identities/{service_identity_id}/disable",
  tag,
  summary: "Disable a service identity",
  description:
    "Its credential and its tokens stop working at once and for good. Only a new credential makes it active again. It is never deleted, because the audit trail names it.",
  access: "user",
  action: "service_identity.disable",
  status: 200,
  exclusive: true,
  params: service,
  response: serviceIdentity,
  idempotent: true,
} as const satisfies Operation;
export const serviceIdentityOperations = [
  listServiceIdentities,
  createServiceIdentity,
  getServiceIdentity,
  updateServiceIdentity,
  rotateServiceIdentity,
  disableServiceIdentity,
] as const;
