/**
 * Sign-in providers shown on the Sign in and Create account screens, as typed configuration: GitHub
 * and Google only (Daniel, 2026-12-21). None is configured for live authentication: every button
 * starts the preview's sample hand-off, which contacts no provider and collects nothing. In the
 * product the backend-for-frontend lists only the providers an organization has enabled (3B/11A),
 * and an unconfigured provider is never offered.
 *
 * Brand marks are the providers' own published files, served from public/brand/ (provenance and
 * usage notes: apps/web/docs/brand-assets.md):
 * - GitHub: the Invertocat from GitHub's logo pack (brand.github.com, GitHub_Logos.zip), white on
 *   dark surfaces and black on light ones.
 * - Google: the "G" from Google's sign-in assets (developers.google.com/identity/branding-guidelines,
 *   signin-assets.zip), cropped to the mark from the icon-only neutral button.
 */
export interface IdentityProviderDef {
  id: "github" | "google";
  label: string;
  /** Approved local brand asset for each theme. */
  mark: { dark: string; light: string };
  /** Whether a live provider is configured. Always false in the preview. */
  configured: false;
}

export const IDENTITY_PROVIDERS: readonly IdentityProviderDef[] = [
  { id: "github", label: "GitHub", mark: { dark: "/brand/github-invertocat-white.svg", light: "/brand/github-invertocat-black.svg" }, configured: false },
  { id: "google", label: "Google", mark: { dark: "/brand/google-g.svg", light: "/brand/google-g.svg" }, configured: false },
];
