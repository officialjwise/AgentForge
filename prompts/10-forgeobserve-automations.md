# Phase 10: ForgeObserve and automations (overview and exit gate)

> **Boundaries for every Phase 10 session:** no access of any kind to the existing Hostinger KVM 4 / Coolify production VPS (no telemetry collection, agents, exporters or webhooks there); no paid resources or paid SaaS observability or integration plans; no public endpoints (webhook receivers run locally or in the approved Phase 9 testbed only); no external messages, merges, deployments or incident containment without the applicable approvals; no real secrets in chat, code, fixtures, logs or Git (OAuth tokens and webhook secrets live only in a secret manager or local ignored configuration); no fabricated dashboards data, SLOs, uptime, test results, CI results, merges or completion claims.

## 1. Header

| Field | Value |
|---|---|
| ID | 10 (phase overview; subphases 10A, 10B) |
| Title | ForgeObserve and automations |
| Status | **Planned** |
| Owner | Daniel Amoako Kodua (product owner), J-Wise Tech Solutions |
| Revision / date | 1.0, 2026-12-06 |
| Parent | Build order in [CLAUDE.md](../CLAUDE.md) section 11; [PHASE-INDEX.md](PHASE-INDEX.md) |
| Prerequisites | Phase 3 (control plane, identity, outbox); Phase 5 (policy and approvals, GitHub App, webhooks); Phase 6 (harness and agents for agent-driven templates); Phase 4 (backends); 8A/8B (alerts and cases, for the incident template); 9A/9B (deployment plans and testbed, for the deployment approval template and testbed telemetry) |
| Subphase files | [10a-observability.md](10a-observability.md), [10b-automations-integrations.md](10b-automations-integrations.md) |
| Estimated sessions | 10A: 2; 10B: 3 to 4; gate review: 1 |
| Environment class | Local macOS (primary); Linux compile-only CI; Cloud only for the Phase 9 testbed if still approved and running, and for provider sandboxes (GitHub test repository and the test accounts of the 5D connectors it reuses) only with owner approval |
| Requirement areas | FR-OBS-\*, NFR-OBS-\*, FR-AUT-\*, NFR-AUT-\*, FR-GIT-\* (webhooks), FR-POL-\*, FR-MCP-\* (integration connectors), SEC-\*, PRV-\* |

## 2. Objective and outcome

Phase 10 makes AgentForge observable and automatable without weakening governance. When Phase 10 is done:

- Services, workers and collectors emit OpenTelemetry traces and metrics with trace context propagated across API, orchestrator, runtime, MCP gateway and automation; Prometheus and Grafana provide dashboards and alerts locally; diagnostics are structured and redacted; label cardinality is bounded and enforced; collector and service readiness is reported; SLOs are proposed only after measurement.
- Diagnostic telemetry stays separate from forensic evidence: it can be sampled and expire; required evidence is never sampled or replaced by telemetry.
- A durable scheduler and event-triggered workflow layer runs versioned automations with owner, tenant, backend, trigger, conditions, task template, model profile, credential scope, allowed tools, limits, approval policy, schedule and timezone, enabled state, idempotency key and execution history.
- Signed webhooks with replay windows and deduplication, persist-before-acknowledge, rate limits, payload validation, dead-letter handling, dry-run and human escalation work under failure.
- The initial templates (issue-to-PR, PR review assistant, repository event monitor, scheduled dependency review, CI failure triage, scheduled security posture review, cloud deployment approval workflow, incident alert-to-case, evidence integrity verification) exist; GitHub integration first, then Slack, Linear and Notion adapters through scoped OAuth, webhooks or MCP.
- No agent can grant itself privileges or silently broaden a schedule; no backend or secret is transferred silently.

## 3. Subphase order, dependency graph and repository prerequisites

