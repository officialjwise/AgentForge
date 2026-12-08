# Phase 11: Forge Web and VS Code extension (phase overview and exit gate)

## 1. Header

| Field | Value |
|---|---|
| ID | 11 |
| Title | Forge Web and VS Code extension (phase overview and exit gate) |
| Status | **Planned** |
| Owner | Daniel Amoako Kodua, product owner, J-Wise Tech Solutions (final authority). Implementation by fresh Claude Code sessions under owner review. |
| Revision / date | 1.0, 2026-12-06; amended 2026-12-08 planning amendment (DEC-PAM-01 to DEC-PAM-36, SRS 0.8): subphase 11C (Platform Administration Console) added inside the Phase 11 gate |
| Parent phase | None (this is the phase overview) |
| Subphases | [11A: Shared design system and Forge Web console](11a-design-system-forge-web.md), [11B: VS Code extension](11b-vscode-extension.md), [11C: Platform Administration Console](11c-platform-administration-console.md) |
| Prerequisites | Hard: Phase 3 (identity and control plane), Phase 6 (ForgeCore, harness, CLI alpha), Phase 0A design tokens in `packages/ui`. Backbone: Phases 4, 5, 7, 8, 9 and 10 complete or their open gates recorded (the console surfaces their capabilities). |
| Estimated session count | 11A: 4 to 6 sessions (milestones M1 to M6). 11B: 2 to 4 sessions. 11C: 3 sessions. Gate verification: 1 session. Estimates, not commitments. |
| Environment class | Local macOS (primary, all TypeScript/React/Node work). Cloud acceptable for documentation-only reconciliation. No Linux lab work in this phase. |

This file owns the Phase 11 exit gate and the shared context for 11A, 11B and 11C. Implementation happens in the subphase files. A dedicated gate-verification session uses this file after both subphases are merged.

## 2. Objective and outcome

Phase 11 delivers the first authenticated interactive surfaces on top of the services built in Phases 3 to 10, as required by CLAUDE.md section 11: "Shared design system, organization console, project/artifact/diff/approval views, backend selector, automation, deploy and forensic case UI, extension with integrated chat/workspace actions, streamed terminal and browser previews."

When Phase 11 is complete, the following is true and backed by evidence:

1. A shared, accessible React component library exists, promoted from the Phase 0A tokens in `packages/ui` (`@agentforge/ui`). Forge Web, the extension webviews and later Forge IDE (Phase 12) use it. The public website in `apps/website` remains decoupled from the authenticated application.
2. Forge Web (`apps/web`) is a working authenticated engineering workspace: organization console, projects, runs, artifacts, diffs, approval inbox, backend selector, automations, deployments, security findings, forensic case UI, streamed terminal (xterm.js) and browser previews through scoped authenticated forwarding.
3. The Forge Extension (`apps/vscode-extension`) provides chat, task plans, workspace diff review, diagnostics, tests, approvals, security findings, deployment and evidence views inside VS Code, with secure webviews and private distribution.
4. Forge CLI, the REST API, Forge Web and the extension share the same versioned contracts and the same server-side permissions, policy decisions and audit records.
5. Every surface displays real execution status, pending permissions, token and cost usage, and incomplete evidence. Nothing shows a completed, verified or approved state that the server has not recorded.
6. No secret (provider keys, signing keys, long-lived tokens, service credentials) is present in any client bundle, webview, VSIX or browser storage.

The phase status stays **Planned** until a session starts it, **In progress** while subphases are open, **Implemented** when both subphases merge, and **Verified** only after the exit gate below passes with recorded evidence and owner review.

## 3. Dependency graph and repository prerequisites

```mermaid
flowchart TD
    T0A["0A: packages/ui design tokens"] --> S11A["11A: design system and Forge Web"]
    P3["3: identity, tenancy, authorization"] --> S11A
    P4B["4B: ForgeTerminal streaming"] --> S11A
    P5A["5A: policy and approval service"] --> S11A
    P6["6: harness, model gateway, CLI alpha"] --> S11A
    P6E["6E: ForgeBrowser and preview forwarding"] --> S11A
    P7A["7A: ForgeArtifacts"] --> S11A
    P8["8: findings and forensic cases"] --> S11A
    P9["9: deployments"] --> S11A
    P10["10: observability and automations"] --> S11A
    S11A -->|"M1 component library"| S11B["11B: VS Code extension"]
    P3 --> S11B
    P6 --> S11B
    S11A --> GATE["Phase 11 exit gate"]
    S11A -->|"M1 component library"| S11C["11C: Platform Administration Console (apps/admin)"]
    P3C["3C: administration API"] --> S11C
    S11C --> GATE
    S11B --> GATE
    GATE --> P12["12: Forge IDE"]
    S11A -.->|"tokens and components"| P14A["14A: website integration"]
```

