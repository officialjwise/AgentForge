/**
 * Only same-site paths into the workspace are accepted as a return address after sign-in, so a
 * crafted link cannot send someone elsewhere (open redirect).
 */
export function safeReturn(value: string | null): string | null {
  if (!value) return null;
  if (!/^\/(?!\/)[A-Za-z0-9\-._~/?=&%]*$/.test(value)) return null;
  if (value.startsWith("/auth")) return null;
  return value;
}

/** Appends a validated return address to an auth path, so the destination survives every step. */
export function withReturn(path: string, ret: string | null): string {
  if (!ret) return path;
  return `${path}${path.includes("?") ? "&" : "?"}return=${encodeURIComponent(ret)}`;
}