```mermaid
flowchart LR
  P3["Phase 3 control plane, outbox"] --> A["10A observability"]
  P5["Phase 5 policy, GitHub App, webhooks"] --> B["10B automations and integrations"]
  A --> B
  P6["Phase 6 harness and agents"] --> B
  P4["Phase 4 backends"] --> B
  P8["8A/8B alerts and cases"] --> B
  P9["9A/9B deployment plans"] --> B
  B --> G{"Phase 10 exit gate"}
```

Order: 10A first (trace propagation and metrics conventions that automations use), then 10B. 10B may start its contracts and scheduler core while 10A finishes dashboards, if branches do not conflict.

Verify before writing code (inspect, do not assume): Phases 3 and 5 **Verified**; existing logging library and redaction rules from Phase 3; any OpenTelemetry instrumentation added earlier; the 5B webhook receiver (signature verification, delivery ID storage) so 10B extends rather than duplicates it; the outbox and event transport; whether the Phase 9 testbed still exists and is within its approved window; Phase 8 and 9 template prerequisites (templates whose prerequisites are not verified ship as `unavailable` with honest status).

## 4. Mandatory reading (phase level)

[CLAUDE.md](../CLAUDE.md) completely (section 6 Automations, section 12 Observability and API rules, section 3 events and outbox rules, section 8 evidence separation and privacy); [SESSION-PROTOCOL.md](SESSION-PROTOCOL.md); [MODEL-STRATEGY.md](MODEL-STRATEGY.md); [docs/planning/current.md](../docs/planning/current.md); the latest handoff; [docs/architecture/overview.md](../docs/architecture/overview.md); [docs/api/conventions.md](../docs/api/conventions.md); [docs/security/threat-model.md](../docs/security/threat-model.md); [ADR-0009](../docs/adr/ADR-0009-proprietary-licensing-and-code-oss-upstream.md) (license review for telemetry components); [ADR-0010](../docs/adr/ADR-0010-commerce-entitlements-and-billing-boundary.md) (usage telemetry versus billing-grade metering); prompts [03a](03a-api-foundation-persistence.md), [05a](05a-policy-approval-mcp-gateway.md), [05b](05b-git-github-app.md), [06b](06b-forgeharness-state-machine.md). Design reference (not a dependency): OpenHands automation and backend documentation linked in CLAUDE.md section 14.

## 5. Model and effort (phase level)

| Session | Model alias | Effort | Reason | Lower-cost alternative | Escalate when |
|---|---|---|---|---|---|
| 10A | `sonnet` | `high` | Well-scoped instrumentation, configuration and dashboards with clear checks | `sonnet` at `medium` for dashboard JSON and documentation | Cardinality or redaction design questions, or cross-service propagation bugs: `opus` (`opus`) at `high` |
| 10B | `opus` | `high` | Webhook security, durable scheduling, DST semantics, idempotency and privilege boundaries | `sonnet` at `high` for template definitions, adapter fixtures and docs after the core is merged | Replay or dedupe defects, scheduler correctness under failure: `opus` at `xhigh` |
| Gate review | `opus` | `high` | Failure-mode verification | `sonnet` at `high` | Evidence gaps |

Start with `claude --model sonnet --effort high` or `claude --model opus --effort high`, or `/model <alias>` and `/effort <level>`, checking `/effort status`. `sonnet` needs Claude Code v2.1.284+, `opus` v2.1.280+ (`claude update`). Confirm availability in your own `/model` picker; plan entitlements are not assumed.

## 6. Environment and tooling matrix (phase level)

