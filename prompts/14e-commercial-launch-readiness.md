# 14E: End-to-end commercial launch readiness

## 1. Header

| Field | Value |
|---|---|
| ID | 14E |
| Title | End-to-end sandbox journey verification, owner gates, launch checklist and go/no-go record (no launch) |
| Status | **Planned** |
| Owner | Daniel Amoako Kodua, product owner, J-Wise Tech Solutions. Every commercial, legal, tax, pricing, compliance, domain, live-billing and launch decision belongs to the owner. |
| Revision / date | 1.0, 2026-12-06 |
| Parent phase | [Phase 14 overview and exit gate](14-commercial-saas-launch.md) (also read it; it owns the exit gate this subphase verifies) |
| Prerequisites | 14A, 14B, 14C and 14D merged with their handoffs; Phase 13 gate evidence (quotas, admin controls, runbooks, backup and restore, staged release); 10A monitoring feeding the status page; Phase 3 identity with browser-based desktop authorization for IDE, extension and CLI |
| Estimated session count | 2 to 3 (S1 journey harness and full run against the fake provider; S2 provider sandbox run if authorized, per-target install and sign-in, cross-cutting suites; S3 owner gate register, launch checklist, launch runbook, go/no-go record, evidence and handoff). Estimate, not a commitment. |
| Environment class | Local macOS (primary). Provider sandbox only after the owner selects a provider and authorizes a sandbox account. Staging only if the owner has approved a staging environment and budget. Per-target devices or hosted runners for install steps (from 14D). No Linux lab. |

## 2. Objective and outcome

Verify the Phase 14 acceptance gate from CLAUDE.md as a real, reproducible, end-to-end sandbox journey, and prepare (not perform) a public commercial launch. In substance, the gate requires: a sandbox visitor journey from home to plan comparison to registration and test checkout, verified webhook and entitlement activation, an authorized signed test download, install and sign-in, account usage and billing views, downgrade, cancel, reconciliation and entitlement enforcement; plus mobile accessibility (target WCAG 2.2 AA), keyboard and reduced motion, link and search checks, docs examples, SEO, performance, payment failure, duplicate and reordered events, cross-tenant and privilege boundaries, client tampering, update rollback, data export and deletion, and support and status behavior. Use synthetic identities and payment sandbox fixtures, real test evidence, and owner approval for a public commercial launch. Track missing platform signing or payment-provider eligibility as blockers, not passed tests.

Outcome when done:

1. A journey harness in `tests/journey/` that drives the real website, identity, customer portal, billing module, release distribution, clients and status page from a clean state, with every step labeled by environment (fake provider, provider sandbox, local stack, staging, target device).
2. A journey report and an evidence manifest in `docs/evidence/phase-14/14e/` with PASS, FAIL, BLOCKED, NOT RUN or NOT APPLICABLE for every step and cross-cutting test class.
3. An owner gate register and a launch checklist in `docs/commerce/launch-checklist.md` (new) listing every owner, legal, tax, pricing and compliance decision with its current state, never filled in by the session on the owner's behalf.
4. A launch and rollback runbook in `docs/operations/runbooks/launch-and-rollback.md` (new), prepared and dry-run where safe, not executed.
5. A go/no-go record for the owner, stating the evidence, open blockers and risks, and the explicit statement that no public launch occurred.

This subphase never launches anything. It does not buy a domain, change DNS, deploy to production, switch a payment provider to live mode, enable search indexing, publish to a public channel, send announcements or create merchant accounts.

## 3. Dependency graph and repository prerequisites

```mermaid
flowchart TD
    A14["14A: integrated website"] --> S1["S1: journey harness, fake provider run"]
    B14["14B: docs, trust, status, support"] --> S1
    C14["14C: commerce, portal, entitlements"] --> S1
    D14["14D: signed downloads and metadata"] --> S1
    P13["Phase 13 gate evidence"] --> S1
    S1 --> S2["S2: sandbox run, install and sign-in, cross-cutting suites"]
    AUTH["Owner: provider selected and sandbox authorized"] --> S2
    S2 --> S3["S3: owner gates, launch checklist, runbook, go/no-go record"]
    S3 --> G14["Phase 14 exit gate verification"]
    G14 --> OWN["Owner decision on public launch (outside this session)"]
```

