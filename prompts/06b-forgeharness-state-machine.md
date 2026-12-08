# 6B: ForgeHarness loop and durable state machine

| Field | Value |
|---|---|
| ID | 6B |
| Title | ForgeHarness: owned, provider-independent agent loop with a typed durable state machine, tool registry and dispatch, approval suspension, budgets, checkpoints, crash recovery and live event streaming |
| Status | **Planned** |
| Owner | Daniel Amoako Kodua (product owner), J-Wise Tech Solutions |
| Revision | 1.0, 2026-12-06 (aligned with CLAUDE.md Revision 2.0); amended 2026-12-08 planning amendment (DEC-PAM-01 to DEC-PAM-36, SRS 0.8): run and workspace operator port |
| Parent phase | [Phase 6 overview and exit gate](06-forgecore-ai-agents.md) |
| Prerequisites | 6A merged; 4B merged (jobs, PTYs, cancellation); 5A merged (decisions, approvals, execution grants, MCP gateway invocation API); 5C filesystem and build servers merged (tool backends); Phase 3 gate (identity, tenancy, outbox, SSE conventions). |
| Estimated sessions | 3 (1: domain model, state machine, persistence, leases, task API; 2: loop, tool registry and dispatch, policy and approvals, budgets, events and SSE; 3: crash injection and reconciliation, pause, resume, cancel, verification phase, hardening) |
| Environment class | Local macOS with Docker Compose services and the ForgeRuntime local backend; hosted CI with mocked providers. Linux lab not required for this slice. |

## Binding boundaries

- Never access the Hostinger KVM 4 / Coolify production VPS. No paid resources, public deployment, real secrets in Git or fabricated results.
- Mocked model providers in all automated tests. No live provider calls without Daniel's authorization and a spending cap (see 6A).
- The harness is AgentForge's own code. Do not embed or wrap Claude Code, OpenHands, Cursor or another agent application as the engine.
- No model instruction can grant privileges, change the run's mode, extend budgets or approve its own actions. Policy decisions are deterministic (5A).
- Stream observable progress only: plans, messages, tool calls, diffs, exit statuses and decision summaries. Never private model reasoning.

## 1. Objective and outcome

When 6B is done:

- `services/agent-orchestrator` (Python package `forge_harness`) runs a single functional coding agent through a deterministic loop: inspect, plan, request tools, validate, decide, execute, observe, update state and evidence, repeat until verified completion, cancellation, budget exhaustion or a blocker.
- Agent runs follow a typed state machine (`queued`, `planning`, `awaiting_approval`, `running`, `verifying`, `completed`, `paused`, `failed`, `cancelled`, `needs_attention`) with an explicit transition table, guards and persisted transitions.
- Every step and tool invocation has an idempotency key, an attempt lineage and parent run and trace IDs; state is persisted before side effects; unknown outcomes after a crash are reconciled, never blindly replayed.
- Tools are registered with typed input and output schemas, idempotency classes and risk classes; every call passes schema validation and a 5A policy decision before execution, and approval-requiring calls suspend the run until a human decides.
- Budgets (steps, tokens, cost, wall time, concurrency, output size) are enforced, and exhaustion stops further spending with a clear state and reason.
- A worker can crash at any point and another worker resumes from the last verified checkpoint without duplicate mutations (tested with crash injection).
- The control plane exposes task and run APIs and a Server-Sent Events stream with resumable sequence numbers; closing a client never loses a durable run.
- Completion requires deterministic verification (declared checks run and parsed), not the model's claim.

## 2. Dependency graph and repository prerequisites

```mermaid
flowchart LR
  A6["6A model gateway"] --> S1["6B.1 Domain model, state machine, persistence, leases"]
  G3{"Phase 3 gate"} --> S1
  S1 --> S2["6B.2 Task and run API, commands, SSE"]
  S1 --> S3["6B.3 Tool registry, dispatch, policy, approvals"]
  P5A["5A decisions, approvals, gateway invoke"] --> S3
  C5["5C filesystem and build servers"] --> S3
  R4B["4B jobs and cancellation"] --> S3
  S3 --> S4["6B.4 Loop, budgets, verification phase"]
  S2 --> S4
  S4 --> S5["6B.5 Crash injection, reconciliation, pause, resume, cancel"]
  S5 --> N6C["6C memory and index"]
  S5 --> N6D["6D ForgeTest"]
  S5 --> N6F["6F CLI alpha"]
```

Verify before starting (inspect, do not assume):

