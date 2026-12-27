import type { components } from "@agentforge/sdk-typescript";
import { page, type Page } from "./account";
import { call, type ApiClient, type ApiResult } from "./client";

/**
 * An organization's service identities (`/orgs/{org_id}/service-identities`): a program's own access,
 * with the actions it is given. A new or rotated identity's answer may carry a `client_secret`,
 * once. The app shows it on that answer and keeps it nowhere else: not in storage, not in the
 * address, not in a later read. A repeated request answers with null, and a program that signs with
 * its own public key never gets one.
 */

export type ServiceIdentity = components["schemas"]["ServiceIdentity"];
export type IssuedServiceIdentity = components["schemas"]["IssuedServiceIdentity"];
export type CreateServiceIdentity = components["schemas"]["CreateServiceIdentity"];
export type ServicePublicKey = components["schemas"]["ServicePublicKey"];
export type ServiceKind = CreateServiceIdentity["kind"];
export type ServiceAction = CreateServiceIdentity["allowed_actions"][number];

export async function listServiceIdentities(
  client: ApiClient,
  orgId: string,
  cursor: string | null = null,
): Promise<ApiResult<Page<ServiceIdentity>>> {
  return page(
    await call(client, () =>
      client.GET("/api/v1/orgs/{org_id}/service-identities", {
        params: { path: { org_id: orgId }, query: { limit: 100, ...(cursor ? { cursor } : {}) } },
      }),
    ),
  );
}

/** One `Idempotency-Key` per body: the same key again answers with a null secret. */
export function createServiceIdentity(
  client: ApiClient,
  orgId: string,
  body: CreateServiceIdentity,
  idempotencyKey: string,
): Promise<ApiResult<IssuedServiceIdentity>> {
  return call(client, () =>
    client.POST("/api/v1/orgs/{org_id}/service-identities", {
      params: { path: { org_id: orgId }, header: { "Idempotency-Key": idempotencyKey } },
      body,
    }),
  );
}

/**
 * A new credential and a new `client_id`; the former one and its tokens stop working at once. With
 * a public key the program signs with its own key; without one the answer carries a secret, once.
 */
export function rotateServiceIdentity(
  client: ApiClient,
  orgId: string,
  identityId: string,
  publicKey: ServicePublicKey | null,
  idempotencyKey: string,
): Promise<ApiResult<IssuedServiceIdentity>> {
  return call(client, () =>
    client.POST("/api/v1/orgs/{org_id}/service-identities/{service_identity_id}/rotate", {
      params: {
        path: { org_id: orgId, service_identity_id: identityId },
        header: { "Idempotency-Key": idempotencyKey },
      },
      body: publicKey ? { public_key: publicKey } : {},
    }),
  );
}

/** Its credential and tokens stop working at once and for good; it is never deleted. */
export function disableServiceIdentity(
  client: ApiClient,
  orgId: string,
  identityId: string,
  idempotencyKey: string,
): Promise<ApiResult<ServiceIdentity>> {
  return call(client, () =>
    client.POST("/api/v1/orgs/{org_id}/service-identities/{service_identity_id}/disable", {
      params: {
        path: { org_id: orgId, service_identity_id: identityId },
        header: { "Idempotency-Key": idempotencyKey },
      },
    }),
  );
}