Verify before starting:

- Handoffs for 14A to 14D: what is Implemented, Verified or Blocked; test commands; fixtures; known gaps. A subphase that is not merged is a blocker for the journey steps that depend on it; record which.
- [docs/planning/decisions.md](../docs/planning/decisions.md): provider selection and sandbox authorization, plan catalog values (prices may still be "to be decided (owner)"), declared download targets and signing status, staging approval, domain and canonical origin decision, analytics and consent decision, support commitments.
- Phase 13 handoff: backup and restore results, quotas, admin controls, runbooks, staged release evidence.
- Local stack runs within the 8 GiB host budget (start only the services the journey needs; do not run IDE builds or the Linux lab at the same time).
- Synthetic identity fixtures and a local mail sink or disabled outbound email from Phase 3 or 14C; if neither exists, record a blocker rather than sending mail to real addresses.

## 4. Mandatory reading list

1. [CLAUDE.md](../CLAUDE.md) completely, especially section 1 (commercial SaaS ecosystem, account and commerce, distribution and updates, customer documentation and operations, architecture and sequencing, the Phase 0A brief including its acceptance gate and later-integration paragraph), section 9 (no automatic production deployment or cloud spending), sections 11 and 12.
2. [SESSION-PROTOCOL.md](SESSION-PROTOCOL.md), [MODEL-STRATEGY.md](MODEL-STRATEGY.md), [PHASE-INDEX.md](PHASE-INDEX.md), [Phase 14 overview](14-commercial-saas-launch.md).
3. [docs/planning/current.md](../docs/planning/current.md), [decisions.md](../docs/planning/decisions.md), [implementation-status.md](../docs/planning/implementation-status.md), latest handoff in [docs/planning/handoffs/](../docs/planning/handoffs/README.md).
4. All `docs/commerce/` documents: [site-map.md](../docs/commerce/site-map.md), [customer-journey.md](../docs/commerce/customer-journey.md), [entitlements-and-billing.md](../docs/commerce/entitlements-and-billing.md), [release-distribution.md](../docs/commerce/release-distribution.md), [public-docs-boundary.md](../docs/commerce/public-docs-boundary.md).
5. [ADR-0010](../docs/adr/ADR-0010-commerce-entitlements-and-billing-boundary.md), [ADR-0011](../docs/adr/ADR-0011-release-distribution-and-signing.md), [ADR-0012](../docs/adr/ADR-0012-public-documentation-boundary.md).
6. Prompts [14a](14a-public-website-design.md), [14b](14b-public-docs-trust-support.md), [14c](14c-commerce-account-entitlements.md), [14d](14d-download-release-distribution.md), [13](13-enterprise-hardening-release.md).
7. [docs/security/threat-model.md](../docs/security/threat-model.md), [docs/design/accessibility-plan.md](../docs/design/accessibility-plan.md), [docs/design/performance-budget.md](../docs/design/performance-budget.md), [SECURITY.md](../SECURITY.md).
8. SRS sections `WEB`, `COM`, `DOC`, `REL`, `IDN`, `SEC`, `PRV`, `ENT` in [SRS-AF-001](../docs/srs/SRS-AF-001.md).

## 5. Recommended Claude Code model and effort

| Session | Model and effort | Reason |
|---|---|---|
| S1 and S2 | `opus`, effort `high` | Cross-surface journey, payment event handling, entitlement and tenant boundaries |
| S3 | `opus` at `high`; `sonnet` at `high` is acceptable for checklist and documentation reconciliation once S2 evidence exists | Mostly documentation and evidence aggregation |

Escalation triggers: any entitlement granted without a verified provider event, any cross-tenant billing or account access, payment events processed twice, a download served without verification, or a path that could reach live billing or public exposure: switch to `fable` (explicit `/model fable`, Claude Code v2.1.321 or later, never the default, may bill to usage credits) or `opus` at `xhigh`, and stop the journey until the defect is fixed in the owning subphase.

