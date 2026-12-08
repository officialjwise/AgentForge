# 10A: Observability: OpenTelemetry, metrics, alerting, dashboards

> **Boundaries for this session:** no access of any kind to the existing Hostinger KVM 4 / Coolify production VPS (no exporters, agents, scrapes or telemetry collection there); no paid resources or paid SaaS observability; no public endpoints (OTLP receivers, Prometheus, Grafana and trace UIs bind to `127.0.0.1` locally); no external alert notifications (no email, Slack or paging receivers in this slice); no real secrets in chat, code, fixtures, logs or Git (Grafana admin credentials only in local ignored configuration); no fabricated metrics, dashboards data, overhead measurements, SLOs, uptime, test results, CI results, merges or completion claims.

## 1. Header

| Field | Value |
|---|---|
| ID | 10A |
| Title | OpenTelemetry, metrics, alerting, dashboards |
| Status | **Planned** |
| Owner | Daniel Amoako Kodua (product owner), J-Wise Tech Solutions |
| Revision / date | 1.0, 2026-12-06; amended 2026-12-08 planning amendment (DEC-PAM-01 to DEC-PAM-36, SRS 0.8): platform overview signals; managed-execution metrics are emitted in 9C-1 and their dashboards built in 9C-5 on this stack, so 10A does not depend on 9C |
| Parent phase | 10, read [10-forgeobserve-automations.md](10-forgeobserve-automations.md) first |
| Prerequisites | Phase 3 (API foundation, correlation IDs, structured logging, outbox, health endpoints); Phase 4 (runtime workers); 5A (policy and MCP gateway); 6A and 6B (model gateway and harness, for run, tool and model spans); 1D (ForgeSensor `HealthReporter`, for sensor health metrics) |
| Estimated sessions | 2 (session 1: ADR, conventions, telemetry packages, propagation, collector with redaction, Prometheus and trace backend; session 2: dashboards and alert rules as code, cardinality and canary checks, readiness, SLI measurement plan, overhead measurement, docs) |
| Environment class | Local macOS (primary, Docker Compose `observability` profile); Linux compile-only CI; authorized isolated Linux lab only for the optional real-sensor health extension in section 6 |
| Requirement areas | FR-OBS-\*, NFR-OBS-\*, SEC-\*, PRV-\*, FR-SEN-\* (health reporting), FR-EVD-\* (separation rules) |

## 2. Objective and outcome

Give operators and developers diagnostic visibility into AgentForge without leaking data and without confusing diagnostics with evidence. When 10A is done:

- TypeScript, Python and Go services use one shared telemetry convention (`telemetry-conventions/v1`) through small helper packages, emit OpenTelemetry traces and metrics, and propagate W3C Trace Context across HTTP, the event transport (message headers), outbox rows and worker boundaries, so one agent run produces one connected trace from API to orchestrator to runtime and MCP gateway.
- An OpenTelemetry Collector applies an attribute allowlist and redaction before anything reaches a backend; Prometheus stores metrics; a license-reviewed trace backend stores traces; Grafana (subject to the license decision in section 19) shows dashboards provisioned from files in Git; alert rules are code with unit tests.
- Metric label cardinality is bounded by a checked-in budget and enforced in CI; forbidden labels (run, task, user, trace IDs, raw paths, error text) cannot be emitted through the helper APIs.
- Every service exposes liveness and readiness endpoints with a common response schema; collector, Prometheus, trace backend and ForgeSensor health are visible.
- SLIs are defined and a measurement plan exists; no SLO target is set until a measured baseline exists, an ADR proposes it and Daniel approves it. No SLA is stated anywhere.
- Diagnostic telemetry is separate from forensic evidence by design, by storage and by test.

## 3. Dependency graph and repository prerequisites

```mermaid
flowchart LR
  P3["3A API, logging, outbox, health"] --> A["10A observability"]
  P4["4A/4B runtime workers"] --> A
  P5["5A policy, MCP gateway"] --> A
  P6["6A model gateway, 6B harness"] --> A
  S1D["1D sensor HealthReporter"] --> A
  A --> B["10B automations (uses conventions and metrics)"]
  A --> W11["11A Forge Web operational views"]
  A --> E13["13 SLOs, on-call, hardening"]
```

Inspect, do not assume, before writing code:

1. Which services and workers actually exist and run (`services/*`, `agents/*`, `mcp-servers/*`), their languages and entry points.
2. The logging library and redaction helpers chosen in Phase 3, the correlation ID middleware, and whether any service already starts spans or accepts `traceparent`.
3. How the outbox stores rows and how the event transport carries headers (so trace context can ride with messages); whether Temporal was introduced.
4. The existing Compose file(s) under `infrastructure/docker/` and port usage (the website dev server uses `localhost:3000`, so Grafana must not).
5. Docker availability and free memory on the Mac (`vm_stat`, Activity Monitor); the lab VM should be stopped unless the optional extension runs.
6. The 1D `HealthReporter` interface, its states and how health snapshots leave the sensor.
7. ADR-0009 (license policy) and [docs/planning/decisions.md](../docs/planning/decisions.md) for any prior owner decision on AGPL components.
8. Current OpenTelemetry SDK, Collector, Prometheus, trace backend and Grafana releases and their licenses, read from official sources at implementation time; pin exact versions and image digests, never `latest`.

## 4. Mandatory reading

