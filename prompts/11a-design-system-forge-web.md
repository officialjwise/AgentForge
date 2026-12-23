# 11A: Shared design system and Forge Web console

> Phase 5 dependency. Read [5D](05d-connectors-and-plugins.md). Implement the [Plugins and repository flows](../docs/planning/handoffs/phase-3d-plugins-and-repositories.md) using the shared catalogue and approved Session 4 designs.

## 1. Header

| Field | Value |
|---|---|
| ID | 11A |
| Title | Shared accessible design system and Forge Web engineering console |
| Status | **Planned** |
| Owner | Daniel Amoako Kodua, product owner, J-Wise Tech Solutions. Implementation by Claude Code sessions under owner review. |
| Revision / date | 1.2, 2026-12-07 (SRS 0.5 board view and activity feed, FR-WAP-005 and FR-WAP-006, DEC-WEB-02; 1.1: SRS 0.3 work tracking and collaboration references, DEC-0B-17; 1.0: 2026-12-06) |
| Parent phase | [Phase 11 overview and exit gate](11-web-vscode-extension.md) (also read it) |
| Prerequisites | 0A (`packages/ui` tokens), 3, 4B, 5A, 6 (including 6E), 7A; 8, 9 and 10 for the views that surface their capabilities |
| Estimated session count | 4 to 6 sessions, one milestone (M1 to M6) per session where possible. Estimate, not a commitment. |
| Environment class | Local macOS (primary). Cloud acceptable only for M1 work that needs no local services. No Linux lab. |

This subphase is delivered as six ordered milestones. Each milestone is an independently reviewable PR. A session executes the next incomplete milestone recorded in `docs/planning/current.md` unless Daniel names one.

## 2. Objective and outcome

Build two things:

1. **A shared accessible component library** promoted from the Phase 0A design tokens in `packages/ui` (`@agentforge/ui`). It serves Forge Web, the VS Code extension webviews (11B) and Forge IDE surfaces (12B). The public marketing site in `apps/website` stays decoupled: it may keep using tokens, and may use presentational components only if the ADR allows, but it never depends on the console application, its contracts or its data layer.
2. **Forge Web** in `apps/web`, the authenticated organization and engineering workspace, distinct from `apps/website`. It provides an organization console, projects, runs, artifacts, diffs, an approval inbox, a backend selector, automations, deployments, security findings, a forensic case UI, a streamed terminal (xterm.js) and browser previews through scoped authenticated forwarding.

Outcome when done: a developer signs in through OIDC, selects an organization and project, starts a run from the start page (quick-action catalog) or a project, sees the real run state, plan, tool calls, terminal output, token and cost usage and evidence coverage live, approves or denies pending actions bound to exact arguments, reviews diffs and artifacts, opens a live preview of the app under test in an isolated origin, and inspects deployments, automations, findings and forensic cases, all against real services on the local stack. The UI meets WCAG 2.2 AA targets with documented manual gaps and contains no secrets.

## 3. Dependency graph and repository prerequisites

```mermaid
flowchart TD
    M1["M1: component library and ADR"] --> M2["M2: shell, OIDC BFF, navigation, start page"]
    M2 --> M3["M3: runs, approvals, diffs, artifacts"]
    M3 --> M4["M4: terminal stream and previews"]
    M3 --> M5["M5: backends, automations, deployments, findings, cases, org console"]
    M4 --> M6["M6: validation, evidence, docs"]
    M5 --> M6
    UI0A["0A: packages/ui tokens"] --> M1
    P3["3: OIDC, tenancy, permissions"] --> M2
    P6B["6B: run state machine and SSE"] --> M3
    P5A["5A: approvals bound to actions"] --> M3
    P7A["7A: artifacts and revisions"] --> M3
    P4B["4B: ForgeTerminal attach"] --> M4
    P6E["6E and 7C: preview forwarding"] --> M4
    P8["8, 9, 10: findings, cases, deploy, automations"] --> M5
```

Inspect before writing code (record findings in the session plan):

- `git status`, current branch, `docs/planning/current.md`, latest handoff, open PRs.
- `packages/ui`: actual `package.json` name, `exports`, token file names, CSS custom property names, TS token export shape, theme mechanism (dark-first, warm-neutral light), fonts (Inter and JetBrains Mono under SIL OFL 1.1, as recorded in `THIRD_PARTY_NOTICES.md`).
- `apps/website`: how it imports tokens, Tailwind CSS v4 configuration, test setup (Vitest, Playwright). Do not break it.
- `packages/contracts` and `packages/sdk-typescript`: OpenAPI revision, event schemas, generator command, whether `GET /v1/me/capabilities`, terminal stream tickets and preview sessions already exist.
- Phase 3 dev IdP (compose file path, realm/client configuration, test users), permission matrix and role names.
- Phase 6B event names and run state enum; Phase 4B terminal frame protocol; Phase 6E/7C preview forwarding route and origin model; Phase 5A approval request schema.
- The root `package.json` scripts (`pnpm check` currently runs format check, lint, typecheck, test and build) and `.github/workflows/ci.yml`.

If an expected contract is absent, do not invent its shape in the client. Either add it to the owning service with contract tests in the same PR (small additions only) or record a blocker and render "capability unavailable".