Start: `claude --model opus --effort high` or `/model opus`, `/effort high`, then `/effort status`. `opus` needs Claude Code v2.1.280 or later and `sonnet` v2.1.284 or later (`claude update`). Confirm in your own `/model` picker; plan entitlements are not assumed. This is the development-session model, not AgentForge's runtime provider.

## 6. Environment and language/tooling matrix

| Step class | Environment | Label in reports | Notes |
|---|---|---|---|
| Website, docs, portal, status, support | Local macOS stack | `LOCAL` | Website on http://localhost:3000; other ports as recorded in 11A, 14B and 14C handoffs |
| Checkout and webhooks | Fake provider adapter from 14C | `FAKE` | Default; always available |
| Checkout and webhooks | Owner-selected provider sandbox | `SANDBOX` | Only after explicit owner authorization; keys only in ignored local config or a secret manager |
| Staging | Owner-approved staging only | `STAGING` | NOT APPLICABLE if no staging is approved; never the Coolify VPS |
| Download, install, update, uninstall, sign-in | Per-target devices or hosted runners from 14D | `TARGET:<os>-<arch>` | Local M2 for macOS ARM64; others per 14D matrix |
| Browser automation | Playwright (pinned in the workspace) | n/a | Chromium first; mobile viewports and emulation |
| Linux lab | Not used | n/a | Reserved for native Linux validation |
| Coolify VPS | Never | n/a | Excluded |

Language and tooling: TypeScript strict for the harness, Playwright for browser steps, the 14D verification scripts for install steps, existing accessibility tooling from 0A and 14A, Node.js per `.nvmrc`, pnpm per the root `package.json`. Pin every new dependency; no `latest`.

**Hard boundaries:** no Coolify VPS access of any kind; no paid resources (domains, staging, CDN, certificates, extra CI minutes) without owner approval; no domain purchase, DNS change, production deployment, live billing, live API keys, real charges, merchant or payment account creation, search-indexing switch, public release channel or public launch; no real secrets in the repository, logs, evidence or client bundles; synthetic identities and fixtures only; never mark an owner approval as obtained unless Daniel has explicitly given it; no fabricated results, prices, customers, testimonials, certifications, uptime or performance numbers.

## 7. Scope and explicit exclusions

In scope:

- The end-to-end journey harness and its runs (fake provider always; sandbox when authorized).
- Aggregating and, where missing, adding the cross-cutting suites named in the acceptance gate.
- The owner gate register, launch checklist, launch and rollback runbook (prepared, not executed), go/no-go record and Phase 14 evidence index.
- Fixing small integration defects found by the journey when the fix is clearly inside a 14A to 14D boundary and small; larger defects are recorded as blockers and routed back to the owning subphase prompt.

Excluded (owner actions outside any Claude Code session unless separately and specifically approved):

- Purchasing a domain, changing DNS or TLS, deploying to production or making any surface publicly reachable.
- Switching the payment provider to live mode, entering live keys, creating merchant accounts, tax registration or accepting provider terms on the owner's behalf.
- Enabling search indexing (robots, sitemap submission, canonical production origin) or removing `noindex` from previews.
- Publishing to a public release channel, public registry, package manager or app store.
- Sending announcements, newsletters or emails to real people; creating social accounts.
- Declaring legal documents binding or publishing compliance or certification claims.

## 8. Architecture and module boundaries

```mermaid
sequenceDiagram
    participant H as Journey harness
    participant W as Website
    participant I as Identity (OIDC)
    participant P as Customer portal
    participant B as Billing and entitlements
    participant X as Provider (fake or sandbox)
    participant R as Release metadata and storage
    participant C as Client (IDE, CLI or extension)
    H->>W: Visit home, features, pricing
    W->>B: Read public plan catalog
    H->>I: Register synthetic identity
    H->>P: Create organization, select plan
    P->>X: Hosted checkout session
    X-->>B: Signed webhook event
    B->>B: Verify, dedupe, apply state transition
    H->>P: Redirect return shows pending until event processed
    H->>R: Request gated download (short-lived signed URL)
    H->>C: Verify checksum and signature, install, sign in via browser authorization
    C->>B: Entitlement decision on protected action
    H->>P: Usage and billing views, downgrade, cancel
    H->>B: Inject discrepancy, run reconciliation
```

