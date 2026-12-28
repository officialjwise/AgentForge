/**
 * A refused or failed request, decided by `code` and `reason`, never by its text. An answer that is
 * not a problem document (the console's own server when the API is down, or a gateway) has an empty
 * `code`; nothing from such a body is kept.
 */
export interface Problem {
  /** 0 when no answer arrived at all. */
  status: number;
  code: string;
  reason?: string;
  retryable: boolean;
  /** For the person to quote; empty when there is none. */
  reference: string;
  /** Seconds the API asks to wait. */
  retryAfter?: number;
}

export const NO_ANSWER: Problem = { status: 0, code: "", retryable: true, reference: "" };

export function toProblem(body: unknown, response: Response): Problem {
  const b = (typeof body === "object" && body !== null ? body : {}) as Record<string, unknown>;
  const typed = typeof b.code === "string" && b.status === response.status;
  const reference =
    typed && typeof b.correlation_id === "string" && b.correlation_id !== ""
      ? b.correlation_id
      : (response.headers.get("X-Request-Id") ?? "");
  const wait = response.headers.get("Retry-After")?.trim() ?? "";
  return {
    status: response.status,
    code: typed ? (b.code as string) : "",
    ...(typed && typeof b.reason === "string" ? { reason: b.reason } : {}),
    retryable: typed ? b.retryable === true : response.status >= 500 || response.status === 429,
    reference,
    ...(/^[1-9]\d{0,5}$/.test(wait) ? { retryAfter: Number(wait) } : {}),
  };
}
