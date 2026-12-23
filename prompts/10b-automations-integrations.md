# 10B: Automations: scheduler, webhooks, templates, integrations

> Phase 5 dependency. Read [5D](05d-connectors-and-plugins.md). Reuse Phase 5 connectors and reminder records. Extend scheduling, webhook triggers and workflows without duplicating sends or grants.

> **Boundaries for this session:** no access of any kind to the existing Hostinger KVM 4 / Coolify production VPS (no webhook receivers, schedulers or integrations there); no paid resources or paid plans for GitHub, Slack, Linear or Notion; no public endpoints or public tunnels for webhook receipt (signed fixtures by default, owner-approved forwarding only as described in section 6); no external messages, merges, deployments or incident containment without the applicable approvals; no real secrets in chat, code, fixtures, logs or Git (webhook secrets and OAuth tokens only in the secret broker or local ignored configuration); no fabricated deliveries, test results, CI results, merges or completion claims.

## 1. Header

| Field | Value |
|---|---|
| ID | 10B |
| Title | Scheduler, webhooks, templates, integrations |
| Status | **Planned** |
| Owner | Daniel Amoako Kodua (product owner), J-Wise Tech Solutions |
| Revision / date | 1.1, 2026-12-07 (SRS 0.3 work tracking and collaboration references, DEC-0B-17; 1.0: 2026-12-06) |
| Parent phase | 10, read [10-forgeobserve-automations.md](10-forgeobserve-automations.md) first |
| Prerequisites | Phase 3 (tenancy, service identities, outbox); 5A (policy and approval binding, MCP gateway); 5B (GitHub App, webhook verification, Git provider evidence mapping); Phase 4 (backends); 6B and 6F (harness tasks, issue to PR); 10A (telemetry conventions). Template-specific: 7B (code-review role), 8A (scanners, alerts), 8B (cases), 9A/9B (deployment plans), 2C (offline verifier) |
| Estimated sessions | 3 to 4 (session 1: ADR, domain, revisions, scheduler, run lifecycle, idempotency, dead-letter queue, dry-run; session 2: webhook inbox, GitHub triggers and GitHub templates; session 3: internal-event templates, Slack, Linear and Notion adapters, escalation, failure-mode suite; session 4 if needed: hardening and docs) |
| Environment class | Local macOS (primary); Linux compile-only CI; Cloud only for owner-approved provider test workspaces (GitHub synthetic repository and the 5D connectors' test accounts). No lab needed |
| Requirement areas | FR-AUT-\*, NFR-AUT-\*, FR-GIT-\* (webhooks), FR-POL-\*, FR-MCP-\* (integration connectors), FR-HAR-\* (task creation), SEC-\*, PRV-\* |

## 2. Objective and outcome

Build AgentForge's own scheduler and event-triggered workflow layer (inspired by publicly documented automation concepts, not copied from any product). When 10B is done:

- Automations are versioned, tenant-scoped records carrying every field CLAUDE.md section 6 requires: owner, tenant, backend, trigger, conditions, task template, model profile, credential scope, allowed tools, limits, approval policy, schedule and timezone, enabled state, idempotency key and execution history, plus revision status, content hash and approvals.
- Triggers are schedules (with explicit timezone, DST and missed-run behavior), signed webhooks (GitHub first, then the 5D providers that offer them, starting with Slack, Linear and Notion), manual runs and internal platform events.
- Webhooks are verified over raw bytes, checked against replay windows where the provider signs a timestamp, deduplicated by delivery or event ID, persisted before acknowledgment, rate limited, size limited and validated; untrusted content stays isolated.
- Runs are idempotent across retries and restarts, have bounded retries with a dead-letter queue, support dry-run and test runs, can be enabled, disabled, paused and cancelled, and escalate to humans when they cannot proceed safely.
- Deterministic code handles polling, filters, routing and fixed API operations; a model is called only for tasks that need judgment.
- The nine initial templates exist with honest availability; GitHub integration works end to end in a sandbox; automations use the Slack, Linear and Notion connectors delivered in 5D (no second adapter or grant), with their webhook triggers verified by fixture tests (live smoke tests only in owner-approved test workspaces).
- No agent can grant itself privileges or broaden an automation; widening any scope needs a new revision and human approval; no backend or secret is transferred silently.

## 3. Dependency graph and repository prerequisites

```mermaid
flowchart LR
  P3["3 tenancy, service identities, outbox"] --> B["10B automations"]
  P5A["5A policy, approvals, MCP gateway"] --> B
  P5B["5B GitHub App, webhook verification"] --> B
  P4["4 backends"] --> B
  P6["6B harness, 6F issue to PR"] --> B
  A10["10A telemetry conventions"] --> B
  P7B["7B code-review role"] -.-> T["Templates"]
  P8["8A alerts, 8B cases"] -.-> T
  P9["9A/9B deployment plans"] -.-> T
  P2C["2C verifier"] -.-> T
  B --> T
  B --> W11["11A automation UI"]
```

Inspect, do not assume, before writing code:

1. The 5B webhook receiver: how it verifies `X-Hub-Signature-256`, where it stores delivery IDs, how it maps installations to tenants and how it records Git provider evidence. 10B extends this ingress into a shared inbox; it must not create a second, divergent verification path.
2. The 5A policy and approval APIs: decision request shape, approval binding fields (action, normalized arguments, tool schema version, tenant, resource, environment, expiry, nonce), dry-run support, behavior when the policy service is unavailable.
3. Service identities and the secret broker from Phases 3 and 4: how a credential reference resolves for a given backend, and whether the broker can refuse a release to a backend not named in a grant.
4. Harness task creation API (6B), capability grant format, budgets and cancellation; the 6F issue-to-PR flow.
5. Whether Temporal was introduced in Phase 6 (affects the scheduler ADR); the event transport and outbox conventions.
6. GitHub App configuration: subscribed events and permissions actually granted; whether a synthetic test repository already exists from 5B.
7. Existing MCP servers under `mcp-servers/` and the gateway's connector registration and schema pinning.
8. Availability of template prerequisites (7B, 8A, 8B, 9A, 9B, 2C): which are **Verified**. Templates whose prerequisites are not verified ship as `unavailable` with the reason.
9. Timezone data in each runtime (Node.js ICU data, Python `zoneinfo` with `tzdata`, PostgreSQL timezone data) and the tz database version each reports.

## 4. Mandatory reading

[CLAUDE.md](../CLAUDE.md) completely (section 6 Automations and backend switching, section 7 MCP and Git rules, section 5 execution contract and approvals, section 3 event delivery rules, section 8 privacy, section 12 API rules); [SESSION-PROTOCOL.md](SESSION-PROTOCOL.md); [docs/planning/current.md](../docs/planning/current.md); the latest handoff; [10-forgeobserve-automations.md](10-forgeobserve-automations.md); [10a-observability.md](10a-observability.md); [docs/api/conventions.md](../docs/api/conventions.md); [docs/security/threat-model.md](../docs/security/threat-model.md); [docs/architecture/trust-domains.md](../docs/architecture/trust-domains.md); [ADR-0007](../docs/adr/ADR-0007-evidence-semantics-and-integrity.md); prompts [05a](05a-policy-approval-mcp-gateway.md), [05b](05b-git-github-app.md), [06b](06b-forgeharness-state-machine.md), [06f](06f-cli-alpha-end-to-end.md), [07b](07b-specialized-agents.md), [08a](08a-security-scanning-findings.md), [08b](08b-cases-forensic-agent-reports.md), [09a](09a-build-provenance-registry.md). External, at implementation time: GitHub webhook documentation (signature validation, delivery headers, redelivery, response timeout, payload limits), Slack request signing and Events API retry documentation, Linear and Notion webhook and OAuth documentation, OpenHands automation concepts linked in CLAUDE.md section 14 (design reference only).

## 5. Recommended Claude Code model and effort

| Item | Recommendation |
|---|---|
| Model | `opus` |
| Effort | `high` |
| Reason | Webhook authentication, replay and dedupe, durable scheduling across DST, idempotency under crashes and privilege boundaries are security-critical and subtle |
| Lower-cost alternative | `sonnet` at `high` for template definitions, adapter fixtures, CLI and documentation after the core is merged |
| Escalation triggers | A duplicate side effect, replay acceptance, missed or doubled schedule slot, or self-escalation path found in tests and not fixed within two attempts: `opus` at `xhigh`; for a focused cross-service failure diagnosis, `fable` at `high` if available in your picker (may bill to usage credits) |
| Start | `claude --model opus --effort high`, or `/model opus` then `/effort high`; confirm with `/effort status` |

`opus` requires Claude Code v2.1.280+, `sonnet` v2.1.284+, `fable` v2.1.321+ (`claude update`). Confirm in your own `/model` picker. This chooses the model that builds AgentForge; automation model profiles inside the product use the 6A model gateway. See [MODEL-STRATEGY.md](MODEL-STRATEGY.md).

## 6. Environment and tooling matrix

| Work | Where | Notes |
|---|---|---|
| Automation service, scheduler, inbox, adapters | Local macOS | Disposable PostgreSQL and event transport from earlier phases |
| Schedule and DST tests | Local macOS and CI | Injected clock; record tz database versions |
| Webhook tests | Local macOS and CI | Signed synthetic fixtures authored for tests (never copied from real workspaces) |
| GitHub sandbox end to end | Local macOS plus the synthetic private test repository | Deliveries replayed from GitHub's delivery records or forwarded with an owner-approved method; no public exposure of the control plane |
| Slack, Linear, Notion live smoke tests | Owner-approved test workspaces and OAuth apps with minimal scopes, no paid plans | Otherwise fixture tests only, live marked NOT RUN |
| CI | Linux compile-only hosted runners | Fixtures, mock providers, no integration tokens |
| Lab | Not needed | |
| Coolify VPS | Never | Excluded |

**Webhook ingress for live GitHub tests (choose with owner approval, in this order):** (1) signed fixture replay into the local ingress, which is the default and the gate evidence; (2) GitHub's own delivery records: after a real event in the synthetic repository, fetch the delivery through the App's webhook deliveries API and replay its exact headers and body locally (verify the API exists and what it returns); (3) the `gh webhook forward` CLI extension, only if Daniel approves and only after reading its documentation and terms. Public tunnels (for example third-party tunnel services) are not used without separate owner approval. Memory: run the automation service with the minimal dependencies only; do not combine with the lab VM or the 7D `e2e-minimal` profile on the 8 GiB Mac.

## 7. Scope and explicit exclusions

In scope: scheduler ADR and webhook ADR; automation domain, revisions and lifecycle; trigger kinds; deterministic condition language; scheduler with timezone, DST, missed-run and overlap policies; run state machine; idempotency keys; bounded retries; dead-letter queue and approved replay; dry-run and test runs; enable, disable, pause, resume and cancel; human escalation; shared webhook inbox with persist-before-ack and dedupe; GitHub reconciliation of failed deliveries; the nine templates; webhook triggers for GitHub, Slack, Linear and Notion over the 5B and 5D connectors; privilege-delta checks between revisions; API and CLI; audit and evidence records; metrics under 10A conventions.

Excluded: the automation UI (Phase 11 builds draft, review, test-run, enable and history views on this API; 10B ships API and CLI); providers beyond the four listed; arbitrary outbound webhooks to user-supplied URLs (SSRF risk; a later slice with egress allowlists if needed); email or SMS notifications; automatic merges, production deployments or containment actions; template marketplace; agents creating or modifying automations directly (agents may only produce a draft proposal as an artifact for a human, see section 11); paid provider plans.

## 8. Architecture and module boundaries

```mermaid
flowchart TD
  GH["GitHub"] -->|"signed delivery"| ING["Webhook ingress (shared with 5B)"]
  SL["Slack / Linear / Notion"] -->|"signed delivery"| ING
  ING -->|"verify raw bytes, window, size"| INB[("webhook_inbox (persist, then 2xx)")]
  INB --> NORM["Normalizer: schema validation, tenant from endpoint"]
  NORM --> OUT[("Outbox: internal events")]
  CLK["Scheduler (leases, slots, tz)"] --> RUNS[("automation_runs (unique idempotency key)")]
  OUT --> MATCH["Trigger matcher and deterministic conditions"]
  MATCH --> RUNS
  RUNS --> POL{"5A policy and approvals"}
  POL -->|"deterministic template"| OPS["Fixed operations via MCP gateway / platform APIs"]
  POL -->|"agent template"| HAR["Harness task (6B) with capability grant"]
  OPS --> REC["Run record, audit, evidence"]
  HAR --> REC
  RUNS --> DLQ[("Dead-letter queue")]
```

Layout (TypeScript recommended for consistency with the control plane and webhook handling; record the language and scheduler choice in ADRs):

```text
services/automation/
  src/domain/          # Automation, AutomationRevision, Trigger, ScheduleSpec, Condition, Limits, ApprovalPolicy, Run
  src/revisions/       # canonicalization, hashing, privilege delta
  src/scheduler/       # slot computation, leases, missed-run and overlap policies, injected Clock
  src/inbox/           # persistence, dedupe, processing workers
  src/webhooks/        # github.ts, slack.ts, linear.ts, notion.ts, agentforge-signed.ts (verifiers only)
  src/matching/        # trigger matching, condition evaluator
  src/execution/       # dispatch to fixed operations or harness tasks, reconciliation
  src/dlq/
  src/api/             # REST routes, OpenAPI
  templates/           # tmpl.*.yaml, versioned
  migrations/
  test/
mcp-servers/slack/     # scoped tools: post_message (channel allowlist), post_thread_reply
mcp-servers/linear/    # create_issue, add_comment, get_issue
mcp-servers/notion/    # append_blocks (page allowlist), get_page
apps/cli/              # `forge automations ...` subcommands (extend the 6F CLI)
docs/operations/automations.md
docs/api/automations.md
```

Boundaries: webhook verification code lives in one place (shared with 5B; refactor rather than duplicate). All outbound actions go through the MCP gateway or platform APIs that call 5A policy; the automation service never holds raw provider tokens in memory longer than a call and never passes them to the harness. The harness receives a capability grant, not credentials. The Slack, Linear and Notion MCP servers or adapters are delivered by 5D with independent credential scopes; 10B reuses them and their grants and adds no parallel connector. Dependency direction: automation depends on policy, harness and gateway contracts; nothing depends on automation internals.

**Scheduler ADR:** if Temporal was introduced in Phase 6, evaluate Temporal schedules (verify their timezone, overlap and catch-up features against section 10); otherwise implement a PostgreSQL scheduler (`schedule_state` rows claimed with `SELECT ... FOR UPDATE SKIP LOCKED`, time-bounded leases, unique run idempotency keys). Either way the contract in section 10 is the same and the conformance suite in section 15 runs against the chosen implementation. Temporal workflow history is not forensic evidence.

## 9. Functional and nonfunctional requirements

| ID | Area | Requirement |
|---|---|---|
| 10B-F01 | FR-AUT | Automation and AutomationRevision records with every CLAUDE.md section 6 field (section 10); revisions immutable, content-hashed, statuses `draft`, `in_review`, `approved`, `superseded`, `rejected` |
| 10B-F02 | FR-AUT | Only an `approved` revision can be enabled; enable, disable, pause and resume are audited state changes |
| 10B-F03 | FR-AUT | Trigger kinds: `schedule`, `webhook`, `manual`, `internal_event` |
| 10B-F04 | FR-AUT | Cron schedules evaluate in an explicit IANA timezone with explicit DST policy; interval schedules use elapsed UTC time; minimum interval enforced |
| 10B-F05 | FR-AUT | Missed-run policies `skip`, `run_once`, `catch_up` (bounded count and lookback); paused periods are not caught up unless the revision says so |
| 10B-F06 | FR-AUT | Overlap policies `skip`, `queue_one`, bounded by per-automation concurrency |
| 10B-F07 | FR-AUT | Deterministic condition language over structured trigger fields only (no model, no code execution) |
| 10B-F08 | FR-GIT, FR-AUT | Webhook signatures verified over raw bytes with constant-time comparison; timestamp windows enforced where the provider signs a timestamp; dedupe by delivery or event ID |
| 10B-F09 | FR-AUT | Persist before acknowledgment; duplicates acknowledged without reprocessing; poison inbox items dead-lettered |
| 10B-F10 | FR-AUT | Tenant and integration derived from the authenticated endpoint and installation mapping, never from payload claims |
| 10B-F11 | FR-AUT | Run idempotency keys unique per tenant; side-effecting steps reconcile before retry; ambiguous side effects never retried blindly |
| 10B-F12 | FR-AUT | Bounded retries with backoff and jitter for retryable errors; dead-letter queue with reason codes; replay requires an authorized human and creates new attempt lineage |
| 10B-F13 | FR-AUT | Dry-run produces the planned actions, policy outcomes and rendered inputs with no side effects; test runs execute against sandbox resources and are labeled `test` |
| 10B-F14 | FR-AUT, FR-POL | Privilege delta computed between revisions; any widening requires human approval; the author cannot approve their own widening for high-risk automations |
| 10B-F15 | FR-AUT, SEC | Runs are pinned to the revision's backend and credential scope; no fallback to another backend; the secret broker refuses release to a backend outside the grant |
| 10B-F16 | FR-AUT | Human escalation path: runs that cannot proceed (approval timeout, ambiguous outcome, policy unavailable for high-risk action) move to `needs_attention` with a notification |
| 10B-F17 | FR-AUT | Nine templates (section 10) with availability computed from verified prerequisites |
| 10B-F18 | FR-MCP, FR-AUT | Automations over the 5D Slack, Linear and Notion connectors: webhook trigger verification, allowlisted destinations, redacted templated content, and jobs disabled when 5D reports uninstall or revocation (the connectors, scopes and grants themselves are 5D) |
| 10B-F19 | FR-GIT | GitHub missed-delivery reconciliation using the App's delivery records (verify API) with dedupe |
| 10B-F20 | FR-AUT | API and CLI for draft, submit, approve (through 5A), enable, disable, pause, resume, dry-run, test-run, runs, cancel, dead-letter list and replay |
| 10B-F21 | FR-AUT (FR-AUT-006) | Link 7D work items to GitHub and Linear issues as specified in the SRS: per-project field authority, idempotent synchronization with echo suppression, conflict records, outbound updates only through the existing connectors (an `update_issue` tool with the same scoping where outbound field sync is enabled) and the 5A approval policy; tracker content is untrusted input and NFR-SEC-006 applies (Should) |

| ID | Area | Nonfunctional requirement (verifiable) |
|---|---|---|
| 10B-N01 | NFR-AUT | Webhook acknowledgment after durable persist: p99 at most 1 second locally for a 1 MiB payload, measured; always inside each provider's documented timeout (verify; GitHub documents a short response window) |
| 10B-N02 | NFR-AUT | Zero duplicate runs for duplicate deliveries, redeliveries and concurrent scheduler instances in the conformance suite |
| 10B-N03 | NFR-AUT | Schedule slot fires within 10 seconds of its UTC time under normal local load, measured |
| 10B-N04 | NFR-AUT | Disable or pause takes effect within one scheduler tick (default 5 seconds); no run is created after the disable is committed |
| 10B-N05 | NFR-AUT | Sustains 50 signed webhook deliveries per second locally for 5 minutes without loss or duplicate processing, measured and recorded |
| 10B-N06 | NFR-AUT | Default limits: minimum schedule interval 5 minutes; catch-up at most 10 runs and 24 hours lookback; per-automation concurrency 1; per-tenant concurrency 5; maximum payload 5 MiB (tuned per subscribed event); all owner-adjustable through reviewed configuration |
| 10B-N07 | NFR-AUT, PRV | Dedupe records kept at least as long as the longest provider redelivery window (verify) and at least 7 days; raw inbox bodies encrypted at rest and expired after the approved retention (development default 7 days) |
| 10B-N08 | NFR-AUT, PRV | Zero secret canary strings in revisions, run records, logs, telemetry or outbound messages |

## 10. Contracts, domain models, serialization and versioning

**Automation and revision (TypeScript, illustrative):**

```ts
type RevisionStatus = "draft" | "in_review" | "approved" | "superseded" | "rejected";
type EnabledState = "enabled" | "disabled" | "paused";

interface Automation {
  automationId: string;          // opaque, server-generated
  tenantId: string;              // from authenticated context only
  ownerPrincipalId: string;      // accountable human owner
  runAsServiceIdentityId: string;// executes as a service identity with explicit grants
  currentRevisionId: string | null;
  enabledState: EnabledState;
  createdAt: string;             // UTC RFC 3339
}

interface AutomationRevision {
  revisionId: string;
  automationId: string;
  revisionNumber: number;
  status: RevisionStatus;
  contentHash: string;           // SHA-256, domain "agentforge:automation-revision:v1", over JCS (RFC 8785) of `config`
  config: AutomationConfig;
  authorPrincipalId: string;     // or agent identity for draft proposals
  approvalIds: string[];
  privilegeDelta: PrivilegeDelta | null; // against the previous approved revision
  createdAt: string;
}

interface AutomationConfig {
  schemaVersion: "automation-config/v1";
  name: string;
  backend: { backendId: string; kind: "local" | "docker" | "remote_vm" | "managed_sandbox" };
  trigger: Trigger;
  conditions: Condition[];       // all must hold
  taskTemplate: { templateId: string; templateVersion: string; parameters: Record<string, TemplateParam> };
  execution: "deterministic" | "agent";
  modelProfile: { profileId: string } | null;   // required when execution = agent; 6A profile, provider fallback per policy
  credentialScope: { credentialRefs: Array<{ ref: string; boundBackendId: string; purpose: string }> };
  allowedTools: Array<{ tool: string; schemaVersion: string; mode: "read" | "write" }>;
  limits: Limits;
  approvalPolicy: ApprovalPolicy;
  schedule: ScheduleSpec | null; // present when trigger.kind = "schedule"
  idempotencyKeyTemplate: string;// see below; validated against allowed variables
  retention: { runHistoryDays: number };
}

type Trigger =
  | { kind: "schedule" }
  | { kind: "webhook"; source: "github" | "slack" | "linear" | "notion" | "agentforge_signed"; endpointId: string; eventTypes: string[] }
  | { kind: "manual" }
  | { kind: "internal_event"; eventType: "shield.alert.created" | "deploy.plan.ready" | "evidence.verification.due" | string };

interface ScheduleSpec {
  kind: "cron" | "interval";
  cron?: string;                 // 5-field, evaluated in `timezone`
  intervalSeconds?: number;      // elapsed UTC time
  timezone: string;              // IANA name, for example "Africa/Accra" or "Europe/London"; required even for UTC
  dst: { nonexistent: "shift_forward" | "skip"; ambiguous: "first" | "last" | "both" };
  missedRun: { mode: "skip" | "run_once" | "catch_up"; maxRuns: number; lookbackSeconds: number; includePausedPeriods: boolean };
  overlap: "skip" | "queue_one";
  jitterSeconds: number;         // bounded, deterministic per automation
  startAt?: string; endAt?: string;
}

interface Limits {
  maxConcurrentRuns: number; maxRunsPerHour: number; maxRunSeconds: number;
  maxToolCalls: number; maxTokens: number | null; maxCostUnits: number | null;
  maxOutputBytes: number; maxEventsPerMinute: number;
}

interface ApprovalPolicy {
  requireApprovalFor: Array<"write_tool" | "external_message" | "open_pr" | "comment" | "deploy" | "case_create" | "any_run">;
  approverRoles: string[]; separationOfDuties: boolean; approvalTimeoutSeconds: number;
  onTimeout: "needs_attention" | "cancel";   // never auto-approve
}
```

**DST semantics:** cron times are wall-clock times in `timezone`. On a spring-forward day a nonexistent local time either moves to the first valid instant after the gap (`shift_forward`, default) or is skipped and recorded (`skip`). On a fall-back day an ambiguous local time runs at its first occurrence (`first`, default), its second (`last`), or both (`both`, only when explicitly chosen). Every computed fire time is stored in UTC together with the tz database version used; when the runtime's tz data changes, future slots are recomputed and the change is recorded. Include zones with no DST (`Africa/Accra`), northern and southern hemisphere DST (`America/New_York`, `Europe/London`, `Australia/Sydney`) and a 30-minute DST shift (`Australia/Lord_Howe`) in tests.

**Missed-run semantics:** after downtime or a lease gap, the scheduler lists the slots between `last_evaluated_at` and now within `lookbackSeconds`. `skip` records each as `missed_skipped` (summarized when more than `maxRuns`); `run_once` starts a single run for the latest slot with `catchUp: true` in its context; `catch_up` starts up to `maxRuns` runs oldest first, sequentially, and records the rest as skipped. Slots during `paused` periods are recorded as `skipped_paused` and not caught up unless `includePausedPeriods` is true. Recommended defaults: `skip` for templates with external side effects, `run_once` for monitors and verifications.

**Idempotency keys (default templates):**

| Trigger | Key |
|---|---|
| Schedule | `sched:{automationId}:{revisionId}:{slotUtc}` |
| Webhook | `wh:{source}:{endpointId}:{deliveryId}:{automationId}:{revisionId}` |
| Internal event | `evt:{eventId}:{automationId}:{revisionId}` |
| Manual | `man:{principalId}:{clientIdempotencyKey}` (from the `Idempotency-Key` request header) |

`automation_runs` has a unique constraint on `(tenant_id, idempotency_key)`. Steps inside a run use `{runId}:{stepName}`; external operations use provider idempotency features where they exist, otherwise reconciliation (for example search for an existing branch or PR carrying the run ID marker) before any retry.

**Run state machine:**

```mermaid
stateDiagram-v2
  [*] --> received
  received --> skipped : conditions false, overlap skip, paused
  received --> queued : conditions true
  queued --> awaiting_approval : approval policy requires
  queued --> running
  awaiting_approval --> running : approved (bound to exact action)
  awaiting_approval --> needs_attention : timeout, onTimeout needs_attention
  awaiting_approval --> cancelled : denied or timeout, onTimeout cancel
  running --> succeeded
  running --> retry_wait : retryable error, attempts left
  retry_wait --> running
  running --> failed : non-retryable error or policy denial
  running --> needs_attention : ambiguous side effect, policy unavailable for high-risk
  retry_wait --> dead_lettered : attempts exhausted
  queued --> cancelled
  running --> cancelled : cancel requested, cleanup done
  needs_attention --> running : human resolves and approval re-bound
  needs_attention --> cancelled : human cancels
  succeeded --> [*]
  failed --> [*]
  cancelled --> [*]
  dead_lettered --> [*]
  skipped --> [*]
```

Dry-run runs have `mode: "dry_run"` and end in `succeeded` or `failed` without side effects; test runs have `mode: "test"`.

**Persistence (migrations):** `automations`, `automation_revisions` (immutable rows), `schedule_state` (automation, revision, `next_fire_at_utc`, `last_evaluated_at_utc`, `tzdb_version`, `lease_owner`, `lease_expires_at`), `webhook_endpoints` (endpoint ID, tenant, source, integration ID, secret references with rotation state, status), `webhook_inbox` (endpoint, source, delivery ID, received time, allowlisted headers, encrypted body, body SHA-256, verification result, processing state; unique `(source, endpoint_id, delivery_id)`), `automation_runs`, `automation_run_events` (append-only), `automation_dead_letters`. Row-level tenant scoping per Phase 3 conventions.

**Webhook verification schemes (verify every detail against current provider documentation before coding):**

| Source | Signature | Replay protection | Dedupe key |
|---|---|---|---|
| GitHub | `X-Hub-Signature-256: sha256=<hex HMAC-SHA256 of raw body>` | No signed timestamp: rely on delivery ID dedupe and reconciliation | `X-GitHub-Delivery` (verify whether redeliveries reuse it; also keep a semantic key such as `pull_request:{repoId}:{number}:{action}:{headSha}`) |
| Slack | `X-Slack-Signature: v0=<HMAC-SHA256 over "v0:" + X-Slack-Request-Timestamp + ":" + body>` | Reject timestamps outside the documented window (5 minutes at the time of writing; verify) | `event_id`; honor retry headers |
| Linear | HMAC of the body in Linear's signature header (verify header and algorithm) | Payload timestamp check per Linear docs (verify) | Delivery or event ID per docs |
| Notion | Per Notion's webhook documentation, including verification handshake (verify availability for the workspace type) | Per docs | Event ID; if webhooks are unavailable, deterministic polling with change cursors |
| `agentforge_signed` (internal sources, Alertmanager bridge) | `AgentForge-Webhook-Signature: v1=<hex HMAC-SHA256 over "v1:" + id + ":" + timestamp + ":" + body>`, multiple values allowed during secret rotation | `AgentForge-Webhook-Timestamp` within 300 seconds | `AgentForge-Webhook-Id`, retained at least twice the window |

**Templates (versioned YAML in `services/automation/templates/`):**

| Template | Trigger | Execution | Writes and approvals | Prerequisites |
|---|---|---|---|---|
| `tmpl.issue_to_pr` | GitHub issue labeled with a configured label, or manual | Agent (software-engineer role, 6F flow) | Branch and draft PR in allowlisted repositories; plan approval before writes per policy; never merges | 5B, 6F |
| `tmpl.pr_review_assistant` | GitHub pull request opened or synchronized | Agent (code-review role, read-only) | Review comments of type comment only (never approve or request changes); posting gated by approval policy | 5B, 7B |
| `tmpl.repo_event_monitor` | GitHub push, branch protection, repository, membership and workflow events | Deterministic | Notification and evidence record; no model | 5B |
| `tmpl.dependency_review_scheduled` | Schedule | Deterministic scanners (8A); optional agent summary | Findings to the 8A queue; opening an issue requires approval | 8A |
| `tmpl.ci_failure_triage` | GitHub workflow run or check suite completed with failure | Deterministic bounded, redacted log fetch; agent summary citing log lines | Comment or issue gated by policy; no automatic fix (may hand off to `tmpl.issue_to_pr` with approval) | 5B, 6 |
| `tmpl.security_posture_scheduled` | Schedule | Deterministic (scanners, branch protection and App permission checks, secret scan) | Findings to the 8A queue | 8A, 5B |
| `tmpl.deploy_approval_workflow` | Internal event `deploy.plan.ready` | Deterministic | Approval request to designated approvers with plan, diff, cost and risk; hands approved plans to ForgeDeploy; production environments excluded | 9A, 9B |
| `tmpl.incident_alert_to_case` | Internal event `shield.alert.created` above a severity threshold; optional local Alertmanager bridge through `agentforge_signed` | Deterministic case creation (8B); optional read-only forensic agent summary | Case creation per policy; never containment | 8A, 8B |
| `tmpl.evidence_integrity_verification` | Schedule | Deterministic 2C verifier over chains and checkpoints; no model | Custody verification records; alert on failure; never mutates evidence | 2C, 2B |

Template availability is `available`, `preview` (fixture-tested only) or `unavailable` with a reason, computed from verified prerequisites and shown by the API and CLI.

**API (versioned under `/v1`, OpenAPI in `docs/api/automations.md`):** `POST /v1/automations`, `GET /v1/automations`, `POST /v1/automations/{id}/revisions`, `POST /v1/automations/{id}/revisions/{rev}/submit`, approval through the 5A approval API, `POST /v1/automations/{id}/enable|disable|pause|resume`, `POST /v1/automations/{id}/dry-run`, `POST /v1/automations/{id}/test-run`, `GET /v1/automations/{id}/runs` (cursor pagination), `POST /v1/automation-runs/{runId}/cancel`, `GET /v1/automation-dead-letters`, `POST /v1/automation-dead-letters/{id}/replay`, `POST /v1/webhooks/{endpointId}` (ingress). Error codes include `AUTOMATION_REVISION_NOT_APPROVED`, `AUTOMATION_PRIVILEGE_WIDENING_REQUIRES_APPROVAL`, `AUTOMATION_SELF_APPROVAL_DENIED`, `SCHEDULE_INVALID`, `SCHEDULE_TOO_FREQUENT`, `TIMEZONE_UNKNOWN`, `WEBHOOK_SIGNATURE_INVALID`, `WEBHOOK_TIMESTAMP_OUTSIDE_WINDOW`, `WEBHOOK_PAYLOAD_TOO_LARGE`, `BACKEND_NOT_IN_REVISION`, `CREDENTIAL_SCOPE_MISMATCH`, `RUN_ALREADY_TERMINAL`, `DEAD_LETTER_REPLAY_NOT_AUTHORIZED`, `TEMPLATE_UNAVAILABLE`.

**Versioning:** `automation-config/v1` and template versions are explicit; a new config schema version needs a migration that maps old revisions without changing their stored hashes (old revisions remain verifiable as stored). Template upgrades never change an approved revision silently; adopting a new template version is a new revision.

## 11. Security, privacy and trust boundaries

| STRIDE | Threat | Mitigation | Test |
|---|---|---|---|
| Spoofing | Forged webhook | Raw-byte HMAC verification, constant-time compare, per-endpoint secrets with rotation | Bad signature, modified body, header case and missing-header cases |
| Spoofing | Payload claims another tenant or installation | Tenant from endpoint and verified installation mapping only | Cross-tenant routing test |
| Tampering | Replayed or reordered delivery | Timestamp windows where signed, delivery and event ID dedupe, semantic keys, idempotent runs | Replay suite |
| Repudiation | Who changed or approved an automation | Immutable revisions, approval records, audit events, evidence records | Audit completeness test |
| Information disclosure | Secrets in revisions, logs, messages | Credential references only, redaction, templated outbound content, canary test | Canary test |
| Information disclosure | Untrusted issue, PR, chat text steers the agent | Content passed as quoted data; routing uses structured fields only; tools fixed by the revision; outputs checked by policy | Prompt-injection fixtures (for example an issue body asking to add tools or post secrets) |
| Denial of service | Webhook floods, very frequent schedules, catch-up storms | Size limits, per-endpoint rate limits with durable queuing, minimum interval, catch-up bounds, concurrency limits | Load and catch-up tests |
| Elevation of privilege | Agent or automation broadens its own scope | No agent tool writes automations; privilege delta requires human approval; separation of duties; harness gets grants not credentials | Self-escalation suite |
| Elevation of privilege | Silent backend or secret transfer | Runs pinned to revision backend; broker refuses release outside grant; no fallback | Backend-down and broker refusal tests |
| Elevation of privilege | Owner leaves the organization | Automations run as a service identity; owner removal disables affected automations pending reassignment | Membership change test |

**Privilege delta (widening) includes:** new or broader trigger (more event types, more repositories, more sources), higher schedule frequency, added tools or read-to-write changes, broader credential scope, a different backend, a model profile on a different provider, higher limits, relaxed approval policy, or longer retention. Narrowing can be approved by the owner alone. Widening requires a human with `automation.approve`; for high-risk automations the approver must differ from the author. Single-person tenants need an explicit recorded risk acceptance (same rule as 7B). Agents may draft an automation proposal as an artifact (7A); a human creates the revision.

Integration credentials: OAuth authorization code flow with PKCE where the provider supports it; minimal scopes (verify exact scope names per provider); tokens in the secret broker per tenant integration; refresh and revocation handled; uninstall and token-revoked events disable dependent automations and record why. Outbound messages contain links, IDs and redacted summaries, never evidence content, secrets or source code.

## 12. Evidence, audit and forensic impacts

Every run records: actor (service identity and owning principal), trigger (delivery ID and provider event ID, schedule slot and tz database version, internal event ID, or manual request ID), configuration revision ID and content hash, normalized input hash, output hash and artifact references, policy decision IDs, approval IDs, attempts, outcome code, dead-letter and replay lineage. Verified webhook metadata follows the 5B Git provider evidence mapping (source type, delivery ID, event type, repository, actor, body hash); raw bodies are stored as evidence objects only where policy authorizes, otherwise they stay in the short-retention encrypted inbox. Revision creation, submission, approval, enable, disable, pause, resume and dead-letter replay are emitted as audit events through the outbox. The evidence integrity template writes custody verification records through the 2B custody API and never mutates evidence. Telemetry (10A metrics such as `agentforge.webhook.received` and `agentforge.automation.runs` with bounded labels) is diagnostic only.

## 13. Ordered implementation steps and target file layout

Session 1:

1. Read section 4, inspect section 3 items, write the scheduler ADR and the webhook and automation ADR (language, shared ingress, MCP server split, retention defaults), update the ADR index.
2. Migrations and domain types; canonicalization and content hash (reuse the 7A hashing helper if it exists); privilege delta.
3. Condition evaluator (typed comparisons over allowlisted fields; no expressions that execute code).
4. Scheduler with injected clock: slot computation, DST policies, missed-run and overlap policies, leases, tz database version recording.
5. Run state machine, idempotency keys, retries with backoff and jitter, dead-letter queue, cancel, enable, disable, pause, resume.
6. Dry-run and test-run modes; API and CLI for the above. Conformance and property tests.

Session 2:

7. Shared webhook ingress and inbox (refactor 5B verification into the shared module), persist-before-ack, dedupe, size limits, rate limits, normalizer to internal events, poison handling.
8. GitHub triggers, reconciliation of failed deliveries, templates `tmpl.issue_to_pr`, `tmpl.pr_review_assistant`, `tmpl.repo_event_monitor`, `tmpl.ci_failure_triage`, `tmpl.dependency_review_scheduled`, `tmpl.security_posture_scheduled`, `tmpl.evidence_integrity_verification` (each `unavailable` if prerequisites are not verified).
9. GitHub sandbox end to end in the synthetic repository.

Session 3:

10. Internal-event templates `tmpl.incident_alert_to_case` and `tmpl.deploy_approval_workflow`; optional local Alertmanager bridge through `agentforge_signed`.
11. Slack, Linear and Notion webhook verifiers and trigger bindings over the 5D connectors (their MCP servers and OAuth handling come from 5D); fixture tests; live smoke tests only in approved test workspaces.
12. Escalation notifications; failure-mode suite (section 15); measurements; docs, traceability, changelog; PRs; handoff.

## 14. Error handling, retry, idempotency, concurrency, performance and recovery

Inbox processing is at-least-once with idempotent consumers; exactly-once delivery is never claimed. Retryable errors (provider 5xx, timeouts on idempotent reads, rate limits with `Retry-After`) use exponential backoff with full jitter (for example base 30 seconds, cap 15 minutes, at most 3 attempts by default); non-retryable errors (validation, policy denial, missing approval) fail immediately. Ambiguous outcomes for side-effecting operations (timeout after a PR creation request) move to reconciliation: query the provider for the run marker; if found, record it and continue; if not determinable, `needs_attention`. Scheduler leases expire so a crashed instance's slots are picked up; the unique idempotency key prevents double runs when two instances race. Disable commits before cancelling queued runs; running runs continue unless cancelled, and cancellation propagates to the harness and runtime with cleanup confirmation. Policy service unavailable: high-risk actions fail closed into `needs_attention`; low-risk deterministic reads continue and record the degraded state. Provider outages: inbound deliveries are reconciled later (GitHub delivery records; Slack retries; polling fallback for Notion if needed). Backend unavailable: the run fails with `backend_unavailable` and escalates; it never moves to another backend. Backpressure: when the inbox backlog exceeds a bound, ingress keeps persisting (bounded by disk quota) and processing rate-limits; if the quota is reached, ingress returns a retryable status and the gap is reconciled later and recorded.

## 15. Test plan

| Test | Kind | Label |
|---|---|---|
| Slot computation across DST transitions in `Africa/Accra`, `America/New_York`, `Europe/London`, `Australia/Sydney`, `Australia/Lord_Howe` for each `dst` option | Property, unit | mock |
| Interval schedules use elapsed UTC time across DST | Unit | mock |
| Missed-run `skip`, `run_once`, `catch_up` after simulated downtime, with bounds; paused periods not caught up by default | Conformance | mock |
| Two scheduler instances with lease expiry and crash: exactly one run per slot | Concurrency | local-integration |
| tz database version change recomputes future slots and records it | Unit | mock |
| Signature verification: valid, bad signature, modified body, wrong secret, rotated secrets, missing headers, header case variants, oversized, wrong content type | Security | fixture |
| Replay: same delivery ID, Slack stale timestamp, `agentforge_signed` outside 300 seconds, reordered deliveries | Security | fixture |
| Crash between inbox commit and acknowledgment, then provider retry: one run | Failure | local-integration |
| Cross-tenant: endpoint of tenant A receiving payload naming tenant B's installation | Security | fixture |
| Prompt injection in issue body, PR description, CI log and Slack message does not change tools, scope or recipients | Security | mock provider |
| Self-escalation: agent attempts to modify automation, widening without approval, author approving own high-risk widening, schedule frequency increase | Security | mock |
| Backend down: no fallback; broker refuses credential release to a backend outside the grant; secret canary absent from revisions, runs, logs, telemetry, messages | Security | mock, local-integration |
| Idempotent retry after ambiguous PR creation: reconciliation finds the existing PR, no duplicate | Integration | sandbox (synthetic repository) or mock GitHub |
| Disable, pause, resume, cancel timing bounds; no run after disable | Integration | local-integration |
| Dead-letter after exhausted retries; replay denied without permission; replay with approval creates new attempt lineage | Integration | local-integration |
| Policy service unavailable: high-risk fails closed, low-risk degraded and recorded; approval timeout never auto-approves | Failure | mock |
| Dry-run produces plan with zero side effects (no MCP write calls, no messages, no model calls unless mocked) | Integration | mock |
| Each available template end to end (GitHub templates in the synthetic repository; internal-event templates with 8A, 8B, 9A fixtures) | End to end | sandbox or fixture, labeled |
| Slack, Linear, Notion triggers over the 5D connectors: verification, allowlists, reaction to uninstall and revocation | Integration | fixture; live only with approved workspaces |
| Load: 50 deliveries per second for 5 minutes; acknowledgment latency and loss measured | Performance | local-measured |

Record every result as PASS, FAIL, BLOCKED, NOT RUN or NOT APPLICABLE with the exact command and sanitized output; label mock, fixture, sandbox and live-provider results separately.

## 16. Reproducible commands

Placeholders until the code exists:

```bash
pnpm install
pnpm --filter @agentforge/automation test
pnpm --filter @agentforge/automation test:conformance     # scheduler and idempotency suite
pnpm --filter @agentforge/automation test:webhooks        # signature, replay, dedupe fixtures
pnpm --filter @agentforge/automation migrate              # against the disposable dev database

forge automations templates                               # shows availability
forge automations create --template tmpl.repo_event_monitor --repo <synthetic-owner>/<synthetic-repo> --draft
forge automations dry-run <automation-id>
forge automations submit <automation-id> --revision <n>
forge automations enable <automation-id>
forge automations runs <automation-id>
forge automations dead-letters
forge automations replay <dead-letter-id>

# Signed fixture replay into local ingress (script computes the HMAC from a local test secret)
pnpm --filter @agentforge/automation fixtures:send github pull_request.opened --endpoint <endpoint-id>
```

## 17. CI, documentation and traceability updates

Same change: CI jobs for unit, property, conformance and webhook fixture suites (no tokens, no network beyond package installs); migration tests; OpenAPI drift check; update [docs/traceability/matrix.md](../docs/traceability/matrix.md) with the concrete FR-AUT, NFR-AUT and related IDs implemented; [docs/api/conventions.md](../docs/api/conventions.md) if new conventions arise; `docs/api/automations.md`; `docs/operations/automations.md` (operations, dead-letter replay, secret rotation, uninstall handling, kill switch); [docs/architecture/overview.md](../docs/architecture/overview.md); [docs/security/threat-model.md](../docs/security/threat-model.md); ADRs and ADR index; [THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md) (cron and timezone libraries, provider SDKs); [CHANGELOG.md](../CHANGELOG.md); [docs/planning/current.md](../docs/planning/current.md) and [docs/planning/implementation-status.md](../docs/planning/implementation-status.md).

## 18. Acceptance criteria and definition of done

- [ ] ADRs merged (scheduler, webhook and automation design).
- [ ] Automation records carry every CLAUDE.md section 6 field; revisions immutable and hashed; only approved revisions enable.
- [ ] DST, missed-run, overlap and concurrency conformance suites PASS.
- [ ] Signature, replay, dedupe, persist-before-ack and cross-tenant suites PASS.
- [ ] Self-escalation, privilege delta and separation-of-duties tests PASS; no agent path writes automations.
- [ ] No silent backend or secret transfer: backend-down and broker refusal tests PASS; secret canary absent everywhere.
- [ ] Idempotency under retries, restarts and ambiguous outcomes PASS; dead-letter replay requires authorization.
- [ ] Disable, pause and cancel meet the stated bounds; policy-under-failure tests PASS.
- [ ] Each template marked `available` passes its end-to-end test with the correct label; others `unavailable` with reasons.
- [ ] Slack, Linear and Notion triggers over the 5D connectors pass fixture tests; live smoke tests PASS or NOT RUN with reason.
- [ ] FR-AUT-006: tracker synchronization fixture tests for GitHub and Linear PASS (single update, echo suppression, conflict record, approval wait), or the requirement is deferred with Daniel's recorded acceptance.
- [ ] Measured acknowledgment latency, slot latency and load results recorded with methodology.
- [ ] Docs, traceability and changelog updated; PRs merged with recorded merge SHAs or left open with the blocker.

## 19. Review, rollback and known limitations

Rollback: a global automation kill switch (configuration flag checked by scheduler and ingress, with ingress still persisting deliveries) and per-automation disable; migrations have a forward-fix plan; templates are versioned so a bad template version is replaced by a new revision. Review focus: verification code paths, tenant derivation, idempotency keys, privilege delta completeness, outbound content redaction. Known limitations: provider webhook schemes, scopes and limits change and must be rechecked; GitHub does not sign timestamps, so replay protection depends on dedupe retention; local measurements do not predict deployed performance; Notion support may require polling; the automation UI arrives in Phase 11.

**Open owner decisions (record in [docs/planning/decisions.md](../docs/planning/decisions.md)):** scheduler technology (Temporal schedules versus PostgreSQL); creation of GitHub, Slack, Linear and Notion test workspaces and OAuth apps (no paid plans); webhook ingress method for live GitHub tests (`gh webhook forward` or delivery-record replay); default limits and approval policies per template; whether the PR review assistant may post comments on allowlisted repositories without per-run approval; raw inbox body retention; single-person tenant risk acceptance for self-approval of widening.

## 20. Git delivery

Suggested branches: `feat/automation-core-scheduler`, `feat/automation-webhooks-github-templates`, `feat/automation-integrations-slack-linear-notion`. Use [.github/pull_request_template.md](../.github/pull_request_template.md). Under the standing authorization: inspect the actual diff, target branch, head SHA, review state, conflicts and CI for that exact revision; run relevant checks; prefer squash; verify the merged state and record the merge SHA. Never force-push, rewrite history, self-approve a required independent review, bypass branch protection or weaken checks. If blocked, leave the PR open and report the exact blocker and next action; never report a pending PR as merged. This authorization covers AgentForge development only; product automations never inherit it for customer repositories and never merge without the repository's required reviews. Stop at the 10B boundary; the Phase 10 gate review is a separate session.

## 21. Completion and handoff report

Write `docs/planning/handoffs/<date>-phase-10b.md` from [TEMPLATE.md](../docs/planning/handoffs/TEMPLATE.md) and update [docs/planning/current.md](../docs/planning/current.md): ADR decisions; template availability and reasons; suite results by label (mock, fixture, sandbox, live-provider); measured latencies and load results with methodology; provider documentation versions or dates checked; owner decisions taken and pending; PR URLs and merge SHAs; known issues; recommended model and effort for the Phase 10 gate review (`opus` at `high`); exact next-session instruction.

## 22. Session start instruction

> Read CLAUDE.md, prompts/SESSION-PROTOCOL.md, docs/planning/current.md, the latest handoff and prompts/10b-automations-integrations.md completely. Execute only 10B for this session's slice (session 1: automation domain, revisions, scheduler with timezone, DST and missed-run policies, run lifecycle, idempotency, dead-letter queue and dry-run; later sessions as listed in section 13). No Coolify VPS access, no paid resources, no public endpoints or tunnels, no real secrets, no fabricated results. Run the real checks, update docs and traceability, merge eligible in-scope PRs under the delivery policy, report results and stop at the phase boundary.
