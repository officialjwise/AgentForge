/**
 * The CSRF token of the current sign-in, kept in this tab's memory only (docs/api/conventions.md,
 * "CSRF"). It comes from `GET /api/v1/auth/session` and changes with every sign-in and second
 * factor, so it is never written to storage, a cookie, the URL or a log, and never cached across
 * sign-ins. A reload starts without one and reads the session again.
 */

let token: string | null = null;

export function getCsrfToken(): string | null {
  return token;
}

/** Called with the session's `csrf_token`; null clears it (signed out, or a token-only request). */
export function setCsrfToken(value: string | null): void {
  token = typeof value === "string" && value !== "" ? value : null;
}

export function clearCsrfToken(): void {
  token = null;
}
