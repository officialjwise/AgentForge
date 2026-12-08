# 6A: Model gateway (Anthropic and Gemini adapters)

| Field | Value |
|---|---|
| ID | 6A |
| Title | Provider-neutral model gateway in Python with official Anthropic and Google Gen AI SDK adapters, streaming, tool calls, structured output, budgets, visible fallback and invocation records |
| Status | **Planned** |
| Owner | Daniel Amoako Kodua (product owner), J-Wise Tech Solutions |
| Revision | 1.0, 2026-12-06 (aligned with CLAUDE.md Revision 2.0); amended 2026-12-08 planning amendment (DEC-PAM-01 to DEC-PAM-36, SRS 0.8): versioned activation port and emergency model disable for platform administration |
| Parent phase | [Phase 6 overview and exit gate](06-forgecore-ai-agents.md) |
| Prerequisites | Phase 3 gate (tenancy, entitlements and limits, outbox); 5A merged (policy decisions for provider selection and cross-provider fallback); 4B merged (phase prerequisite; not used directly here). |
| Estimated sessions | 2 (1: contracts, uv workspace, mock provider, Anthropic adapter, budgets; 2: Gemini adapter, structured output, fallback, records, redaction, catalog verification tooling) |
| Environment class | Local macOS and hosted CI with mocked providers. Live provider calls only with Daniel's explicit authorization and budget. No Linux lab. |

## Binding boundaries

- Never access the Hostinger KVM 4 / Coolify production VPS. No paid resources, public deployment, real secrets in Git or fabricated results.
- Providers are mocked by default in every test, CI job and local run. A live call to Anthropic or Google requires Daniel's explicit authorization for that session, a recorded spending cap, keys in local ignored configuration (never in the repository, chat, logs, fixtures or client bundles) and results labeled "live provider".
- No hidden chain-of-thought capture. The gateway never persists, logs, streams to clients or exports provider reasoning content; it does not claim to expose private model reasoning.
- Model IDs, capabilities, context windows, limits and prices are discovered from official provider documentation and configuration at implementation time and recorded with source and date. Nothing in this prompt is a verified model list or price.
- Claude Code (the tool building AgentForge) is not part of the product runtime. The gateway calls provider APIs through official SDKs.

## 1. Objective and outcome

When 6A is done:

- `services/model-gateway` (Python package `forge_model_gateway`) exposes a provider-neutral async interface for streaming generation, tool calls, structured output, usage, normalized finish reasons and errors, cancellation and model capability lookup.
- Adapters exist for Anthropic (official `anthropic` Python SDK) and Google Gemini (official Google Gen AI Python SDK, `google-genai`), each pinned to an exact version in `uv.lock`, plus a deterministic scripted mock provider used by default.
- A versioned model catalog records, per provider and model, the capabilities and limits taken from official docs or provider listing APIs, with `source_url`, `verified_at` and `verified_by`. Unknown values stay `null` and are treated conservatively.
- Budgets are enforced before and after every call: per tenant, per run and per step, for tokens, requests, wall time and cost (cost only when a verified price entry exists; otherwise cost is recorded as unknown and cost-capped live calls fail closed).
- Retries are bounded and owned by the gateway (SDK automatic retries disabled). Fallback to another model is policy-approved, visible in the event stream and auditable; cross-provider fallback requires an explicit policy decision that accounts for data classification.
- Every invocation produces an invocation record (provider, requested and served model ID, run, step and attempt IDs, trace IDs, timestamps, token usage, requested tool calls, finish reason, request and output hashes, cost or unknown, retry and fallback lineage, policy decision references) emitted through the outbox for evidence.
- Outgoing content passes a redaction stage; provider keys never appear in records, logs, errors or events (tested).

## 2. Dependency graph and repository prerequisites

```mermaid
flowchart LR
  G3{"Phase 3 gate"} --> S1["6A.1 Contracts and uv workspace"]
  P5A["5A policy engine and decisions"] --> S4
  S1 --> S2["6A.2 Mock provider and conformance suite"]
  S2 --> S3["6A.3 Anthropic adapter"]
  S2 --> S5["6A.5 Gemini adapter"]
  S3 --> S4["6A.4 Budgets, retries, fallback, records, redaction"]
  S5 --> S4
  S4 --> S6["6A.6 Catalog verification tooling and live smoke (authorized only)"]
  S6 --> N6B["6B ForgeHarness"]
```

Verify before starting (inspect, do not assume):