11B needs only 11A milestone M1 (component library) and may run in parallel with later 11A milestones if Daniel approves. 14A may start after 11A (PHASE-INDEX refinement).

Verify, do not assume, before starting any Phase 11 session:

| Prerequisite | How to verify | If missing |
|---|---|---|
| `packages/ui` exports tokens (CSS custom properties and typed TS) | Read `packages/ui/package.json` `exports`, build it, check `apps/website` imports | Stop; record blocker; 11A M1 cannot start |
| Versioned contracts and generated client | `packages/contracts` (OpenAPI, event schemas) and `packages/sdk-typescript` exist, build, and pass contract-drift checks | Stop; Phase 3 gate is not met |
| OIDC identity, tenancy, permission matrix tests | Phase 3 tests pass locally; dev IdP runs via the documented compose file | Stop; record blocker |
| Run state machine and live activity stream | Phase 6B state machine and SSE endpoint documented in `docs/api/conventions.md` | Run views blocked |
| ForgeTerminal attach and stream API | Phase 4B handoff and contract | Terminal view shows capability unavailable |
| Preview forwarding | Phase 6E/7C handoff and contract | Preview view shows capability unavailable |
| Approvals bound to exact action | Phase 5A contract (action hash, expiry, nonce) | Approval inbox blocked |
| Artifacts, findings, cases, deployments, automations, observability APIs | Phases 7A, 8, 9, 10 handoffs | Corresponding view shows capability unavailable from the server capability endpoint |

A missing capability is never replaced by mock data in a production build. It renders an honest "capability unavailable" state and is recorded as **Blocked** in `docs/planning/implementation-status.md`.

## 4. Mandatory reading list

1. [CLAUDE.md](../CLAUDE.md) completely, especially section 1 (product surfaces, commercial SaaS ecosystem, Phase 0A brief), section 2 (welcome and navigation UX), section 3 (trust boundaries), section 5 (ForgeTerminal, ForgeBrowser, execution contract), section 6 (backend switching, automations), section 8 (evidence and privacy), sections 11 and 12.
2. [prompts/SESSION-PROTOCOL.md](SESSION-PROTOCOL.md), [prompts/MODEL-STRATEGY.md](MODEL-STRATEGY.md), [prompts/PHASE-INDEX.md](PHASE-INDEX.md).
3. [docs/planning/current.md](../docs/planning/current.md), [docs/planning/implementation-status.md](../docs/planning/implementation-status.md) and the latest handoff in [docs/planning/handoffs/](../docs/planning/handoffs/README.md).
4. ADRs: [ADR-0004 public website stack](../docs/adr/ADR-0004-public-website-stack.md), [ADR-0005 shared design tokens](../docs/adr/ADR-0005-shared-design-tokens.md), plus every ADR added in Phases 3 to 10 (see [docs/adr/README.md](../docs/adr/README.md)).
5. [docs/srs/SRS-AF-001.md](../docs/srs/SRS-AF-001.md) sections for `WAP`, `EXT`, `BRD`, `IDN`, `POL`, `TRM`, `BRW`, `ART`, `SEC`, `PRV`; [docs/traceability/matrix.md](../docs/traceability/matrix.md).
6. [docs/api/conventions.md](../docs/api/conventions.md), [docs/security/threat-model.md](../docs/security/threat-model.md), [docs/architecture/trust-domains.md](../docs/architecture/trust-domains.md), [docs/architecture/module-map.md](../docs/architecture/module-map.md).
7. Design: [docs/design/brand-guidelines.md](../docs/design/brand-guidelines.md), [docs/design/component-inventory.md](../docs/design/component-inventory.md), [docs/design/accessibility-plan.md](../docs/design/accessibility-plan.md), [docs/design/performance-budget.md](../docs/design/performance-budget.md).
8. Prior prompts: [03-identity-control-plane.md](03-identity-control-plane.md), [04b-forgeterminal-execution.md](04b-forgeterminal-execution.md), [05a-policy-approval-mcp-gateway.md](05a-policy-approval-mcp-gateway.md), [06-forgecore-ai-agents.md](06-forgecore-ai-agents.md), [06e-forgebrowser-web-tools.md](06e-forgebrowser-web-tools.md), [06f-cli-alpha-end-to-end.md](06f-cli-alpha-end-to-end.md), [07a-forgeartifacts.md](07a-forgeartifacts.md), [08b-cases-forensic-agent-reports.md](08b-cases-forensic-agent-reports.md), [10b-automations-integrations.md](10b-automations-integrations.md).