[CLAUDE.md](../CLAUDE.md) completely (section 12 Observability and API rules, section 3 telemetry plane versus forensic plane, section 8 privacy and evidence vault rules, section 4 stack table); [SESSION-PROTOCOL.md](SESSION-PROTOCOL.md); [docs/planning/current.md](../docs/planning/current.md); the latest handoff; [10-forgeobserve-automations.md](10-forgeobserve-automations.md); [docs/architecture/overview.md](../docs/architecture/overview.md) and [docs/architecture/trust-domains.md](../docs/architecture/trust-domains.md); [docs/api/conventions.md](../docs/api/conventions.md) (health endpoints, correlation IDs, error codes); [ADR-0007](../docs/adr/ADR-0007-evidence-semantics-and-integrity.md); [ADR-0009](../docs/adr/ADR-0009-proprietary-licensing-and-code-oss-upstream.md); [ADR-0010](../docs/adr/ADR-0010-commerce-entitlements-and-billing-boundary.md) (usage telemetry is not billing data); [docs/security/threat-model.md](../docs/security/threat-model.md); [03a-api-foundation-persistence.md](03a-api-foundation-persistence.md); [01d-transport-spool-health.md](01d-transport-spool-health.md); [docs/operations/environment-matrix.md](../docs/operations/environment-matrix.md). External, at implementation time: OpenTelemetry specification and semantic conventions (https://opentelemetry.io/docs/), Prometheus naming and instrumentation guidance, the chosen trace backend and Grafana provisioning documentation.

## 5. Recommended Claude Code model and effort

| Item | Recommendation |
|---|---|
| Model | `sonnet` |
| Effort | `high` |
| Reason | Well-bounded instrumentation and configuration work with objective checks (propagation tests, cardinality counts, rule tests) |
| Lower-cost alternative | `sonnet` at `medium` for dashboard JSON, alert rule tests and documentation after the conventions and packages are merged |
| Escalation triggers | Redaction or cardinality design disputes, cross-language propagation bugs not fixed within two attempts, or any canary string found in a backend: `opus` at `high` |
| Start | `claude --model sonnet --effort high`, or `/model sonnet` then `/effort high`; confirm with `/effort status` |

`sonnet` requires Claude Code v2.1.284+, `opus` v2.1.280+ (`claude update`). Confirm availability in your own `/model` picker. This is the model that builds AgentForge; it is unrelated to AgentForge's runtime providers. See [MODEL-STRATEGY.md](MODEL-STRATEGY.md).

## 6. Environment and tooling matrix

| Work | Where | Notes |
|---|---|---|
| Telemetry packages (TS, Python, Go), unit tests | Local macOS | Node.js LTS and pnpm per repo pins; uv for Python; Go version per the Go modules from Phase 4 |
| Collector, Prometheus, Alertmanager, trace backend, Grafana | Local macOS, Docker Compose profile `observability` | Images pinned by digest; every port bound to `127.0.0.1`; `mem_limit` per container |
| Rule and config validation | Local macOS and CI | `promtool` and collector `validate` run from the pinned images |
| Cardinality and canary checks | Local macOS and CI | Fixture traffic only |
| Overhead measurement | Local macOS | Record hardware, OS, load generator, configuration; results are environment-specific |
| ForgeSensor health with mock source | Local macOS | Uses the 1A mock `EventSource` and the 1D health path |
| ForgeSensor health with real Linux sensor (optional) | Authorized isolated lab `ssh agentforge-lab` | Only if 1B and 1D are **Verified**; see the lab block below |
| CI | Linux compile-only hosted runners | No lab, no provider keys |
| Coolify VPS | Never | Excluded |

**Memory budget (8 GiB Mac):** the `observability` profile (collector, Prometheus, Alertmanager, trace backend, Grafana) targets at most 1.5 GiB combined resident memory, measured with `docker stats --no-stream` and recorded. Set `mem_limit` on each container and Prometheus `--storage.tsdb.retention.size` (for example 1 GiB) and a short time retention for development. Do not run this profile together with the lab VM, an IDE build, the `e2e-minimal` profile from 7D or sensor stress tests.

### Authorized isolated Linux lab (only for the optional real-sensor health extension)

Operational and validated per owner-provided transcripts (2026-12-06):

| Item | Observed baseline |
|---|---|
| Guest | Ubuntu Server 24.04.5 LTS, `aarch64`, kernel `6.8.0-155-generic`, VirtualBox on Daniel's M2 Mac |
| Resources | 2 vCPU, 2048 MiB RAM (1.9 GiB reported, 1.6 GiB available at inventory), 30 GiB dynamically allocated disk (24 GB available at inventory), no swap |
| Access | Non-root user `officialjwise`; NAT `127.0.0.1:2222` to guest TCP 22; macOS SSH alias `agentforge-lab`; passphrase-protected key never copied to the guest, repository or cloud |
| Toolchain | GCC/G++ 13.3.0; Clang/LLVM 18.1.3 (BPF, bpfel, bpfeb targets); CMake 3.28.3; Ninja 1.11.1; libbpf development package 1.3.0; bpftool 7.4.0 (reports libbpf 1.4); readable kernel BTF |
| Probed capabilities | BPF syscall and JIT, kprobe, tracepoint, raw tracepoint, tracing, perf_event, cgroup and LSM program types; hash, array and ringbuf maps; inode_storage unavailable; uprobe configuration enabled (attachment not proven); BPF syscalls restricted to privileged users |
| Snapshot | Powered-off `AgentForge-Lab-Baseline-v1` (UUID `eabdba9d-2ea0-4a9e-ab9c-e4c66844e611`); restore never automatic and not yet exercised; new snapshots only with owner approval |

**Owner-reported historical reference evidence (not repository test evidence):** the out-of-repo experiment `~/agentforge-lab-tests/ebpf-smoke/` (tracepoint `syscalls/sys_enter_getpid`, PID filter, ring buffer to a C++20/libbpf collector) reported `ALL SMOKE TESTS PASSED` twice: first run PID 2693, monotonic timestamp 1389410861991 ns; after restart PID 981, timestamp 89864725320 ns. These are illustrative observations (timestamps are not wall-clock UTC) and do not show that the AgentForge sensor exists or works.

**Unverified:** x86-64 live support, CO-RE relocation, active BPF LSM enforcement, nested virtualization (`/dev/kvm`, Firecracker), other hooks, load and long-running tests, snapshot restore, full product integration.

Binding SSH workflow (from macOS, owner starting or unlocking the VM when necessary):

```bash
VBoxManage list runningvms
# If stopped, start the existing VM; do not create a new one.
VBoxManage startvm agentforge-lab --type headless
# After boot, connect or run bounded remote commands.
ssh agentforge-lab
ssh -o BatchMode=yes -o ConnectTimeout=10 agentforge-lab 'hostname; uname -m; uname -r; free -h; df -h /'
# Owner-interactive reference test, only within the authorized lab:
ssh -t agentforge-lab 'cd ~/agentforge-lab-tests/ebpf-smoke && sudo ./collector'
VBoxManage snapshot agentforge-lab list
```

Rules: start only if stopped, never blindly restart a running guest; if BatchMode fails (locked key or stopped VM), report the blocker and ask the owner, never bypass authentication or host-key checks; validate hostname and the expected checkout of the exact pushed commit before running work; use bounded SSH commands and propagate exit codes; record command, commit SHA and sanitized output; compile as the non-root user with `cmake --build <build-dir> --parallel 1` (at most 2 if measured memory permits); privileged steps (the sensor loader) need explicit scoped authorization and an owner-entered sudo password in an interactive terminal, never captured, never passwordless sudo; shut down only when approved and idle with `ssh -t agentforge-lab 'sudo poweroff'`, then verify with `VBoxManage list runningvms`. Cloud sessions and hosted CI cannot reach the lab.

**How the extension works:** no new network path from the guest to the Mac is opened. The sensor runs a bounded synthetic workload in the lab and writes health snapshots through its 1D health path to a local file in the guest; the session copies the sanitized snapshot file to the Mac over SSH, records SHA-256 digests computed on both sides from the real files, and replays it into the local health-to-metrics converter. Results are labeled `live-lab-derived`, with commit SHA, kernel and architecture.

**Lab cleanup and export checklist:** stop synthetic workloads; detach probes and verify none remain (owner-run listing compared with the pre-test state); remove fixtures and temporary credentials; export sanitized health snapshots with integrity manifests to approved private storage (no raw telemetry or large dumps in Git); record commit SHA, architecture, kernel, toolchain versions, workload configuration, outcomes and limitations (compute any digest from real data, never invent one); power off when idle with approval and verify state; no snapshot creation, restore or deletion without owner approval.

## 7. Scope and explicit exclusions

In scope: telemetry ADR (stack, licenses, ports, retention); `telemetry-conventions/v1`; helper packages for TypeScript, Python and Go; HTTP, event transport, outbox and worker propagation; span and metric instrumentation of existing services; collector pipeline with allowlist, redaction, batching, bounded queues and tail sampling; Prometheus with recording and alert rules; Alertmanager with local-only receivers; trace backend; Grafana provisioning and dashboards as code (subject to section 19); structured log schema and redaction; liveness and readiness endpoints; ForgeSensor health metrics conversion; cardinality budget and CI check; canary redaction test; SLI definitions and measurement plan; overhead measurement; runbook.

Excluded: paid SaaS observability; a log storage backend (logs stay structured on stdout and local rotated files until the ADR and owner choose a backend, see section 19); external alert notifications (10B may route alerts to Slack later, through policy); customer-facing dashboards or status page (Phase 11 operational views and Phase 14B status page must use server-side, tenant-filtered queries, never raw Grafana); billing-grade metering (Phase 14C); SLO targets and SLAs; production on-call (Phase 13); any telemetry from the Coolify VPS or from systems AgentForge does not own; adding an OpenTelemetry dependency to the privileged ForgeSensor loader (see section 8).

## 8. Architecture and module boundaries

```mermaid
flowchart TD
  TS["TS services: @agentforge/telemetry"] -->|"OTLP (127.0.0.1)"| COL["OTel Collector"]
  PY["Python harness: agentforge_telemetry"] -->|"OTLP"| COL
  GO["Go workers: telemetry package"] -->|"OTLP"| COL
  SEN["ForgeSensor HealthReporter (1D)"] --> ING["Sensor health converter (evidence ingestion side)"]
  ING -->|"metrics only"| COL
  COL -->|"allowlist, redaction, batching, tail sampling"| PROM["Prometheus"]
  COL --> TRB["Trace backend"]
  PROM --> AM["Alertmanager (local receivers only)"]
  PROM --> GRAF["Grafana (provisioned from Git)"]
  TRB --> GRAF
  COL -.-|"no data path"| EVD[("Evidence vault")]
```

Layout (create only what is used):

```text
packages/telemetry-ts/           # @agentforge/telemetry: SDK setup, bounded label helpers, propagation for HTTP and messages, redaction
packages/telemetry-py/           # agentforge_telemetry (uv workspace member)
packages/telemetry-go/           # Go module: telemetry setup, bounded labels, propagation
infrastructure/monitoring/
  otel-collector/config.yaml
  prometheus/prometheus.yml
  prometheus/rules/recording.yml
  prometheus/rules/alerts.yml
  prometheus/tests/*.yml         # promtool rule unit tests
  alertmanager/alertmanager.yml  # local receivers only
  grafana/provisioning/datasources/datasources.yml
  grafana/provisioning/dashboards/dashboards.yml
  grafana/dashboards/*.json
  cardinality-budget.yaml
  README.md
infrastructure/docker/compose.dev.yml   # adds the observability profile (extend the existing file)
docs/operations/telemetry-conventions.md
docs/operations/observability.md        # runbook
docs/operations/sli-measurement-plan.md
docs/adr/ADR-00NN-telemetry-stack.md    # next free number per docs/adr/README.md
```

Boundaries and dependency direction:

- Services depend on their language's telemetry package; telemetry packages depend only on OpenTelemetry SDKs and the shared conventions. No telemetry package imports service code.
- The telemetry plane has no write path to the evidence vault, evidence ingestion or custody records, and evidence code does not depend on telemetry packages for correctness. Evidence records may store `trace_id` and `span_id` as optional supporting references only.
- **ForgeSensor:** the privileged loader and collector stay free of an OpenTelemetry SDK dependency (smaller attack surface in the privileged component, and health already has a defined 1D channel). The evidence ingestion side converts received health snapshots into metrics. Record this decision in the ADR.
- The collector is the only component that talks to backends; services never hold backend credentials.
- Collector distribution: the pinned contrib distribution is acceptable for development because the redaction, filter, transform and tail sampling processors live there; the ADR records a plan to build a minimal custom collector with the OpenTelemetry Collector Builder for deployed environments (fewer components, smaller attack surface).

## 9. Functional and nonfunctional requirements

| ID | Area | Requirement |
|---|---|---|
| 10A-F01 | FR-OBS | `telemetry-conventions/v1` defines resource attributes (`service.name`, `service.version`, `service.instance.id`, `deployment.environment`, `agentforge.telemetry.schema_version`), span names, metric names, units, allowed attributes and allowed labels per metric |
| 10A-F02 | FR-OBS | Helper APIs in TS, Python and Go expose bounded label types (TS string unions, Python `Enum`, Go typed constants); values outside the allowlist map to `other` and increment `agentforge.telemetry.label_overflow` |
| 10A-F03 | FR-OBS | W3C Trace Context propagated over HTTP, event transport message headers, outbox rows (stored `traceparent` column) and worker handoffs; baggage disabled by default |
| 10A-F04 | FR-OBS, SEC | Inbound `traceparent` from unauthenticated or public clients is not trusted: the edge starts a new trace and records a span link; trace IDs are never used for authorization |
| 10A-F05 | FR-OBS, PRV | Trace context is not injected into requests to external third-party hosts (model providers, GitHub, cloud APIs) unless an allowlist entry says so |
| 10A-F06 | FR-OBS | One agent run produces one connected trace covering API request, orchestrator step, policy decision, tool invocation, runtime execution and model gateway call |
| 10A-F07 | FR-OBS | Metrics catalog implemented (section 10) for services that exist; missing services listed as not instrumented, not faked |
| 10A-F08 | FR-OBS, PRV | Collector applies an attribute allowlist and value redaction (token-shaped strings, private key headers, JWT-shaped strings, configured patterns) to spans, metrics and logs before export |
| 10A-F09 | FR-OBS | Structured JSON logs with the schema in section 10, carrying `trace_id`, `span_id` and `correlation_id`; static message templates; bounded size |
| 10A-F10 | FR-OBS | `/healthz` (liveness) and `/readyz` (readiness) on every service with the common response schema; telemetry exporter failure never makes a service unready |
| 10A-F11 | FR-OBS, FR-SEN | Sensor health states, heartbeat age, events received and dropped by reason, sequence gaps and attach failures by hook exposed as metrics from the ingestion side |
| 10A-F12 | FR-OBS | Prometheus recording rules for RED metrics per service and SLIs; alert rules with `promtool` unit tests; Alertmanager with local receivers only |
| 10A-F13 | FR-OBS | Dashboards as code: platform overview, runs and tools, policy and approvals, model gateway (diagnostic usage), events and outbox, runtime backends and workspaces, ForgeSensor health, telemetry pipeline self-monitoring |
| 10A-F14 | FR-OBS | SLI definitions and a measurement plan; SLO burn-rate rules exist only as disabled templates until an SLO is approved |
| 10A-F15 | FR-EVD | Documented and tested separation between telemetry and evidence (section 12) |
| 10A-F16 | FR-ADM | Platform overview signals: an operator port that returns only real monitored aggregates (service health, error rates, queue depths, ingestion lag) for the administration console; a signal with no source is absent, not estimated (FR-ADM-025, Should) |
| 10A-F17 | FR-OBS | The metrics stack accepts the managed-execution series of FR-OBS-004 with their cardinality limits. Those series are emitted by 9C-1 and their dashboards and cost views are built in 9C-5; nothing in 10A requires the managed fleet to exist |

| ID | Area | Nonfunctional requirement (verifiable) |
|---|---|---|
| 10A-N01 | NFR-OBS | Active series per service under fixture traffic at most the budget in `cardinality-budget.yaml` (initial development budget 2,000 per service, revised only by a reviewed change); CI fails above budget |
| 10A-N02 | NFR-OBS | Zero forbidden labels emitted (checked by scraping and by the in-memory reader in tests) |
| 10A-N03 | NFR-OBS, PRV | Zero canary strings found in Prometheus, the trace backend or log files after the canary test |
| 10A-N04 | NFR-OBS | Telemetry overhead target: at most 5 percent added p95 latency and at most 5 percent added CPU on the fixture benchmark endpoint, measured and recorded with methodology; if exceeded, record the result and adjust sampling, do not hide it |
| 10A-N05 | NFR-OBS | With the collector stopped for 5 minutes, services keep serving; exporter queues stay bounded (for example 2,048 spans per process) and drops are counted |
| 10A-N06 | NFR-OBS | Log line at most 8 KiB; per call site rate limit; no request or response bodies |
| 10A-N07 | NFR-OBS | `observability` profile at most 1.5 GiB combined resident memory on the Mac, measured |
| 10A-N08 | NFR-OBS | Readiness endpoint responds within 1 second with dependency checks bounded by per-check timeouts (for example 300 ms) |

## 10. Contracts, domain models, serialization and versioning

**Metrics catalog (initial, `telemetry-conventions/v1`):** use OpenTelemetry semantic conventions where they exist (for example HTTP server duration) and the `agentforge.` namespace otherwise. Prometheus names are derived by the exporter (dots to underscores, unit suffixes); document both forms.

| Metric | Type | Allowed labels (bounded) |
|---|---|---|
| `http.server.request.duration` | histogram (s) | `http.request.method`, `http.route` (template, never raw path), `http.response.status_code` |
| `agentforge.run.started` / `agentforge.run.completed` | counter | `backend_kind`, `mode`, `outcome` |
| `agentforge.run.duration` | histogram (s) | `backend_kind`, `outcome` |
| `agentforge.tool.invocations` | counter | `tool_name` (registry, at most 200 values), `decision` (`allow`, `deny`, `approval_required`), `outcome` |
| `agentforge.policy.decision.duration` | histogram (s) | `decision` |
| `agentforge.approvals.pending` | gauge | `risk_class` |
| `agentforge.model.requests` | counter | `provider`, `model` (configured registry only), `outcome`, `finish_reason` |
| `agentforge.model.tokens` | counter | `provider`, `direction` (`input`, `output`); diagnostic only, not billing |
| `agentforge.outbox.pending` / `agentforge.outbox.lag` | gauge / gauge (s) | `service` |
| `agentforge.events.redeliveries` / `agentforge.events.dlq.size` | counter / gauge | `stream`, `consumer` (registry) |
| `agentforge.workspaces.active` | gauge | `backend_kind` |
| `agentforge.sensor.health_state` | gauge (enum value) | `collector_id` (enrolled collectors, budget at most 50 in development), `state` |
| `agentforge.sensor.events` | counter | `collector_id`, `result` (`received`, `dropped`), `reason` (`ringbuf_full`, `queue_overflow`, `spool_full`, `parse_error`, `none`) |
| `agentforge.sensor.sequence_gaps` / `agentforge.sensor.heartbeat_age` | counter / gauge (s) | `collector_id` |
| `agentforge.sensor.attach_failures` | counter | `collector_id`, `hook` (registry) |
| `agentforge.telemetry.label_overflow` | counter | `metric`, `label` |

10B adds `agentforge.webhook.received`, `agentforge.automation.runs` and scheduler metrics under the same rules.

**Forbidden metric labels:** `run_id`, `task_id`, `attempt_id`, `user_id`, `principal_id`, `tenant_id`, `trace_id`, `span_id`, `request_id`, `correlation_id`, raw URL paths, repository names, file paths, email addresses, error messages (use bounded error `code` values from the catalog in [docs/api/conventions.md](../docs/api/conventions.md)). Per-tenant usage belongs to the durable metering pipeline (Phase 14C, ADR-0010), not to Prometheus labels. Trace links from metrics use exemplars where the pinned Prometheus version supports them (verify), never labels.

**Span attributes:** spans may carry opaque identifiers needed for debugging (`agentforge.tenant_id`, `agentforge.run_id`, `agentforge.task_id`, `agentforge.tool_name`, `agentforge.policy_decision_id`), because traces are operator-only data with short retention. Spans never carry prompts, model outputs, source code, file contents, command lines with arguments, environment variables, tokens, cookies, request or response bodies, email addresses or names. Model spans carry provider, model, token counts and finish reason only.

**`cardinality-budget.yaml` (shape):**

```yaml
schema: agentforge.cardinality-budget/v1
default_series_budget_per_service: 2000
forbidden_labels: [run_id, task_id, attempt_id, user_id, principal_id, tenant_id, trace_id, span_id, request_id, correlation_id]
metrics:
  agentforge.tool.invocations:
    labels:
      tool_name: { max_values: 200, source: tool-registry }
      decision: { values: [allow, deny, approval_required] }
      outcome: { values: [success, error, timeout, cancelled] }
```

**Log record (JSON, one per line):** `ts` (UTC RFC 3339 with milliseconds), `level` (`debug`, `info`, `warn`, `error`), `service`, `version`, `env`, `event` (stable dotted name), `msg` (static template), `code` (bounded error code or null), `correlation_id`, `trace_id`, `span_id`, `tenant_id` (opaque, operator-only), plus allowlisted fields for that event. Redaction runs before serialization. Logs are diagnostic and may be dropped under pressure; required evidence never relies on them.

**Health response:**

```json
{
  "schema": "agentforge.health/v1",
  "status": "ready",
  "service": "api-gateway",
  "version": "<build version>",
  "checks": [
    { "name": "postgres", "status": "pass", "observed_at": "<UTC timestamp>", "duration_ms": 4, "code": null }
  ]
}
```

`status` is `ready`, `degraded` or `not_ready`; check `status` is `pass`, `warn` or `fail`. No hostnames, connection strings or error text in the body; detail is a bounded `code`. Health endpoints listen on the internal interface only.

**Versioning:** conventions carry `telemetry-conventions/v1`. Renaming or removing a metric or label is a breaking change: dual-emit for at least one release, update dashboards and rules in the same PR, record in `CHANGELOG.md`. Adding a label value to a bounded set requires a budget update in the same PR.

## 11. Security, privacy and trust boundaries

| STRIDE | Threat | Mitigation | Test |
|---|---|---|---|
| Spoofing | A process pushes fake telemetry to the OTLP receiver | Receivers bind to `127.0.0.1` locally; in deployed environments internal network plus mTLS or authenticator extension (designed in ADR, implemented with 9B or 13) | Port binding check in Compose test |
| Tampering | Telemetry altered or suppressed to hide activity | Telemetry is not evidence; the forensic plane is independent; pipeline self-monitoring alerts on gaps | Collector-stopped test raises the pipeline alert |
| Repudiation | Undocumented config change to rules or redaction | All configuration in Git, reviewed PRs; config digest exported as a resource attribute | Review checklist |
| Information disclosure | Secrets, prompts, personal data in spans, logs or labels | SDK-side attribute allowlist, collector redaction processor with allowlisted keys and blocked value patterns, forbidden labels, canary test | Canary test (section 15) |
| Information disclosure | Grafana or trace UI exposed, default credentials | Bind to `127.0.0.1`, anonymous access off, admin credentials only in local ignored config, plugin installation disabled, no database data sources | Config test |
| Information disclosure | Cross-tenant visibility | Telemetry backends are operator-only; any customer-facing view (Phase 11) uses server-side tenant-filtered queries | Documented requirement and test hook for Phase 11 |
| Denial of service | Cardinality explosion, log floods, exporter backpressure | Budgets, bounded label helpers, rate-limited logging, bounded queues, memory limits, retention by size | Cardinality and collector-stopped tests |
| Elevation of privilege | Grafana data sources or plugins used to reach internal systems | Only Prometheus and the trace backend as data sources; no credentials for other systems in Grafana | Provisioning lint |

Trace context from outside is untrusted (10A-F04). Telemetry egress goes only to the local collector; no telemetry leaves the machine in this slice.

## 12. Evidence, audit and forensic impacts

| Property | Diagnostic telemetry | Forensic evidence |
|---|---|---|
| Purpose | Performance, errors, capacity, operations | Reconstruct what happened, with integrity and custody |
| Sampling | Allowed (head and tail sampling) | Never sampled |
| Loss | Tolerated, counted | Tracked as gaps, never tolerated silently |
| Retention | Short, size-bounded (development defaults recorded in the ADR) | Per approved retention and legal hold |
| Storage | Telemetry backends | Evidence vault only |
| Integrity | None claimed | Hashes, signatures, chains (ADR-0007) |

Rules: telemetry never feeds evidence ingestion; nothing required as evidence is emitted only as telemetry; evidence records may reference `trace_id` and `span_id` as supporting links whose relationship is at most `inferred` unless corroborated; if an investigation needs telemetry, 8B exports a snapshot into the case as a derived artifact with hash, custody record and the label "diagnostic telemetry, sampled, may be incomplete". Telemetry deletion never affects evidence. Configuration changes to redaction and allowlists are reviewed PRs, which gives an audit trail of what telemetry could contain at any time.

## 13. Ordered implementation steps and target file layout

1. Read section 4, inspect section 3 items, and confirm the AGPL decision for Grafana and the trace backend with Daniel (section 19). Write `docs/adr/ADR-00NN-telemetry-stack.md` (stack, licenses read from official sources, pinned versions and digests, ports, retention, collector distribution, sensor health decision) and update the ADR index.
2. Write `docs/operations/telemetry-conventions.md` and `infrastructure/monitoring/cardinality-budget.yaml`.
3. Implement `packages/telemetry-ts`, `packages/telemetry-py`, `packages/telemetry-go`: SDK initialization from environment (`OTEL_EXPORTER_OTLP_ENDPOINT` defaulting to `http://127.0.0.1:4318` or the gRPC equivalent), parent-based ratio sampling (development 100 percent, configurable), bounded label helpers, propagation helpers for HTTP and message headers, outbound injection allowlist, log formatter with redaction. Unit tests first.
4. Instrument existing services: HTTP server and client, database spans (statement text off or sanitized), outbox write and relay (store and restore `traceparent`), event consumers, policy decisions, tool invocations, runtime execution (one span per process or PTY session, never per byte), model gateway calls (no content).
5. Add `/healthz` and `/readyz` with the common schema where missing.
6. Add the collector config: OTLP receivers on `127.0.0.1`, memory limiter, attribute allowlist, redaction processor, batch processor, tail sampling (keep errors and slow traces), exporters to Prometheus and the trace backend; `health_check` extension.
7. Add Prometheus, Alertmanager (local receivers only), the trace backend and Grafana (if approved) to the Compose `observability` profile, pinned by digest, `mem_limit` set, Grafana on `127.0.0.1:3001` (port 3000 is the website).
8. Implement the sensor health converter on the ingestion side (mock source path first).
9. Write recording rules, alert rules (section 15 list) and `promtool` tests; dashboards as JSON with pinned data source UIDs; dashboard lint script.
10. Implement the cardinality check and the canary redaction test; wire both into CI.
11. Write `docs/operations/sli-measurement-plan.md` and disabled burn-rate rule templates.
12. Measure overhead and memory; record methodology and results.
13. Optional: lab real-sensor health extension (section 6).
14. Update docs, traceability, changelog, notices; open PRs; merge eligible ones; write the handoff.

**Initial alert rules (development thresholds, provisional until measured):** `ServiceDown` (target down 2 minutes), `HighServerErrorRatio`, `OutboxLagHigh`, `EventDLQNotEmpty`, `ApprovalBacklogHigh`, `SensorHeartbeatStale`, `SensorEventsDropping`, `SensorAttachFailures`, `TelemetryExporterDropping`, `CollectorDown`, `LabelOverflow`. Each rule has a runbook entry in `docs/operations/observability.md` and at least one `promtool` test. Operational alerts never create security cases by themselves; that path is ForgeShield (8A) or a 10B automation through policy.

## 14. Error handling, retry, idempotency, concurrency, performance and recovery

Exporters use bounded queues and drop with counters when full; SDK errors are logged at a rate-limited level and never thrown into request handling. Collector `memory_limiter` refuses data before running out of memory. Readiness checks run with per-check timeouts and cached results (for example 5 seconds) to prevent probe storms. Telemetry packages are safe for concurrent use; metric instruments are created once at startup. Restarting the collector or backends must not require service restarts. Tail sampling decision windows are bounded (for example 10 seconds) and memory-limited. Prometheus storage uses size-based retention so the Mac disk is protected. If a backend image is unavailable or its license is not approved, the profile still starts the remaining components and the session reports the missing part as BLOCKED.

## 15. Test plan

| Test | Kind | Label |
|---|---|---|
| Bounded label helpers map unknown values to `other` and count overflow (property tests with random strings) | Unit, property | mock |
| Forbidden label rejected at helper level (type errors in TS and Go, runtime error in Python tests) | Unit | mock |
| Propagation inject and extract round trip over HTTP headers, message headers and outbox rows | Unit | mock |
| External host injection suppressed unless allowlisted | Unit | mock |
| Untrusted inbound `traceparent` produces a new trace with a link | Unit | mock |
| Log formatter redacts token-shaped values and caps line size | Unit, property | mock |
| One run, one trace: fixture run through API, orchestrator, policy, tool, runtime and mocked model gateway yields one trace with the expected span tree (queried from the trace backend API) | Integration | local-integration |
| Cardinality: fixture traffic, then count active series per service and label values; compare with budget | Integration | local-integration (CI variant uses the in-memory reader) |
| Canary redaction: inject canary strings shaped like an API key, a bearer token, a private key header and an email address into request headers, error paths, log messages and attributes; then search Prometheus series, trace backend search API and log files; zero hits | Security, integration | local-integration |
| Collector stopped 5 minutes: services respond, queues bounded, drops counted, `CollectorDown` and `TelemetryExporterDropping` fire | Failure | local-integration |
| `promtool check config` and `promtool test rules` | Unit | mock |
| Collector config validation from the pinned image | Unit | mock |
| Dashboard lint: valid JSON, pinned data source UIDs, no forbidden labels in queries, no unbounded template variables | Unit | mock |
| Readiness: dependency down gives `not_ready` within the time bound; telemetry down keeps `ready` | Integration | local-integration |
| Sensor health with the mock source: states, drops by reason, gaps, heartbeat age appear as metrics | Integration | mock |
| Sensor health from lab snapshot replay (optional) | Integration | live-lab-derived |
| Overhead benchmark with and without telemetry | Performance | local-measured |
| Grafana config: anonymous off, plugins off, bound to loopback | Config | local-integration |

Record every result as PASS, FAIL, BLOCKED, NOT RUN or NOT APPLICABLE with the exact command and sanitized output.

## 16. Reproducible commands

Placeholders until the files exist; verify flags against the pinned versions:

```bash
pnpm install
pnpm --filter @agentforge/telemetry test
uv run --package agentforge-telemetry pytest -q
(cd packages/telemetry-go && go vet ./... && go test -race ./...)

docker compose -f infrastructure/docker/compose.dev.yml --profile observability up -d
docker compose -f infrastructure/docker/compose.dev.yml --profile observability ps
docker stats --no-stream

# Validation using the pinned images (replace <digest>)
docker run --rm --entrypoint promtool -v "$PWD/infrastructure/monitoring/prometheus:/p:ro" prom/prometheus@sha256:<digest> check config /p/prometheus.yml
docker run --rm --entrypoint promtool -v "$PWD/infrastructure/monitoring/prometheus:/p:ro" prom/prometheus@sha256:<digest> test rules /p/tests/alerts_test.yml
docker run --rm -v "$PWD/infrastructure/monitoring/otel-collector:/c:ro" otel/opentelemetry-collector-contrib@sha256:<digest> validate --config=/c/config.yaml

# Queries (loopback only)
curl -s 'http://127.0.0.1:9090/api/v1/query?query=count(%7B__name__%3D~%22agentforge_.*%22%7D)'
curl -s http://127.0.0.1:9090/-/ready

pnpm telemetry:cardinality        # placeholder script
pnpm telemetry:canary             # placeholder script
pnpm telemetry:dashboards:lint    # placeholder script

docker compose -f infrastructure/docker/compose.dev.yml --profile observability down
```

## 17. CI, documentation and traceability updates

Same change: CI jobs for telemetry package tests (three languages), `promtool` config and rule tests, collector config validation, dashboard lint and the cardinality check (in-memory reader variant), all using images pinned by digest and least-privilege workflow permissions; update [docs/traceability/matrix.md](../docs/traceability/matrix.md) with the concrete FR-OBS and NFR-OBS IDs implemented; [docs/architecture/overview.md](../docs/architecture/overview.md) telemetry plane section; [docs/security/threat-model.md](../docs/security/threat-model.md); [docs/operations/environment-matrix.md](../docs/operations/environment-matrix.md) (ports and memory); `docs/operations/observability.md`, `docs/operations/telemetry-conventions.md`, `docs/operations/sli-measurement-plan.md`; the ADR and ADR index; [THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md) for every component and image; [CHANGELOG.md](../CHANGELOG.md); [docs/planning/current.md](../docs/planning/current.md) and [docs/planning/implementation-status.md](../docs/planning/implementation-status.md).

## 18. Acceptance criteria and definition of done

- [ ] ADR merged with licenses verified from official sources and the owner decision on AGPL components recorded.
- [ ] Telemetry packages for TS, Python and Go merged with unit tests passing; forbidden labels cannot be emitted through the helpers.
- [ ] One fixture run yields one connected trace across the instrumented services (PASS with query output).
- [ ] Cardinality check within budget and enforced in CI; canary test finds zero hits in all backends and log files.
- [ ] Collector-stopped test passes with bounded queues and counted drops; services stay ready.
- [ ] `/healthz` and `/readyz` on every existing service with the common schema.
- [ ] Sensor health metrics visible from the mock path; lab replay PASS or NOT RUN with reason.
- [ ] Recording and alert rules pass `promtool` tests; each alert has a runbook entry; Alertmanager has no external receivers.
- [ ] Dashboards provisioned from Git and linted (or BLOCKED with the license reason and the Prometheus and trace UIs used instead).
- [ ] SLI measurement plan written; no SLO targets or SLA claims anywhere.
- [ ] Overhead and memory measured with methodology recorded (actual values, not targets).
- [ ] Telemetry and evidence separation documented and tested (no data path from collector to evidence storage).
- [ ] Docs, traceability, notices and changelog updated; PRs merged with recorded merge SHAs or left open with the blocker.

## 19. Review, rollback and known limitations

Rollback: telemetry is disabled per service with `OTEL_SDK_DISABLED=true` (verify support per SDK) without functional change; the Compose profile is optional; configuration changes revert through Git. Review focus: redaction completeness, label budgets, outbound injection allowlist, port bindings. Known limitations: single-node development backends without high availability; no log backend yet; SLOs not set; tail sampling is per collector instance; overhead numbers are specific to the measured machine; the sensor's privileged component does not emit OTLP directly by design.

**Open owner decisions (record in [docs/planning/decisions.md](../docs/planning/decisions.md)):** use of Grafana (AGPL-3.0, verify) for internal development and whether it may be bundled in self-hosted enterprise distributions; trace backend (Jaeger, Apache-2.0, recommended for development, versus Tempo, AGPL-3.0, verify); log backend, if any; telemetry retention defaults; whether operator traces may carry `tenant_id` in managed cloud. CLAUDE.md names Grafana as a ForgeObserve default and also requires owner approval for copyleft dependencies: ask Daniel at session start; if not approved, implement dashboards as code, use the Prometheus and trace backend UIs, and mark Grafana provisioning BLOCKED.

## 20. Git delivery

Suggested branches: `feat/forgeobserve-otel-metrics` (session 1), `feat/forgeobserve-dashboards-alerts` (session 2). Use [.github/pull_request_template.md](../.github/pull_request_template.md). Under the standing authorization: inspect the actual diff, target branch, head SHA, review state, conflicts and CI for that exact revision; run relevant checks; prefer squash; verify the merged state and record the merge SHA. Never force-push, rewrite history, self-approve a required independent review, bypass branch protection or weaken checks. If blocked, leave the PR open and report the exact blocker and next action; never report a pending PR as merged. Stop at the 10A boundary; do not start 10B.

## 21. Completion and handoff report

Write `docs/planning/handoffs/<date>-phase-10a.md` from [TEMPLATE.md](../docs/planning/handoffs/TEMPLATE.md) and update [docs/planning/current.md](../docs/planning/current.md): services instrumented and not instrumented; pinned versions and digests; license findings and owner decisions; measured overhead, memory and series counts with methodology; canary and cardinality results; alert rules and dashboards delivered; lab extension result or NOT RUN; PR URLs and merge SHAs; known issues; recommended model and effort for 10B (`opus` at `high`); exact next-session instruction.

## 22. Session start instruction

> Read CLAUDE.md, prompts/SESSION-PROTOCOL.md, docs/planning/current.md, the latest handoff and prompts/10a-observability.md completely. Execute only 10A: telemetry conventions, OpenTelemetry instrumentation and propagation, collector redaction, Prometheus, trace backend and license-approved dashboards, alert rules, readiness, cardinality and canary checks, SLI measurement plan and measured overhead. No Coolify VPS access, no paid resources, no public endpoints, no real secrets, no fabricated results. Run the real checks, update docs and traceability, merge eligible in-scope PRs under the delivery policy, report results and stop at the phase boundary.
