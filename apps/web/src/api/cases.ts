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

/* Changing a case ------------------------------------------------------------------------------- */

export type NewCase = components["schemas"]["CreateCase"];
export type CaseScopeChange = components["schemas"]["ChangeCaseScope"];
/** The roles people give each other. The fourth, a personal workspace owner's, nobody gives. */
export type GivenCaseRole = components["schemas"]["SetCaseMember"]["role"];

/**
 * Opens a case. Whoever opens it isn't in it by that: the answer's `permissions` say whether they
 * can read it. `key` is the `Idempotency-Key` of this one case.
 */
export function createCase(
  client: ApiClient,
  orgId: string,
  body: NewCase,
  key: string,
): Promise<ApiResult<Case>> {
  return call(client, () =>
    client.POST("/api/v1/orgs/{org_id}/cases", {
      params: { path: { org_id: orgId }, header: { "Idempotency-Key": key } },
      body,
    }),
  );
}

/** Closes a case. Its evidence can't be read until it is reopened, and open export requests lapse. */
export function closeCase(
  client: ApiClient,
  orgId: string,
  caseId: string,
  reason: string,
  key: string,
): Promise<ApiResult<Case>> {
  return call(client, () =>
    client.POST("/api/v1/orgs/{org_id}/cases/{case_id}/close", {
      params: { path: { org_id: orgId, case_id: caseId }, header: { "Idempotency-Key": key } },
      body: { reason },
    }),
  );
}

/**
 * Replaces what a case may look at, against the revision of the scope it was read at (`If-Match`);
 * a newer one answers 412. What `body` leaves out is no longer a limit, so it must carry them all.
 */
export function changeCaseScope(
  client: ApiClient,
  orgId: string,
  caseId: string,
  revision: number,
  body: CaseScopeChange,
): Promise<ApiResult<CaseScope>> {
  return call(client, () =>
    client.PUT("/api/v1/orgs/{org_id}/cases/{case_id}/scope", {
      params: {
        path: { org_id: orgId, case_id: caseId },
        header: { "If-Match": `"${revision}"` },
      },
      body,
    }),
  );
}

/** Adds somebody to a case, or changes their role. A PUT: sending it again changes nothing. */
export function setCaseMember(
  client: ApiClient,
  orgId: string,
  caseId: string,
  userId: string,
  role: GivenCaseRole,
): Promise<ApiResult<CaseMember>> {
  return call(client, () =>
    client.PUT("/api/v1/orgs/{org_id}/cases/{case_id}/members/{user_id}", {
      params: { path: { org_id: orgId, case_id: caseId, user_id: userId } },
      body: { role },
    }),
  );
}

export function removeCaseMember(
  client: ApiClient,
  orgId: string,
  caseId: string,
  userId: string,
): Promise<ApiResult<unknown>> {
  return call(client, () =>
    client.DELETE("/api/v1/orgs/{org_id}/cases/{case_id}/members/{user_id}", {
      params: { path: { org_id: orgId, case_id: caseId, user_id: userId } },
    }),
  );
}

/* Old cases ------------------------------------------------------------------------------------ */

/**
 * Cases that reach back into the time when the organization was somebody's personal workspace.
 * They are closed to everybody until that person, or an owner once that person is gone, asks for
 * one and a security administrator who neither asked nor would lead it approves.
 */
export type HistoricalCase = components["schemas"]["HistoricalCase"];
export type CaseHandover = components["schemas"]["CaseHandover"];

export async function listHistoricalCases(
  client: ApiClient,
  orgId: string,
  cursor: string | null = null,
): Promise<ApiResult<Page<HistoricalCase>>> {
  return page(
    await call(client, () =>
      client.GET("/api/v1/orgs/{org_id}/historical-cases", {
        params: {
          path: { org_id: orgId },
          query: { limit: CASE_PAGE, ...(cursor ? { cursor } : {}) },
        },
      }),
    ),
  );
}

/** Who asks for an old case: the person whose workspace it was, or an owner in their place. */
export type HandoverKind = "handover" | "recovery";

/**
 * Asks to open an old case for a named lead. It opens nothing by itself. Needs a recent second
 * factor; `key` is the `Idempotency-Key` of this one request.
 */
export function askForHandover(
  client: ApiClient,
  orgId: string,
  caseId: string,
  kind: HandoverKind,
  body: { lead_id: string; reason: string },
  key: string,
): Promise<ApiResult<CaseHandover>> {
  const params = {
    path: { org_id: orgId, case_id: caseId },
    header: { "Idempotency-Key": key },
  };
  return call(client, () =>
    kind === "handover"
      ? client.POST("/api/v1/orgs/{org_id}/historical-cases/{case_id}/handovers", { params, body })
      : client.POST("/api/v1/orgs/{org_id}/historical-cases/{case_id}/recovery", { params, body }),
  );
}

/** Approves a handover, or rejects it with a reason. Needs a recent second factor. */
export function decideHandover(
  client: ApiClient,
  orgId: string,
  caseId: string,
  handoverId: string,
  decision: { approve: true } | { approve: false; reason: string },
  key: string,
): Promise<ApiResult<CaseHandover>> {
  const params = {
    path: { org_id: orgId, case_id: caseId, handover_id: handoverId },
    header: { "Idempotency-Key": key },
  };
  return call(client, () =>
    decision.approve
      ? client.POST(
          "/api/v1/orgs/{org_id}/historical-cases/{case_id}/handovers/{handover_id}/approve",
          { params },
        )
      : client.POST(
          "/api/v1/orgs/{org_id}/historical-cases/{case_id}/handovers/{handover_id}/reject",
          { params, body: { reason: decision.reason } },
        ),
  );
}
