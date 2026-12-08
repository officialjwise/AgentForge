# 11C: Platform Administration Console

| Field | Value |
|---|---|
| ID | 11C |
| Title | Platform Administration Console (`apps/admin`) |
| Status | **Planned** |
| Owner | Daniel Amoako Kodua (product owner), J-Wise Tech Solutions |
| Revision | 1.0, 2026-12-08 (planning amendment DEC-PAM-01 to DEC-PAM-36; SRS-AF-001 version 0.8) |
| Parent phase | [Phase 11 overview and exit gate](11-web-vscode-extension.md). 11C is inside the Phase 11 gate (DEC-PAM-10) |
| Prerequisites | 3C merged (administration API). 11A milestone M1 merged (shared design system and component library). For each panel: the phase that implements its operator port (see section 8); a panel whose port is not merged is shown as "not yet available" and is not built against a mock presented as real |
| Estimated sessions | 3 (1: application shell, staff sign-in, step-up, navigation, governance panels; 2: tenant administration, configuration, AI operations, security and fleet panels as their ports exist; 3: accessibility, end-to-end and security validation, gate evidence) |
| Environment class | Local macOS with Docker Compose (PostgreSQL, NATS, identity provider with the staff realm); hosted Linux CI. No Linux lab. No cloud |

## Binding boundaries

- Never access the Hostinger KVM 4 / Coolify production VPS. The console is not deployed anywhere in this phase; local preview only.
- No paid resources, no VPN or access-proxy subscription, no hardware security keys.
- **No fabricated operational data.** Every number, status and list on every panel comes from an implemented service or operator port. A panel without a merged backend says so; it shows no sample tenants, invented incidents, placeholder charts or synthetic uptime. Test fixtures appear only in tests and in a development mode that is labelled on every screen.
- The console never edits a prompt, model configuration, routing profile or agent manifest in place. It activates, stages, disables and rolls back approved versions ([ADR-0018](../docs/adr/ADR-0018-platform-configuration-and-versioned-activation.md)).
- The console shows operational metadata and aggregates. It has no view of tenant content, evidence content or secrets, and no "log in as customer" function.
- Synthetic staff and virtual authenticators only. No real personal data.
- No fabricated results. Record actual outputs, exit codes and commit SHAs.

## 1. Objective and outcome

Give platform staff a usable, accessible interface to the administration API that 3C built, without weakening any boundary that API enforces. When 11C is done:

- `apps/admin` is a separate Next.js application on the shared design system, with its own origin, staff-realm sign-in, sessions and token audience, and an independent build and release.
- It is absent from every customer bundle and shares no cookie, session or storage with Forge Web, the customer portal or the public website.
- Every mutating action shows its label (`routine`, A, B or C), asks for step-up, requires a reason where the label does, and shows the approval, cooling-off and review state that the API returns.
- Governance panels (approvals inbox, single-operator actions awaiting review, access review, audit search) and the panels for each merged operator port work against the real API.
- The console meets WCAG 2.2 AA as a target, with automated results and documented manual gaps.

## 2. Dependency graph and repository prerequisites

```mermaid
flowchart LR
  P3C["3C administration API"] --> S1["11C.1 Shell, staff sign-in, step-up, navigation, governance panels"]
  P11A["11A design system (M1)"] --> S1
  S1 --> S2["11C.2 Panels per merged operator port"]
  P6A["6A model and provider activation port"] -.-> S2
  P7B["7B agent manifest port"] -.-> S2
  P5A["5A policy and tool registry"] -.-> S2
  P4D9C["4D backends; 9C-5 fleet ports"] -.-> S2
  P6B["6B run and workspace operations"] -.-> S2
  P8A["8A security operations and coverage"] -.-> S2
  P10A["10A monitored signals"] -.-> S2
  S2 --> S3["11C.3 Accessibility, end-to-end, security validation"]
  S3 --> GATE{"Phase 11 exit gate"}
  S3 -.->|"hardened and verified in"| P13["13 M9"]
```

Dashed edges are per-panel dependencies, not prerequisites of 11C as a whole.

Verify before starting:

- The administration OpenAPI document and generated client from 3C; the matrix source and its labels.
- The 11A component library, tokens, application shell patterns and test setup actually in the repository.
- Which operator ports are merged. Write the list into the handoff; it decides which panels are built and which state "not yet available".
- The identity provider's staff realm and the virtual-authenticator test setup from 3C.
- `docs/adr/README.md` for the next free ADR number.

## 3. Mandatory reading

[CLAUDE.md](../CLAUDE.md) (sections 1, 2 welcome and navigation UX, 3, 12), [SESSION-PROTOCOL.md](SESSION-PROTOCOL.md), [MODEL-STRATEGY.md](MODEL-STRATEGY.md), [docs/planning/current.md](../docs/planning/current.md), the latest handoff, [Phase 11 overview](11-web-vscode-extension.md), [11A prompt](11a-design-system-forge-web.md), [3C prompt](03c-platform-administration-foundation.md), [platform administration record](../docs/security/platform-administration.md), [ADR-0016](../docs/adr/ADR-0016-administration-surface-and-api-boundary.md), [ADR-0018](../docs/adr/ADR-0018-platform-configuration-and-versioned-activation.md), [threat model](../docs/security/threat-model.md) (TH-14, TH-15, TH-19), [SRS-AF-001](../docs/srs/SRS-AF-001.md) section 10.35, NFR-ADM-002 and NFR-ADM-004.

## 4. Claude Code model and effort

| Item | Recommendation |
|---|---|
| Model | `sonnet` for panels on established patterns; `opus` for the shell, session handling, step-up and approval flows |
| Effort | `high` |
| Reason | Mostly interface work on an existing API and design system; the session and approval flows are security-relevant. |
| Escalation triggers | Any need to hold a token in a place the browser's scripts can read; any panel that would need data the operator port does not return; a design that would show content: stop and surface. |
| Start | `claude --model opus --effort high` for session 1; `/model sonnet` for panel work. |

[MODEL-STRATEGY.md](MODEL-STRATEGY.md) wins if newer.

## 5. Environment and tooling matrix

| Component | Environment | Verify at implementation time |
|---|---|---|
| `apps/admin` | Local Next.js development and production build | Framework and React versions pinned as in 11A; strict TypeScript |
| Shared design system | `packages/ui` (or the 11A path) | Components used as published; no copies |
| Administration API | Local second process from 3C | Generated client only; no hand-written fetch to undocumented routes |
| Staff sign-in | Local identity provider, staff realm | Authorization code with PKCE; tokens held server-side; virtual authenticator in tests |
| End-to-end and accessibility tests | Playwright, axe | Viewports 1440, 1024, 768 and 390; keyboard paths |
| Linux lab, cloud | Not used | Not applicable |

Memory on the 8 GiB Mac: do not run the admin build, the Forge Web build and the identity provider at the same time as the lab VM.

## 6. Scope and explicit exclusions

In scope: the application; staff sign-in and step-up; navigation by role; governance panels; tenant administration; configuration, flags and maintenance mode; and one panel per merged operator port.

Excluded: any new backend capability (a missing port is built in its owning phase, not here); the production access mechanism and deployment (OD-20, Phase 13 M9); customer-facing surfaces; support ticketing (14B), refunds and plans (14C), release management (14D), whose panels are added by those phases in this application; mobile-first layouts beyond responsive behaviour that keeps every function usable.

## 7. Architecture and module boundaries

- `apps/admin` depends on the shared design system and the generated administration client. It does not depend on `apps/web` or any customer client, and nothing depends on it. An import-boundary rule enforces both directions.
- Tokens stay on the server side of the application (a backend-for-frontend with an encrypted, `HttpOnly`, `SameSite=Strict`, host-only session cookie). No token is reachable from browser script.
- Strict content security policy with no inline script, no third-party script and no third-party analytics. Frame embedding is denied.
- Authorization is the API's. The console hides what a role cannot do for clarity, and never treats hiding as a control.
- Each panel declares the operator port it uses. The build lists panels and their ports; a panel without a merged port renders the "not yet available" state with the owning phase.

## 8. Requirements

