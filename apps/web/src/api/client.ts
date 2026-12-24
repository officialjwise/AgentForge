import { controlPlane } from "@agentforge/sdk-typescript";
import { getCsrfToken, setCsrfToken } from "./csrf";
import { retryAfterSeconds, toProblem } from "./problem-response";
import type { Problem } from "@/lib/problems";

/**
 * The browser's client for the control-plane API, through this app's same-origin `/api` proxy
 * (config/api-proxy.ts). Rules from docs/api/conventions.md and docs/api/customer-api.md:
 * - Every request that changes something carries the in-memory CSRF token as `X-CSRF-Token`.
 *   Reads carry none. The browser sends the cookie and `Origin` itself; this code never sets them.
 * - Nothing is cached (`cache: "no-store"`): what a person may see can change between requests.
 * - Sign-in is a page navigation (a link or `location.assign`), never a request from here.
 * - A refusal is a `Problem`, decided by `code` and `reason`; a plain-text 500 from the proxy
 *   becomes one with no code (problem-response.ts).
 */

export type ApiClient = ReturnType<typeof controlPlane>;
type Middleware = Parameters<ApiClient["use"]>[0];

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

export const csrfMiddleware: Middleware = {
  onRequest({ request }) {
    if (SAFE_METHODS.has(request.method.toUpperCase())) return undefined;
    const token = getCsrfToken();
    if (token !== null) request.headers.set("X-CSRF-Token", token);
    return request;
  },
};

export interface ApiClientOptions {
  /** The page's own origin. The proxy covers `/api` only, and the contract's paths start with it. */
  baseUrl: string;
  /** For tests; the browser's fetch otherwise. */
  fetch?: typeof globalThis.fetch;
}

export function createApiClient(options: ApiClientOptions): ApiClient {
  const client = controlPlane({
    baseUrl: options.baseUrl,
    cache: "no-store",
    credentials: "same-origin",
    redirect: "manual",
    ...(options.fetch ? { fetch: options.fetch } : {}),
  });
  client.use(csrfMiddleware);
  return client;
}

let browserClient: ApiClient | null = null;

/** The one client of this tab, for the page's own origin. Browser only. */
export function apiClient(): ApiClient {
  if (typeof window === "undefined") {
    throw new Error("apiClient() is for the browser; server code passes the visitor's cookie on.");
  }
  browserClient ??= createApiClient({ baseUrl: window.location.origin });
  return browserClient;
}

/** A new `Idempotency-Key` for one logical operation; reuse it when the same request is repeated. */
export function newIdempotencyKey(): string {
  return crypto.randomUUID();
}

export type ApiResult<T> =
  | { ok: true; data: T; response: Response }
  | { ok: false; problem: Problem; retryAfter?: number; response: Response | null };

interface RawResult<T> {
  data?: T;
  error?: unknown;
  response: Response;
}

/**
 * Runs one request and gives either the data or a `Problem`. On 403 `auth.csrf_invalid` it reads
 * the session again and repeats once, as the API asks; `send` builds the request each time, so a
 * repeat carries the new token and the same `Idempotency-Key` the caller chose. A network failure
 * (the proxy itself unreachable) becomes a problem with no code and no response.
 */
export async function call<T>(
  client: ApiClient,
  send: () => Promise<RawResult<T>>,
): Promise<ApiResult<T>> {
  let result = await attempt(send);
  if (!result.ok && result.problem.code === "auth.csrf_invalid") {
    const refreshed = await refreshCsrfToken(client);
    if (refreshed) result = await attempt(send);
  }
  return result;
}

async function attempt<T>(send: () => Promise<RawResult<T>>): Promise<ApiResult<T>> {
  let raw: RawResult<T>;
  try {
    raw = await send();
  } catch {
    return {
      ok: false,
      response: null,
      problem: {
        type: "about:blank",
        title: "",
        status: 0,
        code: "",
        retryable: true,
        correlation_id: "",
      },
    };
  }
  if (raw.response.ok) return { ok: true, data: raw.data as T, response: raw.response };
  return {
    ok: false,
    problem: toProblem(raw.error, raw.response),
    retryAfter: retryAfterSeconds(raw.response),
    response: raw.response,
  };
}

/** Reads the session and keeps its CSRF token in memory. False when nobody is signed in. */
export async function refreshCsrfToken(client: ApiClient): Promise<boolean> {
  try {
    const { data, response } = await client.GET("/api/v1/auth/session");
    if (!response.ok || !data) {
      setCsrfToken(null);
      return false;
    }
    setCsrfToken(data.csrf_token);
    // True only when a usable token is now held: an empty or missing one is not a token.
    return getCsrfToken() !== null;
  } catch {
    return false;
  }
}