- The harness is test code. It talks to the system only through the same public and authenticated interfaces a customer uses, plus test-only fixtures the subphases already expose (fake provider scenario control, synthetic identity creation, reconciliation trigger). It must not write directly to billing or entitlement tables.
- Each journey step is a typed unit with preconditions, actions, assertions, evidence capture and teardown, so a failed or blocked step marks its dependents NOT RUN instead of producing misleading failures.
- Environment guards run before any step: they refuse to start if a live-mode key pattern, production hostname, real domain, or indexing-enabled configuration is detected, and they record the guard results in the report.
- Evidence capture writes to a run directory, redacts tokens, cookies and keys from Playwright traces and logs before persistence, and produces a SHA-256 manifest.

## 9. Functional and nonfunctional requirements

Map to concrete `FR-WEB-*`, `FR-COM-*`, `FR-DOC-*`, `FR-REL-*`, `FR-IDN-*`, `NFR-SEC-*`, `NFR-PRV-*` and `FR-ENT-*` IDs in [docs/traceability/matrix.md](../docs/traceability/matrix.md) and update the matrix with what this subphase verifies.

Journey steps (each produces evidence and a result):

| Step | Journey step | Owning subphase | Notes |
|---|---|---|---|
| J01 | Visit home and key product pages on desktop and mobile viewports | 14A | Concept previews still labeled; no unintended network calls |
| J02 | Plan comparison from the server catalog | 14A, 14C | Prices shown only if owner-approved; otherwise the approved "to be decided" presentation |
| J03 | Registration with a synthetic identity through shared OIDC | Phase 3, 14C | No email to real addresses |
| J04 | Organization creation and plan selection in the portal | 14C | Billing role required |
| J05 | Test checkout through hosted checkout | 14C | `FAKE` always; `SANDBOX` if authorized |
| J06 | Redirect return shows a pending state; no entitlement from the redirect alone | 14C | Assert the negative explicitly |
| J07 | Verified webhook processed and entitlement activated | 14C | Signature, timestamp tolerance, dedupe recorded |
| J08 | Authorized signed test download | 14D | Short-lived signed URL if gated; checksum and signature verified |
| J09 | Install on a claimed target | 14D | Per target; BLOCKED where signing or runners are missing |
| J10 | Sign-in from IDE, CLI and extension via browser-based desktop authorization | Phase 3, 11B, 12B, 6F | Tokens stored per client rules |
| J11 | Account usage and billing views | 14C | Metered usage from synthetic runs; invoices from fake provider or sandbox |
| J12 | Downgrade, including over-quota behavior | 14C | Grace and enforcement per ADR-0010 |
| J13 | Cancel (at period end) and, if supported, reactivation | 14C | State transitions recorded |
| J14 | Reconciliation detects an injected discrepancy | 14C | Discrepancy reported, not silently fixed |
| J15 | Entitlement enforcement after downgrade and cancel in web, CLI, IDE and extension | 14C, 11, 12 | Server-side denial with typed error codes |
| J16 | Data export and account deletion, including a legal-hold conflict case | 14C, Phase 13 | Synthetic tenant only |
| J17 | Support request and status page behavior, including a simulated component incident on the local stack | 14B, 10A | Status reflects monitored state, not a hardcoded value |
| J18 | Update and rollback for an installed client | 12C, 14D | Higher-sequence manifest rollback; revoked version refused |

| Ref | Functional requirement |
|---|---|
| 14E-F01 | Journey harness implementing J01 to J18 with typed steps, dependencies, environment labels and teardown |
| 14E-F02 | Environment guards that fail closed on live keys, production hosts, indexing-enabled config or missing mail sink |
| 14E-F03 | Cross-cutting suites aggregated from 14A to 14D and Phase 13, with gaps filled where the acceptance gate requires them (section 15) |
| 14E-F04 | Journey report and evidence manifest per run (section 10) |
| 14E-F05 | Owner gate register and launch checklist in `docs/commerce/launch-checklist.md` |
| 14E-F06 | Launch and rollback runbook (prepared; safe steps dry-run locally; nothing executed against public infrastructure) |
| 14E-F07 | Go/no-go record template and a filled draft for the owner, with evidence links and open blockers |
| 14E-F08 | Phase 14 evidence index linking 14A to 14E evidence directories |