## 4. Mandatory reading list

1. [CLAUDE.md](../CLAUDE.md) completely; focus on section 1 (Forge Web surface, Phase 0A token reuse), section 2 (welcome and navigation UX, artifact preview rules), section 3, section 5 (ForgeTerminal, ForgeBrowser, execution contract), section 6, section 8 (privacy) and section 12.
2. [SESSION-PROTOCOL.md](SESSION-PROTOCOL.md), [MODEL-STRATEGY.md](MODEL-STRATEGY.md), [PHASE-INDEX.md](PHASE-INDEX.md), the [Phase 11 overview](11-web-vscode-extension.md).
3. [docs/planning/current.md](../docs/planning/current.md), latest handoff in [docs/planning/handoffs/](../docs/planning/handoffs/README.md).
4. [ADR-0004](../docs/adr/ADR-0004-public-website-stack.md), [ADR-0005](../docs/adr/ADR-0005-shared-design-tokens.md), ADRs from Phases 3 to 10 via [docs/adr/README.md](../docs/adr/README.md).
5. [docs/design/brand-guidelines.md](../docs/design/brand-guidelines.md), [component-inventory.md](../docs/design/component-inventory.md), [accessibility-plan.md](../docs/design/accessibility-plan.md), [performance-budget.md](../docs/design/performance-budget.md), [design-brief.md](../docs/design/design-brief.md).
6. [docs/api/conventions.md](../docs/api/conventions.md), [docs/security/threat-model.md](../docs/security/threat-model.md), [docs/architecture/trust-domains.md](../docs/architecture/trust-domains.md).
7. SRS sections `WAP`, `BRD`, `IDN`, `POL`, `TRM`, `BRW`, `ART`, `INV`, `DEP`, `AUT`, `OBS`, `SEC`, `PRV` in [SRS-AF-001](../docs/srs/SRS-AF-001.md).
8. Prior prompts: [04b](04b-forgeterminal-execution.md), [05a](05a-policy-approval-mcp-gateway.md), [06b](06b-forgeharness-state-machine.md), [06e](06e-forgebrowser-web-tools.md), [07a](07a-forgeartifacts.md), [07c](07c-design-preview-validation.md), [08b](08b-cases-forensic-agent-reports.md), [09b](09b-aws-testbed-staging-evidence.md), [10b](10b-automations-integrations.md).

## 5. Recommended Claude Code model and effort

| Milestone | Model and effort | Reason |
|---|---|---|
| M1 component library | `sonnet`, effort `high` | Well-scoped UI and test work |
| M2 to M5 | `opus`, effort `high` | Auth BFF, streaming, approvals and preview isolation are security-sensitive integrations |
| M6 validation | `opus`, effort `high` | Cross-cutting evidence and security review |

Lower-cost alternative: `sonnet` at `medium` for purely presentational follow-ups. Escalation triggers: any change to session handling, stream tickets, preview origin isolation or CSP; repeated test failures you cannot explain; suspected cross-tenant leak. Escalate to `opus` at `xhigh`, or `fable` (explicit `/model fable`, Claude Code v2.1.321 or later, may bill to usage credits) for a focused security review.

Start: `claude --model opus --effort high` (or `--model sonnet` for M1), or `/model opus` and `/effort high` in session; check `/effort status`. `opus` needs v2.1.280 or later, `sonnet` v2.1.284 or later (`claude update`). Confirm availability in your own `/model` picker; plan entitlements are not assumed. This is the development-session model, not AgentForge's runtime provider choice.

## 6. Environment and language/tooling matrix

| Step | Environment | Tooling (verify versions at implementation, pin in lockfile, no `latest`) |
|---|---|---|
| M1 library, unit and component tests | Local macOS or cloud | TypeScript strict, React 19 (match `apps/website`), Vitest, Testing Library, axe-core integration |
| M2 to M5 application | Local macOS | Next.js App Router (match the version `apps/website` pinned unless an ADR justifies a difference), Tailwind CSS v4 with `@agentforge/ui` tokens, generated `@agentforge/sdk-typescript` |
| Local stack for integration and E2E | Local macOS with Docker | Only the services needed: dev IdP, API, PostgreSQL, NATS, harness with mocked model provider, ForgeTerminal worker, Docker backend, preview forwarder. Do not run the Linux lab VM or other heavy jobs at the same time on the 8 GiB Mac. |
| Browser tests and screenshots | Local macOS | Playwright with Chromium first; WebKit and Firefox where installed |
| CI | Hosted Linux runners, non-privileged | Build, lint, typecheck, unit, component a11y, secret scan of build output |
| Linux lab, Coolify VPS | Not used | Lab reserved for native Linux validation; VPS excluded entirely |

**Hard boundaries:** no Coolify VPS access of any kind; no paid resources; no public deployment of Forge Web (local preview only); no real secrets (dev IdP client secrets and session keys live in ignored local env files with placeholders in `.env.example`); no fabricated results.

## 7. Scope and explicit exclusions

In scope: sections 2 and 13. Explicitly excluded:

- Browser-hosted code editing or a remote VS Code server in the browser (separate ADR and slice later).
- Customer portal, plans, invoices, entitlements UI (14C); public website changes beyond token consumption (14A).
- New backend features. Only small owned contract additions with tests (capabilities endpoint, stream tickets, preview sessions, quick-action catalog).
- Any client-side policy decision, any client-generated evidence record, any mock data path in production builds.
- Graphical desktop (ForgeComputer) streaming.
- Third-party analytics, trackers or session replay tools.
- Storybook or similar heavy tooling unless the ADR shows it fits the 8 GiB budget; default is a lightweight development-only gallery.

## 8. Architecture and module boundaries

### 8.1 Component library (`packages/ui`)

- Keep tokens framework-neutral (CSS custom properties plus typed TS export) exactly as 0A defined them. Add React components behind a separate subpath export, for example `@agentforge/ui/react`, so token-only consumers (website, extension webviews, IDE themes) do not pull React components.
- Components are presentational and accessible: no data fetching, no routing, no contract types, no Next.js-specific APIs, no global CSS side effects beyond tokens.
- Accessible behavior primitives: evaluate a maintained headless library (candidates: Radix UI primitives or React Aria Components; verify current package names, licenses and React 19 compatibility at implementation) versus owned implementations. Record the choice, license and pinned version in the ADR and `THIRD_PARTY_NOTICES.md`.
- Initial inventory (update `docs/design/component-inventory.md`): Button, IconButton, Link, TextField, TextArea, Select, Combobox, Checkbox, RadioGroup, Switch, Dialog, Sheet, Popover, Tooltip, Menu, Tabs, Toast with live region, Banner, StatusBadge, RunStateBadge, DataTable (sortable, cursor pagination controls), Tree, Breadcrumbs, SideNav, CommandPalette, Skeleton, EmptyState, ErrorState, PermissionDenied, CapabilityUnavailable, CodeBlock, KeyValueList, Timeline, Stepper, ProgressIndicator, ApprovalCard (presentational), UsageMeter, EvidenceCoverageIndicator, Avatar.
- Heavier widgets stay in `apps/web` until a second consumer needs them: TerminalView (xterm.js), DiffViewer, ProvenanceGraph, ActivityStream.

### 8.2 Forge Web (`apps/web`, package `@agentforge/web`)

- Next.js App Router with server components for reads and a thin **backend-for-frontend (BFF)** layer in route handlers. The browser never receives access or refresh tokens.
- Data flow: server components call the API through the generated SDK with the user's access token from the server-side session. Client components call allowlisted BFF routes that forward to the API gateway, inject the token, add a correlation ID and strip hop-by-hop headers. The allowlist is derived from the OpenAPI document, not hand-written.
- Live data: run activity over SSE proxied by the BFF; terminal over WebSocket directly to the terminal stream gateway using a stream ticket; previews in a sandboxed iframe on the separate preview origin.
- Feature folders own their view models and mappers from contract DTOs. Features do not import each other's internals; shared pieces go to `apps/web/src/shared` or `packages/ui`.

```mermaid
sequenceDiagram
    participant B as Browser
    participant W as Forge Web BFF
    participant A as API gateway
    participant T as Terminal stream gateway
    B->>W: Request terminal stream for session S
    W->>A: POST stream ticket for S with user token
    A->>A: Check tenant, permission, session state
    A-->>W: Ticket, expiry, stream URL, mode
    W-->>B: Ticket, stream URL, mode
    B->>T: Open WebSocket, first frame carries ticket
    T->>A: Validate and consume ticket once
    A-->>T: Principal, tenant, session, mode
    T-->>B: Output frames with sequence numbers
```

### 8.3 Ownership and placement

| Concern | Owner | Location |
|---|---|---|
| Tokens and components | Design system | `packages/ui` |
| Contracts, generated client | Control plane | `packages/contracts`, `packages/sdk-typescript` |
| Session, BFF, CSP, stream-ticket relay | Forge Web | `apps/web/src/server` |
| Run, approval, artifact, diff, terminal, preview, backend, automation, deployment, finding, case, org and audit views | Forge Web features | `apps/web/src/features/*` |
| Authorization, policy, approvals, evidence | Services from Phases 3, 5A, 2 and 8 | Unchanged; Forge Web only displays |

## 9. Functional and nonfunctional requirements

Map each row to concrete SRS IDs (`FR-WAP-*`, `FR-BRD-*`, `NFR-WAP-*`, `NFR-BRD-*`, `NFR-SEC-*`, `NFR-PRV-*`) in [docs/traceability/matrix.md](../docs/traceability/matrix.md).

### Functional

