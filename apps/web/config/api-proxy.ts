/**
 * The same-origin `/api` proxy (Phase 3D-4). The browser talks only to this application; its server
 * passes requests under `/api` on to the control-plane API unchanged (docs/api/customer-api.md).
 * Browsers tidy a path before they send it, an attacker does not, so only plain segments are passed
 * on (`SEGMENT`); any other path is not found here.
 *
 * The API's origin comes from one server-side variable, AF_WEB_API_ORIGIN, read when the
 * configuration loads. It is never inlined into client code and has no NEXT_PUBLIC_ form. A preview
 * build ignores it and has no proxy at all, so the sample preview can never reach a backend.
 *
 * Only an origin is accepted: a scheme, a host and an optional port. A path, query, fragment or
 * user information is refused rather than dropped, so a mistyped value fails the build instead of
 * sending requests somewhere unexpected. Plain http is accepted only for a loopback host, which is
 * what local development uses; any other host needs https.
 */

export const API_ORIGIN_VARIABLE = "AF_WEB_API_ORIGIN";

/**
 * One path segment as the API uses it: letters, digits, `_`, `-` and `~`, with single dots between
 * them. No percent-encoding, backslash or `..`, so nothing is left for the API to decode or resolve
 * into an address outside the prefix.
 */
const SEGMENT = String.raw`[\w~-]+(?:\.[\w~-]+)*`;

/** The only prefix the proxy covers. Administration addresses never pass through this app. */
export const API_PROXY_SOURCE = `/api/:path(${SEGMENT})*`;

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

export class ApiOriginError extends Error {
  constructor(reason: string) {
    super(`${API_ORIGIN_VARIABLE} is not a usable API origin: ${reason}.`);
    this.name = "ApiOriginError";
  }
}

/**
 * Returns the normalized origin (`scheme://host[:port]`), or null when the variable is unset or
 * empty, which means "no proxy". Throws ApiOriginError for anything that is not a plain origin.
 */
export function parseApiOrigin(value: string | undefined): string | null {
  if (value === undefined) return null;
  const raw = value.trim();
  if (raw === "") return null;

  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new ApiOriginError("it is not an absolute URL");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new ApiOriginError("only http and https are allowed");
  }
  if (url.username !== "" || url.password !== "") {
    throw new ApiOriginError("it must not contain user information");
  }
  // `new URL` turns an empty path into "/", so a bare origin, with or without a trailing slash,
  // is the only form whose pathname is "/". Anything after the host is refused.
  if (url.pathname !== "/" || url.search !== "" || url.hash !== "" || /[?#]/.test(raw)) {
    throw new ApiOriginError("give only the origin, without a path, query or fragment");
  }
  if (url.protocol === "http:" && !LOOPBACK_HOSTS.has(url.hostname)) {
    throw new ApiOriginError("plain http is allowed only for localhost, 127.0.0.1 or [::1]");
  }
  return url.origin;
}

/** The rewrite for a validated origin: `/api/…` here to `/api/…` on the API, nothing else. */
export function apiProxyRewrites(origin: string | null): { source: string; destination: string }[] {
  if (origin === null) return [];
  return [{ source: API_PROXY_SOURCE, destination: `${origin}/api/:path*` }];
}