## 5. Recommended Claude Code model and effort

| Session | Model and effort | Reason | Lower-cost alternative | Escalation triggers |
|---|---|---|---|---|
| Gate verification (this file) | `opus`, effort `high` | Cross-surface parity, security and accessibility evidence review | `sonnet`, effort `high`, for documentation reconciliation only | Any permission parity failure or secret found in a client artifact: escalate to `fable` (explicit selection only) or `opus` at `xhigh` for the security review |

Start: `claude --model opus --effort high`, or inside a session `/model opus` then `/effort high`; confirm with `/effort status`. `opus` needs Claude Code v2.1.280 or later (`claude --version`, `claude update`). Fable is never the default, must be selected with `/model fable`, needs v2.1.321 or later and may bill to usage credits; confirm availability in your own `/model` picker. Plan entitlements are not assumed. This choice concerns the Claude Code session that builds AgentForge, not AgentForge's runtime providers (Phase 6A). See [MODEL-STRATEGY.md](MODEL-STRATEGY.md).

## 6. Environment and language/tooling matrix

| Work | Environment | Notes |
|---|---|---|
| Component library, Forge Web, extension, unit and component tests | Local macOS (M2, 8 GiB) | Node.js 22 LTS line and pnpm 10.28.0 as pinned in the root `package.json`; verify with `node --version` and `pnpm --version` |
| Local stack for end-to-end tests (API, IdP, PostgreSQL, NATS, harness with mocked provider, ForgeTerminal worker, Docker backend) | Local macOS with Docker | Start only the services the test needs; do not run the Linux lab VM, IDE builds or load tests at the same time on the 8 GiB host |
| Extension integration tests | Local macOS (VS Code test host) and hosted Linux CI (headless, virtual display) | Non-privileged CI only |
| Linux lab `agentforge-lab` | Not used in Phase 11 | Reserved for native Linux validation |
| Existing Hostinger KVM 4 / Coolify VPS | Never | Excluded from AgentForge entirely |

Verify every tool version at implementation time and pin in lockfiles. No `latest` tags.

**Hard boundaries (restated for every session):** no access of any kind to the existing Hostinger KVM 4 VPS running Coolify (no SSH, probes, installs, deployments, telemetry); no paid resources, purchases or subscriptions without explicit owner approval; no public deployment, public release, marketplace publication, domain purchase or live billing; no real secrets in the repository, prompts, chat, logs, fixtures or client bundles; no fabricated test results, metrics, screenshots, CI states, merge SHAs, certifications, customers or completion claims.

## 7. Scope and explicit exclusions

In scope for Phase 11 as a whole: everything listed in section 2, split between 11A and 11B.

Excluded:

- Forge IDE fork, branding, built-in extension bundling and signed desktop installers (Phase 12).
- Public website changes beyond consuming promoted tokens (Phase 14A); customer portal, billing and entitlements UI (Phase 14C).
- A browser-hosted code editor or remote workspace editor. CLAUDE.md allows one later "through a supported remote execution design"; it needs its own ADR and slice. Do not assume Electron features work in a browser.
- Graphical desktop interaction (ForgeComputer); planned as a later bounded slice (see 12B).
- New backend capabilities. Phase 11 consumes existing APIs. Small contract additions owned by an existing service (for example a stream-ticket endpoint) are allowed only with contract tests in the same PR; anything larger stops and is recorded as a blocker.
- Marketplace publication of the extension (Visual Studio Marketplace or public Open VSX) without explicit owner approval.

## 8. Phase-wide architecture and module boundaries

