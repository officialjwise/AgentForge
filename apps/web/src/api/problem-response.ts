import type { Problem } from "@/lib/problems";

/**
 * Turns a refused response into a `Problem`. The API answers with `application/problem+json`, but
 * not every refusal comes from the API: when it is down or slow, the web server answers 500 in plain
 * text (docs/api/customer-api.md, "the web server in between"), and a gateway may answer with HTML.
 * Such an answer gets an empty `code`, so `describeProblem` shows the usual error state with no
 * code; the reference is the response's `X-Request-Id` when there is one. Nothing from a body that
 * is not a problem document is shown or kept.
 */
export function toProblem(body: unknown, response: Response): Problem {
  const requestId = response.headers.get("X-Request-Id") ?? "";
  if (isProblemBody(body, response.status)) {
    return { ...body, correlation_id: body.correlation_id || requestId };
  }
  return {
    type: "about:blank",
    title: "",
    status: response.status,
    code: "",
    retryable: response.status >= 500 || response.status === 429,
    correlation_id: requestId,
  };
}

/** Seconds from a `Retry-After` header given in seconds; dates and junk are ignored. */
export function retryAfterSeconds(response: Response): number | undefined {
  const value = response.headers.get("Retry-After");
  if (value === null || !/^\d{1,6}$/.test(value.trim())) return undefined;
  const seconds = Number(value.trim());
  return seconds > 0 ? seconds : undefined;
}

function isProblemBody(body: unknown, status: number): body is Problem {
  if (typeof body !== "object" || body === null) return false;
  const p = body as Record<string, unknown>;
  return (
    typeof p.code === "string" &&
    p.code !== "" &&
    typeof p.status === "number" &&
    p.status === status &&
    typeof p.retryable === "boolean" &&
    typeof p.title === "string" &&
    typeof p.type === "string" &&
    (p.correlation_id === undefined || typeof p.correlation_id === "string") &&
    (p.reason === undefined || typeof p.reason === "string")
  );
}