| Ref | Nonfunctional requirement | Check |
|---|---|---|
| 14E-N01 | Journey runs from a clean state and is repeatable; two consecutive `FAKE` runs give the same step results | Two recorded runs |
| 14E-N02 | Only synthetic data; no real personal data, card data or secrets in evidence | Redaction scan over the evidence directory |
| 14E-N03 | No network calls outside the allowlist for the selected environment (local services, fake provider, and the sandbox provider hosts only when `SANDBOX`) | Network capture in Playwright and harness |
| 14E-N04 | Evidence integrity: every evidence file listed in a SHA-256 manifest; manifest committed | Manifest verification command |
| 14E-N05 | Accessibility target WCAG 2.2 AA with automated results and recorded manual gaps | Reports |
| 14E-N06 | Performance measured on the local stack against [performance-budget.md](../docs/design/performance-budget.md); no invented scores | Recorded measurements with method |
| 14E-N07 | Journey fits the 8 GiB host: bounded services, one browser context at a time unless measured otherwise | Resource notes in the report |

## 10. Contracts, domain models, serialization and versioning

Journey report (JSON, one file per run; values are placeholders):

```json
{
  "schema_version": 1,
  "run_id": "<uuid>",
  "commit_sha": "<full SHA of the tested commit>",
  "started_at": "<ISO 8601 UTC>",
  "finished_at": "<ISO 8601 UTC>",
  "environment": "FAKE",
  "guards": [
    { "guard": "no_live_keys", "result": "PASS" },
    { "guard": "no_indexing", "result": "PASS" }
  ],
  "steps": [
    {
      "step": "J07",
      "result": "PASS",
      "label": "FAKE",
      "depends_on": ["J05"],
      "evidence": [
        { "path": "<relative path>", "sha256": "<64 hex>" }
      ],
      "blocker": null,
      "notes": "<short factual note>"
    }
  ],
  "suites": [
    { "suite": "a11y-mobile", "result": "NOT RUN", "reason": "<why>" }
  ]
}
```

Rules: results use only PASS, FAIL, BLOCKED, NOT RUN and NOT APPLICABLE; BLOCKED always carries a concrete blocker (for example "provider not selected", "sandbox not authorized", "Windows signing certificate missing"); a step never reports PASS from a mocked dependency unless its label says `FAKE`; the schema lives in `tests/journey/report/schema.json` and changes are additive within a major version.

Owner gate register (table in `docs/commerce/launch-checklist.md`):

| Field | Meaning |
|---|---|
| Gate ID | `OG-NN` |
| Decision | For example "Payment provider and merchant eligibility (including Ghana-based settlement)" |
| State | `open`, `in_review`, `approved by owner`, `declined by owner`, `not applicable` |
| Evidence or reference | Link to decision record, review notes or provider documentation |
| Recorded by and date | Only the owner's explicit decision moves a gate to `approved by owner`; the session may set `in_review` and link material |

Go/no-go record: a dated section in `docs/commerce/launch-checklist.md` with the tested commit SHA, journey run IDs, gate states, open blockers, accepted risks (owner-accepted only), rollback readiness and the owner's decision field left empty for the owner.

## 11. Security, privacy and trust boundaries

Trust boundaries: the harness (test code with fixture privileges in local and sandbox environments only), provider sandbox (external, untrusted input arriving via signed webhooks), client devices and runners, evidence storage.

| STRIDE | Threat | Control | Test |
|---|---|---|---|
| S | Harness or fixture endpoints reachable outside test environments | Fixture endpoints compiled or configured only for local and sandbox; startup assertion | Guard test against a production-like config |
| T | Harness writes directly to billing state and hides a real defect | Harness uses customer interfaces only; code review rule; no database credentials in the harness | Static check for direct database access |
| R | Approvals or results claimed without basis | Owner gates changed only by owner decisions; journey report tied to commit SHA and manifest | Review of gate history |
| I | Sandbox keys, tokens or cookies in traces, screenshots or logs | Redaction before persistence; secrets only from ignored config or secret manager; evidence scan | Redaction scan, seeded canary token test |
| I | Emails sent to real people | Synthetic addresses on reserved domains (`example.com` or `.test`); local mail sink or outbound email disabled | Guard checks mail configuration |
| D | Journey overloads the host or the sandbox provider rate limits | Bounded concurrency, backoff, one run at a time | Resource notes; rate-limit handling test |
| E | Accidental live mode or public exposure during a run | Guards fail closed on live-key patterns, production hostnames, indexing-enabled config | Guard negative tests |