```mermaid
flowchart LR
    subgraph CLIENTS["Untrusted presentation clients"]
        CLI["Forge CLI"]
        WEBUI["Forge Web browser UI"]
        EXT["VS Code extension host"]
        WV["Extension webviews"]
    end
    WEBUI --> BFF["apps/web server: session BFF"]
    BFF --> API["API gateway and identity"]
    CLI --> API
    EXT --> API
    WV -->|"typed messages only"| EXT
    API --> POL["Policy and approval service"]
    API --> SVC["Runs, artifacts, cases, deployments, automations"]
    WEBUI -->|"stream ticket"| TGW["Terminal stream gateway"]
    EXT -->|"stream ticket"| TGW
    WEBUI -->|"sandboxed iframe"| PRV["Preview origin"]
```

Phase-wide rules:

- **Clients are untrusted presentation layers.** All authorization, tenant scoping, policy evaluation and approval binding happen server-side (Phases 3 and 5A). A client may fetch the current principal's capabilities to hide or disable controls, but hiding a control is never the enforcement.
- **Dependency direction:** `apps/*` depend on `packages/*`; packages never import from apps; `packages/ui` contains no data fetching, routing or contract types; `apps/website` must not import from `apps/web` or `apps/vscode-extension`. Enforce with lint import rules (for example ESLint `no-restricted-imports` or dependency-cruiser; choose and pin in 11A).
- **One contract source:** `packages/contracts` (OpenAPI, event JSON Schemas) and the generated `packages/sdk-typescript`. Clients map DTOs to local view models; they never extend or fork contract types.
- **Live data:** SSE for run activity, WebSocket only for the bidirectional terminal stream, per CLAUDE.md section 3. Browser and webview code never holds long-lived tokens; streams use short-lived, single-use, scope-bound stream tickets.
- **Previews:** application previews load from a separate sandboxed preview origin, never the console origin, never with control-plane credentials.
- **Same welcome catalog:** the quick-action catalog (CLAUDE.md section 2, Master Prompt section 5) is a typed contract shared by the Forge Web start page, the extension and Forge IDE (12B).

## 9. Functional and nonfunctional requirements (phase level)

Subphases carry the detailed requirement tables. Phase-level requirements (areas `FR-WAP-*`, `FR-EXT-*`, `FR-BRD-*`, `NFR-WAP-*`, `NFR-EXT-*`, `NFR-SEC-*`, `NFR-PRV-*`):

| Ref | Requirement | Verification |
|---|---|---|
| 11-P1 | The same action (start run, approve, deny, cancel, request deployment, export case) yields the same allow/deny decision and the same audit record shape from CLI, API, web and extension for each role in the Phase 3 permission matrix | Parity test suite, section 15 |
| 11-P2 | All clients use contracts generated from one OpenAPI/event schema revision; CI fails on drift | Contract-drift job |
| 11-P3 | Displayed run, approval and evidence states equal server states; no optimistic "completed" or "verified" | End-to-end assertions against server records |
| 11-P4 | WCAG 2.2 AA target on all Forge Web views and extension webviews; zero serious or critical automated violations on gate views; manual gaps documented | axe-based tests plus manual checklist |
| 11-P5 | No credentials in client artifacts | Secret scan of `apps/web` build output and the VSIX, plus code review of storage |
| 11-P6 | Website decoupling: `apps/website` builds and tests unchanged except for token version updates | Website CI job and import-rule check |

## 10. Contracts, versioning and compatibility (phase level)

- REST: versioned routes (`/v1/...`), typed error `code`, correlation ID, cursor pagination, idempotency keys on side effects, per [docs/api/conventions.md](../docs/api/conventions.md).
- Events: an envelope with `schema_version`, `event_id`, `sequence`, `tenant_id` (server-derived), `run_id`, `type`, `occurred_at`. Clients render unknown event types as a generic "unsupported event (type, version)" row, never crash or drop silently.
- New small contracts Phase 11 may add to owning services: `GET /v1/me/capabilities`, stream-ticket issuance for terminal sessions, preview-session issuance, and the `QuickActionDefinition` catalog. Each needs an OpenAPI change, generated client update and contract tests in the same PR.
- Compatibility: clients declare a supported contract range; the server signals deprecation via headers documented in the conventions; the extension shows a clear "update required" state when its range is unsupported.

## 11. Security, privacy and trust boundaries (phase level)

