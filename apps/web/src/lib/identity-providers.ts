/**
 * The sign-in providers' names and marks, shared by the preview and the live app. Which of them a
 * screen offers is the server's answer (`GET /api/v1/auth/providers`, src/lib/auth-providers.ts),
 * never this list: an unconfigured provider is never shown.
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
export interface ProviderBrand {
  id: "github" | "google";
  label: string;
  /** The provider's own file for each theme, or null for a neutral placeholder. */
  mark: { dark: string; light: string } | null;
}

export const PROVIDER_BRANDS: readonly ProviderBrand[] = [
  {
    id: "github",
    label: "GitHub",
    mark: {
      dark: "/brand/github-invertocat-white.svg",
      light: "/brand/github-invertocat-black.svg",
    },
  },
  { id: "google", label: "Google", mark: null },
];