| Ref | Requirement |
|---|---|
| 11A-F01 | Component library with the inventory in 8.1, documented props, dark and light themes from tokens, reduced-motion support |
| 11A-F02 | OIDC Authorization Code with PKCE, state and nonce through the BFF; server-side sessions; RP-initiated logout; step-up authentication when policy requires it for an approval |
| 11A-F03 | Organization and project navigation scoped to the principal's memberships; organization switcher; breadcrumbs; command palette |
| 11A-F04 | Start page that renders the shared quick-action catalog (Phase 11 overview, section 10) with availability states from the capabilities endpoint; each action opens a prefilled workflow form, not a demo |
| 11A-F05 | Run list and run detail: server state badge for `queued`, `planning`, `awaiting_approval`, `running`, `verifying`, `completed`, `paused`, `failed`, `cancelled`, `needs_attention`; plan panel; activity timeline of steps, tool calls with bounded output references and actual exit statuses; pause, resume and cancel with server confirmation |
| 11A-F06 | Token and cost usage per run and per project: input and output tokens, cost estimate with currency, pricing source version and "estimate" label; remaining budget and hard-limit state |
| 11A-F07 | Evidence coverage indicator per run, deployment and case: sources present and missing, unsupported sensor or backend, sequence gaps, unverified signatures, redactions; never "verified" unless the verifier result says so |
| 11A-F08 | Approval inbox (organization and project level): pending, approved, denied, expired; each card shows tool and schema version, normalized redacted arguments, resource, environment, risk, triggering policy rule, requester, expiry; approve or deny with reason; stale requests shown as expired |
| 11A-F09 | Diff review for run changes: unified and split views, file tree, virtualization, comments where the API supports them, binary and large-file placeholders |
| 11A-F10 | Artifact list and revision view (SRS, design, wireframe, test, trace) with status `draft`, `in_review`, `approved`, `superseded`, `rejected`, content hash, related requirement IDs, approval history and revision comparison; rendering of Markdown, sanitized Mermaid, OpenAPI and wireframes through the safe preview origin |
| 11A-F11 | Streamed terminal (xterm.js) for run terminal sessions: read-only by default; input only when the principal holds the terminal write permission and policy allows; resize; truncation markers; exit code and signal display; accessible plain-text alternative view |
| 11A-F12 | Browser preview of authorized app servers in a run, through scoped authenticated forwarding on a separate origin; open in new tab; viewport presets 1440, 1024, 768 and 390 px |
| 11A-F13 | Backend selector: registered backends with kind (local, Docker, remote, managed cloud), capabilities, health and guarantee notes; selection applies to new runs; running runs are never migrated silently; explicit migration only through the Phase 4D checkpoint flow |
| 11A-F14 | Automations: list, draft, review, dry-run test, enable, disable, pause, cancel, execution history, dead-letter view (Phase 10B) |
| 11A-F15 | Deployments: environments, plan preview with diff, cost and risk, approval, rollout status, health and smoke results, rollback by digest (Phase 9) |
| 11A-F16 | Security findings list and detail with source, severity, evidence references and remediation (Phase 8A) |
| 11A-F17 | Forensic case UI: case list scoped by case authorization, deterministic timeline, provenance graph with `observed`, `corroborated`, `inferred`, `unknown` relationship labels and an equivalent table view, evidence items with verification status, custody log, export request (approval-gated), AI investigator summaries labeled as hypotheses with evidence IDs and confidence; strictly read-only for evidence |
| 11A-F18 | Organization console: members, invitations, roles, service accounts, policy view, budgets and quotas, MCP server registrations, environments, SSO status (from Phase 3), audit log viewer with filters, cursor pagination and export request |
| 11A-F19 | Observability panels for runs and deployments from ForgeObserve APIs (Phase 10A) without embedding dashboard credentials |
| 11A-F20 | Localization readiness: externalized messages, Intl formatting for numbers, dates, durations and currency, UTC plus local time display |
| 11A-F21 | FR-WAP-004 (SRS 0.3): views for work items, threads with mentions, project and milestone progress and AI summaries labeled as such, plus a notification center with per-user preferences, on the 7D APIs; notifications only for subjects the recipient can read, with no secrets or evidence content (NFR-SEC-006). Milestone M5 |
| 11A-F22 | FR-WAP-005 (SRS 0.5, Should): board view of work items grouped by state beside the 11A-F21 filtered views; a card move only requests the state change through the 7D API (FR-LIF-008), is refused with its reason and returns the card when not allowed, and every move has a keyboard action that needs no dragging (WCAG 2.2 dragging movements). Milestone M5 |
| 11A-F23 | FR-WAP-006 (SRS 0.5, Could): per-project activity feed of work-item revisions, assignments, approvals and run state changes, newest first with cursor pagination, listing only entries whose subject the reader can read when the feed is read, with no secrets or evidence content (NFR-SEC-006). Milestone M5 |

### Nonfunctional (targets to verify and record; never report a target as a measurement)