- Phase 3 and 5 gate records in [docs/planning/current.md](../docs/planning/current.md) and the latest handoff; 5A merged with the policy engine package and decisions API.
- Whether a root Python workspace already exists (`pyproject.toml`, `uv.lock`, `.python-version`). If not, this slice creates it. Check `uv --version` and choose a currently supported Python release that both official SDKs support (read their published requirements); record the choice in an ADR.
- Official SDK documentation and release notes for `anthropic` and `google-genai`: streaming APIs, tool use, structured output support, token counting, usage fields, error classes, retry configuration, HTTP client injection for tests, licenses (record in `THIRD_PARTY_NOTICES.md`).
- Provider docs for current model IDs, context windows, output limits, tool and structured-output support, reasoning features and pricing. Record what you read and when; never copy values from memory or from this prompt.
- 3B entitlement and quota records (plan limits in `manual_dev` mode) for tenant budget inputs; 3A outbox contract and event envelope; `packages/contracts` conventions for JSON Schema.
- `.env.example` presence (added in an earlier phase or not); this slice adds placeholder names only.

## 3. Mandatory reading

[CLAUDE.md](../CLAUDE.md) section 5 completely ("Agent engine and model gateway" paragraphs: provider-neutral interface, recorded fields, no hidden chain-of-thought, visible and policy-approved fallback, quotas, retries, mock providers; "Owned agent execution system"), sections 3, 8 (privacy) and 12; [SESSION-PROTOCOL.md](SESSION-PROTOCOL.md); [MODEL-STRATEGY.md](MODEL-STRATEGY.md) (the distinction between Claude Code session models and AgentForge runtime providers); [docs/planning/current.md](../docs/planning/current.md); latest handoff; [Phase 6 overview](06-forgecore-ai-agents.md); [05a](05a-policy-approval-mcp-gateway.md) (policy inputs and obligations); [03a](03a-api-foundation-persistence.md) (outbox, error envelope); [docs/security/threat-model.md](../docs/security/threat-model.md); [ADR-0006](../docs/adr/ADR-0006-polyglot-stack.md); [ADR-0007](../docs/adr/ADR-0007-evidence-semantics-and-integrity.md); SRS MOD, SEC, PRV and EVD sections. External, at implementation time: https://platform.claude.com/docs/ and https://ai.google.dev/gemini-api/docs.

## 4. Claude Code model and effort

| Item | Recommendation |
|---|---|
| Model | `opus` |
| Effort | `high` |
| Reason | Contract design that every agent step depends on; correctness of usage accounting, budget atomicity, error classification and redaction. |
| Lower-cost alternative | `sonnet` at `high` for adapter mapping tests and fixtures once the contract is merged. |
| Escalation triggers | Budget reservations that can overspend under concurrency, a key or reasoning content reaching a record or log, or fallback that can occur without a visible event: raise to `xhigh`; use `fable` (`/model fable`, explicit, may bill to usage credits) for a focused review only if the issue persists. |
| Start | `claude --model opus --effort high` or `/model opus`, `/effort high`. |

`opus` needs Claude Code v2.1.280+; `fable` needs v2.1.321+. Confirm availability in `/model`; plan entitlements are not assumed. [MODEL-STRATEGY.md](MODEL-STRATEGY.md) wins if newer. These choices concern the Claude Code session building AgentForge, not the models AgentForge itself calls.

## 5. Environment and tooling matrix

| Item | Environment | Verify at implementation time |
|---|---|---|
| uv, Python | macOS, CI | Supported Python release compatible with both SDKs; `uv.lock` committed; `uv sync --frozen` in CI |
| `anthropic` SDK | macOS, CI (mocked HTTP) | Exact version, MIT license (verify), async client, streaming helpers, `max_retries` configuration, custom `httpx` client support |
| `google-genai` SDK | macOS, CI (mocked HTTP) | Exact version, Apache-2.0 license (verify), async client (`client.aio`), streaming, function calling, response schema support, HTTP options for tests |
| Pydantic v2, pytest, Ruff, mypy or pyright | macOS, CI | Pinned in lockfile; strict type checking for the package |
| PostgreSQL, NATS | Docker Compose, CI | From Phase 3 |
| Live provider endpoints | macOS only, authorized sessions | Keys from local ignored config; spending cap recorded before the call |
| Linux lab | Not used | Not applicable |

Never use floating version specifiers in committed manifests for runtime dependencies; pin exact versions through the lockfile.

## 6. Scope and explicit exclusions

In scope: uv workspace bootstrap (if absent); `forge_model_gateway` contracts; provider protocol; Anthropic, Gemini and mock adapters; model catalog and profiles; token estimation and counting; budget ledger with reservations; retry policy; fallback with policy decisions; structured output with validation; redaction stage; invocation records and outbox events; catalog verification command; conformance suite; ADRs.