- 6A merged: `forge_model_gateway` contracts, mock provider scripts, budget ledger, invocation records.
- 5A: gateway internal invocation API (idempotency key semantics, `outcome_unknown` handling, lookup by key), decisions and approvals APIs, approval events on NATS or outbox, execution grants.
- 5C: filesystem tool names and schemas (read, list, search, stat, create, edit with expected hash, move, delete), build server tools (`list_targets`, `run_build`, `run_tests`), protected-path defaults, project manifest schema.
- 4A and 4B: broker RPC for runs, workspaces, jobs (idempotency keys, cancel graceful and forced, output artifacts, results), event stream resume.
- 3A and 3B: API module conventions, error envelope, outbox and inbox, idempotency middleware, SSE conventions (if not yet defined, define them here in `docs/api/conventions.md`), permission matrix for task actions.
- The Python workspace from 6A (`pyproject.toml`, `uv.lock`), PostgreSQL migration mechanism used by Python modules (if 3A's mechanism is TypeScript-only, decide in an ADR how Python-owned schemas are migrated, for example SQL migration files applied by the same runner).

## 3. Mandatory reading

[CLAUDE.md](../CLAUDE.md) section 5 completely (state machine, durable execution, idempotency keys, attempt IDs, persist before side effects, reconcile after crash, owned agent execution system, execution contract, tools, persistent scratchpad, forensic integration, release gate), section 6 (backend switching and attempt lineage), section 7 (approval binding), sections 3, 8 and 12; [SESSION-PROTOCOL.md](SESSION-PROTOCOL.md); [MODEL-STRATEGY.md](MODEL-STRATEGY.md); [docs/planning/current.md](../docs/planning/current.md); latest handoff; [Phase 6 overview](06-forgecore-ai-agents.md) (execution contract, modes); [06a](06a-model-gateway.md); [05a](05a-policy-approval-mcp-gateway.md); [05c](05c-build-database-evidence-connectors.md); [04b](04b-forgeterminal-execution.md); [04a](04a-backend-contract-workspace-lifecycle.md); [docs/architecture/overview.md](../docs/architecture/overview.md); [docs/security/threat-model.md](../docs/security/threat-model.md); [docs/api/conventions.md](../docs/api/conventions.md); SRS HAR, POL, SEC, EVD sections.

## 4. Claude Code model and effort

| Item | Recommendation |
|---|---|
| Model | `opus` |
| Effort | `xhigh` |
| Reason | Durable state machine, lease fencing, idempotency and reconciliation under crashes; errors here cause duplicate mutations or stuck runs across every later phase. |
| Lower-cost alternative | `opusplan`, or `sonnet` at `high` for SSE plumbing, API handlers and fixtures after the state machine and reconciliation design merge. |
| Escalation triggers | A crash-injection test shows a duplicate mutation, a stale worker writes after losing its lease, or a transition bypasses a guard: use `fable` (`/model fable`, explicit, may bill to usage credits) for a focused review. |
| Start | `claude --model opus --effort xhigh` or `/model opus`, `/effort xhigh`. |

`opus` needs Claude Code v2.1.280+; `fable` needs v2.1.321+. Confirm in `/model`; plan entitlements are not assumed. [MODEL-STRATEGY.md](MODEL-STRATEGY.md) wins if newer.

## 5. Environment and tooling matrix

| Item | Environment | Verify at implementation time |
|---|---|---|
| Python, uv, Pydantic, pytest, Ruff, type checker | macOS, CI | From 6A |
| PostgreSQL driver | macOS, CI | Prefer `asyncpg` (Apache-2.0); avoid LGPL drivers such as psycopg unless an ADR and owner approval accept the license |
| NATS client | macOS, CI | Official `nats-py` (Apache-2.0); exact version |
| TypeScript API (task routes, SSE) | macOS, CI | Existing `services/api-gateway` from Phase 3 |
| ForgeRuntime local backend | macOS, CI | 4A/4B; trusted local execution, labeled |
| Docker backend | Lab (authoritative) | Not required for 6B tests; used by 6F |
| Temporal | Not used by default | Only if the ADR in step 2 justifies it |

## 6. Scope and explicit exclusions

In scope: harness domain model; state machine and transition table; `harness` schema migrations; leases with fencing; command intake (start, pause, resume, cancel, approve-resume signals); task and run API routes and SSE in `services/api-gateway`; tool registry and dispatcher; internal tools for planning and completion; adapters to the MCP gateway (filesystem, build), runtime broker (jobs) and model gateway; budgets; transcript storage with redaction; minimal checkpoint store (the ForgeMemory checkpoint component); verification phase using declared checks; crash injection framework and reconciliation; evidence records.

Excluded: ForgeMemory notes, plans beyond the run plan document, summaries and retrieval (6C); ForgeIndex (6C); test report parsing (6D; 6B treats build-server exit status as the verification signal until 6D lands, labeled as such); browser tools (6E); CLI (6F); Git and PR tools wiring into the loop (6F, using 5B); specialized agents and multi-agent fan-out (Phase 7); approvals UI (Phase 11); Temporal (unless the ADR decides otherwise).

## 7. Architecture and module boundaries

```text
services/agent-orchestrator/
  pyproject.toml                       # packages forge_harness, forge_memory (checkpoints only in 6B)
  src/forge_harness/
    domain/
      ids.py                           # typed IDs: TaskId, RunId, AttemptId, StepId, ToolInvocationId
      states.py                        # RunState enum, StepKind, StepStatus, ReasonCode
      transitions.py                   # transition table, guards, actions (pure)
      budgets.py                       # Budget, BudgetUsage, checks (pure)
      modes.py                         # Mode enum and default tool exposure per mode
    persistence/
      repo.py                          # asyncpg repositories with fencing checks
      migrations/                      # `harness` schema
    worker/
      claimer.py                       # SKIP LOCKED claims, lease renewal, fencing tokens
      loop.py                          # the agent loop
      reconcile.py                     # startup and takeover reconciliation
      commands.py                      # command inbox processing (pause, resume, cancel, approval signals)
    tools/
      registry.py                      # ToolDefinition, idempotency and risk classes, mode filters
      dispatch.py                      # validate -> decide -> execute -> record
      adapters/
        mcp_gateway.py                 # filesystem and build tools via 5A gateway
        runtime.py                     # direct runtime jobs (process exec) via broker with execution grants
        internal.py                    # plan_update, ask_user, finish_task, note (scratchpad)
    prompts/
      coding-agent/v1/system.md        # versioned templates; hash recorded per invocation
    events.py                          # run events -> harness.run_events + outbox
    transcript.py                      # observable messages with redaction and bounds
    verification.py                    # declared checks; results feed state transitions
    crashpoints.py                     # test-only crash injection hooks (disabled in production builds)
  src/forge_memory/
    checkpoints.py                     # Checkpoint contract and PostgreSQL store (6C extends forge_memory)
  tests/
services/api-gateway/src/modules/tasks/ # TypeScript: routes, authz, commands, SSE relay
packages/contracts/harness/
  run-state.v1.schema.json
  run-event.v1.schema.json
  task-api.v1.yaml                     # OpenAPI fragment merged into the control-plane spec
```

Entities: a **task** is the requested unit of work (project, repository and ref, instruction or issue reference, mode, budgets, requester). A task has one or more **runs**; the overview's task state machine is the state of the task's current run. A run has **attempts** (a new attempt is created on each worker takeover after a crash, on resume after pause when the workspace was rebuilt, and on authorized backend migration; attempts preserve lineage). A run consists of **steps** (`model_turn`, `tool_call`, `approval_wait`, `verification`, `checkpoint`). A `tool_call` step has one **tool invocation** ID shared with 5A records. The ForgeRuntime run (4A) used for the workspace is referenced as `runtime_run_id`; it is not the agent run.

Dependency direction: API (TypeScript) writes commands and reads state; the harness worker (Python) owns state transitions. The worker depends on the 6A gateway (library), the 5A gateway and policy APIs, and the 4A broker; none of them depend on the harness. Communication from API to worker: `harness.commands` rows plus a NATS notification subject `af.v1.t.<tenant>.harness.command` (notification is a hint; the table is authoritative). Worker to clients: `harness.run_events` rows plus outbox relay to NATS; the API's SSE endpoint reads from `run_events` by sequence.

Mode handling: the run's mode is set by an authenticated human at task creation or by an audited user command; the model never changes it. Tools exposed to the model are filtered by mode (defaults in the [overview modes table](06-forgecore-ai-agents.md)); policy enforces regardless of what the model sees.

## 8. Requirements

Map to FR-HAR-*, NFR-HAR-*, FR-POL-*, FR-SEC-*, FR-EVD-*.

Functional:

| Local ID | Requirement |
|---|---|
| 6B-F01 | Run states and transitions exactly as in the transition table (section 9); any other transition fails with `INVALID_TRANSITION` and is logged; transitions are persisted with `state_version` (optimistic concurrency) and an event in the same transaction. |
| 6B-F02 | Every transition records reason code, actor (`worker`, `user`, `policy`, `system`), timestamps (UTC and monotonic within the worker), attempt ID and fencing token. |
| 6B-F03 | Claiming: workers claim runnable runs with `SELECT ... FOR UPDATE SKIP LOCKED`, set `lease_owner`, `lease_expires_at` (30 s) and increment `fencing_token`; leases renew every 10 s; every write includes `WHERE fencing_token = $current`; a write affecting zero rows aborts the worker's loop for that run. |
| 6B-F04 | Takeover: a run whose lease expired is claimable; the new claimer creates a new attempt and runs reconciliation before any new step. |
| 6B-F05 | Steps: created with status `pending`, an idempotency key and a step number; set to `dispatched` and committed before any external call; then `succeeded`, `failed`, `cancelled`, `skipped` or `unknown_outcome`. |
| 6B-F06 | Idempotency keys: `sha256("agentforge/step/v1" | run_id | step_number | tool_call_index)` rendered as hex; stable across attempts; passed to the MCP gateway, runtime broker and model gateway. |
| 6B-F07 | Tool registry: each tool has name, version, input and output schemas (Pydantic and JSON Schema with SHA-256), description reviewed by maintainers, idempotency class (`pure_read`, `idempotent_write`, `non_idempotent`, `external_side_effect`), risk class (5A vocabulary), allowed modes, output bounds and backend (`mcp_gateway`, `runtime`, `internal`). |
| 6B-F08 | Dispatch pipeline: parse model tool call -> unknown tool rejected (`UNKNOWN_TOOL`, returned to the model as a tool error) -> validate arguments against the schema (`INVALID_ARGUMENTS` returned to the model) -> mode filter -> 5A decision (`allow`, `deny`, `require_approval`) -> execute with idempotency key and execution grant where required -> bounded, redacted result wrapped as untrusted -> record. |
| 6B-F09 | Approval suspension: on `require_approval`, persist the approval reference, transition to `awaiting_approval`, emit `approval_required` with the normalized action summary, release the lease. Approval or denial (5A event) creates a command; on approval the worker re-requests an execution grant (5A re-evaluates) and continues; on denial the tool result is a denial returned to the model; on expiry the run moves to `needs_attention` with `APPROVAL_EXPIRED`. |
| 6B-F10 | Parallelism: at most one model turn in flight per run; tool calls from one model turn execute sequentially by default; `pure_read` calls may run concurrently up to 4. |
| 6B-F11 | Internal tools: `plan_update` (structured plan items with status), `ask_user` (moves run to `needs_attention` with a question; the answer arrives as a user command), `note` (scratchpad note, stored by 6C later; in 6B appended to the transcript), `finish_task` (summary, claimed changes, claimed checks; triggers `verifying`). |
| 6B-F12 | Verification: in `verifying`, run the task's declared checks (default from the project manifest `test` target and any task-specified targets) through the build server; completion requires all declared checks to report success by real exit status (and by parsed reports once 6D lands); failure with remaining budget returns to `running` with results as a tool result; otherwise `needs_attention` with `VERIFICATION_FAILED`. A task with no declared checks completes only as `completed` with `verification: none_declared` visibly flagged, and policy may require approval for that outcome. |
| 6B-F13 | Budgets per run: `max_steps` (default 50), `max_model_turns` (default 30), token and cost limits (from task or tenant defaults through 6A), `max_wall_time` (default 30 minutes), `max_tool_output_bytes_to_model` per call (default 64 KiB, full output stored as an artifact reference), concurrency per tenant (default 2 active runs locally). Checked before every model turn and tool call. |
| 6B-F14 | Budget exhaustion: no further model calls or tool executions; run moves to `needs_attention` with `BUDGET_EXHAUSTED` and the exhausted dimension; a user may extend the budget (audited command) to resume. |
| 6B-F15 | Pause: user command; takes effect at the next step boundary (in-flight tool completes or times out); state `paused`; lease released. Resume: user command; reconciliation runs first. |
| 6B-F16 | Cancel: user command; immediately cancels the active model stream (6A), cancels in-flight runtime jobs (4B graceful then forced) and MCP invocations (cancellation notification), marks dispatched side-effecting steps without confirmed results as `unknown_outcome`, runs reconciliation for those, then transitions to `cancelled`. The workspace is retained per retention policy for evidence. |
| 6B-F17 | Reconciliation by idempotency class: `pure_read` re-executed; `idempotent_write` re-executed with the same key (target deduplicates); `non_idempotent` and `external_side_effect` looked up at the target by idempotency key (gateway invocation lookup, runtime job lookup, Git provider lookup by deterministic branch or PR markers in 6F); found terminal results are recorded; otherwise the step stays `unknown_outcome` and the run moves to `needs_attention` with `OUTCOME_UNKNOWN` and a human-readable description. Never re-execute an unknown side effect automatically. |
| 6B-F18 | Model turn recovery: a model turn interrupted by a crash is repeated as a new invocation with the same step idempotency key and a new provider attempt (visible in records); partial output from the interrupted turn is discarded and recorded as discarded. |
| 6B-F19 | Transcript: observable messages (task statement, model text, tool calls, tool results bounded and redacted, user answers) stored in `harness.transcript_messages` with tenant RLS and retention class; never reasoning content; secret values replaced by placeholders before storage. |
| 6B-F20 | Untrusted content handling: tool results and repository content are inserted into model context inside a labeled envelope (source, tool, invocation ID, `untrusted`), and the system template states that such content is data; no harness logic parses tool output text for instructions. |
| 6B-F21 | Events: `run.state_changed`, `run.plan_updated`, `model.text_delta` (coalesced at most every 100 ms), `tool.call_requested`, `policy.decided`, `approval.required`, `tool.result` (bounded summary and artifact refs), `diff.updated` (workspace diff artifact ref), `check.result`, `budget.updated`, `model.retry`, `model.fallback`, `run.error`; each with per-run `seq`. |
| 6B-F22 | API (control plane): `POST /v1/tasks` (Idempotency-Key required), `GET /v1/tasks/{id}`, `GET /v1/runs/{id}`, `POST /v1/runs/{id}/pause`, `/resume`, `/cancel`, `/budget` (extend, audited, permission-checked), `/answer` (reply to `ask_user`), `GET /v1/runs/{id}/steps` (cursor pagination), `GET /v1/runs/{id}/events` (SSE with `Last-Event-ID` resume and a JSON fallback `?after_seq=`), `GET /v1/runs/{id}/diff`. Authorization through the 3B permission matrix; cross-tenant access returns `404`. |
| 6B-F23 | Plans: the run plan is a versioned structured document (items with ID, description, status, related requirement IDs); updates create new revisions; the current plan is included in each model turn's context. |
| 6B-F24 | Temporal ADR: document whether the PostgreSQL-backed loop suffices for Phase 6 (default) and the criteria that would justify Temporal later (for example multi-day workflows or cross-service sagas in Phases 7 and 10), keeping Temporal workflow history distinct from forensic evidence if adopted. |
| 6B-F25 | Run and workspace operator port through the 3C administration entry point: authorized platform roles inspect operational metadata (state, durations, attempt lineage, resource usage, error codes), cancel a run or quarantine a workspace with a reason. The port returns no messages, prompts, tool arguments, outputs or file content (FR-ADM-022, FR-ADM-008). |

Nonfunctional:

| Local ID | Target |
|---|---|
| 6B-N01 | Crash injection: for each of at least 8 crash points (before step insert, after step insert, after `dispatched` commit, during tool execution, after tool result before record, after record before transition, during model stream, during verification) and each idempotency class, a killed worker followed by takeover yields zero duplicate mutations, verified by target-side counters in fixtures (at least 32 combinations, all PASS). |
| 6B-N02 | Lease takeover completes within 45 s of worker death (lease 30 s plus claim interval), measured. |
| 6B-N03 | Fencing: a paused stale worker resumed after takeover cannot commit any write (test with deliberate pause), 100 percent rejected. |
| 6B-N04 | SSE: event visible to a connected client within 500 ms p95 of commit locally (1,000 events measured); reconnect with `Last-Event-ID` yields no gaps and no duplicates (property test over random disconnects). |
| 6B-N05 | Transition table property test: 10,000 random command and event sequences never produce an invalid state or a state outside the table. |
| 6B-N06 | Budget enforcement: with a step budget of N, the number of executed tool calls never exceeds N (property test); after `BUDGET_EXHAUSTED`, the mock provider receives zero further requests. |
| 6B-N07 | Cancel latency: from cancel command commit to `cancelled` state p95 under 5 s with an in-flight long-running job on the local backend (100 runs), with no remaining child processes. |
| 6B-N08 | Harness worker memory under 300 MiB RSS with 2 active runs on the Mac (measured). |

## 9. Contracts, domain model, serialization and versioning

Transition table (authoritative; guards are pure functions over persisted state):

| From | To | Trigger | Guard |
|---|---|---|---|
| `queued` | `planning` | worker claim | tenant concurrency available; budgets non-zero |
| `planning` | `running` | plan produced | plan approval not required by policy |
| `planning` | `awaiting_approval` | plan produced | policy requires plan approval for this mode |
| `awaiting_approval` | `running` | approval command | approval verified by 5A |
| `awaiting_approval` | `needs_attention` | approval expired or denied with no alternative | none |
| `running` | `awaiting_approval` | tool decision `require_approval` | approval request persisted |
| `running` | `verifying` | `finish_task` called | at least one step succeeded |
| `running` | `paused` | pause command at step boundary | no step `dispatched` |
| `running` | `needs_attention` | budget exhausted, `ask_user`, `OUTCOME_UNKNOWN`, repeated tool errors (default 5 consecutive) | none |
| `running` | `failed` | unrecoverable error (for example workspace lost and not recoverable, provider permanently unavailable per profile) | reason code in the allowed failure set |
| `verifying` | `completed` | all declared checks passed | results recorded with digests |
| `verifying` | `running` | checks failed | budgets remain |
| `verifying` | `needs_attention` | checks failed and budgets exhausted, or no checks and policy requires approval | none |
| `paused` | `running` | resume command | reconciliation complete |
| `needs_attention` | `running` | user resolution command (answer, budget extension, outcome resolution) | resolution recorded |
| `queued`, `planning`, `awaiting_approval`, `running`, `verifying`, `paused`, `needs_attention` | `cancelled` | cancel command | cancellation procedure complete |

Terminal states: `completed`, `failed`, `cancelled`. No transition leaves a terminal state; a new run is required.

Schema sketch (`harness`, RLS by tenant, finalize in migration review):

```sql
create table harness.tasks (id uuid primary key, tenant_id uuid not null, project_id uuid not null,
  repository_ref jsonb not null, instruction_ref jsonb not null, mode text not null,
  budgets jsonb not null, requested_by uuid not null, idempotency_key text not null,
  created_at timestamptz not null, unique (tenant_id, idempotency_key));
create table harness.runs (id uuid primary key, tenant_id uuid not null, task_id uuid not null references harness.tasks,
  state text not null, state_version bigint not null, reason_code text,
  lease_owner text, lease_expires_at timestamptz, fencing_token bigint not null default 0,
  runtime_run_id uuid, current_attempt_id uuid, budget_usage jsonb not null, plan_revision int,
  created_at timestamptz not null, updated_at timestamptz not null);
create table harness.attempts (id uuid primary key, run_id uuid not null, tenant_id uuid not null,
  ordinal int not null, cause text not null, worker_id text not null, backend_id text,
  started_at timestamptz not null, ended_at timestamptz);
create table harness.steps (id uuid primary key, run_id uuid not null, tenant_id uuid not null,
  step_number int not null, kind text not null, status text not null, idempotency_key text not null,
  attempt_id uuid not null, tool_name text, tool_version text, invocation_id uuid,
  decision_id uuid, approval_id uuid, args_digest text, result_digest text, result_ref text,
  started_at timestamptz, ended_at timestamptz, unique (run_id, step_number), unique (tenant_id, idempotency_key));
create table harness.run_events (run_id uuid not null, seq bigint not null, tenant_id uuid not null,
  type text not null, payload jsonb not null, created_at timestamptz not null, primary key (run_id, seq));
create table harness.commands (id uuid primary key, run_id uuid not null, tenant_id uuid not null,
  type text not null, payload jsonb not null, issued_by uuid not null, issued_at timestamptz not null,
  processed_at timestamptz, result text);
create table harness.transcript_messages (run_id uuid not null, ordinal int not null, tenant_id uuid not null,
  role text not null, content jsonb not null, redaction_counts jsonb not null, content_hash text not null,
  primary key (run_id, ordinal));
create table memory.checkpoints (id uuid primary key, tenant_id uuid not null, run_id uuid not null,
  attempt_id uuid not null, step_number int not null, state_snapshot jsonb not null,
  transcript_ordinal int not null, workspace_revision jsonb not null, created_at timestamptz not null);
```

Checkpoint contract: taken after every completed step that changed the workspace or plan and at each state transition; contains the run state snapshot, transcript cursor, plan revision, budget usage and workspace revision (`git` HEAD SHA plus a working-tree digest computed by the runtime, for example a tree hash of tracked and untracked non-ignored files). Resume verifies the current workspace revision equals the checkpoint's or records the difference and moves to `needs_attention` (`WORKSPACE_DIVERGED`) rather than guessing.

Run event envelope: `{schema_version: 1, run_id, seq, type, occurred_at, attempt_id, step_id?, trace_id, payload}`; payloads are bounded (64 KiB) and reference artifacts for larger content. Versioning follows [docs/api/conventions.md](../docs/api/conventions.md); additive fields only within v1.

## 10. Security, privacy and trust boundaries

| STRIDE | Threat | Control |
|---|---|---|
| Spoofing | Forged commands (approve, extend budget) | Commands only via authenticated API with 3B permissions; approvals only through 5A with human identity and MFA where required |
| Tampering | Stale worker writes after takeover | Fencing tokens on every write; tests 6B-N03 |
| Tampering | Model alters mode, budget or policy via text | Mode, budget and policy outside model control; internal tools cannot change them |
| Repudiation | Unattributed state changes | Transition records with actor, reason, attempt and fencing token; events to evidence |
| Information disclosure | Secrets in transcript, events or SSE | Redaction before storage and emission; protected-path reads denied by 5C; tests with canaries |
| Information disclosure | Cross-tenant event access | RLS, permission checks, `404` on foreign IDs, SSE authorization per connection and per reconnect |
| Denial of service | Infinite loops, tool error storms | Step and turn budgets, consecutive-error limit, wall-time limit |
| Elevation | Prompt injection drives a privileged tool | Policy decides per call with mode and risk class; approvals bound to exact arguments; injection fixtures in tests |

## 11. Evidence, audit and forensic impacts

Records emitted through the outbox (`source_type = harness`): task created, run transitions, attempts (with cause), steps with idempotency keys, decision and approval references, tool invocation IDs (joinable with 5A gateway records and 4B job records), model invocation IDs (6A), checkpoints (digests), verification results with digests, budget events, cancellation and reconciliation outcomes (including `unknown_outcome` and how it was resolved, by whom). These are agent-side and control-plane observations; independent corroboration comes from runtime records, ForgeSensor (where available) and Git provider data. Report gaps rather than treating agent claims as verified.

## 12. Ordered implementation steps

1. Inspect prerequisites and record actual API names and semantics from 4A, 4B, 5A, 5C and 6A in the plan.
2. ADRs: harness persistence and migrations for Python-owned schemas; lease and fencing model; tool idempotency classes and reconciliation rules; orchestration without Temporal (with adoption criteria); SSE conventions if not yet defined.
3. Implement domain types, transition table and pure guards with property tests.
4. Implement migrations and repositories with fencing checks; claimer with SKIP LOCKED and lease renewal.
5. Implement task and run API routes and SSE relay in `services/api-gateway` (TypeScript) with permission matrix entries and idempotency middleware; contract tests against the OpenAPI fragment.
6. Implement tool registry, internal tools and adapters (MCP gateway for filesystem and build tools, runtime for process jobs if exposed directly, model gateway).
7. Implement the loop with context assembly kept minimal (system template, task, plan, recent transcript within a token cap; 6C replaces it), budgets and events.
8. Implement approval suspension and resume via 5A events and commands.
9. Implement verification phase with build-server checks.
10. Implement pause, resume, cancel, reconciliation and the crash injection framework; run the 6B-N01 matrix.
11. Measure NFRs; docs, traceability, changelog; open PR.

## 13. Error handling, retries, idempotency, concurrency, performance and recovery

- Tool errors are returned to the model as structured tool errors (code, bounded message) so it can adapt; consecutive error limit prevents loops.
- Policy service unavailable: fail closed; run moves to `needs_attention` with `POLICY_UNAVAILABLE` after a bounded wait (default 60 s), never executes without a decision.
- Model gateway errors: retryable errors already retried by 6A; persistent failure moves to `needs_attention` (`PROVIDER_UNAVAILABLE`) or `failed` per profile policy.
- Runtime workspace lost: reconcile; if the workspace cannot be restored from the checkpoint revision, `failed` with `WORKSPACE_LOST` (evidence retained).
- Database contention: optimistic `state_version` conflicts retry the transition evaluation up to 3 times, then the worker releases the run.
- Performance: events coalesced; transcript reads bounded; no full-transcript loads per turn beyond the context cap.
- Local versus managed lifetimes: on the Mac, runs persist in PostgreSQL and continue when the worker restarts; if the local worker is stopped, runs wait in their state until a worker claims them. Document this explicitly in `DEVELOPMENT.md`.

## 14. Test plan

| Level | Tests | Label |
|---|---|---|
| Unit | Transition table and guards, budget arithmetic, idempotency key derivation, tool schema validation, mode filtering, untrusted envelope rendering | macOS, CI |
| Property | 6B-N05, 6B-N06, SSE resume (6B-N04 property part) | macOS, CI |
| Integration | Claim, lease renewal and takeover; fencing (6B-N03); commands; approvals with a 5A test instance; SSE end to end through the API | Docker Compose, CI |
| Scenario | Mock-provider scripted runs on a synthetic repository: read, edit, run tests (build server), finish, verify; failure then fix; approval required and approved; approval denied; ask_user; budget exhaustion; pause and resume; cancel during a long job | Mock provider, local backend |
| Crash injection | 6B-N01 matrix with target-side counters | Mock provider, local backend |
| Security | Injection fixtures in tool results (scripted model follows injection; policy denies), cross-tenant API and SSE access, canary secrets absent from transcript and events | Mock provider, local backend |
| Performance | 6B-N02, 6B-N04, 6B-N07, 6B-N08 | macOS, recorded |

All scenario results are labeled "mock provider, local backend (trusted execution)". Docker-backend isolation behavior is exercised in 6F in the lab.

## 15. Reproducible commands (placeholders until code exists)

```bash
uv sync --frozen
uv run ruff check services/agent-orchestrator && uv run mypy services/agent-orchestrator/src
uv run pytest services/agent-orchestrator -m "not live_provider and not crash_matrix"
docker compose -f infrastructure/docker/compose.dev.yaml up -d postgres nats
uv run pytest services/agent-orchestrator/tests/integration
uv run pytest services/agent-orchestrator/tests/crash -m crash_matrix
pnpm --filter @agentforge/api-gateway test -- tasks
uv run forge-harness worker --once --run <run-id>     # development helper
```

## 16. CI, documentation and traceability updates

CI: harness unit, property and integration jobs; crash matrix job (may run nightly if runtime is long; record that choice); API task route tests. Docs: `docs/architecture/module-map.md`, `docs/architecture/overview.md` (harness and control flow), `docs/api/conventions.md` (task API, SSE, run events), `docs/security/threat-model.md` (prompt injection, stale workers, approval suspension), `DEVELOPMENT.md` (running a local worker, mock scripts), `docs/traceability/matrix.md` (FR-HAR-*), `CHANGELOG.md`, ADRs, planning records.

## 17. Acceptance criteria and definition of done

- [ ] 6B-F01 to 6B-F25 implemented with tests; 6B-N01 to 6B-N08 measured with actual results recorded.
- [ ] Crash matrix: zero duplicate mutations across all combinations.
- [ ] Unknown outcomes never re-executed automatically; `needs_attention` with clear description.
- [ ] Completion only after deterministic verification; `none_declared` visibly flagged.
- [ ] No reasoning content, keys or canary secrets in transcript, events, SSE or records.
- [ ] Temporal ADR recorded; Python migration approach recorded.
- [ ] Docs, traceability, changelog updated; CI green; PR merged or blocker reported.

## 18. Review, rollback and known limitations

Review focus: transition completeness, fencing on every write path, commit ordering before side effects, reconciliation rules per idempotency class, approval re-evaluation, redaction coverage, SSE authorization on reconnect. Rollback: revert PRs; runs in progress stay in their persisted state and can be cancelled through the API after rollback. Known limitations: single coding agent; minimal context assembly until 6C; verification uses exit status until 6D; local backend is trusted execution; reconciliation for external systems depends on lookup support at each target.

## 19. Owner decisions to surface

Default budgets per mode and tenant (to be decided, owner; conservative defaults proposed above); whether plan approval is required by default in Agent mode (proposal: required for Autonomous, optional for Agent); retention period for transcripts (to be decided, owner); whether completion with no declared checks requires approval (proposal: yes).

## 20. Git delivery

Branch `feat/forgeharness`. PR template with requirement IDs, crash matrix results and labels. Delivery policy: inspect actual diff, target, head SHA, review state, conflicts and CI for that exact revision; run checks; prefer squash; verify the merge and record its SHA. No force-push, history rewrite, self-approval of a required review, protection bypass or weakened checks; if blocked, leave the PR open and report the blocker and next action. Never report a pending PR as merged. Stop at the 6B boundary.

## 21. Completion and handoff report

`docs/planning/handoffs/<YYYY-MM-DD>-phase-6b-forgeharness.md` from [TEMPLATE.md](../docs/planning/handoffs/TEMPLATE.md); update [current.md](../docs/planning/current.md) and [implementation-status.md](../docs/planning/implementation-status.md). Record the transition table version, crash matrix results, measured NFRs, ADR links, known gaps, owner decisions, PR URL, merge SHA and the next prompt ([6C](06c-forgememory-forgeindex.md) or [6D](06d-forgetest-runner.md), with model and effort; [6E](06e-forgebrowser-web-tools.md) may run in parallel if Daniel chooses).

## 22. Session start instruction

> Read CLAUDE.md, prompts/SESSION-PROTOCOL.md, docs/planning/current.md, the latest handoff, prompts/06-forgecore-ai-agents.md and prompts/06b-forgeharness-state-machine.md completely. Execute only 6B (owned ForgeHarness loop with the typed durable state machine queued, planning, awaiting_approval, running, verifying, completed plus paused, failed, cancelled and needs_attention; leases with fencing; idempotency keys and attempt lineage; persist before side effects and reconcile unknown outcomes; tool registry and policy-gated dispatch; approval suspension; budgets; verification before completion; task API and SSE), validate and document actual results with mocked providers, merge eligible in-scope PRs under the delivery policy, report results and stop at the 6B boundary. No live provider calls unless I authorize them; no Coolify VPS access, paid resources, public deployment or real secrets.