| Ref | Requirement | Check |
|---|---|---|
| 11A-N01 | WCAG 2.2 AA target: zero serious or critical axe violations on every route in light and dark themes; full keyboard operation; visible focus not obscured (2.4.11); target size at least 24 by 24 CSS px (2.5.8); no drag-only interaction (2.5.7); accessible authentication handled at the IdP (3.3.8) | Automated plus manual checklist |
| 11A-N02 | Initial JS for the console shell route at or below the budget set in `docs/design/performance-budget.md` (propose 250 KB compressed if none exists); terminal, diff and graph code loaded on demand | Build output analysis |
| 11A-N03 | Activity timeline with 10,000 synthetic events scrolls without long tasks over 100 ms on the M2 production build | Playwright trace, PerformanceObserver |
| 11A-N04 | Terminal sustains 1 MiB/s output for 30 s; memory bounded by configured scrollback (default 10,000 lines); no main-thread block over 200 ms | Synthetic stream test |
| 11A-N05 | A 5,000-line diff opens in 1 s or less on the M2 production build | Playwright timing |
| 11A-N06 | Stream resume after a forced disconnect yields no missing or duplicated sequence numbers | Sequence assertion test |
| 11A-N07 | UI shows a mutation's result only after the server confirms it; no optimistic success for approvals, cancellations or deployments | E2E assertions |
| 11A-N08 | Security headers on every response: nonce-based CSP, `frame-ancestors 'none'` for console pages, `object-src 'none'`, `base-uri 'none'`, `X-Content-Type-Options: nosniff`, strict `Referrer-Policy`, minimal `Permissions-Policy`, HSTS outside local development | Header tests |
| 11A-N09 | Zero secret-scanner findings in `.next` output and static assets | CI job |
| 11A-N10 | `apps/website` build, tests and bundle size unchanged except for intentional token updates | Website CI |

## 10. Contracts, domain models, serialization and versioning

Use the actual contracts from `packages/contracts`. The shapes below describe what Forge Web needs; if a field is missing, extend the owning contract with tests rather than deriving it in the client.

```ts
// apps/web/src/features/runs/model.ts (view model, not a contract)
type RunState =
  | "queued" | "planning" | "awaiting_approval" | "running" | "verifying"
  | "completed" | "paused" | "failed" | "cancelled" | "needs_attention";

interface RunView {
  runId: string;
  projectId: string;
  title: string;
  mode: "ask" | "plan" | "edit" | "agent" | "autonomous" | "security" | "forensics";
  state: RunState;           // exactly the server value
  stateSince: string;        // ISO 8601 UTC
  backend: { id: string; kind: "local" | "docker" | "remote" | "managed"; guaranteesNote: string };
  usage: {
    inputTokens: number; outputTokens: number;
    costEstimate: { amountMinor: number; currency: string; pricingSourceVersion: string } | null;
    budget: { tokenLimit: number | null; costLimitMinor: number | null; hardLimitReached: boolean };
  };
  pendingApprovals: number;
  evidence: EvidenceCoverageView;
  lastSequence: number;      // for stream resume
}

interface EvidenceCoverageView {
  status: "complete_for_declared_scope" | "partial" | "unknown"; // server-computed only
  missingSources: Array<{ source: string; reason: string }>;
  gaps: Array<{ source: string; fromSequence: number; toSequence: number }>;
  unverifiedItems: number;
  redactionsApplied: boolean;
}
```

Contract additions this subphase may need (each with OpenAPI change, regenerated client and contract tests in the owning service):

| Endpoint | Purpose | Rules |
|---|---|---|
| `GET /v1/me/capabilities?org=&project=` | UI hints for visible actions and available backend capabilities | Hints only; every action is re-authorized server-side |
| `POST /v1/terminal-sessions/{id}/stream-tickets` | Issue a stream ticket `{ ticket, expiresAt, streamUrl, mode }` | TTL 60 s or less, single use, bound to principal, tenant, session and mode; ticket sent in the first WebSocket frame, never in the URL |
| `POST /v1/runs/{runId}/previews/{previewId}/sessions` | Issue a one-time preview exchange URL | TTL 60 s or less, single use, bound to run, preview target and principal; exchanged on the preview origin for a preview-origin cookie |
| `GET /v1/quick-actions` | Shared `QuickActionDefinition` catalog | Versioned; shared with 11B and 12B |

Terminal frames come from the Phase 4B protocol. If 4B left the browser framing undefined, define it in `packages/contracts` as versioned JSON frames: `output {seq, data}`, `input {data}`, `resize {cols, rows}`, `ack {seq}`, `truncated {fromSeq, toSeq}`, `exit {code, signal}`, `error {code}`.

Versioning: the client records the contract revision it was generated from; unknown event types render as an "unsupported event" row; unknown enum values render as "unknown state" with the raw value, never coerced to a known state. Session cookies carry a version so the BFF can invalidate old formats on deploy.

## 11. Security, privacy and trust boundaries

Trust boundaries: browser (untrusted) to BFF (trusted server, holds tokens); BFF to API (authenticated service call carrying user identity); browser to terminal gateway (ticket-scoped); console origin to preview origin (isolated, mutually distrustful); rendered content from models, repositories, logs and web pages (hostile data).

