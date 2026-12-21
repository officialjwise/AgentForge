import type { NextConfig } from "next";

const isDev = process.env.NODE_ENV !== "production";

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
  poweredByHeader: false,
  transpilePackages: ["@agentforge/ui"],
  // Guidance for this app lives in apps/web/CLAUDE.md; do not auto-generate AGENTS.md.
  agentRules: false,
  experimental: { agentUpgrade: false },
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
};

export default nextConfig;
