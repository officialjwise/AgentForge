import type { components } from "@agentforge/sdk-typescript";
import { page, type Page } from "./account";
import { call, newIdempotencyKey, type ApiClient, type ApiResult } from "./client";

/**
 * An organization's investigation cases (docs/api/customer-api.md, "Cases and evidence"): the case
 * records themselves, which the control plane keeps. What a person may do with a case comes from
 * the case's own `permissions`. Evidence, timelines and custody live in the evidence vault and are
 * not read here: every such request is an access of its own on record.
 */

export type CaseSummary = components["schemas"]["CaseSummary"];
export type Case = components["schemas"]["Case"];
export type CaseScope = components["schemas"]["CaseScope"];
export type CaseMember = components["schemas"]["CaseMember"];
export type CaseStatus = CaseSummary["status"];

/** How many cases one page of the list reads: the contract's default. */
export const CASE_PAGE = 25;

const CASE_ID = /^case_[0-7][0-9a-hjkmnp-tv-z]{25}$/;

/** Whether `id` could be a case's identifier: the contract's pattern. */
export function isCaseId(id: string): boolean {
  return CASE_ID.test(id);
}

/** The cases the person has a role in; a security administrator gets every case. */
export async function listCases(
  client: ApiClient,
  orgId: string,
  status: CaseStatus | null,
  cursor: string | null = null,
): Promise<ApiResult<Page<CaseSummary>>> {
  return page(
    await call(client, () =>
      client.GET("/api/v1/orgs/{org_id}/cases", {
        params: {
          path: { org_id: orgId },
          query: {
            limit: CASE_PAGE,
            ...(status ? { status } : {}),
            ...(cursor ? { cursor } : {}),
          },
        },
      }),
    ),
  );
}

/** One case with its scope. A case the person may not read answers like one that does not exist. */
export function getCase(
  client: ApiClient,
  orgId: string,
  caseId: string,
): Promise<ApiResult<Case>> {
  return call(client, () =>
    client.GET("/api/v1/orgs/{org_id}/cases/{case_id}", {
      params: { path: { org_id: orgId, case_id: caseId } },
    }),
  );
}

export async function listCaseMembers(
  client: ApiClient,
  orgId: string,
  caseId: string,
  cursor: string | null = null,
): Promise<ApiResult<Page<CaseMember>>> {
  return page(
    await call(client, () =>
      client.GET("/api/v1/orgs/{org_id}/cases/{case_id}/members", {
        params: {
          path: { org_id: orgId, case_id: caseId },
          query: { limit: 100, ...(cursor ? { cursor } : {}) },
        },
      }),
    ),
  );
}

/**
 * Reopens a closed case under the scope it had. Asks for a recent second factor, and the plan needs
 * room for the case. `key` is the `Idempotency-Key` of this one decision.
 */
export function reopenCase(
  client: ApiClient,
  orgId: string,
  caseId: string,
  reason: string,
  key: string = newIdempotencyKey(),
): Promise<ApiResult<Case>> {
  return call(client, () =>
    client.POST("/api/v1/orgs/{org_id}/cases/{case_id}/reopen", {
      params: {
        path: { org_id: orgId, case_id: caseId },
        header: { "Idempotency-Key": key },
      },
      body: { reason },
    }),
  );
}
