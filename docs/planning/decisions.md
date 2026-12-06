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

## Discrepancies found and reconciled

| ID | Discrepancy | Reconciliation |
|---|---|---|
| REC-0A-01 | `docs/api/conventions.md` typed `source_sequence`, `stream_epoch`, `monotonic_time_ns` and `aggregate_sequence` as JSON integers, while the 0B and 2A prompts require decimal strings for 64-bit values | Conventions updated: a general 64-bit decimal-string rule in section 3.2 and the affected fields changed. The 0B and 2A prompts were already correct |
| REC-0A-02 | SRS FR-WEB-026 required a canonical URL on every route, which conflicts with the private-preview rule (no approved origin) | FR-WEB-026 now requires a canonical link only when an approved origin is configured; traceability summary updated |
| REC-0A-03 | The 5B and 5C order differs from the MCP server order in CLAUDE.md section 7 | Already resolved in [05-forgemcp-git-infrastructure.md](../../prompts/05-forgemcp-git-infrastructure.md) section 11: either order is safe; the session that runs Phase 5 records the order it used here |
| REC-0A-04 | Reference sites named by CLAUDE.md and by Daniel could not be loaded from the cloud container (DNS lookups failed) | Recorded in [reference-study.md](../design/reference-study.md); live review deferred to the local session; no claims made about pages that were not loaded |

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
| OD-13 | Private package scope and registry | Decide before Phase 3, when the first shared TypeScript package is published internally | Workspace packages do not need a registry yet |
