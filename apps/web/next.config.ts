import type { NextConfig } from "next";

const isDev = process.env.NODE_ENV !== "production";

/**
 * Full-workspace fixture preview (development only). Preview routes live in files named
 * `*.preview.tsx` and are compiled ONLY when this flag is on: `next dev`, or a build made with
 * AF_WEB_FIXTURE_PREVIEW=1 for the local e2e suite and gallery. Every other build, which is what an
 * integrated or production deployment uses, contains no preview route, no fixture module and no
 * preview control at all: the files are not part of the build, so no URL or `?as=` / `?state=`
 * parameter can reach them. The flag is inlined at build time; it cannot be switched on at runtime.
 */
const fixturePreview = isDev || process.env.AF_WEB_FIXTURE_PREVIEW === "1";
if (fixturePreview && !isDev && (process.env.VERCEL || process.env.AF_WEB_INTEGRATED === "1")) {
  throw new Error(
    "The fixture preview cannot be built for a deployment (VERCEL or AF_WEB_INTEGRATED is set).",
  );
}

/**
 * The customer workspace is an authenticated product surface that is never indexed. Until the 3D-4
 * integration there is no backend: the CSP allows no connection beyond this origin, so any accidental
 * call to another host is blocked and the e2e suite fails on it. Scripts use 'self' plus
 * 'unsafe-inline' because Next.js inline bootstrap scripts and the pre-paint theme script need it
 * without per-request nonces; nonces arrive with the 3D-4 session work (CSP and session changes
 * are an `opus` `xhigh` escalation trigger in prompts/03d-customer-web-workspace.md).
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
  "form-action 'self'",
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
  { key: "Cache-Control", value: "no-store" },
  {
    key: "Permissions-Policy",
    value: "camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()",
  },
  { key: "X-Robots-Tag", value: "noindex, nofollow, noarchive" },
];

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // Separate output folders keep a test build from overwriting a running dev server's output.
  distDir: process.env.AF_WEB_DIST_DIR || ".next",
  // Each output folder has its own tsconfig, so one build never type-checks another's generated
  // route types (the dev server's include the preview routes; an integrated build has none).
  typescript: { tsconfigPath: process.env.AF_WEB_TSCONFIG || "tsconfig.json" },
  pageExtensions: fixturePreview ? ["preview.tsx", "tsx", "ts"] : ["tsx", "ts"],
  env: { AF_WEB_FIXTURE_PREVIEW: fixturePreview ? "1" : "0" },
  // Bottom right, clear of the sidebar toggle and the account area (bottom left).
  devIndicators: { position: "bottom-right" },
  poweredByHeader: false,
  transpilePackages: ["@agentforge/ui"],
  // Guidance for this app lives in apps/web/CLAUDE.md; do not auto-generate AGENTS.md.
  agentRules: false,
  experimental: { agentUpgrade: false },
  async headers() {
    return [
      { source: "/:path*", headers: securityHeaders },
      // Invitation pages send no Referer at all, so no part of an invitation URL can leave the page.
      { source: "/auth/invitation", headers: [{ key: "Referrer-Policy", value: "no-referrer" }] },
      {
        source: "/auth/invitation/:path*",
        headers: [{ key: "Referrer-Policy", value: "no-referrer" }],
      },
    ];
  },
};

export default nextConfig;
