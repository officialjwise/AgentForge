import type { NextConfig } from "next";

const isDev = process.env.NODE_ENV !== "production";

/**
 * Two build modes (prompts/03e-staff-administration-console.md, 11C section "boundaries"):
 *
 * - fixture-preview (AF_ADMIN_FIXTURE_PREVIEW=1): the isolated fixture preview. Every screen runs on
 *   typed synthetic fixtures, carries the "Isolated fixture preview" label, and offers a preview-only
 *   persona selector. Nothing in it is authorization.
 * - integrated (default): no fixture code at all. `@/preview/runtime` is aliased to a stub, so the
 *   synthetic dataset, the persona selector and the simulated decisions are not in the bundle
 *   (checked by e2e/integrated.spec.ts). Until 3C exists every route shows that staff sign-in is
 *   not available.
 *
 * The console is a staff surface on its own origin: never indexed, never framed, no connection to
 * any other origin. Scripts still allow 'unsafe-inline' for the Next.js bootstrap and the pre-paint
 * theme script; nonces arrive with the staff session work (3E-4, opus, after 3C).
 */
const fixturePreview = process.env.AF_ADMIN_FIXTURE_PREVIEW === "1";

const csp = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ""}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self'",
  `connect-src 'self'${isDev ? " ws: wss:" : ""}`,
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
  "manifest-src 'self'",
  "worker-src 'self' blob:",
].join("; ");

const securityHeaders = [
  { key: "Content-Security-Policy", value: csp },
  { key: "Referrer-Policy", value: "no-referrer" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
  { key: "Cross-Origin-Resource-Policy", value: "same-origin" },
  { key: "Cache-Control", value: "no-store" },
  {
    key: "Permissions-Policy",
    value: "camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()",
  },
  { key: "X-Robots-Tag", value: "noindex, nofollow, noarchive" },
];

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  distDir: process.env.AF_ADMIN_DIST_DIR ?? ".next",
  transpilePackages: ["@agentforge/ui"],
  env: {
    NEXT_PUBLIC_AF_ADMIN_MODE: fixturePreview ? "fixture-preview" : "integrated",
  },
  turbopack: fixturePreview
    ? undefined
    : { resolveAlias: { "@/preview/runtime": "./src/preview/disabled.ts" } },
  // Guidance for this app lives in apps/admin/CLAUDE.md; do not auto-generate AGENTS.md.
  agentRules: false,
  // The dev-only build indicator overlaps the sidebar footer; the console has its own environment band.
  devIndicators: false,
  experimental: { agentUpgrade: false },
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
};

export default nextConfig;