Excluded: the agent loop and tool execution (6B); context assembly and summarization logic (6C, which calls this gateway); embeddings (only with a later ADR and measured need); bring-your-own-key profiles (later phase); organization model administration UI (11); billing and metering for commercial plans (Phase 14 consumes these records later); fine-tuning; prompt caching optimization beyond recording cache usage fields if providers return them; any provider other than Anthropic and Google.

## 7. Architecture and module boundaries

```text
pyproject.toml                      # uv workspace root (members: services/model-gateway, services/agent-orchestrator later)
uv.lock
services/model-gateway/
  pyproject.toml                    # package forge_model_gateway
  src/forge_model_gateway/
    contracts.py                    # ModelRequest, Message, ContentPart, ToolSpec, ModelEvent union, FinishReason, ModelErrorCode, Usage
    provider.py                     # ModelProvider Protocol, ProviderId, CancelToken
    gateway.py                      # ModelGateway facade: profile resolution, policy, budget, retry, fallback, records
    catalog.py                      # catalog loader and validation; capability lookup
    profiles.py                     # model profiles (ordered candidates, parameters, fallback rules)
    budget.py                       # BudgetLedger interface, reservation and settlement
    pricing.py                      # price table lookup; cost or Unknown
    retry.py                        # classification, backoff with jitter, retry-after handling
    redaction.py                    # outgoing content redaction and secret value matching
    records.py                      # InvocationRecorder interface and PostgreSQL implementation
    structured.py                   # structured output strategies and validation
    adapters/
      anthropic_adapter.py
      gemini_adapter.py
      mock_adapter.py               # scripted, deterministic
    cli.py                          # `forge-model-gateway catalog verify|show`, `mock replay`
  config/
    model-catalog.v1.yaml           # verified entries only, each with source_url and verified_at
    model-profiles.v1.yaml          # e.g. coding-default, summarizer-default (names, not model IDs from memory)
    price-table.v1.yaml             # optional; entries only from official pricing pages with dates
  migrations/                       # `model` schema via the 3A migration mechanism
  tests/
    conformance/                    # provider-neutral suite run against every adapter
    fixtures/mock-scripts/          # scripted streams and failures
    fixtures/wire/                  # synthetic HTTP payloads shaped after official docs, labeled synthetic
packages/contracts/model/
  model-event.v1.schema.json
  invocation-record.v1.schema.json
  model-catalog.v1.schema.json
```

Dependency direction: the harness (6B) and context service (6C) depend on `forge_model_gateway`; the gateway depends on nothing in the harness. Adapters depend only on contracts and their SDK. The gateway reads tenant limits through an injected `LimitsSource` (implemented against 3B tables or API) and requests policy decisions through an injected `PolicyClient` (5A). It runs in-process inside the harness worker; a separate deployable requires an ADR (for example, if key isolation or scaling requires it).

Key handling: adapters receive credentials from a `CredentialSource` interface. Development implementation reads environment variables loaded from an ignored local file; production implementation reads a secret manager (later phase). Keys are held only in the SDK client objects, never in contracts, records or exceptions (exceptions are re-raised as normalized errors without request headers).

## 8. Requirements

Map to FR-MOD-*, NFR-MOD-*, FR-SEC-*, FR-PRV-*, FR-EVD-*.

Functional:

| Local ID | Requirement |
|---|---|
| 6A-F01 | `ModelProvider` protocol: `stream(request, cancel) -> AsyncIterator[ModelEvent]`, `count_tokens(request) -> TokenCount or None`, `capabilities(model_id) -> ModelCapabilities`. All adapters pass the same conformance suite. |
| 6A-F02 | Normalized messages: roles `system`, `user`, `assistant`, `tool`; content parts `text`, `image_ref` (artifact reference, capability-gated), `tool_call` (call ID, name, arguments JSON), `tool_result` (call ID, content, `is_error`, `untrusted: true`, provenance). Adapters translate to and from provider formats without losing call ID correlation. |
| 6A-F03 | Normalized event stream: `stream_start`, `text_delta`, `tool_call_start`, `tool_call_delta`, `tool_call_end` (arguments parsed and validated as JSON; invalid JSON yields `error` with `MALFORMED_TOOL_CALL`), `usage`, `finish`, `error`, `fallback`, `retry`. Provider reasoning or thinking deltas are dropped; a boolean `reasoning_omitted` is set on `finish` when any were received. |
| 6A-F04 | Finish reasons normalized to `end_turn`, `tool_use`, `max_tokens`, `stop_sequence`, `content_filtered`, `refusal`, `context_exceeded`, `cancelled`, `error`, `other`; the provider's raw value is preserved in `provider_finish_reason`. Mapping tables per adapter are built from current provider docs and tested. |
| 6A-F05 | Errors normalized to `ModelErrorCode`: `RATE_LIMITED`, `OVERLOADED`, `AUTH_FAILED`, `PERMISSION_DENIED`, `INVALID_REQUEST`, `CONTEXT_LENGTH_EXCEEDED`, `CONTENT_BLOCKED`, `TIMEOUT`, `NETWORK`, `PROVIDER_INTERNAL`, `CANCELLED`, `BUDGET_EXHAUSTED`, `POLICY_DENIED`, `MODEL_UNAVAILABLE`, `MALFORMED_TOOL_CALL`, `UNKNOWN`; each with `retryable` flag, provider HTTP status, provider request ID when returned, and `retry_after_seconds` when provided. Error message text is never a contract. |
| 6A-F06 | Tool specifications: name, description, input JSON Schema, version and SHA-256 of the canonical schema; the request records the tool schema set hash. Tool choice modes `auto`, `none`, `required`, `specific`, mapped per provider capability; unsupported modes fail with `INVALID_REQUEST` before any network call. |
| 6A-F07 | Structured output: strategies `native_schema` (provider-native schema-constrained output where the catalog marks it supported), `forced_tool` (a single forced tool whose input schema is the target schema) and `validate_only` (instructions plus validation). The result is always validated with Pydantic or JSON Schema; at most one repair attempt (configurable 0 to 1) counts against the budget; the strategy used is recorded. |
| 6A-F08 | Catalog: `model-catalog.v1.yaml` entries contain provider, model ID, aliases if documented, capabilities (`streaming`, `tools`, `parallel_tool_calls`, `structured_output`, `vision`, `reasoning_feature`), `context_window_tokens`, `max_output_tokens`, `source_url`, `verified_at`, `verified_by`. Unknown values are `null`; a request needing an unknown capability is refused unless the profile explicitly allows probing in a live authorized run. |
| 6A-F09 | Catalog verification: `forge-model-gateway catalog verify --offline` validates schema and dates; `--live` (authorized only) calls provider model listing endpoints where available and reports differences (missing models, limit differences) without editing the catalog automatically. |
| 6A-F10 | Profiles: named profiles map to an ordered candidate list (provider, model ID), parameters (max output tokens, temperature if supported, stop sequences), allowed structured-output strategies and fallback rules. Profiles are configuration; the harness selects a profile, never a raw model ID from model output. |
| 6A-F11 | Budgets: dimensions `input_tokens`, `output_tokens`, `requests`, `wall_time_ms`, `cost_minor_units` with currency; scopes tenant (period from 3B limits), run and step. Before a call, reserve the worst case (estimated or counted input tokens plus `max_output_tokens`, and the corresponding cost if priced); refuse with `BUDGET_EXHAUSTED` if any scope would exceed its limit. After the call, settle actual usage and release the remainder. Reservations expire (default 10 minutes) and are reclaimed by a sweeper. |
| 6A-F12 | Pricing: `price-table.v1.yaml` entries only from official pricing pages with `source_url` and `verified_at`; cost computed in integer minor units with explicit rounding. With no entry, cost is `unknown`; if any active scope has a cost limit, live calls for that model are refused with `POLICY_DENIED` reason `PRICE_UNKNOWN`. |
| 6A-F13 | Retries: SDK automatic retries disabled (for example `max_retries=0`); the gateway retries only `RATE_LIMITED`, `OVERLOADED`, `PROVIDER_INTERNAL`, `TIMEOUT` and `NETWORK`, and only when no tool call or text was yet delivered to the caller for this invocation; exponential backoff with full jitter (base 1 s, cap 30 s), `retry-after` honored up to the cap, at most 3 retries per invocation; each retry emits a `retry` event and is a separate provider attempt in the record. |
| 6A-F14 | Fallback: after retries are exhausted for a retryable error, the profile's next candidate may be tried only if a policy decision allows it. Same-provider fallback uses action `model.fallback.same_provider`; cross-provider fallback uses `model.fallback.cross_provider` with the request's data classification and tenant provider allowlist as inputs. A `fallback` event (from, to, reason code, decision ID) is emitted before the new attempt and linked in records. If policy denies, the invocation ends with the original error. |
| 6A-F15 | Partial output: if a stream fails after text or tool-call deltas were delivered, the gateway does not retry silently; it emits `error` with `retryable` set and `partial_output: true`, and the caller (6B) decides whether to re-run the step as a new invocation. |
| 6A-F16 | Cancellation: `CancelToken` cancels the underlying SDK stream and HTTP request; the gateway emits `finish` with `cancelled`, records usage if known or `usage_incomplete: true`, and settles the reservation conservatively (reserved amount retained until reconciled if the provider may have billed). |
| 6A-F17 | Timeouts: connect timeout, first-event timeout (default 60 s) and idle-between-events timeout (default 120 s) per profile; expiry cancels the request and yields `TIMEOUT`. |
| 6A-F18 | Redaction: before any request leaves the process, content parts pass `redaction.py`: exact matching of secret values known to the session (from the secret broker registry of handles, matched without persisting values), high-confidence secret patterns and provider key formats; matches are replaced with typed placeholders; counts are recorded. Requests marked with a data classification not allowed for the selected provider are refused (`POLICY_DENIED`). |
| 6A-F19 | Reasoning features: disabled in default profiles. If a profile enables a provider reasoning feature, reasoning content and any opaque continuation material are kept only in process memory for the active tool loop when the provider requires it, never persisted, logged, streamed or exported; after a crash, the next turn starts from persisted observable messages without them (ADR documents the impact). |
| 6A-F20 | Invocation records: one record per invocation and per provider attempt with fields in section 9; emitted to the outbox as `model.invocation.completed` or `model.invocation.failed`; payload content is not included, only hashes, counts and identifiers. |
| 6A-F21 | Mock provider: scripted from YAML or JSONL fixtures matched by profile and request features; supports text, tool calls (including malformed JSON), usage, every finish reason, every error code with `retry_after`, mid-stream disconnect, slow first token, and injection-following behavior (used by later adversarial tests). Deterministic: same script and request produce byte-identical normalized event sequences. Records every received request (redacted) for assertions. |
| 6A-F22 | Prompt and tool schema versioning: requests carry `prompt_template_ids` with versions and SHA-256, and the tool schema set hash; both are recorded. Templates themselves live with their owners (6B, 6C). |
| 6A-F23 | Activation port for the AI Operations Administrator role through the 3C administration entry point: stage to a scope, activate, disable and roll back **approved, versioned** model, provider and routing-profile configurations; every change records version, content hash, actor, reason and approval. Nothing is edited in place. Activating a provider that changes where data flows is class C with the Security Administrator as an approver; a non-broadening activation is class B ([ADR-0018](../docs/adr/ADR-0018-platform-configuration-and-versioned-activation.md), FR-ADM-019). |
| 6A-F24 | Emergency disable of a model, provider or routing profile, registered as a class A protective control in the 3C framework: takes effect for new invocations at once, with reason and audit; in-flight invocations finish or fail with a typed error; re-enabling is a governed reversal (FR-ADM-028). |