| Work | Where | Notes |
|---|---|---|
| Instrumentation, collector, Prometheus, Grafana | Local macOS, Docker Compose `observability` profile | Images pinned by digest; licenses recorded; memory limits set for the 8 GiB Mac |
| Scheduler, webhook receiver, automation service, adapters | Local macOS | Disposable PostgreSQL and event transport from earlier phases |
| GitHub webhook live test | Synthetic test repository with signed fixture deliveries by default; live forwarding only with owner approval and without exposing the control plane publicly | See 10B |
| Phase 5D connectors (Slack, Linear, Notion and the rest of the catalogue) | Built and tested in 5D; 10 adds only triggers and workflows over them. Recorded or synthetic fixtures by default; owner-approved test workspaces for live smoke tests | Tokens only in secret manager or local ignored config |
| Testbed telemetry | Phase 9 testbed only if still approved and running | Otherwise NOT RUN |
| CI | Linux compile-only hosted runners | Unit and integration tests with fixtures |
| Coolify VPS | Never | Excluded |

## 7. Phase scope and exclusions

In scope: 10A OpenTelemetry SDK setup and propagation, metrics and traces for core services and workers, collector pipeline with redaction and attribute allowlists, Prometheus scraping and alert rules, Grafana dashboards as code, structured diagnostics, cardinality budgets and checks, readiness endpoints, SLI definitions and measurement plan; 10B automation records and lifecycle, triggers, scheduler, timezone and DST and missed-run policies, webhooks (GitHub first, then the 5D providers that offer them), persist-before-ack inbox, dedupe and replay windows, rate limits, retries and dead-letter queue, dry-run, test runs, human escalation, initial templates, reuse of the 5D connectors through scoped OAuth, webhooks or MCP (no second adapter or grant), audit and evidence.

Excluded: paid SaaS observability; customer-facing status page (Phase 14B, which must report real monitored health); billing-grade metering and entitlements (Phase 14C; Phase 10 telemetry is not billing data); Forge Web automation and dashboard UI (Phase 11, which embeds or links these views); production on-call and SLAs (Phase 13); building connectors (they come from 5D; owner amendment DEC-1D-196).

## 8. Phase-wide architecture and contracts

```mermaid
flowchart TD
  SVC["Services and workers (OTel SDKs)"] --> COL["OTel Collector: redaction, allowlist, batching"]
  COL --> PROM["Prometheus (metrics)"]
  COL --> TR["Trace backend (license-reviewed)"]
  PROM --> GRAF["Grafana dashboards and alerts"]
  WH["Webhook receivers (GitHub, then 5D providers)"] --> INB[("Inbox: persist before ack, dedupe")]
  SCH["Durable scheduler"] --> RUNQ["Automation run queue"]
  INB --> RT["Deterministic routing and conditions"]
  RT --> RUNQ
  RUNQ --> POL{"Policy and approvals (5A)"}
  POL --> EXE["Execution: fixed API ops or harness task (model only when judgment needed)"]
  EXE --> AUD["Audit and evidence"]
  RUNQ --> DLQ[("Dead-letter queue")]
```

- **ForgeObserve** (CLAUDE.md module table: OpenTelemetry, Prometheus, Grafana): configuration in `infrastructure/monitoring/`, instrumentation helpers per language (`packages/telemetry-ts/`, a Python module in `packages/sdk-python/` or `services/agent-orchestrator/`, a Go package in the Go services), all following one semantic convention document.
- **Automation service** (`services/automation/`, the explicit addition in the CLAUDE.md layout): automation records, triggers, scheduler, inbox, routing, run lifecycle, adapters. Language decided in the 10B ADR (TypeScript recommended for consistency with the control plane and webhook handling).
- **Separation:** telemetry pipelines never write to the evidence vault and never feed evidence ingestion; evidence records may carry trace IDs as supporting links only.

## 9. Phase-wide security, privacy and trust boundaries

Webhook payloads, issue bodies, chat messages and documents from integrations are untrusted data, including prompt injection; they are validated, size-limited and isolated before any model sees them. Integration credentials are scoped per tenant and per integration, short-lived where the provider supports it, and never cross tenants or backends. Telemetry carries no secrets, prompts, source code, payloads or personal data beyond what the attribute allowlist permits. Automations cannot broaden their own trigger, schedule, tools, credential scope or approval policy; any such change is a new revision requiring human approval. No external messages, merges, deployments or containment without approvals.

