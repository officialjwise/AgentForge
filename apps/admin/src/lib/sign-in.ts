/** The API's failures of a sign-in, in the `error` parameter of /auth/sign-in. */
export const SIGN_IN_ERRORS = [
  "cancelled",
  "expired",
  "unavailable",
  "account_disabled",
  "failed",
] as const;
export type SignInError = (typeof SIGN_IN_ERRORS)[number];

/** An `error` value this console does not know is shown as a sign-in that failed. */
export function signInError(value: string | undefined): SignInError | null {
  if (!value) return null;
  return (SIGN_IN_ERRORS as readonly string[]).includes(value) ? (value as SignInError) : "failed";
}

/** Addresses that are no page to come back to: the sign-in pages and what the API refuses itself. */
const NO_RETURN = /^\/(\/|(auth|api|admin\/v1|support\/v1)(\/|$))/i;

/**
 * The page to come back to after signing in: a path on this console, or "/" for anything else. The
 * API checks the same value again; this keeps a wrong one out of the link in the first place.
 */
export function returnPath(value: string | undefined): string {
  if (!value?.startsWith("/")) return "/";
  // Resolved as a browser would, so "//host", "/\host" and encoded dots show what they lead to.
  const base = "http://console.invalid";
  let url: URL;
  try {
    url = new URL(value, base);
  } catch {
    return "/";
  }
  // "/a/..//host" resolves to the path "//host", which a browser would open as another host.
  if (url.origin !== base || NO_RETURN.test(url.pathname)) return "/";
  const path = `${url.pathname}${url.search}`;
  // The API refuses a longer address, and one with a backslash.
  return path.length > 1024 || path.includes("\\") ? "/" : path;
}

/** The address that starts a staff sign-in. Open it as a page, never with fetch. */
export function signInHref(returnTo: string | undefined): string {
  return `/admin/v1/auth/login?return=${encodeURIComponent(returnPath(returnTo))}`;
}
