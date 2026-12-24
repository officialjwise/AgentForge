import type { NextConfig } from "next";
import { API_ORIGIN_VARIABLE, apiProxyRewrites, parseApiOrigin } from "./config/api-proxy";

const isDev = process.env.NODE_ENV !== "production";

/**
 * Full-workspace fixture preview (development only). Preview routes live in files named
 * `*.preview.tsx` and are compiled ONLY when this flag is on: `next dev`, or a build made with
 * AF_WEB_FIXTURE_PREVIEW=1 for the local e2e suite and gallery. Every other build, which is what an
 * integrated or production deployment uses, contains no preview route, no fixture module and no
 * preview control at all: the files are not part of the build, so no URL or `?as=` / `?state=`
 * parameter can reach them. The flag is inlined at build time; it cannot be switched on at runtime.
 */
const integrated = process.env.AF_WEB_INTEGRATED === "1";
if (process.env.AF_WEB_FIXTURE_PREVIEW === "1" && integrated) {
  throw new Error("AF_WEB_FIXTURE_PREVIEW and AF_WEB_INTEGRATED cannot both be set.");
}
// `dev:integrated` runs the development server as the live app (AF_WEB_INTEGRATED=1): no preview.
const fixturePreview = (isDev && !integrated) || process.env.AF_WEB_FIXTURE_PREVIEW === "1";
if (fixturePreview && !isDev && process.env.VERCEL) {
  throw new Error("The fixture preview cannot be built for a deployment (VERCEL is set).");
}

/**
 * The same-origin /api proxy to the control-plane API (config/api-proxy.ts). It exists only in a
 * build without the fixture preview and only when AF_WEB_API_ORIGIN names a valid origin; a preview
 * build ignores the variable, so the sample preview cannot reach a backend. An invalid value stops
 * the build. A production build fixes the target at build time.
 */
const apiOrigin = fixturePreview ? null : parseApiOrigin(process.env[API_ORIGIN_VARIABLE]);
// An integrated production build is the live app, whose pages call /api: without a target every
// call would end on Next.js's 404 page, so the build stops instead of guessing.
if (integrated && !isDev && apiOrigin === null) {
  throw new Error(`An integrated build needs ${API_ORIGIN_VARIABLE} (see apps/web/.env.example).`);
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
  // `*.preview.tsx` routes exist only with the preview, `*.live.tsx` routes only without it, so the
  // two never share a build.
  pageExtensions: fixturePreview ? ["preview.tsx", "tsx", "ts"] : ["live.tsx", "tsx", "ts"],
  env: { AF_WEB_FIXTURE_PREVIEW: fixturePreview ? "1" : "0" },
  // Bottom right, clear of the sidebar toggle and the account area (bottom left).
  devIndicators: { position: "bottom-right" },
  poweredByHeader: false,
  transpilePackages: ["@agentforge/ui", "@agentforge/sdk-typescript"],
  // Guidance for this app lives in apps/web/CLAUDE.md; do not auto-generate AGENTS.md.
  agentRules: false,
  experimental: { agentUpgrade: false },
  async rewrites() {
    return apiProxyRewrites(apiOrigin);
  },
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
