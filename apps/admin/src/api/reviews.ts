import type { Administration } from "@agentforge/sdk-administration";
import { adminClient, send, type AdminClient, type Result } from "./client";

type Schemas = Administration.components["schemas"];
export type Review = Schemas["Review"];
export type ReviewPage = Schemas["ReviewPage"];
export type ReviewResult = NonNullable<Review["result"]>;

/** What still waits for somebody, and what somebody has looked at. */
export const REVIEW_VIEWS = ["open", "completed"] as const;
export type ReviewView = (typeof REVIEW_VIEWS)[number];

export function listReviews(
  state: ReviewView,
  cursor?: string,
  client: AdminClient = adminClient(),
): Promise<Result<ReviewPage>> {
  return send(() =>
    client.GET("/admin/v1/reviews", {
      params: { query: { state, limit: 25, ...(cursor ? { cursor } : {}) } },
    }),
  );
}

/** Sends one review once. The same one sent again keeps its `key`, so the API counts it once. */
export function completeReview(
  { id, result, note, key }: { id: string; result: ReviewResult; note: string; key: string },
  client: AdminClient = adminClient(),
): Promise<Result<Review>> {
  return send(() =>
    client.POST("/admin/v1/reviews/{review_id}/complete", {
      params: { path: { review_id: id }, header: { "Idempotency-Key": key } },
      body: { result, note },
    }),
  );
}