| STRIDE | Threat | Required control |
|---|---|---|
| Spoofing | Stolen web session or stream ticket | HttpOnly Secure cookies via BFF, short ticket TTL, single use, bound to principal, tenant and resource |
| Tampering | Client edits approval arguments or run IDs | Server binds approval to the exact action hash, expiry and nonce (5A); IDs never authorize |
| Repudiation | User denies approving a deployment | Server-side audit with actor, session, client type and version (client type labeled as self-reported) |
| Information disclosure | Cross-tenant data via caches, logs, terminal output, previews | Tenant-scoped caches, redaction (4B), preview origin isolation, no secrets in client storage |
| Denial of service | Event floods, huge diffs, terminal bursts | Bounded buffers, virtualization, backpressure, server rate limits |
| Elevation of privilege | UI-only checks, webview message injection, XSS from model or repository content | Server enforcement, strict CSP, sanitization, typed and validated webview messages |

Privacy: show users what workspace content leaves their machine (extension), respect ignore and secret-exclusion rules, minimize telemetry (none by default without owner policy).

## 12. Evidence, audit and forensic impacts

Clients create no evidence themselves. Consequential actions are recorded server-side with actor, tenant, client type and version, correlation and trace IDs, and the approval or policy decision ID. Reading sensitive evidence or case data is audited. Forge Web and the extension display evidence coverage honestly (missing sensors, unsupported backends, sequence gaps, unverified signatures) and never present agent claims as independently verified facts.

## 13. Ordered implementation (subphase order)

1. 11A M1: promote tokens into the shared component library (`packages/ui`), ADR, tests.
2. 11A M2 to M5: Forge Web shell, auth BFF, runs, approvals, diffs and artifacts, terminal and previews, backends, automations, deployments, cases, findings, organization console and audit.
3. 11B: VS Code extension (may start after 11A M1).
3a. 11C: Platform Administration Console (after 3C and 11A M1). A separate application; it shares the design system and nothing else with Forge Web. The organization console in 11A is the customer's own administration and is unchanged.
4. 11A M6 and gate session: cross-surface parity suite, accessibility and UX tests, client secret scans, documentation, owner review.

## 14. Error handling, retry, concurrency and recovery (phase level)

Typed error codes drive UI states (`unauthenticated`, `forbidden`, `not_found`, `conflict`, `rate_limited`, `capability_unavailable`, `budget_exceeded`, `approval_expired`, `server_error`); never parse error message text. Mutations carry idempotency keys and are not blindly retried. Streams resume from the last acknowledged sequence. Every view has loading, empty, error, permission-denied and capability-unavailable states.

## 15. Test plan for the exit gate

| Suite | Content | Label |
|---|---|---|
| Permission parity | For each role (org admin, project maintainer, developer, reviewer, security analyst, forensic investigator, viewer, as defined in Phase 3) run representative actions through CLI, API, Forge Web (Playwright) and the extension (VS Code test host); assert identical decision and audit fields | Live local stack, mocked model provider |
| Contract parity | Generated clients compiled against the same schema revision; drift check | CI |
| End-to-end workflow | On an authorized synthetic repository: start a task from web and from the extension, view plan, approve, watch real terminal output, open the app preview, review the diff, approve PR creation (Phase 5 sandbox GitHub or mocked Git provider, labeled), inspect evidence coverage | Live local stack; provider calls mocked unless owner-approved credentials exist and are labeled |
| Accessibility and UX | Automated axe checks, keyboard-only walkthroughs, screen reader spot checks (VoiceOver on macOS), task-completion scenarios for each flow | Local |
| No secrets in client | Secret scanner over `.next` output and the VSIX; grep for token storage in `localStorage`, `sessionStorage`, IndexedDB and webview state | CI and local |

Record each result as PASS, FAIL, BLOCKED, NOT RUN or NOT APPLICABLE with the exact command and exit status.

## 16. Reproducible commands

Placeholders until the scripts exist; the subphase that creates a script must make it real and update this list.

```bash
pnpm install
pnpm check                                   # existing root checks
pnpm --filter @agentforge/ui test            # added in 11A M1
pnpm --filter @agentforge/web build          # added in 11A
pnpm --filter @agentforge/web test:e2e       # added in 11A
pnpm --filter @agentforge/vscode-extension test   # added in 11B
pnpm test:parity                             # placeholder: gate parity suite, added in 11A M6 or the gate session
```

## 17. CI, documentation and traceability updates