| Local ID | Requirement | SRS | Backed by |
|---|---|---|---|
| 11C-F01 | Separate application, origin, staff-realm sign-in, sessions and audience; independent build and release; absent from customer bundles | FR-ADM-001, NFR-ADM-002 | 3C |
| 11C-F02 | Step-up prompt for every mutating action; the action label and its consequences shown before confirmation; mandatory reason where required | FR-ADM-004, FR-ADM-007 | 3C |
| 11C-F03 | Approvals inbox; propose, approve, reject and cancel; cooling-off countdown from the API; single-operator decisions marked as such; retrospective-review list | FR-ADM-007, FR-ADM-026 | 3C |
| 11C-F04 | Staff, roles and grants: propose, approve, expiry, access review; self-actions unavailable and refused by the API | FR-ADM-003, FR-ADM-005, FR-ADM-006 | 3C |
| 11C-F05 | Audit search and export over the platform audit trail, with chain and anchor status as the API reports it | FR-ADM-009, FR-ADM-029 | 3C |
| 11C-F06 | Organizations and users (operational metadata): suspend, reinstate, disable, revoke sessions; MFA reset as class C | FR-ADM-014, FR-ADM-015 | 3C |
| 11C-F07 | Delegated access and break-glass: list of live grants, request and approval flow, notification state; no content viewer in the console | FR-ADM-012, FR-ADM-013 | 3C |
| 11C-F08 | Configuration, flags, maintenance mode and announcements with revision history and rollback | FR-ADM-016, FR-ADM-017 | 3C |
| 11C-F09 | Protective controls: one place listing every registered class A control, its state, who used it and its governed reversal | FR-ADM-028 | 3C, then each registering phase |
| 11C-F10 | AI operations: models, providers and routing profiles; stage, activate, disable, roll back approved versions; version and hash shown | FR-ADM-019 | 6A |
| 11C-F11 | Agent manifests and prompts: stage, activate, roll back approved versions; no editor | FR-ADM-020 | 7B |
| 11C-F12 | Security operations: policy defaults, tool-registry approvals and drift re-approval, abuse and incident queues | FR-ADM-023 | 5A, 8A |
| 11C-F13 | Backends and fleet: capability and coverage reports with the six coverage values shown separately, pools, cordon, drain, ceilings | FR-ADM-021 | 4D, 9C-5 |
| 11C-F14 | Runs and workspaces (operational metadata): inspect, cancel, quarantine with reason | FR-ADM-022 | 6B |
| 11C-F15 | Evidence operations view: vault health, ingestion lag, coverage by backend, verification results, custody metadata; no evidence content (Should) | FR-ADM-024 | 3C, 8A |
| 11C-F16 | Platform overview built only from real monitored signals (Should) | FR-ADM-025 | 10A |
| 11C-F17 | Cost and margin views for the Finance Administrator role | FR-COM-012 | 9C-5, 14C |
| 11C-F18 | A panel without a merged port shows "not yet available" with the owning phase and no data | FR-ADM-001 | none |
| 11C-N01 | WCAG 2.2 AA as the target: automated checks pass, keyboard operation of every flow, visible focus, reduced motion; manual gaps documented | NFR-ADM-004 | |
| 11C-N02 | No token, secret or tenant content in browser storage, logs, URLs or error pages | NFR-ADM-002, NFR-PRV-002 | |
| 11C-N03 | No network request to any origin other than the console's own backend and the identity provider | NFR-ADM-002 | |
| 11C-N04 | Dark and light themes from the shared tokens; no horizontal overflow at 390 px for any function | 11A NFRs | |

## 9. Contracts, domain model, serialization and versioning

- The only API contract is the administration OpenAPI document from 3C and the operator ports added by later phases. 11C adds no route. If a panel needs a field the port does not return, the change is made in the owning module with its own tests.
- The panel registry (panel identifier, required role verbs, operator port, owning phase, state `available | not_yet_available`) is typed and is the single source for navigation and for the build report.
- Client and API versions are checked at start-up; an incompatible API version shows an explicit state.

## 10. Security, privacy and trust boundaries