| STRIDE | Threat | Control | Test |
|---|---|---|---|
| S | Session cookie theft or fixation | `HttpOnly`, `Secure`, `SameSite=Lax`, `__Host-` prefix outside localhost, rotation on login and step-up, server-side session store | Cookie attribute and rotation tests |
| S | Stream ticket replay or reuse across sessions | Single use, short TTL, bound to principal, tenant, session, mode | Replay, expiry and cross-session tests |
| T | Client modifies approval arguments | Server approves only the stored action hash with nonce and expiry; UI sends the approval ID and decision only | Tampered request test |
| T | CSRF on BFF mutations | Origin and host checks plus per-session CSRF token; SameSite cookies | Cross-origin POST rejected |
| R | Disputed approval or cancellation | Server audit with actor, session, client type (self-reported, labeled), version, correlation ID | Audit record assertions |
| I | Cross-tenant data via IDs, caches or SSE | Server authorization on every call; BFF caches keyed by session and tenant or disabled for private data; SSE per principal | IDOR tests with a second tenant |
| I | Secrets in terminal output, logs or previews | Server-side redaction (4B); preview origin never receives console cookies; no tokens in URLs | Redaction fixtures, cookie isolation test |
| I | XSS from model output, file names, branch names, commit messages, log lines | No raw HTML in Markdown rendering; sanitizer allowlist; Mermaid and HTML wireframes render only on the preview origin; CSP with nonces; Trusted Types where feasible | XSS payload fixture suite |
| I | Terminal escape abuse (hyperlinks, clipboard writes) | Do not load clipboard addons; link handler only for `http` and `https` after confirmation | Escape-sequence fixtures |
| D | Event floods, huge diffs, terminal bursts | Bounded buffers, virtualization, backpressure acks, server rate limits | N03 to N05 tests |
| E | UI-only authorization | Every mutation re-authorized server-side; hidden controls are hints | Direct API calls with lower-privilege role |
| E | Clickjacking of approval buttons | `frame-ancestors 'none'` on console pages | Header test |

Privacy: no third-party scripts, fonts or analytics; fonts self-hosted through local packages loaded by the consuming app (the 0A website loads `@fontsource-variable` packages in `apps/website/src/app/layout.tsx`; `packages/ui` names the font stacks but does not load fonts); audit log views show only what the role permits; personal data in member lists limited to what Phase 3 exposes.

## 12. Evidence, audit and forensic impacts

- Forge Web creates no evidence. Approvals, denials, cancellations, deployment approvals, export requests and terminal input are recorded by the owning services with actor, tenant, session, client type and version, correlation and trace IDs.
- Sensitive reads (case evidence, custody logs, audit exports) are audited server-side; confirm the owning services do this and add tests if missing.
- The case UI never edits, deletes or reorders evidence. AI summaries are labeled hypotheses with cited evidence IDs and confidence.
- Coverage display follows the evidence contract: nullable means unknown, not absent; the UI shows "unknown" rather than guessing.

## 13. Ordered implementation steps and file layout

1. **M1 (library):** write the ADR (next free number per [docs/adr/README.md](../docs/adr/README.md), or amend ADR-0005 if the index says so) covering subpath exports, primitive library choice, gallery approach and website decoupling. Add components, tests and a development-only gallery route. Update inventory and notices.
2. **M2 (shell):** scaffold `apps/web`, auth BFF, session store (ADR: server-side store in PostgreSQL or Redis already present from Phase 3; no new infrastructure without justification), CSP middleware with nonces, navigation, capabilities endpoint usage, start page with quick actions, error boundaries and the five standard view states.
3. **M3 (runs):** run list and detail, SSE proxy with resume, reducer keyed by sequence, plan panel, usage, evidence coverage, approval inbox and cards with step-up, diff viewer, artifacts and revisions.
4. **M4 (terminal and preview):** stream-ticket relay, TerminalView with xterm.js (verify current package names, for example `@xterm/xterm` and addons, and MIT licenses), accessible text view, preview iframe with sandbox attributes and exchange flow.
5. **M5 (operations views):** backends, automations, deployments, findings, cases, organization console, audit, observability panels; work items, threads, progress, summaries and the notification center (11A-F21); the work-item board (11A-F22) and the project activity feed (11A-F23).
6. **M6 (validation):** full test suites, screenshots, accessibility and performance measurements, security tests, docs, evidence folder, handoff.

```text
packages/ui/
  src/tokens.css              # existing 0A tokens, unchanged names
  src/tokens.ts               # existing typed mirror, unchanged names
  src/brand/                  # existing mark and app icon
  src/react/components/       # new accessible components
  src/react/index.ts          # subpath export @agentforge/ui/react
  tests/                      # Vitest + Testing Library + axe
apps/web/
  package.json                # @agentforge/web; scripts dev, build, start, lint, typecheck, test, test:e2e, test:a11y
  next.config.ts
  middleware.ts               # session presence, CSP nonce
  app/
    auth/login/route.ts  auth/callback/route.ts  auth/logout/route.ts
    api/bff/[...path]/route.ts          # allowlisted proxy
    api/bff/runs/[runId]/events/route.ts   # SSE proxy
    (console)/orgs/[orgSlug]/layout.tsx
    (console)/orgs/[orgSlug]/page.tsx                 # overview and start page
    (console)/orgs/[orgSlug]/approvals/page.tsx
    (console)/orgs/[orgSlug]/settings/...             # members, roles, policies, budgets, SSO status
    (console)/orgs/[orgSlug]/audit/page.tsx
    (console)/orgs/[orgSlug]/backends/page.tsx
    (console)/orgs/[orgSlug]/projects/[projectId]/runs/[runId]/page.tsx
    (console)/orgs/[orgSlug]/projects/[projectId]/artifacts/[artifactId]/page.tsx
    (console)/orgs/[orgSlug]/projects/[projectId]/automations/...
    (console)/orgs/[orgSlug]/projects/[projectId]/deployments/...
    (console)/orgs/[orgSlug]/security/findings/...
    (console)/orgs/[orgSlug]/cases/[caseId]/page.tsx
    (dev)/gallery/page.tsx      # excluded from production builds
  src/server/                 # session.ts, oidc.ts, bff-proxy.ts, csrf.ts, csp.ts, stream-tickets.ts
  src/features/{start,runs,approvals,diffs,artifacts,terminal,preview,backends,automations,deployments,findings,cases,org,audit,observe}/
  src/shared/                 # i18n, formatting, error mapping, view-state components
  messages/en.json
  tests/unit/  tests/e2e/  tests/a11y/  tests/security/  tests/fixtures/
```

