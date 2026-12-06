# 14A: Integrate and refresh the existing Phase 0A public website

## 1. Header

| Field | Value |
|---|---|
| ID | 14A |
| Title | Integrate and refresh the existing 0A website (final integration and content refresh gate) |
| Status | **Planned** |
| Owner | Daniel Amoako Kodua, product owner, J-Wise Tech Solutions. Content, claims, brand, legal pages, analytics and indexing are owner decisions. |
| Revision / date | 1.0, 2026-12-06 |
| Parent phase | [Phase 14 overview and exit gate](14-commercial-saas-launch.md) (also read it) |
| Prerequisites | Phase 0A website merged with evidence; 11A (shared component library); for wiring: Phase 3 identity, 14B (docs, status, support, trust), 14C (plan catalog, portal), 14D (release metadata) |
| Estimated session count | 2 to 3 (S1 audit, refresh plan, component and asset refresh; S2 wiring to real destinations; S3 full validation and owner content approval). Estimate, not a commitment. |
| Environment class | Local macOS (primary). Cloud acceptable for content-only edits; the visual gate needs a real browser. No Linux lab. |

**This subphase changes the existing site in `apps/website`. It does not create a second or competing website.** CLAUDE.md states that the old Phase 14A website work moved forward as Phase 0A and that "Phase 14A remains a final integration/content refresh gate, not a second competing website."

## 2. Objective and outcome

Reconnect the Phase 0A site to the real platform and refresh it with verified material:

1. Replace concept previews with verified product assets wherever a verified asset exists, each with a recorded provenance; keep clear "Concept preview" or "Illustrative demo" labels wherever one does not.
2. Update every availability label from recorded phase-gate evidence, with owner approval of the public wording.
3. Wire sign-in, early access, downloads, docs, status, support, contact, pricing and changelog to real, approved destinations once their backends exist (14B, 14C, 14D, Phase 3), in a sandbox configuration.
4. Re-run the complete visual, accessibility, performance, link, SEO and network validation from 0A on the refreshed site.
5. Obtain and record owner content approval page by page.

Outcome when done: the same `apps/website` codebase, refreshed, with every claim traceable to evidence, every action leading to a functioning approved destination or an honest explanation, a passing validation suite, a recorded owner approval, and indexing still disabled until the owner approves launch (14E prepares the switch; the owner performs it).

## 3. Dependency graph and repository prerequisites

```mermaid
flowchart TD
    W0A["0A: existing site and evidence"] --> S1["S1: audit, refresh plan, components, assets"]
    C11A["11A: component library"] --> S1
    S1 --> S2["S2: wire real destinations"]
    I3["3: OIDC"] --> S2
    B14["14B: docs, status, support, trust"] --> S2
    C14["14C: plan catalog, portal"] --> S2
    D14["14D: release metadata"] --> S2
    S2 --> S3["S3: full validation, owner content approval"]
    S3 --> E14["14E: launch readiness"]
```

Inspect before changing anything (the 0A site was built in a separate session; verify, do not assume):

- `apps/website/README.md`, `package.json` scripts, Next.js and Tailwind versions, route tree. Expected 0A routes: `/`, `/product`, `/product/agents`, `/product/ide`, `/product/cli`, `/product/cloud`, `/product/devsecops`, `/product/forensics`, `/enterprise`, `/pricing`, `/download`, `/docs` and eight docs pages (`getting-started`, `lifecycle`, `governance`, `evidence`, `backends`, `surfaces`, `api`, `coverage-limits`), `/changelog`, `/blog` and two posts, `/company`, `/contact`, `/support`, `/trust`, `/status`, `/legal/privacy`, `/legal/terms`, `/legal/notices`, `/signin`, `/early-access`, `/brand` (35 registered routes in `apps/website/src/content/routes.ts` at the end of 0A; [docs/commerce/site-map.md](../docs/commerce/site-map.md) lists them). Record any differences.
- The typed content and availability-status model, how concept previews are labeled, how pricing presents tiers without prices, how downloads, sign-in, early access, contact and status explain they are not yet operational, and which legal pages are drafts.
- Environment configuration for canonical origin and indexing (private preview not indexed).
- [docs/evidence/phase-0a/README.md](../docs/evidence/phase-0a/README.md): prior screenshots, accessibility results, measured performance, known gaps.
- [docs/planning/implementation-status.md](../docs/planning/implementation-status.md) and phase handoffs: which capabilities are actually Verified.
- Availability of public endpoints from 14B, 14C, 14D and the Phase 3 IdP redirect configuration.

