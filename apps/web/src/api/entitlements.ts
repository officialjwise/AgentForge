import type { components } from "@agentforge/sdk-typescript";
import { call, type ApiClient, type ApiResult } from "./client";

/**
 * What an organization's plan allows and what it uses (`GET /orgs/{org_id}/entitlements`). `used`
 * is null when nothing was measured, and `reading` says why: null never means zero. The counts are
 * the ones the server checks new members, projects, service identities and cases against.
 */

export type Entitlements = components["schemas"]["Entitlements"];
export type Entitlement = components["schemas"]["Entitlement"];

export function getEntitlements(
  client: ApiClient,
  orgId: string,
): Promise<ApiResult<Entitlements>> {
  return call(client, () =>
    client.GET("/api/v1/orgs/{org_id}/entitlements", { params: { path: { org_id: orgId } } }),
  );
}