Nonfunctional:

| Local ID | Target |
|---|---|
| 6A-N01 | Gateway overhead (mock provider, 1,000 streamed invocations of 200 events): added latency to first event p95 under 20 ms; per-event overhead p95 under 1 ms; measured and recorded with machine details. |
| 6A-N02 | Budget atomicity: 100 concurrent reservations against a run budget with room for exactly 10 worst-case calls yield exactly 10 successful reservations (integration test with PostgreSQL). |
| 6A-N03 | Redaction corpus: 100 percent of seeded synthetic secrets (at least 50 cases, including provider-key-shaped canaries) absent from mock-received requests, records, logs and events. |
| 6A-N04 | Key exposure: zero occurrences of configured key values in logs, records, exceptions and outbox payloads across the full test suite (scanner assertion). |
| 6A-N05 | Cancellation: mock stream cancellation completes (finish emitted, reservation settled or held) within 1 s in 100 runs. |
| 6A-N06 | Determinism: 100 replays of each mock script produce identical normalized event sequences and identical output hashes. |
| 6A-N07 | Conformance: every adapter passes 100 percent of the provider-neutral conformance suite with synthetic wire fixtures; live conformance runs, when authorized, are reported separately. |

## 9. Contracts, domain model, serialization and versioning

Core types (Pydantic, mirrored as JSON Schema in `packages/contracts/model`):

```python
class ModelRequest(BaseModel):
    tenant_id: UUID
    run_id: UUID
    step_id: UUID
    attempt_id: UUID
    trace_id: str
    span_id: str
    profile_id: str
    messages: list[Message]
    tools: list[ToolSpec] = []
    tool_choice: ToolChoice = ToolChoice.auto()
    structured_output: StructuredOutputSpec | None = None
    max_output_tokens: int
    data_classification: Literal["public", "internal", "confidential", "restricted"]
    prompt_template_ids: list[TemplateRef]
    idempotency_key: str            # stable per step and model turn; recorded

class ModelEvent(BaseModel):        # discriminated union on `type`
    type: Literal["stream_start", "text_delta", "tool_call_start", "tool_call_delta",
                  "tool_call_end", "usage", "retry", "fallback", "finish", "error"]
    invocation_id: UUID
    provider_attempt: int
    seq: int
    ...
```

