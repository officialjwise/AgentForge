import type { Administration } from "@agentforge/sdk-administration";
import { adminClient, send, type AdminClient, type Result } from "./client";

type Schemas = Administration.components["schemas"];
export type Approval = Schemas["Approval"];
export type ApprovalPage = Schemas["ApprovalPage"];
export type Verdict = Approval["can"][number];

/** What the API offers: what the person may decide, what they asked for, and all they may see. */
export const APPROVAL_VIEWS = ["to_decide", "mine", "all"] as const;
export type ApprovalView = (typeof APPROVAL_VIEWS)[number];

/** An ID as the contract writes it. Anything else in an address names no request. */
export const APPROVAL_ID = /^apr_[0-7][0-9a-hjkmnp-tv-z]{25}$/;

export function listApprovals(
  view: ApprovalView,
  cursor?: string,
  client: AdminClient = adminClient(),
): Promise<Result<ApprovalPage>> {
  return send(() =>
    client.GET("/admin/v1/approvals", {
      params: { query: { view, limit: 25, ...(cursor ? { cursor } : {}) } },
    }),
  );
}

export function getApproval(
  id: string,
  client: AdminClient = adminClient(),
): Promise<Result<Approval>> {
  return send(() =>
    client.GET("/admin/v1/approvals/{approval_id}", { params: { path: { approval_id: id } } }),
  );
}

/**
 * Sends one decision once. The same decision sent again (after a new second factor, or when no
 * answer arrived) keeps its `key`, so the API counts it once.
 */
export function settleApproval(
  { id, verdict, text, key }: { id: string; verdict: Verdict; text: string; key: string },
  client: AdminClient = adminClient(),
): Promise<Result<Approval>> {
  const params = { path: { approval_id: id }, header: { "Idempotency-Key": key } };
  if (verdict === "reject")
    return send(() =>
      client.POST("/admin/v1/approvals/{approval_id}/reject", { params, body: { reason: text } }),
    );
  const body = text ? { comment: text } : {};
  return verdict === "approve"
    ? send(() => client.POST("/admin/v1/approvals/{approval_id}/approve", { params, body }))
    : send(() => client.POST("/admin/v1/approvals/{approval_id}/cancel", { params, body }));
}
