import type { NextConfig } from "next";
import { PHASE_PRODUCTION_BUILD } from "next/constants";
import { apiRewrites } from "./config/api-forwarding";

/**
 * Two build modes (the Phase 3E prompt, recorded in coordination records not yet published, 11C section "boundaries"):
 *
 * - fixture-preview (AF_ADMIN_FIXTURE_PREVIEW=1): the isolated fixture preview. Every screen runs on
 *   typed synthetic fixtures, carries the "Isolated fixture preview" label, and offers a preview-only
 *   persona selector. Nothing in it is authorization.
 * - integrated (default): no fixture code at all. `@/preview/runtime` and `@/screens` are aliased
 *   to stubs, so the synthetic dataset, the persona selector, the simulated decisions and every
 *   screen are not in the bundle (checked by e2e/integrated.spec.ts and scripts/scan-bundles.mjs).
 *   Staff sign in through the administration API, which the console's server forwards to
 *   (config/api-forwarding.ts). Pages whose data is not connected yet say so.
 *
 * The console is a staff surface on its own origin: never indexed, never framed, and the browser
 * connects to no other origin. The Content-Security-Policy is not set here: `src/proxy.ts` sends it per request
 * with a fresh script nonce (DEC-1D-161, recorded in coordination records not yet published, `src/lib/csp.ts`). The headers below apply to every path.
 */
const fixturePreview = process.env.AF_ADMIN_FIXTURE_PREVIEW === "1";

const securityHeaders = [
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

const nextConfig = (phase: string): NextConfig => ({
  reactStrictMode: true,
  poweredByHeader: false,
  // No source map is sent to browsers (the default, made explicit); e2e/integrated.spec.ts checks that
  // none is in the client output and that the server's own maps are never served.
  productionBrowserSourceMaps: false,
  distDir: process.env.AF_ADMIN_DIST_DIR ?? ".next",
  transpilePackages: ["@agentforge/ui", "@agentforge/sdk-administration"],
  env: {
    NEXT_PUBLIC_AF_ADMIN_MODE: fixturePreview ? "fixture-preview" : "integrated",
  },
  turbopack: fixturePreview
    ? undefined
    : {
        resolveAlias: {
          "@/preview/runtime": "./src/preview/disabled.ts",
          "@/screens": "./src/screens-disabled.ts",
        },
      },
  // Guidance for this app lives in apps/admin/CLAUDE.md; do not auto-generate AGENTS.md.
  agentRules: false,
  // The dev-only build indicator overlaps the sidebar footer; the console has its own environment band.
  devIndicators: false,
  experimental: { agentUpgrade: false },
  // The fixture preview forwards nothing, whatever the environment says. `next build` fixes the
  // origin, so only the build insists on it. `next typegen` loads this file as a build too: the
  // `typecheck` script gives it an origin of its own.
  async rewrites() {
    if (fixturePreview) return [];
    return apiRewrites(process.env, { required: phase === PHASE_PRODUCTION_BUILD });
  },
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
});

export default nextConfig;
