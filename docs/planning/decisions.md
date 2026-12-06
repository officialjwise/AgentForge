# Decision log

| Field | Value |
|---|---|
| Last updated | 2026-12-06 |
| Owner | Daniel Amoako Kodua (product owner), J-Wise Tech Solutions |
| Related | [ADR index](../adr/README.md), [current.md](current.md), [SRS open decisions (section on OD-01 to OD-15)](../srs/SRS-AF-001.md) |

This log records session-level decisions, discrepancies found and how they were reconciled, and open owner decisions. Material architecture decisions go in an ADR instead ([ADR-0001](../adr/ADR-0001-record-architecture-decisions.md)); this log links to them. Entries are append-only: a later entry supersedes an earlier one by ID, it never rewrites it.

Entry format: `DEC-<phase>-<nn>`, date, decision, reason, reference.

## Phase 0A, initial cloud session (2026-12-06)

| ID | Decision | Reason | Reference |
|---|---|---|---|
| DEC-0A-01 | The public website is the first implemented surface; 0B and Phase 1 follow after owner review | Owner-approved sequencing, CLAUDE.md Rev 2.0 | [ADR-0002](../adr/ADR-0002-website-first-sequencing.md) |
| DEC-0A-02 | One private pnpm monorepo, pnpm pinned through `packageManager`, Node 22 LTS line | Single source of truth, reproducible installs | [ADR-0003](../adr/ADR-0003-monorepo-and-package-management.md) |
| DEC-0A-03 | Website stack: Next.js App Router, React, TypeScript strict, Tailwind CSS 4, static prerendering, Vitest, Playwright, axe | Matches CLAUDE.md UI stack; every route can be static | [ADR-0004](../adr/ADR-0004-public-website-stack.md) |
| DEC-0A-04 | Design tokens live in framework-neutral `packages/ui`; components stay in the website until Phase 11A | Reuse by later surfaces without coupling them to the marketing site | [ADR-0005](../adr/ADR-0005-shared-design-tokens.md) |
| DEC-0A-05 | No animation library. Motion is CSS keyframes and transitions plus small React state clocks, paused offscreen and disabled under reduced motion | Smaller bundles, no new dependency, full control of reduced motion | [performance-budget.md](../design/performance-budget.md) |
| DEC-0A-06 | No third-party requests, cookies, analytics, forms or tracking. CSP `connect-src 'self'`; fonts and icons are self-hosted packages | Privacy by default; nothing to consent to | [ADR-0004](../adr/ADR-0004-public-website-stack.md), FR-WEB-029 |
| DEC-0A-07 | Private preview is `noindex`; canonical links only when an owner-approved origin is configured | No production domain exists (OD-03) | `apps/website/src/lib/site.ts`, FR-WEB-026, FR-WEB-027 |
| DEC-0A-08 | Pricing shows planned tiers with no prices, quotas or trial terms | Prices need owner approval (OD-11) | `/pricing` |
| DEC-0A-09 | Sign-in, early access and contact pages explain that nothing is available yet and collect no data | No approved destination exists; no silent data collection | `/signin`, `/early-access`, `/contact` |
| DEC-0A-10 | The status page reports that no services are monitored; the footer says the same | No monitored component exists; no invented uptime | `/status`, footer |
| DEC-0A-11 | Social links render only from `site.social`, which is empty | No owner-approved accounts | `apps/website/src/lib/site.ts` |
| DEC-0A-12 | Every mock UI carries "Concept preview" or "Illustrative demo"; simulated ForgeSensor data carries "Simulated telemetry" and the synthetic case carries "Synthetic case" | Distinguish simulated data from real telemetry and evidence (owner instruction) | [component inventory](../design/component-inventory.md) |
| DEC-0A-13 | Added `/company` and `/docs/api` so that every footer group links to a real page | Footer brief required 16 groups; no dead or fake links | `src/content/routes.ts` |
| DEC-0A-14 | Footer link groups are labelled lists (`aria-labelledby`), and the e2e test asserts each group by its accessible name | Accessible structure; the earlier text locator was ambiguous | `SiteFooter.tsx`, `e2e/demos.spec.ts` |
| DEC-0A-15 | CI keeps actions pinned by major tag and a pattern-based secret scan for 0A; SHA pinning and a dedicated pinned scanner are 0B work | CLAUDE.md asks for pinned trusted actions; doing it with the 0B CI extension keeps 0A small | [00-engineering-foundation.md](../../prompts/00-engineering-foundation.md) section 17.1 |
| DEC-0A-16 | The owner's Master Prompt (Revision 2.0) is kept verbatim in `docs/planning/sources/AgentForge_Master_Prompt.md` | Prompts cite its sections; a fresh local session must be able to read them. It contains no secrets or personal data beyond what CLAUDE.md already holds. CLAUDE.md stays the authoritative constitution | [sources](sources/AgentForge_Master_Prompt.md) |
| DEC-0A-17 | `/brand` stays linked from the footer's Resources group during the private preview, but is always `noindex`, out of the sitemap and disallowed in `robots.txt` after launch | Daniel reviews the provisional brand there; Phase 14A decides whether it stays linked once the brand is final | `apps/website/README.md`, `src/content/routes.ts` |
| DEC-0A-18 | Indexing needs both `NEXT_PUBLIC_SITE_INDEXABLE=true` and `NEXT_PUBLIC_SITE_URL`, evaluated once in `src/lib/site.ts` and repeated in `next.config.ts` (which cannot import from `src/`) | One condition for headers, metadata and `robots.txt`; a lone flag can no longer index a site with no approved origin | FR-WEB-026 to FR-WEB-028 |