Privacy: synthetic identities only; data export and deletion tested on synthetic tenants; legal-hold conflict tested with a synthetic hold; evidence contains no real personal data.

## 12. Evidence, audit and forensic impacts

- Journey evidence (reports, screenshots, redacted traces, logs, manifest) is test evidence stored under `docs/evidence/phase-14/14e/`; large or sensitive raw traces go to approved private storage with only their digests and a summary in Git.
- The run also exercises the product's own audit records (billing events, entitlement changes, seat changes, release downloads, support access, status incidents). The report cites the audit record IDs observed for each relevant step, which demonstrates that the business audit trail is complete for the journey.
- Test evidence is not forensic evidence; it is labeled as such and never ingested into an evidence vault as customer evidence.

## 13. Ordered implementation steps and file layout

1. **S1:** read the 14A to 14D handoffs and build a step-to-subphase dependency table; implement environment guards; implement J01 to J18 against the fake provider and local stack; mark steps whose prerequisites are missing as BLOCKED with the exact reason; produce two `FAKE` runs and the manifest.
2. **S2:** if the owner has authorized a provider sandbox, run J05 to J07 and J11 to J14 against `SANDBOX` and clean up sandbox subscriptions and customers afterward; run J08 to J10 and J18 on each claimed target using the 14D scripts; run the cross-cutting suites (section 15) and fill gaps the acceptance gate requires.
3. **S3:** write the owner gate register and launch checklist, the launch and rollback runbook (dry-run the safe parts locally, such as switching the checkout kill switch and reverting the website to explanatory states), the go/no-go draft, the Phase 14 evidence index and the handoff.

```text
tests/journey/
  steps/            # J01..J18 step modules
  fixtures/         # synthetic identities, organizations, usage generators
  guards/           # environment guards (live keys, hosts, indexing, mail)
  report/           # schema.json, writer, manifest generator, redaction
  playwright.config.ts
docs/commerce/launch-checklist.md                  # new: owner gate register, launch checklist, go/no-go record
docs/operations/runbooks/launch-and-rollback.md    # new: prepared, not executed
docs/evidence/phase-14/README.md                   # new: index of 14A to 14E evidence
docs/evidence/phase-14/14e/<run-id>/               # report.json, manifest.sha256, screenshots, summaries
```

Launch checklist content (each item references its owner gate and evidence; the session prepares, the owner decides):

1. Pricing, currencies, quotas, trial availability and duration, taxes.
2. Payment provider and merchant eligibility, including Ghana-based business settlement; live-mode switch procedure and who performs it.
3. Legal documents reviewed by qualified counsel: terms, privacy, refunds, acceptable use, data processing, subprocessors; jurisdiction and governing law.
4. Trust-center and compliance claims reviewed; no certification claims without independent audit.
5. Support channels, hours and commitments; status page hosting and the monitored component list.
6. Production domain, canonical origin, DNS and TLS (owner purchase and configuration).
7. Production deployment approval and target, separate from any development session.
8. Declared download targets with signing and notarization in place; public channel publication approval.
9. Search indexing switch (robots, sitemap, canonical) and social preview review.
10. Analytics and consent approach (none, or owner-approved privacy-respecting option).
11. Operational readiness: on-call, incident runbooks, backup and restore evidence from Phase 13, data export and deletion procedures.
12. Rollback and kill switches: disable checkout, revert website calls to action to explanatory states, revoke or roll back releases, restore `noindex`, pause webhook processing with events retained.
13. Launch communications and timing.

## 14. Error handling, retry, idempotency, concurrency and recovery