Invocation record (`invocation-record.v1.schema.json`): `schema_version`, `invocation_id`, `provider_attempt_ids[]`, `tenant_id`, `principal_id`, `run_id`, `step_id`, `attempt_id`, `trace_id`, `span_id`, `profile_id`, `provider`, `requested_model_id`, `served_model_id` (from the response when provided, else null), `catalog_entry_verified_at`, `prompt_template_ids`, `tool_schema_set_hash`, `request_hash` (SHA-256 over RFC 8785 canonical JSON of the redacted normalized request, domain `agentforge/model-request/v1`), `redaction_counts`, `started_at_utc`, `first_event_at_utc`, `ended_at_utc`, `finish_reason`, `provider_finish_reason`, `provider_request_ids[]`, `usage` (input, output, cache read, cache write, as returned; null when not returned), `usage_incomplete`, `cost` (`amount_minor`, `currency`, `price_table_version`) or `"unknown"`, `tool_calls_requested[]` (call ID, name, arguments SHA-256), `output_hash` (SHA-256 of normalized output text and tool calls), `structured_output_strategy`, `retry_count`, `fallback_from_invocation_id`, `policy_decision_ids[]`, `error_code`, `reasoning_omitted`.

Storage (`model` schema, RLS by tenant as in 3A):

```sql
create table model.invocations (
  invocation_id uuid primary key,
  tenant_id uuid not null,
  run_id uuid not null, step_id uuid not null, attempt_id uuid not null,
  idempotency_key text not null,
  provider_attempt int not null,           -- 1 for the first attempt; retries and fallbacks increment
  record jsonb not null,                   -- validated against invocation-record.v1
  created_at timestamptz not null default now(),
  unique (tenant_id, idempotency_key, provider_attempt)
);
create table model.budget_reservations (
  reservation_id uuid primary key,
  tenant_id uuid not null, scope text not null, scope_id uuid not null,
  dimension text not null, amount bigint not null,
  state text not null check (state in ('reserved','settled','released','held_unknown')),
  expires_at timestamptz not null, invocation_id uuid
);
create table model.budget_counters (
  tenant_id uuid not null, scope text not null, scope_id uuid not null, dimension text not null,
  period_start timestamptz not null, limit_amount bigint, used bigint not null default 0,
  reserved bigint not null default 0,
  primary key (tenant_id, scope, scope_id, dimension, period_start)
);
```

Reservation uses a single conditional `UPDATE ... SET reserved = reserved + $n WHERE used + reserved + $n <= limit_amount RETURNING` per counter inside one transaction across scopes (ordered by key to avoid deadlocks). The tables above are a design sketch; finalize them in the ADR and migration review.

Versioning: event and record schemas are `v1`; additive optional fields allowed; renames or semantic changes need `v2` and a compatibility note in [docs/api/conventions.md](../docs/api/conventions.md). Catalog and profile files carry `version: 1` and are validated at startup; an invalid catalog stops the gateway (fail closed).

## 10. Security, privacy and trust boundaries

Trust boundaries: harness to gateway (in-process, trusted code), gateway to provider (external processor; content leaves the platform), provider responses to harness (untrusted model output that only proposes actions).

| STRIDE | Threat | Control |
|---|---|---|
| Spoofing | Response from a non-provider endpoint | Official SDK endpoints only; base URL overrides allowed only in tests with mock transports; TLS verification never disabled |
| Tampering | Model output altering policy or budget | Model output is data; profiles, budgets and policy are server configuration; tool calls validated in 6B |
| Repudiation | Unclear which model produced an output | Invocation records with served model ID, request and output hashes, provider request IDs |
| Information disclosure | Secrets or restricted data sent to a provider; keys in logs | Redaction stage, data classification policy, provider allowlist per tenant, key isolation, log scanner tests |
| Information disclosure | Reasoning content persisted | Dropped at adapter boundary; tests assert absence in records, events and logs |
| Denial of service | Cost runaway, retry storms | Reservations, per-scope limits, bounded retries, concurrency limit per tenant (default 4 concurrent invocations, configurable) |
| Elevation | Model selects a stronger or cross-provider model | Profiles fixed by configuration; fallback requires policy decision; no model-controlled routing |

Privacy: default storage keeps hashes and counts, not prompt or output content. The observable conversation transcript needed to run the agent is stored by 6B under its own redaction, access and retention rules; 6A does not duplicate it. Data sent to providers is subject to each provider's terms; tenant-level provider allowlists and data-classification rules are configuration owned by administrators (owner decision for defaults).

## 11. Evidence, audit and forensic impacts