Preview iframe defaults: `sandbox="allow-scripts allow-same-origin allow-forms"` (safe only because the preview origin differs from the console origin), no `allow-top-navigation`, popups only if a test needs them; console CSP `frame-src` lists only the configured preview origin; the preview origin sends `frame-ancestors` limited to the console origin. Origins are configuration values; local defaults are ports on `localhost`/`127.0.0.1` (proposed: console 3100, preview 3200; confirm they are free; the website keeps 3000). Never invent a public domain.

## 14. Error handling, retry, idempotency, concurrency and recovery

- Map typed API error codes to view states; never parse message text. Unknown codes show a generic error with the correlation ID.
- Mutations include an idempotency key generated per user intent (not per retry). On network failure the UI re-queries the resource state before offering a retry; it never auto-retries approvals, cancellations or deployments.
- SSE: reconnect with exponential backoff and jitter (cap 30 s), send `Last-Event-ID`; if the server reports the offset is no longer available, fetch a fresh snapshot and mark a visible "history truncated" boundary.
- Terminal: on disconnect show "disconnected" (distinct from "process exited"); reconnect with a new ticket and last acknowledged sequence; render truncation markers for dropped ranges.
- Event reducer is pure, keyed by sequence, ignores duplicates and buffers out-of-order events up to a bound, then resynchronizes from a snapshot.
- Concurrency: approval decisions on an already decided or expired request show the server's final state; conflicting edits on automations use ETags or version fields with a conflict view.
- Session expiry mid-action: preserve unsaved form input locally (no secrets), re-authenticate, resume.

## 15. Test plan

| Level | Content | Result label |
|---|---|---|
| Unit | Components (props, states, keyboard), view-model mappers, error mapping, reducer (duplicates, gaps, out-of-order), formatting | Mock |
| Property | fast-check (verify package and license) on the event reducer: any permutation with duplicates converges to the snapshot after resync | Mock |
| Component a11y | axe on every component in light and dark themes, reduced motion | Mock |
| Integration | BFF login, callback, logout and refresh against the Phase 3 dev IdP; allowlisted proxy rejects non-OpenAPI paths; SSE proxy resume | Live local stack |
| End-to-end (Playwright) | Sign in; start a run from a quick action on a synthetic repository with a mocked model provider; watch state transitions; approve a pending action; deny another; cancel a run; view terminal output from a real process; open preview; review diff; open artifact revision; switch backend for a new run; view deployment, automation, finding and case pages with seeded data created through real APIs | Live local stack, provider mocked (label) |
| Security | XSS fixture suite (model output, file and branch names, commit messages, log lines), escape-sequence fixtures, CSRF, clickjacking headers, IDOR with a second tenant, stream ticket replay and expiry, preview cookie isolation, direct API calls with a lower-privilege role | Live local stack |
| Performance | N02 to N06 measurements with method, hardware (M2, 8 GiB) and build mode recorded | Measured |
| Visual | Screenshots at 1440, 1024, 768 and 390 px, light and dark, for start page, run detail, approval inbox, diff, terminal, preview, case, org console; at least one refinement pass | Measured |
| Secrets | Secret scanner over build output; storage audit (no tokens in Web Storage or IndexedDB) | CI and local |

Fixtures: synthetic organizations, users and repositories created through Phase 3 and Phase 5 APIs; synthetic terminal streams; XSS payload corpus in `apps/web/tests/fixtures/hostile/`. No real customer data or secrets.

## 16. Reproducible commands

Scripts marked (new) are created by this subphase; adjust names if the repository already uses different ones and record the change.

```bash
pnpm install
pnpm --filter @agentforge/ui build
pnpm --filter @agentforge/ui test                  # (new)
pnpm --filter @agentforge/web dev                  # (new) proposed http://localhost:3100
pnpm --filter @agentforge/web lint
pnpm --filter @agentforge/web typecheck
pnpm --filter @agentforge/web test                 # (new) unit and component
pnpm --filter @agentforge/web test:e2e             # (new) Playwright, needs local stack
pnpm --filter @agentforge/web test:a11y            # (new)
pnpm --filter @agentforge/web build
pnpm check
# Local stack: use the compose file Phase 3 actually created (placeholder path below)
docker compose -f infrastructure/docker/compose.dev.yaml up -d
docker compose -f infrastructure/docker/compose.dev.yaml down
```

## 17. CI, documentation and traceability updates (same change)

