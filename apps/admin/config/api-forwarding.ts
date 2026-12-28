/**
 * What the console's server passes on (docs/api/staff-console-integration.md, "The web server in
 * between"). The browser talks only to the console; its server forwards exactly one prefix,
 * `/admin/v1`, to the administration API. No address of the customer API is reachable through the
 * console, not even `/support/v1`.
 *
 * Browsers tidy a path before they send it, an attacker does not, so only plain segments are
 * forwarded (`SEGMENT`). The fixture preview forwards nothing, so sample data and a real API never
 * meet.
 *
 * The origin comes from a server-side variable that is read when the configuration loads. It is
 * never inlined into client code and has no NEXT_PUBLIC_ form. Only an origin is accepted: a scheme,
 * a host and an optional port. Anything else is refused rather than dropped, so a mistyped value
 * stops the build. Plain http is accepted only for a loopback host.
 */

export const API_ORIGIN_VARIABLE = "AF_ADMIN_API_ORIGIN";

/**
 * One path segment as the API uses it: letters, digits, `_`, `-` and `~`, with single dots between
 * them. No percent-encoding, backslash or `..`, so nothing is left for the API to decode or resolve
 * into an address outside the prefix.
 */
const SEGMENT = String.raw`[\w~-]+(?:\.[\w~-]+)*`;

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** Names the variable and the reason, never the value. */
export class ApiOriginError extends Error {
  constructor(reason: string) {
    super(`${API_ORIGIN_VARIABLE} is not a usable API origin: ${reason}.`);
    this.name = "ApiOriginError";
  }
}

/** The normalized origin, or null when the variable is unset or blank. */
export function parseApiOrigin(value: string | undefined): string | null {
  const raw = value?.trim() ?? "";
  if (raw === "") return null;

  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new ApiOriginError("it is not an absolute URL");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:")
    throw new ApiOriginError("only http and https are allowed");
  if (url.username !== "" || url.password !== "")
    throw new ApiOriginError("it must not contain user information");
  // `new URL` gives a bare origin the path "/", so any other path, query or fragment was typed.
  if (url.pathname !== "/" || /[?#]/.test(raw))
    throw new ApiOriginError("give only the origin, without a path, query or fragment");
  if (url.protocol === "http:" && !LOOPBACK_HOSTS.has(url.hostname))
    throw new ApiOriginError("plain http is allowed only for a loopback host");
  return url.origin;
}

export interface Rewrite {
  source: string;
  destination: string;
}

/**
 * The console's rewrites. `required` is true for a production build of the integrated console: its
 * pages call the API, so a missing origin stops the build instead of ending in 404 answers.
 */
export function apiRewrites(
  env: Record<string, string | undefined>,
  { required }: { required: boolean },
): Rewrite[] {
  const origin = parseApiOrigin(env[API_ORIGIN_VARIABLE]);
  if (origin === null) {
    if (required)
      throw new Error(
        `An integrated build needs ${API_ORIGIN_VARIABLE} (see apps/admin/.env.example).`,
      );
    return [];
  }
  return [{ source: `/admin/v1/:path(${SEGMENT})*`, destination: `${origin}/admin/v1/:path*` }];
}