## Operations decision (2026-12-06)

| ID | Decision | Reason | Reference |
|---|---|---|---|
| DEC-OPS-01 | Owner explicitly approves deployment of the AgentForge public website only to the existing Hostinger KVM 4 through a dedicated isolated Coolify application. Scope includes public product pages, public documentation, interactive demos, static assets and frontend functionality. It excludes ForgeSensor/ForgeForensics backends, ForgeRuntime, agent execution, orchestration, customer data, sensitive databases, privileged containers, kernel/eBPF workloads, security testing, and any future platform backend absent separate approval. The website must run non-root and unprivileged, without Docker socket, host mounts or unrelated volume/database/app access; only proxy-managed HTTP/HTTPS is exposed. No secrets unless strictly required and narrowly scoped. Keep existing security headers and indexing disabled until production origin and indexing are approved. This approval does not itself authorize deployment in this task, VPS access, DNS changes, or changes to other apps. | Narrow public-web hosting approval while protecting shared production workloads and preserving platform isolation. | Owner decision stated 2026-12-06; [environment matrix](../operations/environment-matrix.md), [ADR-0008](../adr/ADR-0008-native-linux-target-and-validation-lab.md) |

## Discrepancies found and reconciled

| ID | Discrepancy | Reconciliation |
|---|---|---|
| REC-0A-01 | `docs/api/conventions.md` typed `source_sequence`, `stream_epoch`, `monotonic_time_ns` and `aggregate_sequence` as JSON integers, while the 0B and 2A prompts require decimal strings for 64-bit values | Conventions updated: a general 64-bit decimal-string rule in section 3.2 and the affected fields changed. The 0B and 2A prompts were already correct |
| REC-0A-02 | SRS FR-WEB-026 required a canonical URL on every route, which conflicts with the private-preview rule (no approved origin) | FR-WEB-026 now requires a canonical link only when an approved origin is configured; traceability summary updated |
| REC-0A-03 | The 5B and 5C order differs from the MCP server order in CLAUDE.md section 7 | Already resolved in [05-forgemcp-git-infrastructure.md](../../prompts/05-forgemcp-git-infrastructure.md) section 11: either order is safe; the session that runs Phase 5 records the order it used here |
| REC-0A-04 | Reference sites named by CLAUDE.md and by Daniel could not be loaded from the cloud container (DNS lookups failed) | Recorded in [reference-study.md](../design/reference-study.md); live review deferred to the local session; no claims made about pages that were not loaded |
| REC-0A-05 | Root `engines.node` said `>=22.13.0` and `DEVELOPMENT.md` said 22.12.0, but `jsdom@31.0.1` in the lockfile needs `^22.22.2 \|\| ^24.15.0 \|\| >=26.0.0`, and `engine-strict` is on | `engines.node` now repeats the jsdom range; `DEVELOPMENT.md`, `apps/website/README.md` and ADR-0003 state 22.22.2 as the floor on the 22 line. `pnpm install --frozen-lockfile` still passes |
| REC-0A-06 | `packages/ui` fell short of FR-BRD-002 (typed export only for 15 colors, no breakpoints, partial sync test) and FR-BRD-004 (no reduced-motion values, no focus-ring contrast test) | `tokens.ts` now mirrors every custom property, adds structured views, breakpoints and reduced-motion values; tests compare whole blocks, check every motion token's reduced value and focus-ring contrast of at least 3:1 on every surface. 38 token tests pass; a deliberate mutation of one value and one reduced token made two tests fail. ADR-0005 updated |
| REC-0A-07 | NFR-WEB-007 requires `form-action 'none'` and an accepted-risk record for `'unsafe-inline'`; the CSP used `'self'` and the threat model only said an exception "may be needed". Threat W-14 claimed SHA-pinned actions | CSP uses `form-action 'none'`; accepted risks AR-0A-01 (`'unsafe-inline'`) and AR-0A-02 (tag-pinned actions) recorded in threat model 9.3; W-14 corrected; the e2e header test now asserts every NFR-WEB-007 header and directive |
| REC-0A-08 | Hero actions read "Explore the platform" and "Preview the experience"; FR-WEB-002 and CLAUDE.md name "Explore product" and "Preview experience" | Hero labels changed to the required wording |
| REC-0A-09 | Documentation drift found by the ADR review: sitemap description, `/brand` described as unlinked, no client-component list (NFR-WEB-006), `app-icon.svg` not exported, a stale code comment, font and token paths in prompt 11A, an incomplete route list in prompt 14A | All corrected in the same change (`apps/website/README.md`, `packages/ui/package.json`, `src/content/routes.ts`, prompts 11A and 14A) |
| REC-0A-10 | The design review (extra axe scan at 390 px and code reading) found: 8 serious `scrollable-region-focusable` violations on 4 routes at 390 px, an undefined focus variable in `DownloadSelector`, dark-only first visit (FR-WEB-023), no focus return on Escape and a non-modal mobile menu (FR-WEB-003), preview labels missing from accessible descriptions (FR-WEB-007), swapped link-status colors, light-theme source colors below 3:1, decorative loops without pause, footer prefetch, unused code | All fixed before the 0A merge; see [accessibility plan section 7.1](../design/accessibility-plan.md#71-resolution-in-the-main-session-2026-12-06). The axe suite now also runs at 390 px, and new e2e checks cover first-visit theme, Escape focus return, modal menu and preview labels on every route |
| REC-0A-11 | Hosted CI never started: all 5 GitHub Actions runs for the branch and PR #1 ended in `startup_failure` with zero jobs, attributed to a synthetic deleted workflow named `BuildFailed`, even for pushes `ci.yml` does not trigger on. The local equivalents of every CI step pass at `05841f6` | PR #1 left open as the delivery policy requires; cause and fix steps in the [handoff](handoffs/2026-12-06-phase-0a-cloud-session.md#6-known-issues-blocked-and-not-run-items) and the open decision below |

## Open owner decisions

Each has a recommendation. The SRS keeps the full list (OD-01 to OD-15); the ones below matter for the next steps.

| ID | Decision | Recommendation | Why |
|---|---|---|---|
| OD-02 | Final brand (wordmark, mark, palette, copy) | Approve the provisional brand for continued development, and decide final brand before Phase 14A | Changing tokens later is cheap; the token package isolates it |
| OD-03 | Production origin and indexing date | Keep the site `noindex` with no canonical until Phase 14 | Nothing can be downloaded or bought yet |
| OD-04 | License text and legal review of public drafts | Have the drafts reviewed before any public launch; keep them marked as drafts until then | Drafts are not binding policies |
| 0A contact channel | How visitors can reach J-Wise Tech Solutions | Keep "not yet available" until an owner-approved address or form provider exists, then add it through a reviewed change | Avoids collecting personal data without a privacy basis |
| 0B start | Authorize Phase 0B | Authorize after the local design review, in a local Mac session with `opus` at `high` effort as [MODEL-STRATEGY.md](../../prompts/MODEL-STRATEGY.md) suggests | 0B needs the Mac toolchain and the lab inventory |
| Branch protection | `main` is unprotected and rulesets return HTTP 403 on the current GitHub plan (checked 2026-12-06 with `gh api`) | Upgrade the organization to a plan that supports protection for private repositories, then require the `Website and tokens` and `Secret scan` checks on `main`. Until then, sessions merge only after CI passes on the exact head SHA, as the delivery policy already requires | Enforced checks remove reliance on session discipline |
| Hosted CI | GitHub Actions cannot start any run in this repository (REC-0A-11) | Check Organization settings > Actions (allow all actions, or at least `actions/*` and `pnpm/action-setup`), the repository's Actions settings and Organization billing; then push a commit so a fresh run starts. Merge PR #1 only after it is green on the exact head | The local results pass, but the delivery policy requires CI on the head SHA |
| Vercel app access | The Vercel GitHub app can see this repository (a Vercel check suite is queued on every commit; no deployment observed) | Remove this repository from the Vercel app's repository access until Phase 14 | Avoids an accidental public preview deployment |
| OD-13 | Private package scope and registry | Decide before Phase 3, when the first shared TypeScript package is published internally | Workspace packages do not need a registry yet |
