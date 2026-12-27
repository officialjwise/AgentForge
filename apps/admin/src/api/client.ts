import { administration } from "@agentforge/sdk-administration";
import { NO_ANSWER, toProblem, type Problem } from "./problem";

/**
 * The browser's client for the administration API, through the console's own origin
 * (config/api-forwarding.ts). Rules from docs/api/staff-console-integration.md:
 * - the browser sends the session cookie itself; this code never reads or sets it;
 * - every request that changes something carries `X-CSRF-Token`. The token comes with the session,
 *   changes with every sign-in and is kept in this tab's memory only, never in storage or a URL;
 * - nothing is cached;
 * - signing in is a page navigation, never a request from here.
 */
export type AdminClient = ReturnType<typeof administration>;

let csrfToken: string | null = null;

export function setCsrfToken(value: string | null): void {
  csrfToken = value || null;
}

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

export function createAdminClient(options: {
  baseUrl: string;
  /** For tests; the browser's fetch otherwise. */
  fetch?: typeof globalThis.fetch;
}): AdminClient {
  const client = administration({
    ...options,
    cache: "no-store",
    credentials: "same-origin",
    redirect: "manual",
  });
  client.use({
    onRequest({ request }) {
      if (!SAFE_METHODS.has(request.method.toUpperCase()) && csrfToken !== null)
        request.headers.set("X-CSRF-Token", csrfToken);
      return request;
    },
  });
  return client;
}

let browserClient: AdminClient | null = null;

/** The one client of this tab. Browser only. */
export function adminClient(): AdminClient {
  browserClient ??= createAdminClient({ baseUrl: window.location.origin });
  return browserClient;
}

export type Result<T> = { ok: true; data: T } | { ok: false; problem: Problem };

interface Answer<T> {
  data?: T;
  error?: unknown;
  response: Response;
}

/** Runs one request once and gives its data or a `Problem`. It never repeats anything. */
export async function send<T>(request: () => Promise<Answer<T>>): Promise<Result<T>> {
  let answer: Answer<T>;
  try {
    answer = await request();
  } catch {
    return { ok: false, problem: NO_ANSWER };
  }
  const { data, error, response } = answer;
  // A success without a body the contract promises is not a success the console can use.
  if (response.ok && data !== undefined) return { ok: true, data };
  return { ok: false, problem: toProblem(error, response) };
}