Invocation records are control-plane observations of what the gateway sent and received (by hash), not proof of what the provider computed internally. They are emitted as `source_type = model_gateway` and joined in evidence by run, step, attempt and trace IDs with tool invocations (5A, 6B), runtime records (4B) and Git provenance (5B). Fallback and retry lineage are explicit links. Budget refusals and policy denials are recorded as events. The record never contains reasoning content, keys or raw prompts.

## 12. Ordered implementation steps

1. Inspect prerequisites; read official SDK and API docs; record versions, licenses and the reading log in the plan in `docs/planning/current.md`.
2. ADRs: Python version and uv workspace; model gateway contract and in-process placement; reasoning content handling; catalog and pricing provenance rules; budget reservation semantics.
3. Create the uv workspace (if absent) and `services/model-gateway` package skeleton with Ruff, type checking and pytest configuration; add the Python CI job.
4. Implement contracts, JSON Schemas and contract tests (Pydantic models round-trip against the schemas).
5. Implement the mock adapter and scripted fixtures; write the provider-neutral conformance suite against it.
6. Implement the Anthropic adapter with an injected HTTP transport for tests; build synthetic wire fixtures shaped after the official streaming documentation (labeled synthetic); map events, finish reasons, usage and errors; disable SDK retries.
7. Implement the Gemini adapter similarly with the Google Gen AI SDK; map function calls, finish reasons, usage metadata and errors.
8. Implement catalog, profiles, pricing, token estimation (provider counting endpoints in live mode; a conservative local estimator otherwise, documented as an estimate).
9. Implement budget ledger migrations and reservation logic; concurrency tests.
10. Implement retry, fallback with policy decisions, structured output strategies, redaction and the invocation recorder with outbox emission.
11. Implement the `forge-model-gateway` CLI (`catalog verify --offline`, `mock replay`).
12. Optional, only with Daniel's authorization and a spending cap: one live smoke run per provider (a short text turn and one tool call), labeled "live provider", with records inspected for absence of keys and content.
13. Docs, traceability, `.env.example` placeholders (`ANTHROPIC_API_KEY=`, `GEMINI_API_KEY=` with no values), notices, changelog; open PR.

## 13. Error handling, retries, idempotency, concurrency, performance and recovery

- Idempotency: the caller supplies `idempotency_key` per step model turn; a repeated invoke with the same key after a crash creates a new provider attempt only if the previous attempt has no terminal record, and the record links both. Model calls have no external side effects but cost money; repeated attempts are always visible.
- Concurrency: per-tenant semaphore (configurable) plus per-run limit (default 1 concurrent invocation per run); excess requests wait up to a bounded time then fail with `RATE_LIMITED` (local).
- Back-pressure: the event iterator is pull-based; the adapter buffers at most 1,000 events; a slow consumer pauses reading from the stream rather than growing memory.
- Recovery: reservations in `reserved` past expiry are swept; if the provider attempt outcome is unknown (connection lost after send), the reservation becomes `held_unknown` and is reconciled from provider usage data only when such data is available, otherwise kept as spent (conservative).
- Provider outage: errors surface to 6B as normalized codes; 6B decides between `needs_attention` and `failed`.

## 14. Test plan

| Level | Tests | Label |
|---|---|---|
| Unit | Contract validation, finish reason and error mapping tables, retry classification and backoff (fake clock), pricing arithmetic and rounding, catalog validation, redaction patterns | macOS, CI |
| Conformance | Same suite against mock, Anthropic (synthetic wire fixtures) and Gemini (synthetic wire fixtures): text, tool call, parallel tool calls when supported, malformed tool JSON, every finish reason, every error code, usage presence and absence, cancellation, timeouts | Mock provider; adapters with mocked HTTP |
| Integration | Budget reservations and settlement with PostgreSQL (6A-N02), recorder with outbox, policy client for fallback (5A test instance) | Docker Compose, CI |
| Security | Redaction corpus (6A-N03), key exposure scanner (6A-N04), reasoning-content absence, data classification refusal, base URL override refused outside tests | macOS, CI |
| Property | Event sequence invariants (seq monotonic, exactly one terminal event, tool call start/end pairing), budget never negative or above limit | macOS, CI |
| Performance | 6A-N01, 6A-N05 | macOS, recorded |
| Live smoke | One text turn and one tool call per provider | Live provider, only when authorized; otherwise NOT RUN |

Wire fixtures are synthetic and labeled; they are never presented as captured provider traffic. Live results are reported separately with date, model ID served and spending cap.

## 15. Reproducible commands (placeholders until code exists)

