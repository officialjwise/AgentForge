import type { ProviderDiscovery } from "@/lib/auth-providers";
import { PROVIDER_BRANDS, type ProviderBrand } from "@/lib/identity-providers";

/**
 * Sign-in providers shown on the preview's Sign in and Create account screens: GitHub and Google only
 * (Daniel, 2026-12-21), with the names and marks of src/lib/identity-providers.ts. None is
 * configured for live authentication: every button starts the preview's sample hand-off, which
 * contacts no provider and collects nothing.
 */
export interface IdentityProviderDef extends ProviderBrand {
  /** Whether a live provider is configured. Always false in the preview. */
  configured: false;
}

export const IDENTITY_PROVIDERS: readonly IdentityProviderDef[] = PROVIDER_BRANDS.map((p) => ({
  ...p,
  configured: false as const,
}));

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