- CI: jobs for `packages/ui` and `apps/web` (lint, typecheck, unit, component a11y, build, secret scan of build output, import-boundary check, contract drift). Playwright E2E against the full stack may run locally only until a non-privileged CI service setup exists; record that honestly.
- Docs: new ADR(s); [docs/design/component-inventory.md](../docs/design/component-inventory.md); [docs/design/accessibility-plan.md](../docs/design/accessibility-plan.md) (console section); [docs/design/performance-budget.md](../docs/design/performance-budget.md) (console budgets); [docs/architecture/module-map.md](../docs/architecture/module-map.md); `apps/web/README.md` with run instructions and limitations; [THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md); [CHANGELOG.md](../CHANGELOG.md).
- Evidence: `docs/evidence/phase-11/11a/` with command logs, screenshots, accessibility reports and measurements.
- Traceability: concrete `WAP`, `BRD`, `SEC`, `PRV` IDs linked to tests in [docs/traceability/matrix.md](../docs/traceability/matrix.md).

## 18. Acceptance criteria and definition of done

- [ ] M1: component library with tests and zero serious or critical axe violations; ADR accepted by owner review; website unaffected (N10).
- [ ] M2: OIDC login, logout, refresh and step-up work against the dev IdP; no tokens reach the browser; CSP and headers pass N08.
- [ ] M3: run states, usage and evidence coverage equal server records in E2E; approvals bind to exact actions; no optimistic success (N07).
- [ ] M4: terminal shows real process output from ForgeTerminal with resume and truncation; preview runs on an isolated origin with cookie isolation tests PASS.
- [ ] M5: backends, automations, deployments, findings, cases, org console and audit views work against real APIs or show honest capability-unavailable states recorded as Blocked.
- [ ] M5, 11A-F21 (FR-WAP-004): E2E tests against the real API cover each view; a member who loses project access stops receiving its notifications; a seeded secret never appears in notification text.
- [ ] M5, 11A-F22 (FR-WAP-005): E2E tests against the real API: moving a card linked to a pull request whose required checks failed into done is refused with the reason and the card returns; a permitted move appears in the work item's revision history with the actor; a member without write access sees the board read-only; each move works by keyboard alone. Deferred only with Daniel's recorded acceptance.
- [ ] M5, 11A-F23 (FR-WAP-006, Could): for a seeded project the feed equals the ordered changes of the fixture records the reader may read; a member who loses access to a run stops seeing its entries; a seeded secret never appears in feed text. May be deferred with a recorded reason.
- [ ] M6: N01 to N09 measured and recorded; security suite PASS; screenshots inspected and one refinement pass done; docs, traceability and handoff updated.
- [ ] Definition of done per CLAUDE.md section 12: linked requirements, real test output, docs and ADRs, security and evidence impacts assessed, rollback documented, no unresolved critical findings.

## 19. Review, rollback and known limitations

Review focus: BFF session handling, stream tickets, preview isolation, CSP, sanitization, import boundaries. Rollback: each milestone PR reverts cleanly; contract additions are additive; disabling a feature route is a configuration change, not a code fork. Known limitations to record: English only; no browser code editor; E2E depends on the local stack; WebKit and Firefox coverage only where installed; capability-unavailable views for any backend whose gate is open.

## 20. Git delivery

Branches: `feat/forge-web-design-system` (M1), `feat/forge-web-console-m2` to `-m5`, `chore/forge-web-validation` (M6). Use [.github/pull_request_template.md](../.github/pull_request_template.md). Standing authorization: push feature branches, open PRs and merge eligible AgentForge development PRs within this session's scope after inspecting the actual diff, target branch, head SHA, review state, conflicts and CI for that exact revision; prefer squash; verify the merged state and record the merge SHA. Never force-push, rewrite history, self-approve a required review, bypass branch protection or weaken checks. If blocked, leave the PR open and report the blocker and next action; never report a pending PR as merged. No production deployment, paid resources, public distribution, credential access or Coolify VPS access is authorized. Stop after the assigned milestone.

## 21. Completion and handoff report

Create `docs/planning/handoffs/<date>-11a-<milestone>.md` from [TEMPLATE.md](../docs/planning/handoffs/TEMPLATE.md) and update [docs/planning/current.md](../docs/planning/current.md) and [implementation-status.md](../docs/planning/implementation-status.md): milestone delivered, files changed, ADRs, requirement IDs, commands with exit codes by environment, PASS/FAIL/BLOCKED/NOT RUN results, measurements with method, screenshots paths, accessibility gaps, security test results, capability-unavailable views and their blocking phases, PR URLs and merge SHAs, next milestone, recommended model and the exact next-session instruction.

## 22. Session start instruction

> Read CLAUDE.md, prompts/SESSION-PROTOCOL.md, docs/planning/current.md, the latest handoff, prompts/11-web-vscode-extension.md and prompts/11a-design-system-forge-web.md completely. Execute only 11A, next incomplete milestone (M1 to M6) as recorded in docs/planning/current.md: verify prerequisites, implement and test against the real local stack, record evidence, update docs and traceability, merge eligible in-scope PRs under the delivery policy, report results and stop at the phase boundary (for this session, the end of that milestone).