Add CI jobs for `packages/ui`, `apps/web` and `apps/vscode-extension` (build, lint, typecheck, unit, accessibility, secret scan of build output, contract drift); pin actions by commit SHA; least-privilege tokens; no secrets exposed to untrusted PRs. Update [docs/traceability/matrix.md](../docs/traceability/matrix.md) with concrete `WAP`, `EXT`, `BRD` IDs, [docs/architecture/module-map.md](../docs/architecture/module-map.md), [docs/design/component-inventory.md](../docs/design/component-inventory.md), [CHANGELOG.md](../CHANGELOG.md) and [docs/planning/implementation-status.md](../docs/planning/implementation-status.md).

## 18. Phase 11 exit gate and acceptance criteria

**Exit gate (CLAUDE.md section 11, verbatim in substance):** CLI/API/web/extension share contracts and permissions; real end-to-end workflow, accessibility and UX tests, no secrets in client.

Gate checklist (all PASS with recorded evidence, or the gate stays open):

- [ ] Contract parity: CLI, API, web and extension built from one schema revision; drift check PASS.
- [ ] Permission parity suite PASS for every role and representative action; audit records identical in shape.
- [ ] Real end-to-end workflow PASS on a synthetic authorized repository, with real process execution, real streamed terminal output and real preview; provider mocks labeled.
- [ ] Accessibility: zero serious or critical automated violations on gate views; manual keyboard and screen reader results and gaps documented against WCAG 2.2 AA.
- [ ] UX tests: loading, empty, error, denied, unavailable, budget and approval states verified for each flow.
- [ ] No secrets in client artifacts: scans PASS; storage review recorded.
- [ ] Platform Administration Console (11C, DEC-PAM-10): separate origin, realm and sessions; absent from customer bundles and the reverse; per-role end-to-end suite equals the platform matrix with denied actions refused by the API; every panel backed by an implemented service or operator port, or stating "not yet available"; no fabricated operational data; accessibility and security results recorded.
- [ ] `apps/website` unaffected except token updates; its CI PASS.
- [ ] Docs, traceability, ADRs and handoff updated; owner review recorded.

Definition of done follows CLAUDE.md section 12: a feature is not complete merely because a UI exists.

## 19. Review, rollback and known limitations

Review: owner review of the console and extension on the local stack; independent review of the auth BFF, stream tickets and webview security. Rollback: each subphase PR reverts independently; contract additions are additive and versioned. Known limitations to record honestly: English only (localization-ready), no browser-hosted editor, ForgeComputer not included, extension distributed privately only, capabilities whose backend gate is open shown as unavailable.

## 20. Git delivery

Branches: `feat/forge-web-design-system`, `feat/forge-web-console-<milestone>`, `feat/vscode-extension`, `chore/phase-11-gate`. Use [.github/pull_request_template.md](../.github/pull_request_template.md). Delivery policy: Daniel grants standing authorization to push feature branches, open PRs and merge all eligible AgentForge development PRs within the authorized session scope. Before merging, inspect the actual diff, target branch, head SHA, review state, conflicts and CI for that exact revision; run relevant checks; prefer squash for a coherent slice; verify the merged state and record the merge SHA. Never force-push, rewrite history, self-approve a required independent review, bypass branch protection or weaken checks. If blocked, leave the PR open and report the exact blocker and next action. Never report a pending PR as merged. This authorization covers AgentForge development only; it grants no production deployment, paid resources, public distribution, credential access or Coolify VPS access, and does not weaken the product's customer-repository approval model. Stop at the phase boundary; do not start Phase 12.

## 21. Completion and handoff report

Write `docs/planning/handoffs/<date>-phase-11-gate.md` from [TEMPLATE.md](../docs/planning/handoffs/TEMPLATE.md) and update [docs/planning/current.md](../docs/planning/current.md): gate checklist with PASS/FAIL/BLOCKED per item, exact commands and exit codes by environment, evidence paths (for example `docs/evidence/phase-11/`), parity matrix results, accessibility gaps, secrets scan results, PR URLs and merge SHAs, open risks, owner decisions requested, the recommended model for Phase 12A and the exact next-session instruction.

## 22. Session start instruction

> Read CLAUDE.md, prompts/SESSION-PROTOCOL.md, docs/planning/current.md, the latest handoff and prompts/11-web-vscode-extension.md completely. Execute only the Phase 11 exit-gate verification (11A and 11B must already be merged): run the parity, end-to-end, accessibility and client-secret suites, record real evidence, fix in-scope defects, update docs and traceability, merge eligible in-scope PRs under the delivery policy, report results and stop at the phase boundary.
