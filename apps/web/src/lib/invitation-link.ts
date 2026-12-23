/**
 * Invitation links carry their token in the URL fragment, `/auth/invitation#token=<token>` (3B plan,
 * 2026-12-22). A fragment is never sent to a server, so the token stays out of request lines, proxy
 * and server logs and Referer headers. The page reads it once, removes it from the visible URL at
 * once, keeps it in memory only and sends it in a request body (3D-4:
 * `POST /api/v1/invitations/lookup`, `/accept`, `/decline`). It is never written to localStorage,
 * sessionStorage, IndexedDB, a cookie, analytics or a log.
 *
 * The token format is not fixed by the contract yet: this accepts URL-safe characters only, with a
 * bounded length, and rejects anything else as "no token" (the screen then shows the generic
 * unusable-link state).
 */
export const INVITATION_FRAGMENT_KEY = "token";
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{8,512}$/;

/** The token in a location hash such as `#token=abc`, or null when absent or malformed. */
export function parseInvitationFragment(hash: string): string | null {
  if (!hash || hash.length > 1024) return null;
  const params = new URLSearchParams(hash.startsWith("#") ? hash.slice(1) : hash);
  const values = params.getAll(INVITATION_FRAGMENT_KEY);
  if (values.length !== 1) return null;
  const token = values[0]!;
  return TOKEN_PATTERN.test(token) ? token : null;
}

type LocationLike = Pick<Location, "hash" | "pathname" | "search">;
type HistoryLike = Pick<History, "replaceState" | "state">;

/**
 * Reads the token from the fragment and removes the whole fragment from the address bar and the
 * current history entry, whether or not the token was valid, without a navigation or a request.
 * Call once, on mount, in the browser.
 */
export function takeInvitationToken(location: LocationLike, history: HistoryLike): string | null {
  if (!location.hash) return null;
  const token = parseInvitationFragment(location.hash);
  history.replaceState(history.state, "", `${location.pathname}${location.search}`);
  return token;
}
