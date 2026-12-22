/**
 * The console's rule for sending one administrative mutation (3E-4 preparation; DEC-1D-161, recorded in coordination records not yet published).
 * Nothing calls this yet: no screen is connected to a server in 3E, and 3C owns the API contract
 * (docs/staff-action-inventory.md is the console's proposal). It is written and tested now so
 * the retry rule is settled before 3E-4:
 *
 * - one Idempotency-Key per user intent, made once and reused by every retry of that intent;
 * - on `401` with code `auth.step_up_required`, the console asks the staff session to step up
 *   (3B mechanism, 3C policy) and retries once with the same key and the same body;
 * - an expired session is not retried: the user signs in again and decides to act again;
 * - the console never decides an outcome itself: every result comes from the server.
 */

export interface Problem {
  code: string;
  status: number;
  detail?: string;
  /** For auth.step_up_required: what the re-authentication must satisfy (RFC 9470). */
  acr_values?: string;
  max_age?: number;
}

export type MutationResult<T> =
  | { ok: true; status: number; body: T; idempotencyKey: string }
  | { ok: false; problem: Problem; idempotencyKey: string };

export interface MutationDeps {
  /** Sends the request; resolves with the status and the parsed JSON body. */
  send: (request: {
    method: "POST";
    path: string;
    headers: Record<string, string>;
    body: string;
  }) => Promise<{ status: number; json: unknown }>;
  /** Re-authenticates through the staff session; resolves false if the user did not complete it. */
  stepUp: (challenge: { acr_values?: string; max_age?: number }) => Promise<boolean>;
  /** A fresh, unpredictable key. */
  newKey?: () => string;
}

function isProblem(v: unknown): v is Problem {
  return typeof v === "object" && v !== null && typeof (v as Problem).code === "string";
}

/** Sends one intent. Call it once per user action, never in a loop. */
export async function sendMutation<T>(
  deps: MutationDeps,
  path: string,
  payload: unknown,
): Promise<MutationResult<T>> {
  const idempotencyKey = (deps.newKey ?? (() => crypto.randomUUID()))();
  // The body is serialized once, so a retry is byte-for-byte the same request.
  const body = JSON.stringify(payload);
  const attempt = () =>
    deps.send({
      method: "POST",
      path,
      headers: { "content-type": "application/json", "idempotency-key": idempotencyKey },
      body,
    });

  let response = await attempt();
  const first = response.json;
  if (response.status === 401 && isProblem(first) && first.code === "auth.step_up_required") {
    const stepped = await deps.stepUp({ acr_values: first.acr_values, max_age: first.max_age });
    if (!stepped) return { ok: false, problem: { ...first, status: 401 }, idempotencyKey };
    response = await attempt();
  }
  if (response.status >= 200 && response.status < 300) {
    return { ok: true, status: response.status, body: response.json as T, idempotencyKey };
  }
  const problem = isProblem(response.json)
    ? { ...response.json, status: response.status }
    : { code: "unexpected_response", status: response.status };
  return { ok: false, problem, idempotencyKey };
}
