import type { ProviderDiscovery } from "@/lib/auth-providers";

/**
 * Sign-in providers shown on the Sign in and Create account screens, as typed configuration: GitHub
 * and Google only (Daniel, 2026-12-21). None is configured for live authentication: every button
 * starts the preview's sample hand-off, which contacts no provider and collects nothing. In the
 * product the backend-for-frontend lists only the providers an organization has enabled (3B/11A),
 * and an unconfigured provider is never offered.
 *
 * Marks (rules and links: apps/web/docs/brand-assets.md):
 * - GitHub: the Invertocat from GitHub's logo pack (brand.github.com, GitHub_Logos.zip), unmodified,
 *   white on dark surfaces and black on light ones. GitHub's logo rules allow a permitted logo to
 *   show an integration.
 * - Google: a neutral placeholder. Google's Sign in with Google guidelines allow the "G" only in a
 *   button drawn to their specification (colours, Google Sans, the unaltered G), never alone; these
 *   buttons use AgentForge's style, so the G is not shown. Before live use the button is checked
 *   again against Google's current guidelines (owner instruction of 2026-12-23).
 */
export interface IdentityProviderDef {
  id: "github" | "google";
  label: string;
  /** The provider's own file for each theme, or null for a neutral placeholder. */
  mark: { dark: string; light: string } | null;
  /** Whether a live provider is configured. Always false in the preview. */
  configured: false;
}

export const IDENTITY_PROVIDERS: readonly IdentityProviderDef[] = [
  {
    id: "github",
    label: "GitHub",
    mark: {
      dark: "/brand/github-invertocat-white.svg",
      light: "/brand/github-invertocat-black.svg",
    },
    configured: false,
  },
  {
    id: "google",
    label: "Google",
    mark: null,
    configured: false,
  },
];

/**
 * Sign-in method discovery in the preview, chosen with `?providers=` on /auth/sign-in and
 * /auth/sign-up. Synthetic answers in the shape the server will give (src/lib/auth-providers.ts);
 * the default offers every method, which is the approved screen. `closed` reports registration
 * closed (`self_registration: false`): sign-up offers no method and sign-in drops its link.
 */
export const PROVIDER_SCENARIOS = {
  all: {
    status: "ok",
    available: new Set(["github", "google", "password", "sso"]),
    selfRegistration: true,
  },
  email: { status: "ok", available: new Set(["password"]), selfRegistration: true },
  google: { status: "ok", available: new Set(["google", "password"]), selfRegistration: true },
  github: { status: "ok", available: new Set(["github", "password"]), selfRegistration: true },
  social: {
    status: "ok",
    available: new Set(["github", "google", "password"]),
    selfRegistration: true,
  },
  none: { status: "ok", available: new Set(), selfRegistration: true },
  closed: {
    status: "ok",
    available: new Set(["github", "google", "password"]),
    selfRegistration: false,
  },
  unavailable: { status: "unavailable" },
} as const satisfies Record<string, ProviderDiscovery>;
export type ProviderScenario = keyof typeof PROVIDER_SCENARIOS;

export function providerScenario(value: string | null): ProviderDiscovery {
  return value && Object.hasOwn(PROVIDER_SCENARIOS, value)
    ? PROVIDER_SCENARIOS[value as ProviderScenario]
    : PROVIDER_SCENARIOS.all;
}