| STRIDE | Threat | Mitigation |
|---|---|---|
| Spoofing | Session theft from the browser (TH-14) | Server-held tokens; `HttpOnly`, `SameSite=Strict` cookie; short sessions; step-up for every mutation |
| Tampering | Cross-site request forgery; script injection through operator-visible strings such as organization names | Same-site cookies and anti-forgery tokens; output encoding by the framework; strict content security policy; no HTML rendering of tenant-supplied strings |
| Repudiation | An action without a reason or approval | The API refuses; the console cannot bypass |
| Information disclosure | Content or secrets shown, cached or logged (TH-15) | Ports return metadata only; no content viewer; `no-store` on responses; error pages without payloads |
| Denial of service | A panel that hides a failing control | Protective controls and their state are always visible; API errors are shown, not swallowed |
| Elevation of privilege | Hidden control re-enabled in the browser | Authorization is server-side; negative end-to-end tests call the API directly with each role |

Tenant-supplied strings (names, labels) are untrusted input on every panel.

## 11. Evidence, audit and forensic impacts

The console creates no audit record itself; every record is written by the API. The evidence operations view shows health and counts only. The coverage display keeps the six values separate and never shows one grade. The audit panel reports chain and anchor status exactly as the API returns it, including an unanchored interval.

## 12. Ordered implementation steps

1. Read 11A and 3C outputs; list merged operator ports; write the panel registry.
2. Application skeleton, backend-for-frontend, staff sign-in with PKCE, session, sign-out, content security policy, import-boundary rules.
3. Step-up and the shared mutation flow (label, reason, confirmation, approval state).
4. Governance panels (11C-F03 to 11C-F05).
5. Tenant administration, delegated access and break-glass panels (11C-F06, 11C-F07).
6. Configuration and protective controls (11C-F08, 11C-F09).
7. Panels for each merged port (11C-F10 to 11C-F17); "not yet available" for the rest.
8. Accessibility pass, responsive pass with real screenshots, end-to-end suite per role, security checks.
9. Documentation, traceability, gate evidence.

## 13. Error handling, retries, idempotency, concurrency, performance and recovery

- Mutations carry the API's idempotency key; a retry after a network error never repeats an action.
- Stale views: approval and grant lists show the server's state after every mutation and refuse an action on a stale revision.
- An API or identity-provider outage shows an explicit state; nothing is cached to stand in for live data.
- Lists use the API's cursor pagination; no unbounded fetch.

## 14. Test plan

| Level | Tests | Label |
|---|---|---|
| Unit and component | Mutation flow states; panel registry; "not yet available" rendering | Local and CI |
| End-to-end per role | For each of the nine roles: visible navigation equals the matrix; each allowed flow completes; each denied action is refused by the API when called directly | Local identity provider with virtual authenticator; synthetic staff |
| Approval flows | Class A with reason; class B dual and single-operator with countdown and cancellation; class C refused with one operator | Local |
| Security | No token in browser storage or URLs; content security policy violations fail the test; no third-party request; cross-site request forgery attempt refused; injection strings in tenant-supplied names rendered inert | Local and CI |
| Bundle | Customer applications contain no administration route or client; `apps/admin` contains no customer client | CI |
| Accessibility | axe on every panel; keyboard-only run of every flow; reduced motion | Local and CI; manual gaps recorded |
| Visual | Screenshots at 1440, 1024, 768 and 390 px in dark and light | Local |
| No fabricated data | A scan of the built application finds no fixture identifiers outside test and labelled development mode | CI |

## 15. Reproducible commands (placeholders until scripts exist)

```bash
pnpm install --frozen-lockfile
docker compose -f infrastructure/docker/compose.dev.yaml up -d postgres nats
docker compose -f infrastructure/docker/compose.dev.yaml --profile identity up -d keycloak
pnpm --filter @agentforge/admin lint
pnpm --filter @agentforge/admin typecheck
pnpm --filter @agentforge/admin build
pnpm --filter @agentforge/admin test
pnpm --filter @agentforge/admin test:e2e
pnpm --filter @agentforge/admin test:a11y
pnpm check
```

## 16. CI, documentation and traceability updates

