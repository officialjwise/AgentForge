/**
 * Which sign-in methods the sign-in and sign-up screens offer, decided by the server (3B plan:
 * `GET /api/v1/auth/providers`, read by the backend-for-frontend; the exact shape comes with 3B's
 * OpenAPI). The browser never decides that a method works and never sees provider configuration:
 * the answer names methods and whether each is available, nothing else.
 *
 * - An unavailable method is not shown at all (never as a button that cannot work).
 * - Methods are independent: a missing Google or GitHub configuration removes only that button.
 * - If the answer cannot be read, no method is shown and the screen offers to try again; it does
 *   not guess.
 * - The same methods serve sign-in and sign-up; whether new accounts may be created is the
 *   separate `self_registration` flag (3B plan). Without an explicit `true`, sign-up is not offered.
 */
export const SOCIAL_METHODS = ["github", "google"] as const;
export type SocialMethod = (typeof SOCIAL_METHODS)[number];
/** `password`: e-mail and password, entered at AgentForge's identity provider, never in this app. */
export type SignInMethod = SocialMethod | "password" | "sso";
const ALL_METHODS: readonly SignInMethod[] = [...SOCIAL_METHODS, "password", "sso"];

export type ProviderDiscovery =
  | { status: "ok"; available: ReadonlySet<SignInMethod>; selfRegistration: boolean }
  | { status: "unavailable" };

export interface SignInOptions {
  /** Social buttons in the approved order: GitHub, then Google. */
  social: readonly SocialMethod[];
  password: boolean;
  sso: boolean;
  /** The divider goes between social buttons and the other methods, only when both are present. */
  divider: boolean;
  /** No method could be offered: discovery failed, the server reports none, or (sign-up only) registration is closed. */
  none: "discovery-unavailable" | "no-method" | "registration-closed" | null;
}

/**
 * Reads a discovery answer defensively. Expected (provisional) shape:
 * `{ "methods": [{ "id": "google", "available": true }, …], "self_registration": true }`. Unknown
 * method ids, duplicates, non-boolean flags and any other fields are ignored; a missing or
 * non-boolean `self_registration` means registration is closed; anything without a `methods` list
 * counts as "discovery unavailable".
 */
export function parseProviderDiscovery(body: unknown): ProviderDiscovery {
  if (!body || typeof body !== "object" || !Array.isArray((body as { methods?: unknown }).methods))
    return { status: "unavailable" };
  const available = new Set<SignInMethod>();
  const seen = new Set<string>();
  for (const m of (body as { methods: unknown[] }).methods) {
    if (!m || typeof m !== "object") continue;
    const { id, available: on } = m as { id?: unknown; available?: unknown };
    if (typeof id !== "string" || seen.has(id) || !(ALL_METHODS as readonly string[]).includes(id))
      continue;
    seen.add(id);
    if (on === true) available.add(id as SignInMethod);
  }
  const selfRegistration = (body as { self_registration?: unknown }).self_registration === true;
  return { status: "ok", available, selfRegistration };
}

export function signInOptions(discovery: ProviderDiscovery): SignInOptions {
  if (discovery.status === "unavailable")
    return {
      social: [],
      password: false,
      sso: false,
      divider: false,
      none: "discovery-unavailable",
    };
  const social = SOCIAL_METHODS.filter((m) => discovery.available.has(m));
  const password = discovery.available.has("password");
  const sso = discovery.available.has("sso");
  const any = social.length > 0 || password || sso;
  return {
    social,
    password,
    sso,
    divider: social.length > 0 && (password || sso),
    none: any ? null : "no-method",
  };
}

/** Sign-up offers the same methods as sign-in, and none when the server reports registration closed. */
export function signUpOptions(discovery: ProviderDiscovery): SignInOptions {
  if (discovery.status === "ok" && !discovery.selfRegistration)
    return { social: [], password: false, sso: false, divider: false, none: "registration-closed" };
  return signInOptions(discovery);
}

/** Whether sign-in links to sign-up. Kept when discovery failed: the sign-up page says so itself. */
export function offersSignUp(discovery: ProviderDiscovery): boolean {
  return discovery.status !== "ok" || discovery.selfRegistration;
}
