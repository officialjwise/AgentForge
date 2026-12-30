# 5A: Policy and approval service, MCP gateway

| Field | Value |
|---|---|
| ID | 5A |
| Title | Deterministic policy and approval service; secure MCP gateway on the official TypeScript SDK |
| Status | **Planned** |
| Owner | Daniel Amoako Kodua (product owner), J-Wise Tech Solutions |
| Revision | 1.0, 2026-12-06 (aligned with CLAUDE.md Revision 2.0); amended 2026-12-08 planning amendment (DEC-PAM-01 to DEC-PAM-36, SRS 0.8): the approver of policy broadening and tool re-approval is the Security Administrator platform role defined in 3C; prerequisite 3C added |
| Parent phase | [Phase 5 overview and exit gate](05-forgemcp-git-infrastructure.md) |
| Prerequisites | Phase 3 gate passed; 4A merged (decision verifier seam, `spec_hash`). **5A.1 only** may instead enter under the entry exception in [Phase 5 overview section 2.1](05-forgemcp-git-infrastructure.md#21-entry-exception-for-5a1-only) (approved by the owner on 24 December 2026; DEC-1D-268, recorded in coordination records not yet published), which also limits what 5A.1 may contain. |
| Estimated sessions | 3 (1: policy engine, bundles, binding hash, decisions API; 2: approvals, re-evaluation, nonce consumption, runtime broker integration; 3: MCP gateway transports, pinning, schema validation, OAuth audience, cancellation, records) |
| Environment class | Local macOS with Docker Compose (PostgreSQL, NATS, identity provider for OAuth tests); hosted CI. No Linux lab. |

## Binding boundaries

- Never access the Hostinger KVM 4 / Coolify production VPS. No paid resources, public deployment, real secrets or fabricated results.
- No third-party remote MCP server is connected in this slice; remote transport is tested against a local test server only.
- The policy engine is deterministic code. No model call participates in any allow, deny or approval decision.

## 1. Objective and outcome

When 5A is done:

- `packages/policy-engine` evaluates versioned policy bundles deterministically and returns `allow`, `deny` or `require_approval` with reason codes, bundle version and hash, and obligations; deny overrides allow; unknown actions are denied.
- The control-plane policy module persists decisions and approvals, exposes internal decision, approval and execution-authorization APIs, and exposes an approvals API for humans (list, approve, deny) using 3B identity, roles and MFA step-up.
- Approvals bind to the exact action, tool schema and version, normalized arguments, tenant, resource, environment, expiry and a one-time nonce through a canonical binding hash. Immediately before execution, the PEP re-evaluates policy, recomputes the binding hash from the actual request and atomically consumes the nonce.
- The runtime broker's static development verifier is replaced by a verifier that calls the policy service and consumes run decisions.
- `services/mcp-gateway` uses the official MCP TypeScript SDK (exact pinned version) to connect to MCP servers over stdio and Streamable HTTP, negotiates capabilities, discovers tools, resources and prompts, validates arguments and structured results against pinned schemas, normalizes errors, enforces timeouts and cancellation, pins servers and tools, quarantines drift, validates OAuth audience for its own HTTP endpoint and never forwards tokens.
- Each invocation produces linked records (request, decision, approval, execution grant, result digest) for evidence.

## 2. Dependency graph and repository prerequisites

```mermaid
flowchart LR
  G3{"Phase 3 gate"} --> P1["5A.1 Policy engine, bundles, binding hash"]
  R4A["4A decision verifier seam"] --> P2
  P1 --> P2["5A.2 Decisions, approvals, nonce, re-evaluation, broker verifier"]
  P2 --> P3["5A.3 MCP gateway: transports, discovery, pinning, schemas"]
  P3 --> P4["5A.4 OAuth audience, no passthrough, cancellation, records"]
  P4 --> N5B["5B Git/GitHub"]
  P4 --> N5C["5C Connectors"]
  P4 --> N6["6 ForgeCore (needs 4B and 5A)"]
```

Verify before starting:

- 3B principal and decision contracts in `packages/contracts/authz`; permission matrix extension rules; MFA step-up implementation.
- 4A `DecisionVerifier` interface and `spec_hash` definition (domain-separated SHA-256 over a deterministic encoding).
- Current MCP specification revision and the official TypeScript SDK release notes (stdio and Streamable HTTP support, authorization guidance, cancellation, structured tool output support). Record the exact SDK version and the protocol revisions the gateway will negotiate.
- JSON Schema dialect used by the selected MCP revision for tool schemas; pick a validator that supports it.
- Identity provider capabilities for audience-restricted tokens and resource indicators (RFC 8707) and token exchange (RFC 8693), from the 3B ADR.

## 3. Mandatory reading

[CLAUDE.md](../CLAUDE.md) section 3 ("All externally consequential actions pass a deterministic policy decision before execution; an LLM cannot override policy"), section 5 (execution contract, modes enforced independently of UI, no self-granted privileges), section 7 (entire), section 8 and section 12; [SESSION-PROTOCOL.md](SESSION-PROTOCOL.md); [MODEL-STRATEGY.md](MODEL-STRATEGY.md); [docs/planning/current.md](../docs/planning/current.md); latest handoff; [Phase 5 overview](05-forgemcp-git-infrastructure.md); [03b](03b-identity-authorization-evidence-api.md); [04a](04a-backend-contract-workspace-lifecycle.md); [docs/security/threat-model.md](../docs/security/threat-model.md); [docs/architecture/trust-domains.md](../docs/architecture/trust-domains.md); SRS POL, MCP, SEC sections. External, at implementation time: https://modelcontextprotocol.io/ (specification, transports, authorization, security best practices) and https://github.com/modelcontextprotocol (official SDKs).

## 4. Claude Code model and effort

| Item | Recommendation |
|---|---|
| Model | `opus` |
| Effort | `xhigh` for sessions 1 and 2 (policy and approval binding); `high` for session 3 |
| Reason | Security-critical, determinism-critical design; errors allow replay or approval misuse across every later agent action. |
| Lower-cost alternative | `opusplan` or `sonnet` at `high` for gateway plumbing and test fixtures after the policy design merges. |
| Escalation triggers | Any test where a changed argument still matches an approval, a consumed nonce is accepted, or a schema change goes unnoticed: switch to `fable` (`/model fable`, explicit, may bill to usage credits) for review. |
| Start | `claude --model opus --effort xhigh` or `/model opus`, `/effort xhigh`. |

`opus` needs Claude Code v2.1.280+; `fable` needs v2.1.321+. Confirm availability in `/model`. [MODEL-STRATEGY.md](MODEL-STRATEGY.md) wins if newer.

## 5. Environment and tooling matrix

| Item | Environment | Verify at implementation time |
|---|---|---|
| Official MCP TypeScript SDK | macOS, CI | Exact version pinned in lockfile; license; supported protocol revisions |
| JSON Schema validation | macOS, CI | Candidate Ajv (MIT) with the dialect MCP uses; strict mode |
| RFC 8785 canonicalization | macOS, CI | Candidate `canonicalize` package or a small reviewed implementation with the RFC test vectors; record choice |
| Policy language | macOS, CI | Own typed rule evaluator (default) or Cedar (Apache-2.0) per ADR |
| PostgreSQL, NATS, identity provider | Docker Compose, CI | From Phase 3 |
| Linux lab | Not used | Not applicable |

## 6. Scope and explicit exclusions

In scope: policy engine and bundles; decision, approval and execution-authorization APIs; human approvals API; runtime broker verifier; tool registry with pinning and quarantine; MCP gateway client over stdio and Streamable HTTP; internal invocation API for ForgeHarness; gateway Streamable HTTP endpoint with OAuth resource-server validation (for future IDE and extension clients; tested locally); error normalization; cancellation and timeouts; invocation records; a test MCP server fixture.

Excluded: first-party Git, filesystem, build, database and evidence servers (5B, 5C); approval UI (11); automations (10); model gateway and harness (6); remote third-party server onboarding beyond contract tests; any policy decided by a model.

## 7. Architecture and module boundaries

```text
packages/policy-engine/                 # @agentforge/policy-engine, pure, no I/O
  src/types.ts                          # Action, Subject, Resource, Context, Decision, Obligation
  src/bundle.ts                         # load and validate bundles (schema-checked), compute bundle hash
  src/evaluate.ts                       # deny-overrides evaluation, reason codes
  src/binding.ts                        # normalized arguments, RFC 8785 canonical JSON, binding hash
  test/                                 # unit, property, golden vectors
packages/contracts/policy/
  bundle.v1.schema.json
  bundles/platform-default.v1.yaml      # reviewed default rules
  decision.v1.schema.json  approval.v1.schema.json  tool-invocation.v1.schema.json
services/api-gateway/src/modules/policy/   # PDP persistence and APIs
  decisions.controller.ts               # internal: POST /internal/v1/policy/decisions
  execution.controller.ts               # internal: POST /internal/v1/policy/execution-grants
  approvals.controller.ts               # human: /v1/approvals (list, get, approve, deny)
  approvals.service.ts  nonce.service.ts  bundles.service.ts
  migrations/                           # policy schema (applied by the 3A runner)
services/mcp-gateway/                   # @agentforge/mcp-gateway (PEP for tools)
  src/registry/                         # servers, tools, pins, quarantine
  src/transports/stdio.ts               # spawn first-party servers with argv and env allowlist
  src/transports/streamable-http.ts     # client to approved remote servers with own scoped token
  src/server/                           # gateway HTTP endpoint (resource server; audience validation)
  src/invoke/                           # validate -> decide -> (approval) -> grant -> execute -> record
  src/normalize/                        # errors, results, untrusted-content markers
  test/fixtures/test-mcp-server/        # local test server: benign, drifting, slow, oversized, malicious-description variants
services/sandbox-manager/internal/policy/serviceverifier.go    # replaces StaticDevVerifier outside tests
```


Flow for every consequential invocation:

```mermaid
sequenceDiagram
  participant H as "ForgeHarness"
  participant G as "mcp-gateway (PEP)"
  participant P as "Policy service (PDP)"
  participant A as "Human approver"
  participant S as "MCP server"
  H->>G: "invoke(tool, args, run/step IDs, idempotency key)"
  G->>G: "tool pinned? schema hash matches? validate args; normalize"
  G->>P: "decide(invocation, binding_hash)"
  P-->>G: "require_approval(decision_id, approver role, expiry)"
  G-->>H: "awaiting_approval(approval_id)"
  A->>P: "approve(approval_id) with MFA when required"
  H->>G: "invoke again with approval_id (same args)"
  G->>P: "authorizeExecution(invocation, approval_id): re-evaluate, recompute hash, consume nonce"
  P-->>G: "execution grant (single use, 60 s)"
  G->>S: "tools/call (timeout, cancellation)"
  S-->>G: "result"
  G->>G: "validate output schema, bound size, mark untrusted, digest"
  G->>P: "record outcome"
  G-->>H: "ToolResult + record IDs"
```

## 8. Requirements

Map to FR-POL-*, FR-MCP-*, NFR-POL-*, NFR-MCP-*, FR-SEC-*, FR-EVD-*.

Functional:

| Local ID | Requirement |
|---|---|
| 5A-F01 | Policy evaluation is a pure function of (bundle, subject, action, resource, context). Same inputs always produce the same decision; no clock reads inside evaluation (time is an input). |
| 5A-F02 | Effects: `allow`, `deny`, `require_approval`. Deny overrides; no matching rule means deny with `NO_MATCHING_RULE`. |
| 5A-F03 | Context attributes: tenant state, principal type (user, agent, service), mode (Ask, Plan, Edit, Agent, Autonomous, Security, Forensics), tool risk class assigned by administrators (`read_only`, `workspace_write`, `process_exec`, `external_side_effect`, `destructive`, `credential_use`, `evidence_read`), resource (repository, branch, path globs, database connection, case), environment class, budget state, approval presence. |
| 5A-F04 | Obligations: `redact_output`, `max_output_bytes`, `dry_run_only`, `egress_policy`, `require_mfa_fresh`, `approver_role`, `approver_count`, `separation_of_duties`. PEPs must enforce every obligation they understand and fail closed on unknown obligations. |
| 5A-F05 | Bundles are versioned files validated against `bundle.v1.schema.json`; the bundle hash (SHA-256 of canonical form) is recorded with every decision. Tenant overrides may only add restrictions. A broadening change to a platform policy default is proposed and approved through the 3C approval engine as a class C action with the Security Administrator platform role as an approver, and the approval record is referenced by the bundle revision (FR-ADM-023, [prompt 3C](03c-platform-administration-foundation.md)). Tightening a default is a class A protective action. |
| 5A-F06 | Binding hash = SHA-256 over RFC 8785 canonical JSON of `{ domain: "agentforge/approval-binding/v1", tenant_id, project_id, principal_id, principal_type, action, starts, tool: { server_id, server_version, tool_name, schema_sha256 }, arguments: <normalized>, resources, environment, run_id, attempt_id }`. Normalization applies schema defaults, rejects unknown properties, resolves workspace paths to canonical workspace-relative form and rejects non-finite numbers. `project_id`, `principal_type` and `starts` were added with 5A.2 (ADR-0050, item 7). |
| 5A-F07 | Approval records: binding hash, requester, required approver role and count, approvers, expiry (default 15 minutes; maximum per risk class, never above 24 hours), nonce (128-bit random), state. Approvers must hold the role, must not be the requester (separation of duties), must satisfy MFA freshness for high-risk classes, and must be humans (service and agent identities cannot approve). |
| 5A-F08 | Execution authorization: recompute the binding hash from the actual invocation, re-run policy with the current bundle and current state, verify the approval (state `approved`, unexpired, hash equal, tenant equal), atomically consume the nonce, and return a single-use execution grant valid for 60 seconds. Any mismatch denies with a specific reason code. |
| 5A-F09 | Runtime integration: the 4A broker calls the execution-authorization API for runs (binding over `spec_hash`) and refuses runs without a grant; `StaticDevVerifier` remains only in test code. |
| 5A-F10 | Registry: servers (ID, transport, launch argv or URL, version, trust level `first_party` or `approved_third_party`, status `active`, `quarantined`, `disabled`) and tools (name, input schema and SHA-256, output schema and SHA-256, administrator-reviewed description and its hash, risk class, pinned flag). Server-supplied annotations and descriptions are untrusted and never used for risk classification. |
| 5A-F11 | Drift: on connect and on `list_changed` notifications, compare discovered tools with pins; any new, removed or changed tool (schema, name or description hash) quarantines that tool (and the server if configured) until re-approval by the Security Administrator platform role, recorded as a 3C approval (class B for a first-party pinned server, class C when the change widens what the tool can do); invocations of quarantined tools fail with `TOOL_NOT_PINNED`. Approvals referencing an old schema hash can never execute against a new schema. |
| 5A-F12 | Transports: stdio for first-party servers (spawned with argv, explicit env allowlist, working directory, no shell, resource limits, restart with backoff); Streamable HTTP for approved remote servers (HTTPS only, SSRF-safe dialer with host allowlist, session handling per the specification revision in use). |
| 5A-F13 | Authorization: the gateway's own HTTP endpoint acts as an OAuth resource server: validates issuer, signature, expiry and audience equal to the gateway resource identifier (and protected-resource metadata as required by the specification revision). For downstream remote servers the gateway obtains its own token for that server's resource (client credentials or token exchange with a resource indicator). It never forwards an incoming bearer token. |
| 5A-F14 | Validation: arguments validated against the pinned input schema (size limit 256 KiB by default); structured results validated against the pinned output schema when present; content size limit (default 1 MiB text, images and binary per obligation); resource links with disallowed URI schemes or targets are dropped and flagged. |
| 5A-F15 | Untrusted content: all server results are wrapped with provenance (server, tool, invocation ID) and an `untrusted: true` marker; the gateway never interprets result text as instructions. |
| 5A-F16 | Timeouts and cancellation: per-tool timeout (default 60 seconds, maximum per policy); cancellation propagates to the server using the protocol's cancellation notification and is recorded; side-effecting calls that time out are marked `outcome_unknown` and are never retried automatically. |
| 5A-F17 | Error normalization: JSON-RPC errors, tool error results, transport failures and timeouts map to `ToolErrorCode` (`INVALID_ARGUMENTS`, `POLICY_DENIED`, `APPROVAL_REQUIRED`, `APPROVAL_INVALID`, `TOOL_NOT_PINNED`, `SERVER_UNAVAILABLE`, `TIMEOUT`, `CANCELLED`, `OUTCOME_UNKNOWN`, `RESULT_INVALID`, `RESULT_TOO_LARGE`, `INTERNAL`). |
| 5A-F18 | Records: invocation, decision, approval, grant, result digest, timings and normalized errors are persisted and emitted through the outbox for evidence ingestion. Arguments are stored redacted with a digest of the normalized form. |
| 5A-F19 | Human approvals API: `GET /v1/approvals` (scoped to the approver's tenants and roles), `GET /v1/approvals/{id}` (shows exact normalized arguments, tool, schema version, resource, environment, expiry), `POST /v1/approvals/{id}/approve`, `POST /v1/approvals/{id}/deny`, both idempotent and audited. |
| 5A-F20 | Security operations port for the Security Administrator role through the 3C administration entry point: platform policy defaults with revision history, tool-registry pins, the drift quarantine queue and re-approval. The port returns policy and registry metadata only, never tenant content or tool arguments (FR-ADM-023). 5A requires 3C merged for this row and for the approvals of 5A-F05 and 5A-F11. |

Nonfunctional:

| Local ID | Target |
|---|---|
| 5A-N01 | Policy evaluation p95 under 5 ms in-process for the default bundle (10,000 evaluations, measured). |
| 5A-N02 | Binding hash property tests: semantically identical arguments in different key orders produce identical hashes; any single-field change produces a different hash (10,000 generated cases). RFC 8785 test vectors pass. |
| 5A-N03 | Replay suite: reused nonce, expired approval, altered argument (one character), changed schema hash, different tenant, requester self-approval, agent identity approval: 100 percent denied. |
| 5A-N04 | Concurrency: 50 concurrent execution-authorization requests on one approval produce exactly one grant. |
| 5A-N05 | Cancellation reaches the stdio test server within 2 seconds and is recorded. |
| 5A-N06 | Gateway restarts a crashed stdio server with backoff (1, 2, 4 seconds up to 60) and reports `SERVER_UNAVAILABLE` meanwhile; no invocation is silently dropped. |

## 9. Contracts, domain model, serialization and versioning

Policy bundle example (illustrative):

```yaml
version: 1
bundle_id: platform-default
rules:
  - id: deny-evidence-mutation
    effect: deny
    when: { action: "tool.invoke", tool_risk: ["destructive"], resource_type: "evidence" }
  - id: ask-mode-read-only
    effect: deny
    when: { mode: ["Ask", "Plan"], tool_risk_not_in: ["read_only", "evidence_read"] }
  - id: workspace-write-in-edit-agent
    effect: allow
    when: { mode: ["Edit", "Agent", "Autonomous"], tool_risk: ["workspace_write"], path_not_matching: [".github/workflows/**", ".git/**"] }
  - id: external-side-effects-need-approval
    effect: require_approval
    when: { tool_risk: ["external_side_effect", "credential_use"] }
    obligations: { approver_role: "project_maintainer", approver_count: 1, separation_of_duties: true }
  - id: production-needs-admin-and-mfa
    effect: require_approval
    when: { environment_class: "production" }
    obligations: { approver_role: "project_admin", require_mfa_fresh: "15m", separation_of_duties: true }
```

Tables (`policy` schema; tenant RLS):

```text
policy_bundles(id, tenant_id NULL, bundle_id, version, hash, content jsonb, status, approved_by, created_at)
decisions(id, tenant_id, principal_id, action, binding_hash, effect, reasons text[], bundle_hash,
          obligations jsonb, created_at)
approvals(id, tenant_id, decision_id, binding_hash, requester_id, approver_role, approver_count,
          state, nonce_hash, expires_at, consumed_at NULL, created_at)
approval_votes(approval_id, tenant_id, approver_id, vote, mfa_fresh, created_at)
execution_grants(id, tenant_id, decision_id, approval_id NULL, binding_hash, expires_at, used_at NULL)
mcp_servers(id, tenant_id NULL, name, transport, launch jsonb, version, trust, status, pinned_by, pinned_at)
mcp_tools(server_id, name, input_schema jsonb, input_schema_sha256, output_schema jsonb NULL,
          output_schema_sha256 NULL, reviewed_description, description_sha256, risk_class, status)
tool_invocations(id, tenant_id, run_id, attempt_id, step_id, server_id, tool_name, schema_sha256,
                 args_redacted jsonb, args_digest, idempotency_key, decision_id, approval_id NULL,
                 grant_id NULL, state, error_code NULL, result_digest NULL, result_bytes, truncated,
                 started_at, ended_at)
```

Nonce consumption is a single statement: `UPDATE approvals SET consumed_at = now(), state = 'consumed' WHERE id = $1 AND state = 'approved' AND consumed_at IS NULL AND expires_at > now() AND binding_hash = $2 RETURNING id`.

Versioning: `decision.v1`, `approval.v1`, `tool-invocation.v1` JSON Schemas; the 3B decision type is extended with `require_approval` under the documented enum-extension rule. Bundle format changes create `bundle.v2.schema.json`. The binding domain string is versioned; changing normalization requires a new domain version and invalidates pending approvals.

## 10. Security, privacy and trust boundaries

| STRIDE | Threat | Control and test |
|---|---|---|
| Spoofing | Agent identity approves its own action | Approvers must be human principals with roles; test |
| Spoofing | Token passthrough to downstream server | Gateway uses its own scoped tokens; test asserts downstream never receives the client token |
| Tampering | Arguments changed after approval | Binding hash recomputed at execution; test |
| Tampering | Tool schema or description changed by server | Pinning, hashes, quarantine; drifting fixture server test |
| Repudiation | Disputed approval | Votes with MFA freshness, decision and bundle hash, audit chain |
| Information disclosure | Secrets in recorded arguments | Redaction before persistence; digests only for sensitive fields |
| Denial of service | Oversized arguments or results, slow servers | Size limits, timeouts, cancellation, restart backoff |
| Elevation | Prompt injection in tool descriptions or results | Reviewed descriptions; untrusted markers; policy independent of model output; malicious-description fixture test |
| Elevation | Mode bypass (Ask mode calling write tools) | Mode is a policy input from server-side run state, not from the model; test |

## 11. Evidence, audit and forensic impacts

Decisions, approvals, votes, grants and invocations are evidence-relevant control-plane records with bundle hashes and binding hashes. They are emitted to ingestion (2B) as `source_type = policy_service` and `source_type = mcp_gateway`. Records state what the gateway observed (request and response digests), not proof that a remote server behaved honestly.

## 12. Ordered implementation steps

1. Inspect prerequisites and the current MCP specification and SDK; record versions; plan in `docs/planning/current.md`.
2. ADRs: policy language and evaluation semantics; binding hash and normalization; MCP SDK and protocol revisions; gateway placement (co-located PDP module, separate gateway deployable or not).
3. Implement `packages/policy-engine` with types, bundle loader, evaluator, binding hash; golden vectors and property tests.
4. Write the default bundle and its unit tests (each rule has positive and negative tests).
5. Implement policy schema migrations and the PDP module (decisions, approvals, votes, grants, nonce consumption) with 3B authorization and MFA step-up.
6. Implement the Go `serviceverifier` in the runtime broker; run the 4A contract suite with it.
7. Implement the gateway registry, stdio transport, discovery, pinning, drift detection and quarantine with the fixture server.
8. Implement invocation pipeline, validation, normalization, timeouts, cancellation, records.
9. Implement Streamable HTTP client to the local test server and the gateway's own resource-server endpoint with audience validation; passthrough-negative tests.
10. CI, docs, traceability; open PR.

## 13. Error handling, retries, idempotency, concurrency, performance and recovery

- PDP unavailable: PEPs fail closed with `POLICY_UNAVAILABLE` for any non-read-only action; read-only actions also fail closed unless an explicit low-risk degraded mode is configured and logged.
- Invocation idempotency key: repeated `invoke` with the same key returns the existing invocation state; never a second execution.
- Approval expiry races: consumption checks expiry in the same statement.
- Gateway restart: in-flight invocations are marked `outcome_unknown` if a side-effecting call was dispatched; reconciliation is the caller's responsibility (6B) using tool-specific lookup where available.
- Bundle reload: new bundles take effect for new decisions; pending approvals are re-evaluated at execution with the new bundle (they may be denied).

## 14. Test plan

| Level | Tests | Label |
|---|---|---|
| Unit | Evaluator rules, deny-overrides, obligations, bundle validation, binding normalization, RFC 8785 vectors | macOS, CI |
| Property | Hash stability and sensitivity (5A-N02), monotonicity (adding a deny never increases allows) | macOS, CI |
| Integration | Decisions, approvals, votes, nonce consumption with concurrency (5A-N04), MFA step-up for high risk, runtime broker verifier | Docker Compose, CI |
| Replay and tamper | 5A-N03 suite | macOS, CI |
| Gateway | stdio lifecycle, drift and quarantine, schema validation, oversized results, malicious description, cancellation, restart backoff, Streamable HTTP to local server, audience validation, no passthrough | macOS, CI |
| Fuzz | Argument normalization and JSON-RPC message parsing with a property-based or fuzzing library | macOS, CI |

## 15. Reproducible commands (placeholders until code exists)

```bash
pnpm install --frozen-lockfile
docker compose -f infrastructure/docker/compose.dev.yaml up -d postgres nats
docker compose -f infrastructure/docker/compose.dev.yaml --profile identity up -d keycloak
pnpm --filter @agentforge/policy-engine test
pnpm --filter @agentforge/api-gateway db:migrate
pnpm --filter @agentforge/api-gateway test -- policy
pnpm --filter @agentforge/mcp-gateway test
pnpm --filter @agentforge/mcp-gateway test:replay
cd services/sandbox-manager && go test ./internal/policy/... -count=1
pnpm check
```

## 16. CI, documentation and traceability updates

CI: jobs for policy engine and gateway; replay suite required. Docs: `docs/architecture/trust-domains.md` (PDP and PEPs), `docs/architecture/module-map.md`, `docs/security/threat-model.md` (prompt injection, tool poisoning, passthrough, replay), `docs/api/conventions.md` (approvals API, error codes), `docs/traceability/matrix.md`, `THIRD_PARTY_NOTICES.md` (SDK, validator), `CHANGELOG.md`, ADRs, planning records.

## 17. Acceptance criteria and definition of done

- [ ] 5A-F01 to 5A-F20 implemented with tests; 5A-N01 to 5A-N06 measured and recorded.
- [ ] Replay and tamper suite 100 percent denied; concurrency yields one grant.
- [ ] Runtime broker uses the policy service verifier; static verifier only in tests.
- [ ] Drift quarantines tools; old approvals cannot execute against new schemas.
- [ ] Gateway never forwards incoming tokens (test); audience validation enforced on its endpoint.
- [ ] MCP SDK version and protocol revisions recorded in an ADR; versions pinned.
- [ ] Docs, traceability, changelog updated; CI green; PR merged or blocker reported.

## 18. Review, rollback and known limitations

Review focus: purity of evaluation, normalization edge cases (numbers, Unicode, paths), single-statement nonce consumption, approver eligibility, quarantine triggers, token handling. Rollback: revert PR; the runtime broker falls back to refusing runs (not to the static verifier) outside tests. Known limitations: no approval UI yet; remote third-party servers untested beyond the local fixture; policy language expressiveness limited to the bundle schema.

## 19. Owner decisions to surface

Default approval expiry values per risk class; which roles may approve which risk classes; whether tenants may ever broaden platform rules (default no). All to be decided (owner), with conservative defaults in the bundle.

## 20. Git delivery

Branch `feat/policy-approval-mcp-gateway`. PR template with requirement IDs and results. Delivery policy: inspect actual diff, target, head SHA, reviews, conflicts and CI for that revision; run checks; prefer squash; verify the merge and record its SHA. No force-push, history rewrite, self-approval, protection bypass or weakened checks; if blocked, leave open and report. Never report a pending PR as merged. Stop at the 5A boundary.

## 21. Completion and handoff report

`docs/planning/handoffs/<YYYY-MM-DD>-phase-5a-policy-gateway.md` from [TEMPLATE.md](../docs/planning/handoffs/TEMPLATE.md); update [current.md](../docs/planning/current.md) and [implementation-status.md](../docs/planning/implementation-status.md). Include SDK version and protocol revisions, bundle hash, replay suite results, measured NFRs, owner decisions, PR URL, merge SHA, and the next prompt: [5C step group 1](05c-build-database-evidence-connectors.md) (filesystem server) if strict section 7 order is chosen, otherwise [5B](05b-git-github-app.md), with model and effort.

## 22. Session start instruction

> Read CLAUDE.md, prompts/SESSION-PROTOCOL.md, docs/planning/current.md, the latest handoff, prompts/05-forgemcp-git-infrastructure.md and prompts/05a-policy-approval-mcp-gateway.md completely. Execute only 5A (deterministic policy engine and bundles, approvals bound to exact action, schema, arguments, tenant, resource, environment, expiry and nonce, re-evaluation before execution, runtime broker verifier, MCP gateway on the pinned official TypeScript SDK with stdio and Streamable HTTP, schema validation, tool pinning, OAuth audience validation and no token passthrough), validate and document actual results, merge eligible in-scope PRs under the delivery policy, report results and stop at the 5A boundary. No Coolify VPS access, paid resources, public deployment or real secrets.
