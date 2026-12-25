/**
 * The auth pages, refused as a return so sign-in can't loop. The `/auth` segment in any case, like
 * `apiReturn`'s rule for `/api`, and only that segment: `/authors` is an organization's address.
 */
const AUTH_PAGES = /^\/auth(\/|\?|$)/i;

/**
 * A dot segment as a browser reads one: `.` or `..`, where `%2e` counts as a dot (the URL
 * standard). A browser resolves them before it asks for the page, so `/x/../auth/sign-in` is the
 * sign-in page and would pass the auth check above.
 */
const DOT_SEGMENT = /^(?:\.|%2e){1,2}$/i;

/**
 * An encoded slash or backslash (`%2f`, `%5c`, any case), or a double slash. No workspace path needs
 * them, and a server or browser may read them as separators, so they are refused in the path.
 */
const ODD_SEPARATOR = /%2f|%5c|\/\//i;

/**
 * Whether the path, before any query, has a dot segment or an odd separator. The query keeps its
 * own encoding: a search for `a/b` is `?q=a%2Fb`.
 */
function oddPath(value: string): boolean {
  const [path = ""] = value.split("?", 1);
  return ODD_SEPARATOR.test(path) || path.split("/").some((segment) => DOT_SEGMENT.test(segment));
}

/**
 * Only same-site paths into the workspace are accepted as a return address after sign-in, so a
 * crafted link cannot send someone elsewhere (open redirect).
 */
export function safeReturn(value: string | null): string | null {
  if (!value) return null;
  if (!/^\/(?!\/)[A-Za-z0-9\-._~/?=&%]*$/.test(value)) return null;
  if (oddPath(value)) return null;
  if (AUTH_PAGES.test(value)) return null;
  return value;
}

/** Appends a validated return address to an auth path, so the destination survives every step. */
export function withReturn(path: string, ret: string | null): string {
  if (!ret) return path;
  return `${path}${path.includes("?") ? "&" : "?"}return=${encodeURIComponent(ret)}`;
}
