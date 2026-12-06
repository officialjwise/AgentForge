# ADR-0004: Public website stack

| Field | Value |
|---|---|
| Status | Accepted |
| Date | 2026-12-06 |
| Deciders | Daniel Amoako Kodua (product owner, J-Wise Tech Solutions); recorded by the Claude Code Phase 0A session |
| Approval basis | Stack direction approved by the owner in [`CLAUDE.md`](../../CLAUDE.md) Revision 2.0: section 1 Phase 0A brief ("Implementation": Next.js App Router, TypeScript strict mode, React, Tailwind CSS, pnpm with lockfile, Playwright checks) and section 4 UI row. The exact versions below were selected by the Phase 0A session under the section 4 version policy and are reviewed at the Phase 0A owner design review. |
| Related | [ADR-0002](ADR-0002-website-first-sequencing.md); [ADR-0003](ADR-0003-monorepo-and-package-management.md); [ADR-0005](ADR-0005-shared-design-tokens.md); [ADR-0012](ADR-0012-public-documentation-boundary.md); [site map](../commerce/site-map.md); [threat model section 9](../security/threat-model.md#9-phase-0a-public-website); [`apps/website/README.md`](../../apps/website/README.md); [`apps/website/CLAUDE.md`](../../apps/website/CLAUDE.md); [SRS-AF-001](../srs/SRS-AF-001.md) FR-WEB-*, NFR-WEB-* |

## Context

Phase 0A builds the public commercial website first ([ADR-0002](ADR-0002-website-first-sequencing.md)). The site must be responsive, accessible (target WCAG 2.2 AA), search-indexable when approved, fast on modest hardware, and honest: no fake downloads, forms, accounts, checkout, status data or claims. It must make no third-party requests and collect no personal data. It has no backend, database, authentication or model API in 0A. In Phase 14A the same site is integrated with real identity, plan catalog, downloads, docs, status and support. Later apps (Forge Web `apps/web`, the customer portal and the docs site) are also planned on Next.js and TypeScript, and should share design tokens without coupling to the marketing site.

## Decision

### 1. Framework and versions

Versions read from [`apps/website/package.json`](../../apps/website/package.json) and confirmed in [`pnpm-lock.yaml`](../../pnpm-lock.yaml) on 2026-12-06. Every specifier is exact.

| Concern | Package | Version |
|---|---|---|
| Framework (App Router) | `next` | 16.5.0 |
| UI library | `react`, `react-dom` | 19.3.1 |
| Language | `typescript` | 6.0.3 |
| Styling | `tailwindcss`, `@tailwindcss/postcss` | 4.3.5 |
| CSS pipeline | `postcss` | 8.5.34 |
| Fonts (self-hosted, SIL OFL 1.1) | `@fontsource-variable/inter`, `@fontsource-variable/jetbrains-mono` | 5.3.1 |
| Icons (ISC) | `lucide-react` | 1.88.0 |
| Design tokens | `@agentforge/ui` | `workspace:*` ([ADR-0005](ADR-0005-shared-design-tokens.md)) |
| Lint | `eslint` (flat config), `eslint-config-next` | 10.16.0, 16.5.0 (lockfile resolves `typescript-eslint` 8.74.0) |
| Unit and component tests | `vitest`, `@vitejs/plugin-react`, `jsdom`, `@testing-library/react` | 5.1.2, 6.3.1 (lockfile resolves `vite` 8.4.1), 31.0.1, 16.3.3 |
| Browser tests | `@playwright/test` | 1.63.0 (lockfile resolves `playwright` and `playwright-core` 1.63.0) |
| Accessibility scans | `@axe-core/playwright` | 4.14.1 (lockfile resolves `axe-core` 4.14.1) |
| Type definitions | `@types/node`, `@types/react`, `@types/react-dom` | 22.20.7, 19.3.3, 19.3.0 |

TypeScript runs in strict mode with `noUncheckedIndexedAccess`, `noImplicitOverride` and `noFallthroughCasesInSwitch` ([`tsconfig.json`](../../apps/website/tsconfig.json)). `pnpm typecheck` runs `next typegen` then `tsc --noEmit`. The ESLint flat config ([`eslint.config.mjs`](../../apps/website/eslint.config.mjs)) extends `eslint-config-next/core-web-vitals` and `eslint-config-next/typescript` and raises `jsx-a11y` rules, `@typescript-eslint/no-explicit-any` and `no-console` to errors. Next.js telemetry is disabled in every script (`NEXT_TELEMETRY_DISABLED=1`).

### 2. Static-first rendering

- Every route is prerendered at build time. The three dynamic segments (`/docs/[slug]`, `/blog/[slug]`, `/legal/[slug]`) export `generateStaticParams` from the typed slug lists in `src/content/routes.ts` and set `dynamicParams = false`, so an unknown slug is a 404, not a runtime render. `sitemap.ts` and `robots.ts` set `dynamic = "force-static"`.
- The production build is served by the Next.js server (`next start`), which applies the security headers below. No static export (`output: "export"`) is configured. If a future host serves exported files, it must reproduce the header set (threat model section 9.3).
- Client components are used only for real interaction: theme toggle, header and mobile menu, motion toggle, docs search and sidebar, download platform selector, the interaction layer, the error boundary and the labeled demos. Everything else is a server component with no client JavaScript of its own.
- Content (routes, plans, platforms, docs, blog, changelog, legal drafts) lives in typed modules under `apps/website/src/content/`. Every capability carries an availability of `planned`, `in-development` or `available` (`src/content/types.ts`); nothing is `available` until verified and approved.

### 3. No third-party requests

- Fonts are loaded with `next/font/local` from the pinned `@fontsource-variable` files; icons are bundled from `lucide-react`. No CDN, remote font, analytics, tag manager, embed, social widget or error-reporting service.
- The site sets no cookies and has no analytics. Analytics, if ever wanted, are an owner decision for Phase 14A and must be privacy-conscious and consent-based (FR-WEB-030).
- The Playwright suite records every request while visiting the routes and fails if any leaves the site's own origin (`e2e/helpers.ts`, `e2e/navigation.spec.ts`).

### 4. Security headers

Set for every path in [`apps/website/next.config.ts`](../../apps/website/next.config.ts):

| Header | Value |
|---|---|
| `Content-Security-Policy` | `default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'; manifest-src 'self'; worker-src 'self' blob:` |
| `Referrer-Policy` | `strict-origin-when-cross-origin` |
| `X-Content-Type-Options` | `nosniff` |
| `X-Frame-Options` | `DENY` |
| `Cross-Origin-Opener-Policy` | `same-origin` |
| `Permissions-Policy` | `camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()` |
| `X-Robots-Tag` | `noindex, nofollow` unless `NEXT_PUBLIC_SITE_INDEXABLE` is `true` |

The development server (`NODE_ENV` other than `production`) additionally allows `'unsafe-eval'` in `script-src` and `ws: wss:` in `connect-src` for hot reload. The production policy above has neither. `'unsafe-inline'` in `script-src` is used because Next.js emits inline bootstrap scripts and nonces would force dynamic rendering of every route; the config comment defers stricter options (hashes or nonces) to Phase 14A. `poweredByHeader` is off. HSTS is not set because nothing is served over HTTPS in an approved deployment yet.

### 5. Indexing and canonical URLs

- Private preview is the default. Without `NEXT_PUBLIC_SITE_INDEXABLE=true`, every response carries `X-Robots-Tag: noindex, nofollow`, every page has a `noindex, nofollow` robots meta tag, and `robots.txt` disallows all crawling.
- `robots.txt` allows crawling only when **both** `NEXT_PUBLIC_SITE_INDEXABLE=true` and an owner-approved `NEXT_PUBLIC_SITE_URL` are set (`src/app/robots.ts`); it then still disallows `/brand` and points to the sitemap. The response header and the robots meta tag key off `NEXT_PUBLIC_SITE_INDEXABLE` alone.
- Canonical links are emitted only when `NEXT_PUBLIC_SITE_URL` is set (`src/lib/site.ts`, `src/lib/metadata.ts`). Without it, metadata URLs resolve against the local preview origin `http://localhost:3000`, and no production domain appears anywhere in the code (FR-WEB-027). The production origin is **Open: owner decision** (OD-03).
- `/brand` is always `noindex` and excluded from `sitemap.xml`. The sitemap is generated from the route registry ([site map](../commerce/site-map.md)).

### 6. No data collection

There are no forms that submit data, no inputs for email, phone or password, no route handlers that accept POST, no newsletter, no checkout and no support submission (FR-WEB-012, FR-WEB-013). Sign in, early access, contact and support pages explain that the destination does not exist yet ([customer journey](../commerce/customer-journey.md)).

### 7. Separation from Forge Web and product APIs

- `apps/website` is the public marketing site. It is not Forge Web (`apps/web`, Phase 11A), the authenticated engineering workspace, and it is not the customer portal (`apps/customer-portal`, Phase 14C) or the docs site (`apps/docs-site`, Phase 14B).
- It imports nothing from `apps/web` or `services/*`, contains no API client or credentials, and never reads private `docs/` content ([ADR-0012](ADR-0012-public-documentation-boundary.md)).
- Shared visual values come only from `@agentforge/ui` tokens ([ADR-0005](ADR-0005-shared-design-tokens.md)). Demo fixtures under `src/components/demos/` and `src/content/` are not product API contracts.

### 8. Verification

| Check | Command | Configuration |
|---|---|---|
| Lint | `pnpm --filter @agentforge/website lint` | `eslint.config.mjs` |
| Types | `pnpm --filter @agentforge/website typecheck` | `tsconfig.json` |
| Unit and component tests | `pnpm --filter @agentforge/website test` | `vitest.config.ts` (jsdom, `tests/unit/**`) |
| Build | `pnpm build` | `next.config.ts` |
| Navigation, interaction, accessibility | `pnpm --filter @agentforge/website exec playwright test --project=desktop --project=mobile` | `playwright.config.ts`: desktop 1440 x 900, mobile 390 x 844, reduced motion, against `next start` on port 3100 |
| Screenshots | `pnpm --filter @agentforge/website screenshots` | `screenshots` project |

The axe scan uses the tags `wcag2a`, `wcag2aa`, `wcag21a`, `wcag21aa` and `wcag22aa` (`e2e/accessibility.spec.ts`). CI runs the same steps in [`.github/workflows/ci.yml`](../../.github/workflows/ci.yml). Actual results are recorded in [`docs/evidence/phase-0a/README.md`](../evidence/phase-0a/README.md), not in this ADR.

## Alternatives considered

| Alternative | Strengths | Why not chosen |
|---|---|---|
| Astro (static output with interactive islands) | Ships less JavaScript by default; very good fit for content sites; can host React islands | The approved direction names Next.js for the website, customer portal, docs site and Forge Web. One framework across those apps shares knowledge, tooling, tokens and the Phase 14A identity and download integration. The cost is a larger client runtime than an islands approach, kept in check by the [performance budget](../design/performance-budget.md). |
| Plain static HTML and CSS | Smallest attack surface and dependency tree; trivial hosting; strict CSP without inline scripts | No typed content model or component reuse across 35 registered routes; interactive demos, docs search and theme handling would be hand-written; Phase 14A integration (sign-in redirects, release metadata, plan catalog) would need a second stack. |
| Remix (now React Router framework mode) | Strong data loading and form handling for server-rendered apps; can prerender | The site is static-first with no forms in 0A; the approved direction is Next.js; mixing frameworks across the planned apps would split conventions without a clear benefit. |
| Next.js Pages Router | Mature and familiar | The App Router is the approved direction, supports server components by default and keeps client JavaScript limited to interactive parts. |

## Consequences

### Positive

- One framework and toolchain family for the website now and the web apps later.
- Static prerendering, self-hosted assets and no third-party requests keep the site fast, private and simple to host.
- Honest-by-construction content: availability labels and the absence of forms are enforced by types and tests.

### Negative and risks

- `'unsafe-inline'` in `script-src` weakens the CSP. The risk is low while the site renders no user-supplied content. NFR-WEB-007 requires this exception to be recorded as an accepted risk in the threat model; section 9.3 currently describes it conditionally. See follow-ups.
- NFR-WEB-007 in [SRS-AF-001](../srs/SRS-AF-001.md) specifies `form-action 'none'`; the configuration uses `form-action 'self'`. The site has no forms, so the practical effect is nil, but the two must be aligned.
- The security headers depend on the Next.js server; a static host would need its own header configuration.
- Major framework versions move quickly (Next.js 16, React 19, TypeScript 6, ESLint 10, Vitest 5). Version upgrades need care, and `apps/website/CLAUDE.md` points sessions to the documentation shipped with the installed Next.js version instead of memory.

## Follow-ups

- Phase 0A: record the `'unsafe-inline'` exception as an accepted risk in threat model section 9.3, and align `form-action` between NFR-WEB-007 and `next.config.ts` (owner or reviewer chooses which changes).
- Phase 11A: Forge Web reuses the Next.js major version pinned here unless an ADR justifies a difference ([prompt 11a](../../prompts/11a-design-system-forge-web.md)).
- Phase 14A: evaluate hashes or nonces for inline scripts, add HSTS for the approved HTTPS deployment, connect real destinations ([prompt 14a](../../prompts/14a-public-website-design.md)).

## Owner decisions pending

- Production origin and the date indexing may be enabled (OD-03).
- Final brand and copy (OD-02).
- Hosting target for the public site (no deployment is authorized in Phase 0A).
- Whether any analytics are ever used (default: none).

## References

- [`CLAUDE.md`](../../CLAUDE.md) section 1 ("Phase 0A, public website first", "Commercial SaaS ecosystem"), section 4 (UI row, version policy), section 12
- Next.js documentation shipped with the installed version: `apps/website/node_modules/next/dist/docs/`
- WCAG 2.2: https://www.w3.org/TR/WCAG22/
