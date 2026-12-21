/**
 * Fixture preview controls (3D-1 and 3D-2 only). The role and the data state of a fixture screen come
 * from the URL (`?as=` and `?state=`), never from a cookie or a token, because no authentication
 * exists yet. They select between canned synthetic data sets. They are not a permission mechanism:
 * the real role comes from the server session once 3B exists (3D-4).
 */
export const FIXTURE_ROLES = ["owner", "admin", "member"] as const;
export type FixtureRole = (typeof FIXTURE_ROLES)[number];

export const FIXTURE_STATES = ["populated", "empty", "loading", "error"] as const;
export type FixtureState = (typeof FIXTURE_STATES)[number];

export interface PreviewParams {
  role: FixtureRole;
  state: FixtureState;
}

type RawParams = Record<string, string | string[] | undefined> | URLSearchParams;

function pick(raw: RawParams, key: string): string | undefined {
  if (raw instanceof URLSearchParams) return raw.get(key) ?? undefined;
  const value = raw[key];
  return Array.isArray(value) ? value[0] : value;
}

/** Reads the preview controls from page search params. Unknown values fall back to the defaults. */
export function readPreview(raw: RawParams): PreviewParams {
  const role = pick(raw, "as");
  const state = pick(raw, "state");
  return {
    role: (FIXTURE_ROLES as readonly string[]).includes(role ?? "") ? (role as FixtureRole) : "admin",
    state: (FIXTURE_STATES as readonly string[]).includes(state ?? "")
      ? (state as FixtureState)
      : "populated",
  };
}

/** Builds a link that keeps the current preview controls. Defaults are omitted to keep URLs short. */
export function withPreview(href: string, preview: PreviewParams): string {
  const [path = "", hash] = href.split("#");
  const query = new URLSearchParams();
  if (preview.role !== "admin") query.set("as", preview.role);
  if (preview.state !== "populated") query.set("state", preview.state);
  const qs = query.toString();
  return `${path}${qs ? `?${qs}` : ""}${hash ? `#${hash}` : ""}`;
}
