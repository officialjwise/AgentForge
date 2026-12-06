import type { NextConfig } from "next";

const isDev = process.env.NODE_ENV !== "production";

/**
 * Indexing is OFF unless explicitly enabled AND an approved origin is configured. Phase 0A is a
 * private preview; the production origin is not yet approved, so search engines are told not to
 * index anything by default. This mirrors `site.indexable` in src/lib/site.ts; change both together.
 */
const indexable =
  process.env.NEXT_PUBLIC_SITE_INDEXABLE === "true" &&
  Boolean(process.env.NEXT_PUBLIC_SITE_URL?.trim());

/**
 * Content Security Policy for a static-first marketing site with no third-party resources.
 * Nonces would force dynamic rendering of every route, so scripts use 'self' plus
 * 'unsafe-inline' (required by Next.js inline bootstrap scripts without nonces). This is an
 * accepted risk recorded in docs/security/threat-model.md (AR-0A-01). connect-src 'self' blocks any
 * accidental call to an external origin. Revisit in Phase 14A (SRI or nonces).
 */
const csp = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ""}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self'",
  `connect-src 'self'${isDev ? " ws: wss:" : ""}`,
  "object-src 'none'",
  "base-uri 'self'",
  // The site has no forms (NFR-WEB-007). A future form needs a reviewed change here.
  "form-action 'none'",
  "frame-ancestors 'none'",
  "manifest-src 'self'",
  "worker-src 'self' blob:",
].join("; ");

const securityHeaders = [
  { key: "Content-Security-Policy", value: csp },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
  {
    key: "Permissions-Policy",
    value: "camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()",
  },
  ...(indexable ? [] : [{ key: "X-Robots-Tag", value: "noindex, nofollow" }]),
];

const nextConfig: NextConfig = {
  output: "standalone",
  reactStrictMode: true,
  poweredByHeader: false,
  transpilePackages: ["@agentforge/ui"],
  // Do not auto-generate AGENTS.md; the equivalent guidance lives in apps/website/CLAUDE.md.
  agentRules: false,
  experimental: { agentUpgrade: false },
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
};

export default nextConfig;