## 4. Mandatory reading list

1. [CLAUDE.md](../CLAUDE.md) completely, especially the section 1 Phase 0A brief (design, visual direction, homepage narrative, routes and UX, implementation, visual and functional acceptance, later integration, acceptance gate) and the commercial SaaS ecosystem paragraphs.
2. [SESSION-PROTOCOL.md](SESSION-PROTOCOL.md), [MODEL-STRATEGY.md](MODEL-STRATEGY.md), [PHASE-INDEX.md](PHASE-INDEX.md), [Phase 14 overview](14-commercial-saas-launch.md), [00a-public-website-first.md](00a-public-website-first.md).
3. [docs/planning/current.md](../docs/planning/current.md), [decisions.md](../docs/planning/decisions.md), latest handoff in [docs/planning/handoffs/](../docs/planning/handoffs/README.md).
4. [ADR-0002](../docs/adr/ADR-0002-website-first-sequencing.md), [ADR-0004](../docs/adr/ADR-0004-public-website-stack.md), [ADR-0005](../docs/adr/ADR-0005-shared-design-tokens.md), [ADR-0012](../docs/adr/ADR-0012-public-documentation-boundary.md), and the 11A component library ADR.
5. [docs/commerce/site-map.md](../docs/commerce/site-map.md), [customer-journey.md](../docs/commerce/customer-journey.md), [public-docs-boundary.md](../docs/commerce/public-docs-boundary.md); [docs/design/design-brief.md](../docs/design/design-brief.md), [brand-guidelines.md](../docs/design/brand-guidelines.md), [wireframes.md](../docs/design/wireframes.md), [component-inventory.md](../docs/design/component-inventory.md), [accessibility-plan.md](../docs/design/accessibility-plan.md), [performance-budget.md](../docs/design/performance-budget.md), [reference-study.md](../docs/design/reference-study.md).
6. SRS section `WEB` (and `BRD`, `PRV`) in [SRS-AF-001](../docs/srs/SRS-AF-001.md).
7. Sibling prompts [14b](14b-public-docs-trust-support.md), [14c](14c-commerce-account-entitlements.md), [14d](14d-download-release-distribution.md).

## 5. Recommended Claude Code model and effort

| Session | Model and effort | Reason |
|---|---|---|
| S1 audit and refresh | `sonnet`, effort `high` | Well-scoped UI and content work |
| S2 wiring | `opus`, effort `high` | Identity redirects, forms and privacy, release metadata integrity |
| S3 validation | `sonnet`, effort `high` | Systematic validation and refinement |

Lower-cost alternative: `sonnet` at `medium` for copy-only edits after owner review. Escalation triggers: any form that collects personal data, any analytics proposal, any change to download link integrity or sign-in redirects: use `opus` at `high` or `xhigh`.

Start: `claude --model sonnet --effort high` (S1, S3) or `claude --model opus --effort high` (S2); in session `/model <alias>`, `/effort <level>`, `/effort status`. `sonnet` needs Claude Code v2.1.284 or later; `opus` needs v2.1.280 or later (`claude update`). Confirm in your own `/model` picker. This is the development-session model, not AgentForge's runtime provider.

## 6. Environment and language/tooling matrix

| Step | Environment | Tooling (use versions already pinned by 0A; upgrades only with a reason) |
|---|---|---|
| Content, components, wiring | Local macOS | Next.js App Router, React 19, TypeScript strict, Tailwind CSS v4, `@agentforge/ui` |
| Unit and component tests | Local macOS, CI | Vitest |
| Browser validation and screenshots | Local macOS | Playwright (Chromium first; WebKit and Firefox where installed), axe integration |
| Sandbox backends | Local stack or approved staging | Phase 3 IdP, 14B status and docs, 14C plan catalog and portal, 14D release metadata |
| Linux lab, Coolify VPS | Not used for website build/review | Lab reserved for native Linux validation; website deployment alone is approved under DEC-OPS-01; no host administration or platform workloads |