```bash
uv sync --frozen
uv run ruff check services/model-gateway
uv run ruff format --check services/model-gateway
uv run mypy services/model-gateway/src          # or pyright, per ADR
uv run pytest services/model-gateway -m "not live_provider"
docker compose -f infrastructure/docker/compose.dev.yaml up -d postgres nats
uv run pytest services/model-gateway/tests/integration
uv run forge-model-gateway catalog verify --offline
# Only with explicit authorization and a recorded cap; keys in ignored local config:
AGENTFORGE_LIVE_PROVIDER_TESTS=1 uv run pytest services/model-gateway -m live_provider
```

## 16. CI, documentation and traceability updates

CI: Python job (uv sync frozen, Ruff, type check, unit, conformance, security suites), integration job with services; live tests never run in CI. Docs: `docs/architecture/module-map.md` (model gateway placement), `docs/architecture/trust-domains.md` (provider boundary), `docs/security/threat-model.md` (provider data flow, cost abuse, reasoning content), `docs/api/conventions.md` (model events and error codes), `DEVELOPMENT.md` (mock-by-default, live test authorization procedure, local key placement), `docs/traceability/matrix.md` (FR-MOD-*), `THIRD_PARTY_NOTICES.md` (SDKs and transitive notices), `CHANGELOG.md`, ADRs, planning records.

## 17. Acceptance criteria and definition of done

- [ ] 6A-F01 to 6A-F24 implemented with tests; 6A-N01 to 6A-N07 measured and recorded with actual numbers.
- [ ] Both adapters and the mock pass the conformance suite; SDK versions pinned and licenses recorded.
- [ ] Catalog and price entries each cite an official source and date, or are absent; no values from memory.
- [ ] Fallback impossible without a policy decision and a visible event (tests).
- [ ] No key, reasoning content or raw prompt in records, logs, events or exceptions (tests).
- [ ] Live smoke results present only if authorized, labeled "live provider"; otherwise recorded as NOT RUN.
- [ ] Docs, ADRs, traceability, changelog updated; CI green; PR merged or blocker reported.

## 18. Review, rollback and known limitations

Review focus: mapping completeness against current provider docs, reservation atomicity, retry conditions after partial output, redaction coverage, exception sanitization, fallback policy inputs. Rollback: revert the PR; the harness cannot run without the gateway, so later slices stay blocked rather than calling SDKs directly. Known limitations: token estimates before calls are approximate when counting endpoints are not used; usage may be incomplete on cancellation; provider behavior is verified in CI only against synthetic fixtures; prices change and require re-verification; providers' data handling is governed by their terms.

## 19. Owner decisions to surface

Live smoke-test authorization and spending cap (to be decided, owner); which models populate default profiles after reading provider docs (to be decided, owner); default tenant provider allowlist and whether cross-provider fallback is ever enabled by default (proposal: disabled); default data classification rules per provider (to be decided, owner); whether reasoning features may be enabled in any profile (proposal: disabled in alpha).

## 20. Git delivery

Branch `feat/model-gateway`. PR template with requirement IDs, test results with labels, SDK versions and catalog sources. Delivery policy: inspect actual diff, target, head SHA, review state, conflicts and CI for that exact revision; run checks; prefer squash; verify the merge and record its SHA. No force-push, history rewrite, self-approval of a required review, protection bypass or weakened checks; if blocked, leave the PR open and report the blocker and next action. Never report a pending PR as merged. Stop at the 6A boundary.

## 21. Completion and handoff report

`docs/planning/handoffs/<YYYY-MM-DD>-phase-6a-model-gateway.md` from [TEMPLATE.md](../docs/planning/handoffs/TEMPLATE.md); update [current.md](../docs/planning/current.md) and [implementation-status.md](../docs/planning/implementation-status.md). Record SDK versions, Python version, catalog sources and dates, measured NFRs, conformance results per adapter, live smoke status (PASS, FAIL or NOT RUN with reason), owner decisions, PR URL, merge SHA, and the next prompt ([6B](06b-forgeharness-state-machine.md), Opus at `xhigh`).

## 22. Session start instruction

> Read CLAUDE.md, prompts/SESSION-PROTOCOL.md, docs/planning/current.md, the latest handoff, prompts/06-forgecore-ai-agents.md and prompts/06a-model-gateway.md completely. Execute only 6A (provider-neutral Python model gateway with official Anthropic and Google Gen AI SDK adapters, mock provider by default, streaming, tool calls, structured output, normalized usage, finish reasons and errors, cancellation, catalog with documented sources, budgets with reservations, bounded retries, visible policy-approved fallback, redaction and invocation records), validate and document actual results, merge eligible in-scope PRs under the delivery policy, report results and stop at the 6A boundary. No live provider calls unless I authorize them with a spending cap; no Coolify VPS access, paid resources, public deployment, real secrets in Git or hidden reasoning capture.
