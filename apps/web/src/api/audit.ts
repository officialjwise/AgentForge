import type { components } from "@agentforge/sdk-typescript";
import { page, type Page } from "./account";
import { call, type ApiClient, type ApiResult } from "./client";

/**
 * An organization's audit trail (`/orgs/{org_id}/audit-events`): every consequential action and
 * every refused one, newest first, also what AgentForge staff did here. Both reads need
 * `audit.read`. The verification recomputes the chain of hashes on the server; the app only shows
 * its answer and never claims more than it says.
 */

export type AuditEvent = components["schemas"]["AuditEvent"];
export type AuditVerification = components["schemas"]["AuditVerification"];
export type AuditOutcome = AuditEvent["outcome"];

/** How many entries one page reads: the contract's default. */
export const AUDIT_PAGE = 25;

export interface AuditFilter {
  /** A full action name, or the part before a dot, as the contract takes it. */
  action: string | null;
  outcome: AuditOutcome | null;
}

export async function listAuditEvents(
  client: ApiClient,
  orgId: string,
  filter: AuditFilter,
  cursor: string | null = null,
): Promise<ApiResult<Page<AuditEvent>>> {
  const query = {
    limit: AUDIT_PAGE,
    ...(filter.action ? { action: filter.action } : {}),
    ...(filter.outcome ? { outcome: filter.outcome } : {}),
    ...(cursor ? { cursor } : {}),
  };
  return page(
    await call(client, () =>
      client.GET("/api/v1/orgs/{org_id}/audit-events", {
        params: { path: { org_id: orgId }, query },
      }),
    ),
  );
}

/** One step of the chain check: from the oldest entry, or on from an entry already checked. */
export function verifyAuditEvents(
  client: ApiClient,
  orgId: string,
  after: { sequence: string; entry_hash: string } | null,
): Promise<ApiResult<AuditVerification>> {
  const query = after ? { after: after.sequence, after_hash: after.entry_hash } : {};
  return call(client, () =>
    client.GET("/api/v1/orgs/{org_id}/audit-events/verification", {
      params: { path: { org_id: orgId }, query },
    }),
  );
}