- Each run creates fresh synthetic tenants with run-scoped identifiers and tears them down at the end; teardown failures are reported, never hidden.
- Waits for asynchronous events (webhooks, reconciliation, status changes) use bounded timeouts with backoff; a timeout is FAIL with the observed state recorded, not a silent retry loop.
- A flaky step may be retried once only if the report records both attempts; repeated flakiness is a defect routed to the owning subphase.
- Dependents of a FAIL or BLOCKED step are NOT RUN, with the dependency named.
- Sandbox runs clean up provider-side test objects; leftovers are listed in the handoff with cleanup commands.
- Guards are re-evaluated before each environment switch (`FAKE` to `SANDBOX`); any guard failure aborts the run.
- The harness never retries a step that would create a second provider charge object without first reconciling the first attempt.

## 15. Test plan

| Class (acceptance gate item) | Source suite or new work | Label |
|---|---|---|
| Journey J01 to J18 | `tests/journey/` (new) | `FAKE`, `SANDBOX`, `TARGET:*` per step |
| Mobile accessibility (WCAG 2.2 AA target), keyboard, reduced motion | 14A and 14B a11y suites plus journey viewports; manual checks recorded | `LOCAL` |
| Link and search checks | 14A routes, 14B docs links and search | `LOCAL` |
| Docs examples | 14B example harness | `LOCAL` |
| SEO metadata, canonical configuration, robots and sitemap in preview (noindex) | 14A SEO suite | `LOCAL` |
| Performance | 14A measurement method against the budget | `LOCAL`, measured |
| Payment failure, duplicate, reordered and replayed events | 14C scenarios (`failure`, `duplicate`, `reordered-events`, `replay`) | `FAKE`, `SANDBOX` where the provider supports test triggers |
| Cross-tenant and privilege boundaries | 14C adversarial suite and Phase 13 tenant isolation suite | `LOCAL` |
| Client tampering (plan, price, quantity, tenant, entitlement snapshot) | 14C adversarial suite plus journey negative steps | `LOCAL` |
| Update rollback and revoked-version refusal | 12C and 14D suites plus J18 | `TARGET:*` |
| Data export and deletion with legal hold | 14C and Phase 13 suites plus J16 | `LOCAL` |
| Support and status behavior | 14B suites plus J17 | `LOCAL` |
| Environment guards | `tests/journey/guards` negative tests | `LOCAL` |
| Evidence redaction | Seeded canary token scan over the run directory | `LOCAL` |

Results are recorded per class with PASS, FAIL, BLOCKED, NOT RUN or NOT APPLICABLE. Missing platform signing and payment-provider eligibility are BLOCKED, never PASS.

## 16. Reproducible commands

```bash
pnpm install
pnpm check                                               # existing root checks
pnpm test:journey -- --env fake                          # (new) full journey against the fake provider
pnpm test:journey -- --env fake --only J05,J06,J07       # (new) subset
pnpm test:journey -- --env sandbox                       # (new) only after owner authorization; keys from ignored local config
pnpm test:journey:guards                                 # (new) guard negative tests
pnpm test:commerce -- --scenario reordered-events        # from 14C
pnpm --filter @agentforge/website test:e2e               # from 14A
pnpm --filter @agentforge/docs-site test:links           # from 14B
pnpm test:release -- --suite revocation                  # from 14D
shasum -a 256 -c docs/evidence/phase-14/14e/<run-id>/manifest.sha256   # macOS; sha256sum -c on Linux
```

Commands marked "(new)" are created in this subphase; verify the others still exist before running them.

## 17. CI, documentation and traceability updates (same change)

- CI: the `FAKE` journey runs in CI (scheduled or on a label, as the workflow budget allows) without any provider secrets; guard tests run on every PR touching `tests/journey/`; `SANDBOX` runs only locally or in a protected workflow with owner-approved secrets, never on fork PRs.
- Docs: `docs/commerce/launch-checklist.md` (new), `docs/operations/runbooks/launch-and-rollback.md` (new), `docs/evidence/phase-14/README.md` (new), [customer-journey.md](../docs/commerce/customer-journey.md) (verified journey and gaps), [docs/planning/decisions.md](../docs/planning/decisions.md) (gate states as decided by the owner), [implementation-status.md](../docs/planning/implementation-status.md), [CHANGELOG.md](../CHANGELOG.md).
- Traceability: update [docs/traceability/matrix.md](../docs/traceability/matrix.md) so each `WEB`, `COM`, `DOC`, `REL`, `IDN`, `SEC`, `PRV` and `ENT` requirement touched by the journey links to its step and result.