Root commands from the repository (verify they still exist): `pnpm install`, `pnpm dev` (website on http://localhost:3000), `pnpm build`, `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm test:e2e`, `pnpm check`.

**Hard boundaries:** no general Coolify VPS access/admin/probing. The public website deployment alone is approved under DEC-OPS-01 via its isolated app; no platform/backend workloads, unrelated app access, or deployment during a task that does not explicitly execute that approved deployment. No paid resources; no domain purchase or DNS change; no indexing switch without owner launch approval; no external analytics, trackers or third-party scripts without owner approval and consent design; no real secrets; no fabricated testimonials, logos, customers, metrics, availability, prices or certifications.

## 7. Scope and explicit exclusions

In scope: content and asset refresh, availability updates, wiring to approved destinations, consent and analytics only if approved, SEO configuration, full validation, owner content approval record.

Excluded:

- A new website, a redesign that discards the 0A design system, or a separate marketing app.
- Authenticated features inside the public site (account pages live in the customer portal; the public site holds no session).
- Docs content authoring (14B), commerce logic (14C), release pipeline (14D).
- Publishing prices, legal terms or claims the owner has not approved.
- Making the site publicly reachable or indexable (owner action after 14E).

## 8. Architecture and module boundaries

- `apps/website` stays independently deployable and decoupled from `apps/web`, `apps/customer-portal` and billing internals. It may import tokens and approved presentational components from `@agentforge/ui`; it must not import app code, contract types of authenticated APIs or server SDKs.
- Data from the platform enters only through explicit public, read-only endpoints (plan catalog, release metadata, status summary), fetched server-side at build or revalidation time with short, explicit revalidation intervals, or client-side only where freshness matters and the origin is on the network allowlist.
- Identity: the website links to the customer portal sign-in, which runs the OIDC flow. The public site sets no authentication cookies.
- Forms (early access, contact) post only to an approved processing destination (14B support workflow or portal registration); the site never stores submissions itself.
- Content model: keep the 0A typed content and status model; extend it rather than replace it.

```ts
// apps/website: illustrative extension of the existing content model (match actual names)
type PublicAvailability = "planned" | "in_development" | "private_pilot" | "available";

interface CapabilityContent {
  id: string;
  availability: PublicAvailability;     // owner-approved mapping from internal status
  evidenceRefs: string[];               // internal references, not rendered publicly
  approvedBy: string | null;            // owner approval record ID
  approvedAt: string | null;
}

interface VerifiedAsset {
  id: string;
  path: string;
  kind: "screenshot" | "recording" | "diagram";
  source: { surface: "forge-ide" | "forge-web" | "cli" | "extension"; version: string; commitSha: string };
  capturedAt: string;
  environment: string;                  // for example "local stack, synthetic project"
  dataClassification: "synthetic";      // only synthetic data allowed
  altText: string;
  reviewedBy: string;
  approvedAt: string | null;
}
```

Internal status (Planned, In progress, Implemented, Verified, Blocked) maps to public wording only through an owner-approved table. "Available" is used only after the owner approves public availability in 14E; before that the highest allowed label is "Private pilot", and only if Phase 13 M11 evidence exists.

## 9. Functional and nonfunctional requirements

Map to concrete `FR-WEB-*`, `NFR-WEB-*`, `FR-BRD-*`, `NFR-PRV-*` IDs in [docs/traceability/matrix.md](../docs/traceability/matrix.md).

| Ref | Functional requirement |
|---|---|
| 14A-F01 | Route audit table: every route, its purpose, data sources, availability labels, assets, and destination status (operational, explanatory, blocked) |
| 14A-F02 | Verified asset pipeline: screenshots or recordings captured by a Playwright script from verified builds on the local stack with synthetic data; provenance recorded per `VerifiedAsset`; no customer data, secrets or personal data visible; concept previews kept and labeled where no verified asset exists |
| 14A-F03 | Availability labels updated from implementation status through the owner-approved mapping |
| 14A-F04 | `/signin` leads to the customer portal sign-in (sandbox issuer in sandbox configuration) or keeps its explanation if the portal is not ready |
| 14A-F05 | `/early-access` uses an owner-approved destination with a privacy notice, explicit consent, stated retention and abuse protection; success is shown only after the destination confirms; otherwise it keeps its explanation |
| 14A-F06 | `/download` renders release metadata from the 14D public endpoint: OS and architecture selection (suggestion from client hints, never auto-download), channel, version, compatibility, release notes link, checksums, signature verification instructions, SBOM and license notice links; unsupported targets labeled; revoked versions never shown; unavailable metadata shows an unavailable state, never stale links |
| 14A-F07 | `/docs` and `/docs/getting-started` link to the docs site (14B) with canonical tags that avoid duplicate content |
| 14A-F08 | `/status` shows the public status summary from 14B or links to the status page; never invented health or uptime |
| 14A-F09 | `/support` and `/contact` lead to the 14B support workflow and an approved contact destination |
| 14A-F10 | `/pricing` renders the public plan catalog from 14C: owner-approved prices and currencies only; otherwise "pricing to be announced"; comparison table from catalog entitlements; no guarantees |
| 14A-F11 | `/changelog` renders approved public release notes from 14D and the approved public subset of `CHANGELOG.md` |
| 14A-F12 | `/trust` renders the 14B claims registry (verified and approved claims only) |
| 14A-F13 | `/legal/*` show owner and legal approved versions with effective dates; unapproved pages keep a visible "Draft, not binding" label |
| 14A-F14 | `/brand` reflects the owner's final brand approval |
| 14A-F15 | SEO: configurable canonical origin (no invented domain), sitemap, robots per environment (noindex until launch approval), Open Graph images from verified or approved assets, structured data limited to factual organization and product information |
| 14A-F16 | Analytics and consent: none by default; if approved, privacy-conscious collection only after consent where required, documented in the privacy policy |

| Ref | Nonfunctional requirement | Check |
|---|---|---|
| 14A-N01 | WCAG 2.2 AA target: zero serious or critical axe violations on every route in light and dark themes at 390 and 1440 px; keyboard navigation and visible focus; reduced-motion honored; manual gaps documented | Automated plus manual |
| 14A-N02 | Performance within [docs/design/performance-budget.md](../docs/design/performance-budget.md) on the production build; measured values recorded with tool, settings and hardware | Measured |
| 14A-N03 | No horizontal overflow at 390, 768, 1024 and 1440 px | Playwright |
| 14A-N04 | No broken internal links; external links limited to an approved list | Link checker |
| 14A-N05 | Network allowlist: page loads contact only the site origin and approved public endpoints; no third-party requests unless approved | Playwright request log |
| 14A-N06 | No hydration or console errors on any route | Playwright |
| 14A-N07 | Every rendered claim maps to an evidence reference and an owner approval; build fails on an unapproved claim flag | Content test |

## 10. Contracts, domain models, serialization and versioning

Consume, never define, the public contracts owned by 14B, 14C and 14D (from `packages/contracts`):

- Plan catalog public view: plans, approved prices per currency or `null`, display features, entitlement summaries, catalog version.
- Release metadata public view: products (IDE, CLI, extension), channels, versions, targets with status (`supported`, `unsupported`, `blocked`), artifact URLs, sizes, SHA-256, signature and SBOM references, release notes references, revoked flags.
- Status summary: components, current state, active incidents with timestamps, data freshness timestamp, monitoring-operational flag.

Versioning: the site records the contract versions it was built against; unknown fields are ignored; unknown enum values render as "unknown"; schema mismatches fall back to the explanatory state and fail CI. Content model changes are migrations of typed content files with tests.

## 11. Security, privacy and trust boundaries

Trust boundaries: anonymous visitors (untrusted), the public site (no secrets, no sessions), public read-only endpoints, approved form destinations, the IdP (via the portal).

| STRIDE | Threat | Control | Test |
|---|---|---|---|
| S | Phishing-style lookalike sign-in on the public site | Sign-in happens only at the portal and IdP; the site links there | Route test |
| T | Download links tampered or stale (revoked version served) | Metadata from the signed 14D source with short revalidation; revoked versions filtered; checksums and verification instructions shown | Revoked-version and stale-metadata tests |
| R | Disputed early-access consent | Destination records consent text version and time | Form integration test |
| I | Personal data collected silently or leaked to third parties | No third-party scripts; forms only to approved destinations; privacy notice | Network allowlist test |
| D | Form spam and endpoint abuse | Rate limits and privacy-respecting abuse checks at the destination | Abuse test |
| E | Public site gains access to authenticated APIs | No tokens, no server SDK imports; import-boundary lint | Lint and code review |

Security headers per 0A (CSP with nonces or hashes, `frame-ancestors`, `X-Content-Type-Options`, `Referrer-Policy`, HSTS outside local development) remain enforced and tested.

## 12. Evidence, audit and forensic impacts

- Verified assets carry provenance records (source build, commit, environment, synthetic data) stored with the evidence for this subphase.
- Content approvals are recorded per page and revision with approver and date.
- Form submissions are processed and audited by the destination service (14B or portal), not by the site.
- The public site makes no claims about forensic collection beyond verified, approved statements; it never implies that visiting the site collects evidence.

## 13. Ordered implementation steps and file layout

1. **S1:** route and content audit (14A-F01) in `docs/evidence/phase-14/14a/route-audit.md`; owner-approved availability mapping; adopt 11A components where they replace 0A-local equivalents without visual regressions; asset capture script; replace concept previews only where a verified asset exists.
2. **S2:** wire destinations as each backend is ready (F04 to F14); keep explanatory states for anything not ready; add contract fixtures and tests for each public endpoint; implement consent and analytics only if approved.
3. **S3:** full validation (N01 to N07), screenshots at 1440, 1024, 768 and 390 px in light and dark (hero, key sections, pricing, docs, downloads, mobile menu, status, trust), one refinement pass from real screenshots, owner content approval log.

```text
apps/website/
  src/content/...                  # existing typed content, extended with availability and approval fields
  src/content/assets.ts            # VerifiedAsset records
  src/lib/public-api/{plans.ts,releases.ts,status.ts}   # read-only fetchers with schema validation and fallbacks
  public/verified/                 # verified assets (synthetic data only)
  scripts/capture-assets.ts        # Playwright capture from verified builds on the local stack
  tests/e2e/{routes,downloads,pricing,forms,seo,network,a11y}.spec.ts
docs/evidence/phase-14/14a/
  route-audit.md  content-approvals.md  screenshots/  a11y/  performance/
```

Match actual 0A file names; extend, do not reorganize without reason.

## 14. Error handling, retry, idempotency, concurrency and recovery

- Public API fetches validate schemas; on failure the page renders the explanatory or unavailable state and logs a build or runtime warning; never partial or guessed data.
- Download metadata errors never fall back to cached links older than the revalidation window; pricing errors fall back to "pricing to be announced".
- Forms submit once per user action with an idempotency key to the destination; the UI waits for confirmation and shows real errors; double submits are prevented.
- Revalidation intervals are explicit per endpoint and documented.

## 15. Test plan

| Level | Content | Label |
|---|---|---|
| Unit | Content model mapping, availability mapping, public API schema validation and fallbacks, claim approval checks | Mock |
| Contract | Fixtures from 14B, 14C, 14D contracts validated against the site's parsers | Mock |
| End-to-end | Navigation of all routes; sign-in link to portal; early access and contact (if approved) against sandbox destinations; downloads with supported, unsupported, revoked and unavailable fixtures and live sandbox metadata; pricing with approved and TBA catalogs; status with operational and not-yet-operational states | Live sandbox and fixtures (labeled) |
| Accessibility | axe on every route, light and dark, 390 and 1440 px; keyboard; reduced motion; screen reader spot check | Local |
| SEO | Canonical, robots and sitemap per environment; noindex verified in preview | Local |
| Network | Request allowlist on every route | Local |
| Visual | Screenshots at four widths, two themes; refinement pass | Local |
| Performance | Budget measurements with method | Measured |

## 16. Reproducible commands

```bash
pnpm install
pnpm dev                                         # http://localhost:3000
pnpm lint && pnpm typecheck && pnpm test
pnpm build
pnpm test:e2e
pnpm --filter @agentforge/website capture:assets   # (new) requires the local stack and verified builds
pnpm check
```

If a script name differs in the repository, use the actual one and record it.

## 17. CI, documentation and traceability updates (same change)

- CI: existing website jobs plus contract-fixture tests, claim approval check, link check and network allowlist test (with fixtures; live endpoint checks stay local or staging).
- Docs: `apps/website/README.md` (data sources, revalidation, configuration, limitations); [docs/commerce/site-map.md](../docs/commerce/site-map.md) and [customer-journey.md](../docs/commerce/customer-journey.md) (current destinations); [docs/design/component-inventory.md](../docs/design/component-inventory.md); [THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md) (asset sources); [CHANGELOG.md](../CHANGELOG.md).
- Evidence: `docs/evidence/phase-14/14a/`.
- Traceability: `WEB`, `BRD`, `PRV` IDs.

## 18. Acceptance criteria and definition of done

- [ ] Route audit complete; every route's destination is operational, explanatory or blocked with reason.
- [ ] Verified assets replace concept previews only where provenance exists; remaining previews labeled.
- [ ] Availability labels follow the owner-approved mapping; no "Available" before launch approval.
- [ ] Downloads, pricing, docs, status, support, contact, sign-in, early access, changelog, trust and legal behave per F04 to F14.
- [ ] N01 to N07 PASS with recorded evidence; one visual refinement pass done.
- [ ] Owner content approval recorded per page; indexing still disabled.
- [ ] Docs, traceability, evidence and handoff updated.

## 19. Review, rollback and known limitations

Review: owner content and brand review; privacy review of any form or analytics; security review of download metadata handling. Rollback: revert the PR; wiring falls back to explanatory states through configuration. Known limitations to record: destinations still blocked on owner decisions, assets still concept previews, browsers not covered, measurements limited to the local machine.

## 20. Git delivery

Branch: `feat/website-integration` (or `feat/website-integration-s<N>`). Use [.github/pull_request_template.md](../.github/pull_request_template.md). Standing authorization: push feature branches, open PRs and merge eligible AgentForge development PRs within this scope after inspecting the actual diff, target branch, head SHA, review state, conflicts and CI for that exact revision; prefer squash; verify the merged state and record the merge SHA. Never force-push, rewrite history, self-approve a required review, bypass protection or weaken checks. If blocked, leave the PR open and report the blocker and next action; never report a pending PR as merged. Merging does not publish the site: no deployment, DNS, indexing or analytics changes without owner approval; no host administration or probing; only the public website deployment exception in DEC-OPS-01 applies. Stop at the end of 14A.

## 21. Completion and handoff report

`docs/planning/handoffs/<date>-14a-website-integration.md` from [TEMPLATE.md](../docs/planning/handoffs/TEMPLATE.md); update [docs/planning/current.md](../docs/planning/current.md): route audit summary, assets replaced and remaining previews, destination status per route, validation results with PASS/FAIL/BLOCKED, screenshots path, measured performance, owner approvals and pending decisions, PR URLs and merge SHAs, local preview command (`pnpm dev`, http://localhost:3000), recommended model and the exact next-session instruction.

## 22. Session start instruction

> Read CLAUDE.md, prompts/SESSION-PROTOCOL.md, docs/planning/current.md, the latest handoff, prompts/14-commercial-saas-launch.md and prompts/14a-public-website-design.md completely. Execute only 14A (next incomplete session step recorded in docs/planning/current.md): refresh and integrate the existing apps/website without creating a second site, wire only approved and working destinations, re-run the full visual, accessibility, performance, link, SEO and network validation, record owner content approvals, merge eligible in-scope PRs under the delivery policy, report results and stop at the phase boundary. No deployment, DNS or indexing changes.