- CI: an `admin` job (lint, typecheck, build, unit, bundle-boundary check, fixture scan); end-to-end with the identity provider only if reliable on hosted runners, otherwise labelled NOT RUN in CI and run locally.
- Docs: `apps/admin/README.md` (run instructions, panel registry, known limitations), `docs/security/platform-administration.md` (console status), `docs/architecture/module-map.md`, `docs/security/threat-model.md` (11C slice), `DEVELOPMENT.md`, `CHANGELOG.md`, `docs/traceability/matrix.md`, `docs/planning/implementation-status.md`, `docs/planning/deferred-capabilities.md` (each panel not built, with its owning phase).

## 17. Acceptance criteria and definition of done

- [ ] `apps/admin` builds and runs locally with staff sign-in and step-up; tokens are never reachable from browser script (11C-F01, 11C-F02, 11C-N02).
- [ ] Bundle-boundary checks pass in both directions (11C-F01).
- [ ] The per-role end-to-end suite passes: navigation equals the matrix and denied actions are refused by the API (section 14).
- [ ] Governance, tenant administration, delegated access, configuration and protective-control panels work against the real API (11C-F03 to 11C-F09).
- [ ] Each remaining panel is either working against a merged port or shows "not yet available" with its owning phase, and is recorded in the deferred register (11C-F10 to 11C-F18).
- [ ] The fixture scan finds no fabricated operational data in the built application.
- [ ] Coverage is shown as six separate values wherever it appears.
- [ ] Accessibility results are recorded with manual gaps; screenshots at four widths and both themes are inspected and one refinement pass is done.
- [ ] Security tests pass (content security policy, storage, third-party requests, request forgery, injection).
- [ ] Nothing was deployed. Traceability, changelog and handoff are updated.

## 18. Review, rollback and known limitations

- Review focus: session handling; the shared mutation flow; every place a tenant-supplied string is rendered; the panel registry against merged ports.
- Rollback: the application is independent; removing it affects no customer surface and no API.
- Known limitations to state: the console is not deployed and its production access mechanism is undecided (OD-20); panels for unmerged ports are placeholders that say so; hardening and penetration testing are Phase 13 M9.

## 19. Owner decisions to surface

OD-20 (access mechanism). The component-library ADR from 11A if the console needs a component it lacks. Visual review of the console by Daniel.

## 20. Git delivery

Branch `feat/platform-administration-console`. Use the PR template with requirement IDs and results labelled by environment. Delivery policy: inspect the actual diff, target, head SHA, reviews, conflicts and CI for that revision; run checks; prefer squash; verify the merge and record the SHA. No force-push, history rewrite, self-approval of a required review, protection bypass or weakened checks. If blocked, leave the PR open and report the blocker and next action. Never report a pending PR as merged. Stop at the 11C boundary.

## 21. Completion and handoff report

Write `docs/planning/handoffs/<YYYY-MM-DD>-phase-11c-platform-administration-console.md` from [TEMPLATE.md](../docs/planning/handoffs/TEMPLATE.md); update [current.md](../docs/planning/current.md) and [implementation-status.md](../docs/planning/implementation-status.md). Record files changed, requirement IDs, commands with exit codes, the panel registry with each panel's state and port, accessibility results and gaps, screenshot paths, blocked items, owner decisions, PR URL and merge SHA, and the next step: the [Phase 11 gate session](11-web-vscode-extension.md).

## 22. Session start instruction

> Read CLAUDE.md, prompts/SESSION-PROTOCOL.md, docs/planning/current.md, the latest handoff, prompts/11-web-vscode-extension.md, docs/security/platform-administration.md and prompts/11c-platform-administration-console.md completely. Execute only 11C: the separate `apps/admin` console on the shared design system, against the 3C administration API and the operator ports that are actually merged. Show no fabricated operational data: a panel without a merged port states "not yet available". Add no backend capability, edit no prompt or manifest in place, show no tenant content. Use local services, synthetic staff and virtual authenticators, validate with real browser, accessibility and security checks, document actual results, merge eligible in-scope PRs under the delivery policy and stop at the 11C boundary for the Phase 11 gate review.
