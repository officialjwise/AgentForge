import { parseProviderDiscovery, type ProviderDiscovery } from "@/lib/auth-providers";
import { safeReturn } from "@/lib/return-path";
import { call, type ApiClient, type ApiResult } from "./client";
import { clearCsrfToken, setCsrfToken } from "./csrf";
import type { AccountAction } from "@/lib/account-actions";
import type { components } from "@agentforge/sdk-typescript";

/**
 * Sign-in, session and sign-out against the customer API (docs/api/customer-api.md, "Signing in").
 * Signing in is always a page navigation to `/api/v1/auth/login`: a link, or `location.assign`,
 * never `fetch` and never a form, because the answer leads to the identity provider on another host
 * and the CSP's `form-action 'self'` stops a form that does that. Credentials are entered only at
 * the identity provider; this app never sees them.
 */

export type Session = components["schemas"]["Session"];

/**
 * This API's own paths, which the API refuses as a return address; refused here first. The API also
 * refuses the staff programs' addresses, which customer code never names (the separation check in
 * services/api-gateway/scripts), so a crafted link to one ends in the API's refusal instead.
 */
const API_PATHS = /^\/api(\/|\?|$)/i;
const MAX_RETURN = 1024;

/**
 * A return address the API accepts: a same-origin path into the workspace, 1 to 1024 characters,
 * never an API path and never an auth page. Anything else is dropped, so a crafted link cannot send
 * someone elsewhere after sign-in (open redirect).
 */
export function apiReturn(value: string | null): string | null {
  const ret = safeReturn(value);
  if (ret === null || ret.length > MAX_RETURN || API_PATHS.test(ret)) return null;
  return ret;
}

export interface SignInRequest {
  /** Where to come back to; dropped unless `apiReturn` accepts it. */
  returnTo?: string | null;
  provider?: "google" | "github";
  /** `create`: the registration; `login`: ask for the credentials again. */
  prompt?: "create" | "login";
  /** `mfa`: a second factor (step-up). */
  acr?: "mfa";
  /** A change made at the identity provider; it returns with `action` and `action_status`. */
  action?: AccountAction;
}

/** The address of the sign-in, for a link or `location.assign`. Relative: it stays on this origin. */
export function signInHref(request: SignInRequest = {}): string {
  const query = new URLSearchParams();
  const ret = apiReturn(request.returnTo ?? null);
  if (ret) query.set("return", ret);
  if (request.provider) query.set("provider", request.provider);
  if (request.prompt) query.set("prompt", request.prompt);
  if (request.acr) query.set("acr", request.acr);
  if (request.action) query.set("action", request.action);
  const qs = query.toString();
  return `/api/v1/auth/login${qs ? `?${qs}` : ""}`;
}

/** Which sign-in methods the server offers. Any failure means "unavailable", never a guess. */
export async function readSignInMethods(client: ApiClient): Promise<ProviderDiscovery> {
  const result = await call(client, () => client.GET("/api/v1/auth/providers"));
  return result.ok ? parseProviderDiscovery(result.data) : { status: "unavailable" };
}

/** Who is signed in. Keeps the CSRF token in memory, or clears it when nobody is. */
export async function readSession(client: ApiClient): Promise<ApiResult<Session>> {
  const result = await call(client, () => client.GET("/api/v1/auth/session"));
  setCsrfToken(result.ok ? result.data.csrf_token : null);
  return result;
}

export const SIGNED_OUT_PATH = "/auth/signed-out";

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/**
 * Where to go after the API has ended the session: the identity provider's sign-out address when
 * it gives one (it leads back to /auth/signed-out), otherwise /auth/signed-out directly. Only an
 * absolute https address without credentials is followed, or plain http to this machine (local
 * development, the same rule as the API origin in config/api-proxy.ts); anything else falls back to
 * the local page.
 */
export function afterSignOut(endSessionUrl: string | null | undefined): string {
  if (!endSessionUrl) return SIGNED_OUT_PATH;
  try {
    const url = new URL(endSessionUrl);
    const secure =
      url.protocol === "https:" || (url.protocol === "http:" && LOOPBACK_HOSTS.has(url.hostname));
    if (secure && !url.username && !url.password) return url.href;
  } catch {
    // Not an absolute address.
  }
  return SIGNED_OUT_PATH;
}

/**
 * Ends this sign-in (`POST /api/v1/sessions/current/revoke`, which needs no second factor) and says
 * where to go next. The CSRF token is dropped whatever the answer: a refusal still leaves the page
 * unable to change anything until the session is read again.
 */
export async function signOut(
  client: ApiClient,
): Promise<{ ok: true; next: string } | { ok: false; result: ApiResult<unknown> }> {
  const result = await call(client, () => client.POST("/api/v1/sessions/current/revoke"));
  clearCsrfToken();
  if (result.ok) return { ok: true, next: afterSignOut(result.data.end_session_url) };
  // Already signed out: the session is over either way.
  if (
    result.problem.code === "auth.unauthenticated" ||
    result.problem.code === "auth.session_revoked"
  )
    return { ok: true, next: SIGNED_OUT_PATH };
  return { ok: false, result };
}

/**
 * The words the API puts in `/auth/sign-in?error=` when a sign-in did not complete
 * (services/api-gateway identity `Failure`). Unknown words read as "failed".
 */
export const SIGN_IN_ERRORS = {
  cancelled: {
    title: "Sign-in was cancelled",
    message: "Nothing changed. Sign in again when you’re ready.",
  },
  expired: {
    title: "The sign-in took too long",
    message: "For your security it was stopped. Start again.",
  },
  unavailable: {
    title: "Sign-in isn’t available right now",
    message: "The sign-in service didn’t answer. Try again in a moment.",
  },
  account_disabled: {
    title: "This account is disabled",
    message: "It can’t sign in. Contact your administrator or AgentForge support.",
  },
  registration_closed: {
    title: "Registration isn’t open",
    message: "New accounts can’t be created right now. If you already have an account, sign in.",
  },
  failed: {
    title: "Sign-in didn’t complete",
    message: "Something went wrong on the way back from the sign-in page. Try again.",
  },
} as const;
export type SignInError = keyof typeof SIGN_IN_ERRORS;

export function signInError(value: string | null): SignInError | null {
  if (value === null || value === "") return null;
  return Object.hasOwn(SIGN_IN_ERRORS, value) ? (value as SignInError) : "failed";
}
