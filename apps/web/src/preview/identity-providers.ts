/**
 * Sign-in providers shown on the Sign in and Create account screens, as typed configuration. None is
 * configured for live authentication: every button starts the preview's sample hand-off, which
 * collects nothing. In the product the backend-for-frontend lists only the providers an
 * organization has enabled (3B/11A), and an unconfigured provider is never offered.
 *
 * Brand marks: the repository holds no approved GitHub, Google, Microsoft or Apple logo asset, so
 * `mark` is null and the buttons show text only. A generic glyph is never substituted for a brand.
 * When an approved asset is added under public/brand/, set `mark` to its path.
 */
export interface IdentityProviderDef {
  id: "github" | "google" | "microsoft" | "apple";
  label: string;
  /** Shown first and larger. */
  prominent: boolean;
  /** Path of an approved local brand asset, or null while none is approved. */
  mark: string | null;
  /** Whether a live provider is configured. Always false in the preview. */
  configured: false;
}

export const IDENTITY_PROVIDERS: readonly IdentityProviderDef[] = [
  { id: "github", label: "GitHub", prominent: true, mark: null, configured: false },
  { id: "google", label: "Google", prominent: true, mark: null, configured: false },
  { id: "microsoft", label: "Microsoft", prominent: false, mark: null, configured: false },
  { id: "apple", label: "Apple", prominent: false, mark: null, configured: false },
];

export const MISSING_BRAND_ASSETS: readonly string[] = IDENTITY_PROVIDERS.filter((p) => p.mark === null).map((p) => `${p.label} mark`);