## 18. Acceptance criteria and definition of done

- [ ] Journey harness implements J01 to J18 with guards, labels, teardown and redaction.
- [ ] Two consecutive `FAKE` runs recorded with consistent results and a verified manifest.
- [ ] `SANDBOX` run recorded, or BLOCKED with the exact reason (provider not selected or sandbox not authorized).
- [ ] Per-target download, install, sign-in, update and rollback results recorded, with BLOCKED for missing signing or runners.
- [ ] Every acceptance gate test class in section 15 has a recorded result.
- [ ] No entitlement observed from a redirect or client claim; no cross-tenant access; no duplicate charge objects.
- [ ] Owner gate register and launch checklist complete, with gate states reflecting only explicit owner decisions.
- [ ] Launch and rollback runbook prepared; safe local dry-runs recorded; nothing executed against public infrastructure.
- [ ] Go/no-go draft prepared for the owner with evidence links, blockers and the statement that no public launch occurred.
- [ ] Docs, traceability, evidence index and handoff updated; no secrets or real personal data in the repository.

## 19. Review, rollback and known limitations

Review: owner review of the journey report, gate register, launch checklist, runbook and go/no-go draft; independent security review of the guard design and redaction before any `SANDBOX` run is relied on. Rollback: this subphase adds tests and documents; its PRs revert independently and change no runtime behavior. Small integration fixes made under section 7 revert with their own PRs. Known limitations: steps blocked on provider selection, sandbox authorization, signing certificates, hosted runner availability or staging approval stay BLOCKED; local-stack performance does not predict production performance; manual accessibility checks cover the journey pages, not every page.

## 20. Git delivery

Branch: `chore/launch-readiness` (and small `fix/...` branches for in-scope integration fixes). Use [.github/pull_request_template.md](../.github/pull_request_template.md). Standing authorization: push feature branches, open PRs and merge eligible AgentForge development PRs within this scope after inspecting the actual diff, target branch, head SHA, review state, conflicts and CI for that exact revision; prefer squash; verify the merged state and record the merge SHA. Never force-push, rewrite history, self-approve a required review, bypass branch protection or weaken checks. If blocked, leave the PR open and report the blocker and next action; never report a pending PR as merged. Merging this work is not launching: no production deployment, paid resources, public distribution, domain purchase, DNS change, live billing, indexing switch, credential access or Coolify VPS access. Stop at the end of 14E; the Phase 14 exit-gate session follows only when the owner asks.

## 21. Completion and handoff report

`docs/planning/handoffs/<date>-14e-launch-readiness.md` from [TEMPLATE.md](../docs/planning/handoffs/TEMPLATE.md); update [docs/planning/current.md](../docs/planning/current.md) and [decisions.md](../docs/planning/decisions.md). Include: journey matrix (J01 to J18) and test classes with PASS, FAIL, BLOCKED, NOT RUN or NOT APPLICABLE and environment labels; run IDs, tested commit SHA and manifest paths; owner gates with current states; open blockers with the next action and owner; leftovers in the provider sandbox, if any; PR URLs and merge SHAs; recommended model for the Phase 14 exit-gate session; and the explicit statement that no public launch, domain purchase, live billing or public release occurred.

## 22. Session start instruction

> Read CLAUDE.md, prompts/SESSION-PROTOCOL.md, docs/planning/current.md, the latest handoff, prompts/14-commercial-saas-launch.md and prompts/14e-commercial-launch-readiness.md completely. Execute only 14E (next incomplete session step recorded in docs/planning/current.md): build and run the end-to-end sandbox journey with environment guards and real evidence, aggregate the acceptance gate test classes, prepare the owner gate register, launch checklist, launch and rollback runbook and go/no-go draft without marking any owner decision as approved, update docs and traceability, merge eligible in-scope PRs under the delivery policy, report results and stop at the phase boundary. Do not launch anything, buy a domain, change DNS, enable indexing, publish a public release or switch billing to live mode.