## 10. Phase-wide evidence and audit impacts

Every automation run records the actor (service identity), trigger and its delivery or schedule reference, configuration revision, input and output hashes, policy decisions and approvals, outcome, retries and dead-letter events. Webhook deliveries record provider event IDs and signature verification results. Telemetry is diagnostic only; when an investigation needs it, it is cited as a supporting signal with its sampling and retention limits stated.

## 11. Phase exit gate (CLAUDE.md section 11, verbatim in substance)

**Build and deliver:** dashboards, traces/metrics, alerts, durable scheduler/webhook events, issue-to-PR, PR review, repository monitor and incident workflow; reuses the Phase 5D adapters.

**Exit gate:** dedupe/replay/authorization, schedules/disable/cancel, idempotency, audit and policy gates under failure; no silent backend or secret transfer.

Gate checklist (real evidence with PASS, FAIL, BLOCKED, NOT RUN or NOT APPLICABLE, under `docs/evidence/phase-10/` or the session protocol's location):

- [ ] 10A and 10B acceptance criteria met; PRs merged with recorded merge SHAs.
- [ ] Traces span API, orchestrator, runtime and automation for one automation run; dashboards and alert rules work locally with real data from that run.
- [ ] Cardinality checks enforced in CI; redaction verified (canary strings absent from telemetry backends).
- [ ] Duplicate and replayed webhook deliveries (same delivery ID, stale timestamp, bad signature) rejected or deduplicated with records; persist-before-ack survives a crash between persist and processing.
- [ ] Unauthorized trigger sources, cross-tenant routing and agent self-escalation attempts denied and recorded.
- [ ] Schedules honor timezone, DST transitions and missed-run policy in tests; disable, pause and cancel take effect within stated bounds; no run starts after disable.
- [ ] Idempotency keys prevent duplicate side effects across retries and restarts; dead-letter handling and replay require approval.
- [ ] Policy gates hold under failure: provider outage, policy service unavailable (fail closed for high-risk actions), approval timeout, model failure.
- [ ] No silent backend or secret transfer: changing an automation's backend or credential scope requires a new approved revision; tests prove secrets are never copied between backends.
- [ ] Issue-to-PR, PR review, repository monitor and incident alert-to-case templates run end to end in sandbox; automations over the 5D Slack, Linear and Notion connectors pass fixture tests without duplicating sends or grants (live smoke tests only if approved).
- [ ] Docs, ADRs, traceability and changelog updated; owner review recorded.

## 12. Ordered implementation across subphases

1. 10A: semantic conventions, SDK setup, propagation, collector with redaction, Prometheus, Grafana dashboards as code, alert rules, readiness endpoints, cardinality checks, SLI measurement plan.
2. 10B (session 1): automation contracts, records and revisions, scheduler with timezone and missed-run policies, run lifecycle, idempotency, dead-letter queue, dry-run.
3. 10B (session 2): webhook inbox, GitHub triggers, templates issue-to-PR, PR review, repository monitor, CI failure triage, dependency and security posture reviews, evidence integrity verification.
4. 10B (session 3): incident alert-to-case and deployment approval templates (if 8 and 9 verified), triggers and templates over the 5D Slack, Linear and Notion connectors, escalation, failure-mode suite.
5. Gate review session.

## 13. Phase-wide failure handling

Inbox writes are transactional with dedupe keys; processing is at-least-once with idempotent consumers, never claimed as exactly-once; retries are bounded with backoff and jitter; poison messages go to the dead-letter queue with reasons; schedulers recover missed runs per policy after downtime; telemetry export failures never block request handling (bounded queues, drop counters reported); high-risk automation actions fail closed when policy, approval or evidence prerequisites are unavailable, while low-risk workflows log the degraded state explicitly.

## 14. Phase test strategy

Unit tests for conventions, cardinality budgets, schedule computation (property tests across DST boundaries in several timezones), signature verification and dedupe; integration tests with Compose (collector, Prometheus, Grafana, PostgreSQL, event transport); crash and restart tests; adversarial webhook tests; policy-under-failure tests; template end-to-end tests in sandbox; adapter fixture tests. Label fixture, sandbox and live-provider results separately.

## 15. Reproducible commands (placeholders until tools exist)

```bash
docker compose -f infrastructure/docker/compose.dev.yml --profile observability up -d   # placeholder
pnpm check && uv run pytest -q
pnpm --filter <automation-package> test
forge automations list                                   # placeholder
forge automations test-run <automation-id> --dry-run     # placeholder
```

## 16. CI, documentation and traceability

Each PR updates `docs/traceability/matrix.md` (OBS, AUT IDs), `docs/architecture/overview.md` (telemetry plane and automation layer), `docs/operations/` (observability runbook, automation operations, dead-letter replay), `docs/api/` (automation API, webhook contracts), `docs/security/threat-model.md`, ADRs (telemetry stack and licensing; scheduler and webhook design), `docs/planning/current.md`, `docs/planning/implementation-status.md`, `CHANGELOG.md`, `THIRD_PARTY_NOTICES.md`.

## 17. Definition of done (phase)

All section 11 items PASS with real evidence, or are BLOCKED with a stated external reason (for example no approved provider test workspace) while fixture coverage passes; no unresolved critical findings; status **Verified** only after the gate review.

## 18. Review, rollback and known limitations

Automations can be disabled globally by a kill switch and per automation; telemetry can be turned off per service without affecting function. Known limitations: SLOs are proposals until enough measurement exists; local Grafana and Prometheus are single-node development setups; provider APIs change and need pinned API versions; live integration tests depend on owner-approved test workspaces.

## 19. Open owner decisions (record in docs/planning/decisions.md)

Grafana and other AGPL-licensed components (for example some trace or log backends) for internal use versus customer-facing use, pending license review; trace backend choice; telemetry retention; whether to create GitHub, Slack, Linear and Notion test workspaces and OAuth apps for live smoke tests; webhook ingress method for live tests (no public exposure of the control plane); default automation limits and approval policies per template.

## 20. Git delivery

Branches such as `feat/forgeobserve-otel-metrics`, `feat/automation-scheduler-webhooks`, `feat/automation-templates-integrations`, `docs/phase-10-gate-review`. Use the PR template. Under the standing authorization: inspect the actual diff, target branch, head SHA, review state, conflicts and CI for that exact revision; run relevant checks; prefer squash; verify the merged state and record the merge SHA. Never force-push, rewrite history, self-approve a required independent review, bypass branch protection or weaken checks. If blocked, leave the PR open and report the blocker and next action; never report a pending PR as merged. This authorization covers AgentForge development only; product automations never inherit it for customer repositories. Stop at the phase boundary.

## 21. Completion and handoff report

Record `docs/planning/handoffs/<date>-phase-10-gate.md` and update `docs/planning/current.md`: gate checklist with evidence paths, measured telemetry overhead and cardinality, failure-mode results, template availability, adapter results by fixture, sandbox and live labels, PR URLs and merge SHAs, open owner decisions, known issues, recommended model and effort for Phase 11A, and the exact next-session instruction.

## 22. Session start instruction

Subphases start from their own files. For the gate review session, Daniel pastes:

> Read CLAUDE.md, prompts/SESSION-PROTOCOL.md, docs/planning/current.md, the latest handoff and prompts/10-forgeobserve-automations.md completely. Execute only the Phase 10 exit-gate review: verify 10A and 10B are merged, rerun the dedupe, replay, authorization, schedule, idempotency and policy-under-failure suites, record real evidence, fix only in-scope gate defects, merge eligible in-scope PRs under the delivery policy, report results and stop at the phase boundary.
