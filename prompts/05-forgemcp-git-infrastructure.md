# Phase 5: ForgeMCP and Git (phase overview and exit gate)

| Field | Value |
|---|---|
| ID | 5 |
| Title | ForgeMCP and Git: policy and approval service, MCP gateway, first-party connectors, GitHub App (overview, shared context, exit gate) |
| Status | **Planned** |
| Owner | Daniel Amoako Kodua (product owner), J-Wise Tech Solutions |
| Revision | 1.0, 2026-12-06 (aligned with CLAUDE.md Revision 2.0); amended 2026-12-24: section 2.1, the entry exception for 5A.1 |
| Parent | Build order, CLAUDE.md section 11 |
| Subphases | [5A](05a-policy-approval-mcp-gateway.md) policy and approval service, MCP gateway; [5B](05b-git-github-app.md) Git/GitHub MCP and GitHub App; [5C](05c-build-database-evidence-connectors.md) filesystem/workspace, build/test, read-only PostgreSQL and evidence connectors, [5D](05d-connectors-and-plugins.md) Plugins and reviewed actions |
| Prerequisites | Phase 3 gate passed (identity, authorization, evidence API) and 4A merged (workspace file API, run contract). 4B and 4C are needed for real workspace Git and build execution in 5B and 5C. **5A.1 only**, the first slice of 5A, may instead enter under the narrow entry exception of section 2.1; 5A.2 to 5A.4, 5B to 5D and the Phase 5 gate do not. |
| Estimated sessions | Re-estimate by provider before execution under expanded scope |
| Environment class | Local macOS (TypeScript gateway and servers, Docker Compose services, mocked GitHub); GitHub sandbox integration only with an owner-created test GitHub App and synthetic repository; hosted CI. No Linux lab required (runtime isolation evidence comes from Phase 4). Never the Coolify VPS. |

## Binding boundaries

- No access to the Hostinger KVM 4 / Coolify production VPS.
- No paid resources, no public deployment and no public webhook endpoint. Live webhook delivery to the Mac needs an owner-approved forwarding mechanism; otherwise use signed fixtures and API polling and record live delivery as NOT RUN.
- No real secrets in Git or chat: the test GitHub App private key and webhook secret live only in ignored local files or the OS keychain and are created by Daniel.
- No operations on real customer repositories and no operations on the AgentForge repository itself through the product's GitHub App. Sandbox tests target only a dedicated synthetic repository chosen by Daniel (name to be decided, owner).
- No fabricated results; PR URLs, check states and merge SHAs from sandbox tests are recorded only from actual API responses.
- This phase builds the product's own approval model for customer repositories. The standing AgentForge development merge authorization for Claude Code sessions does not apply to, or weaken, the product's rules: the product's agents never get blanket merge permission.

## 1. Objective and outcome

Phase 5 delivers ForgeMCP: our own deterministic policy and approval service, a secure MCP gateway built on the official MCP TypeScript SDK, and first-party MCP servers for workspace files, Git/GitHub, build/test, read-only PostgreSQL and evidence. When Phase 5 is done:

- Every consequential tool invocation passes schema validation and a deterministic policy decision (allow, deny, require approval) before execution; an LLM cannot override policy.
- Approvals bind to the exact action, tool schema and version, normalized arguments, tenant, resource, environment, expiry and a one-time nonce; policy is re-evaluated immediately before execution; replayed, expired, altered or self-approved approvals fail.
- The gateway supports stdio and Streamable HTTP transports, negotiated capabilities, tool/resource/prompt discovery, structured schemas, error normalization, timeouts and cancellation; it pins trusted servers and tool schemas, quarantines drift, validates OAuth audience for remote authorization and never forwards bearer tokens.
- A GitHub App with repository-specific permissions and short-lived installation tokens supports isolated worktrees, task branches, reviewable commits, PR creation and updates with requirement IDs, test results, risk notes and provenance, review comments, status checks, merges bound to the expected head SHA and required checks, branch cleanup, verified webhooks with delivery ID deduplication, and provenance of pre-squash commits; no force-push and no protection bypass.
- Filesystem/workspace, build/test, read-only PostgreSQL and read-only evidence connectors exist with the protections listed in their subphases.
- The GitHub App also creates repositories (private by default, public only after a separate disclosure confirmation) and issues, each after review (FR-GIT-006, FR-GIT-007).
- Every provider and local tool of the [5D catalogue](05d-connectors-and-plugins.md) works through the gateway and policy, with personal and organization Plugins, scoped multi-account grants and revocation, projects, tasks and persistent reminders, reviewed drafts and sends, and reconciliation of uncertain writes (FR-MCP-006 to FR-MCP-010; owner amendment DEC-1D-196).

Foundational observability only ([DEC-1D-201](../docs/planning/decisions.md)): the 3A structured-logging and correlation-ID conventions, trace context on gateway and connector invocations, and plain counters for decisions, approvals, denials and connector outcomes. No OpenTelemetry collector, dashboards or alerting; those stay with 10A, which is deferred.

## 2. Phase dependency graph and repository prerequisites

```mermaid
flowchart LR
  G3{"Phase 3 gate"} --> A["5A Policy and approval service, MCP gateway"]
  R4A["4A Workspace file API and run contract"] --> A
  A --> B["5B Git/GitHub MCP and GitHub App"]
  R4B["4B ForgeTerminal"] --> B
  R4C["4C Secret broker and egress"] --> B
  B --> C["5C Filesystem, build/test, read-only DB, evidence connectors"]
  A --> C
  F2C["2C Verifier and redacted export"] -.-> C
  C --> D["5D Plugins and reviewed actions"]
  D --> G5{"Phase 5 exit gate"}
  G5 --> P6["6 ForgeCore (needs 4B and 5A)"]
  G5 --> P8["8 ForgeShield (needs 2 and 5)"]
  G5 --> P9["9 ForgeDeploy (needs 3, 5, 2B)"]
  G5 --> P10["10 ForgeObserve and automations"]
```

**Refinement and ordering note.** CLAUDE.md section 7 lists MCP servers in this order: filesystem/workspace (scoped), Git/GitHub, test/build, read-only PostgreSQL, evidence/forensics, AWS (read-only discovery first), Kubernetes, integrations (Slack, Linear, Notion). This phase keeps the assigned subphase IDs (5B Git/GitHub, 5C the other connectors). Inside 5C the servers are built in constitution order (filesystem first). Because 5B would otherwise place Git/GitHub before the filesystem server, **5C step group 1 (filesystem/workspace server) is designed to run as its own session before 5B** when Daniel prefers strict constitutional order; 5B depends only on 4A/4B workspace APIs, not on the filesystem server, so either order is safe. Record the order actually used in `docs/planning/decisions.md`. Build AWS, Kubernetes and integrations in 5D in that order.

Verify before starting any Phase 5 session:

- Phase 3 gate passed; `packages/contracts/authz` principal and decision types; permission matrix supports new actions.
- 4A merged (workspace file API with `os.Root`, `spec_hash`, decision verifier seam); 4B and 4C status for 5B and 5C execution paths.
- The MCP specification revision and official TypeScript SDK release current at implementation time (read https://modelcontextprotocol.io/ and https://github.com/modelcontextprotocol); record both; do not assume.
- `docs/adr/README.md` for next ADR numbers; `docs/api/conventions.md`.

### 2.1 Entry exception for 5A.1 only

**The Phase 3 gate is closed since 29 December 2026, for development with made-up data only ([report](../docs/planning/handoffs/2026-12-29-phase-3-gate.md#13-the-owners-answers)). 5A.1 was built under this exception before that, and nothing needs it any more.** The rest of this section says what held until then. The start of any other part of Phase 5 is still the decision of the owner.

The 5A.1 entry exception was approved by the owner on 24 December 2026 (DEC-1D-268, recorded in coordination records not yet published). The Phase 3 gate is not passed while its evidence part is **Blocked**, and nothing in this section changes that.

5A.1 is the first slice of [5A](05a-policy-approval-mcp-gateway.md): the policy engine, its bundles of rules and the binding hash. It is a library. It has no database, no API and no network, and it sends nothing to the evidence vault. The [dependency graph of 5A](05a-policy-approval-mcp-gateway.md#2-dependency-graph-and-repository-prerequisites) shows that it needs the Phase 3 gate and nothing of 4A. 5A.2 to 5A.4 need 4A as well.

5A.1 may begin before the evidence part of the Phase 3 gate is Passed only when every one of these conditions holds and is recorded:

1. Phase 3C is merged.
2. Post-merge CI is green on the exact `main` revision the Phase 3 gate is run against.
3. The Phase 3 gate has been executed on that revision and its report records each item as Passed, Failed or Blocked.
4. Every applicable gate item outside the evidence part is Passed: cross-tenant isolation, permission matrix, identity and session flows, versioned contracts, secure logs, the 3C administration foundation and the remaining master-prompt items.
5. No critical identity, authorization, tenancy or isolation finding is unresolved.
6. The gate report names every evidence item that is still Blocked, with the dependency that blocks it.
7. The gate report confirms, item by item, that 5A.1 depends on none of those blocked capabilities. In particular, sending decisions and approvals to evidence ingestion ([5A section 11](05a-policy-approval-mcp-gateway.md#11-evidence-audit-and-forensic-impacts)) stays out of scope until the 2B ingestion contracts are available. 5A.1 sends nothing.
8. Daniel has reviewed the gate report.
9. Daniel has separately instructed that 5A.1 begin. Meeting conditions 1 to 8 does not start it.

Conditions 1 to 8 are those of the 4A exception ([Phase 4 overview section 2.1](04-forgeruntime.md#21-entry-exception-for-4a-only)), so one gate run and one review serve both. The run, its result and what is still open are in [docs/planning/current.md](../docs/planning/current.md#phase-3-gate-what-is-open).

In scope for 5A.1 under the exception:

- `packages/policy-engine`: deterministic evaluation (5A-F01) with its effects, attributes and obligations (5A-F02 to 5A-F04; enforcing an obligation belongs to 5A.3), loading and checking a bundle with its hash (5A-F05, the bundle part only), and the normalized arguments with the binding hash (5A-F06).
- `packages/contracts/policy`: the schema of a bundle, the schema of a decision and the default bundle. It denies by default, denies unknown actions, and a denial overrides everything else.
- Fixed vectors for the canonical form and the binding hash, unit, property and determinism tests, and the measurement of 5A-N01.

Out of scope until the normal prerequisites hold:

- the APIs for decisions, approvals and execution, with their tables and migrations;
- nonces and execution grants;
- the verifier for the 4A runtime broker (5A.2) and the MCP gateway (5A.3, 5A.4);
- the Security Administrator's workflow in 3C for loosening a platform rule;
- sending anything to the evidence vault.

What 5A.1 needs from Phase 3:

| Item | Needed by 5A.1? |
|---|---|
| Principals, tenants and roles of 3B (`packages/contracts/authz`) | **Yes.** It uses their names, a test compares the roles, and it changes none of them |
| 3C, platform administration | No: nothing in 5A.1 approves anything. It has to be merged all the same (condition 1) |
| Evidence API, export bundles, forwarding to the vault (FR-IDN-007, FR-ADM-009) | No: it sends nothing (condition 7) |
| Refresh-token reuse, readiness of the identity provider, live Google and GitHub sign-in, real e-mail | No: it handles no tokens and no people |
| Dead letter with the broker stopped (G-5), pinned action runtime in CI (G-1) | No: it has no outbox |
| Formal acceptance of 3A, 3B and 3C | Not a condition for starting, as for 4A |

Risks accepted by entering 5A.1 early, each to be named in the gate report:

- **Contract drift.** It uses the roles and identifiers of 3B before 3B is formally accepted. Mitigation: a contract test compares the roles with the permission matrix, and 5A.1 does not edit `packages/contracts/authz`. Section 9 of the 5A prompt extends 3B's decision type with `require_approval`. Under this exception that is not done: the decision has a type of its own in `packages/contracts/policy`. Extending 3B's type needs a later decision of the owner.
- **Freezing the binding hash too early.** A released normalization can only change with a new domain string. Mitigation: the binding schema and its vectors stay drafts until 5A.2 has used them and 4A's `spec_hash` is fixed.
- **A default that decides about security.** One wrong rule could open what should stay closed. Mitigation: the default bundle is tested over every action, mode, risk, resource and environment, and a session that did not write it reviews it before a merge.
- **No way from end to end.** Nothing calls the library, so it enforces nothing until 5A.2 to 5A.4. It must not be described as enforcing policy.

Restrictions while 5A.1 runs under the exception:

- Made-up subjects, actions and resources only. No customer data, real credentials, deployment, provisioning, public endpoint, real e-mail or lab privilege.
- No change to 3A, 3B or 3C code, migrations or contracts. A change that is needed there goes to the owning session.
- Foundational observability only ([DEC-1D-201](../docs/planning/decisions.md)): a decision carries its reason codes and the hash of each bundle. No collector, dashboards or alerting.

Acceptance conditions:

- 5A.1 merges only when the owner approves the merge. Its own criteria (the requirements named under the scope, 5A-N01 and 5A-N02), green CI on the exact head and the review of the default bundle are necessary for that, and they are not enough.
- Its formal acceptance is reviewed only after the Phase 3 gate passes in full, evidence items included, and as part of the Phase 5 gate, unless Daniel records an explicit decision accepting 5A.1 with named open items. Starting or merging 5A.1 is not acceptance of 5A or of Phase 3 ([DEC-1D-199](../docs/planning/decisions.md)).
- If a Phase 3 item fails after 5A.1 has started, the 5A.1 session stops, reports which 5A.1 work depends on it, and waits for Daniel.

Limits of the exception:

- It applies to 5A.1 alone. It does not extend to 5A.2 to 5A.4, 5B, 5C, 5D, the Phase 5 gate or any later phase. Each of those either uses the normal prerequisites or needs its own owner decision. 5A.2 still needs the full Phase 3 gate and 4A merged.
- It does not record the Phase 3 gate as passed.

## 3. Mandatory reading

[CLAUDE.md](../CLAUDE.md) sections 3 (deterministic policy before consequential actions), 5 (execution contract, tools), 6 (automations: signed webhooks, delivery IDs), 7 (entire section), 8 and 12; [SESSION-PROTOCOL.md](SESSION-PROTOCOL.md); [MODEL-STRATEGY.md](MODEL-STRATEGY.md); [docs/planning/current.md](../docs/planning/current.md); latest handoff; [docs/architecture/trust-domains.md](../docs/architecture/trust-domains.md); [docs/security/threat-model.md](../docs/security/threat-model.md); [docs/api/conventions.md](../docs/api/conventions.md); SRS MCP, GIT, POL, SEC, EVD sections; prompts [03b](03b-identity-authorization-evidence-api.md), [04a](04a-backend-contract-workspace-lifecycle.md), [04c](04c-container-isolation-egress.md).

## 4. Claude Code model and effort (phase gate session)

| Item | Recommendation |
|---|---|
| Model | `opus` |
| Effort | `high` |
| Reason | The gate correlates approval binding, replay, schema drift, path escape, webhook and merge-bypass tests across three subphases. |
| Lower-cost alternative | `sonnet` at `high` for re-running already green suites and recording evidence. |
| Escalation triggers | Any approval bypass, replay acceptance, merge without matching head SHA or checks: `fable` (`/model fable`, explicit, may bill to usage credits) for a focused security review. |
| Start | `claude --model opus --effort high` or `/model opus`, `/effort high`. |

`opus` needs Claude Code v2.1.280+. Confirm availability in `/model`; entitlements not assumed. [MODEL-STRATEGY.md](MODEL-STRATEGY.md) wins if newer.

## 5. Environment and tooling matrix

| Work | Where | Notes |
|---|---|---|
| Policy engine, approvals, gateway, MCP servers (TypeScript) | macOS, CI | Official MCP TypeScript SDK pinned to an exact verified version |
| PostgreSQL, NATS | Docker Compose, CI service containers | From Phase 3 |
| Mock GitHub API and signed webhook fixtures | macOS, CI | Contract tests against GitHub's published REST description (verify license before vendoring any of it) |
| GitHub sandbox integration | macOS with owner-provided test App credentials in ignored files | Synthetic sandbox repository only; labeled "GitHub sandbox" |
| Workspace Git and build execution | ForgeRuntime local backend on macOS; Docker backend in the lab when isolation matters | Isolation evidence comes from 4C |
| Read-only PostgreSQL connector targets | Disposable local PostgreSQL with synthetic data | Never a production database |
| Coolify VPS | Never | Excluded |

## 6. Scope and explicit exclusions

In scope: sections 1 and 2 plus the full [5D](05d-connectors-and-plugins.md) catalogue. Excluded: database write tools (not a default capability; would need explicit schema, scope, transaction and authorization design plus ADR); evidence mutation or deletion tools for any AI agent (never); raw arbitrary shell through any privileged connector (never); automations and scheduled triggers (Phase 10); approval UI beyond API (Phase 11); deployment (Phase 9).

## 7. Phase-wide architecture and module boundaries

```mermaid
flowchart TD
  H["ForgeHarness (6), CLI, IDE later"] -->|"tool invocation request"| GW["services/mcp-gateway (PEP)"]
  GW -->|"validate args against pinned schema"| GW
  GW -->|"decide(invocation)"| PDP["Policy and approval service (PDP)"]
  PDP -->|"allow / deny / require_approval + obligations"| GW
  PDP --> APP["Approvals: binding hash, expiry, nonce"]
  HUM["Human approver (3B identity, MFA for high risk)"] --> APP
  GW -->|"authorizeExecution: re-evaluate + consume nonce"| PDP
  GW -->|"stdio"| FS["mcp-servers/filesystem"]
  GW -->|"stdio"| GH["mcp-servers/github"]
  GW -->|"stdio"| BLD["mcp-servers/build"]
  GW -->|"stdio"| PGS["mcp-servers/postgres (read-only)"]
  GW -->|"stdio"| FOR["mcp-servers/forensics (read-only)"]
  GW -->|"Streamable HTTP, own scoped token"| RMT["Approved remote MCP servers"]
  FS --> RT["ForgeRuntime workspace API (4A/4B)"]
  BLD --> RT
  GH --> RT
  GH --> GHAPI["GitHub API via App installation tokens"]
  FOR --> EVAPI["Evidence API (3B)"]
  GW --> EV["Invocation records -> evidence ingestion (2B)"]
  RTB["runtime-broker (4A)"] -->|"consume decision before run"| PDP
```

- PDP: `packages/policy-engine` (pure TypeScript evaluator, rule bundles, binding hash) plus a policy and approval module in the control plane (`services/api-gateway/src/modules/policy`) for persistence, approvals, nonce consumption and internal APIs. A separate deployable only if an ADR justifies it.
- PEPs: MCP gateway for tool calls; runtime broker for runs (replaces the 4A static development verifier); GitHub server for merge and push preconditions; API gateway for API actions (3B authorization).
- First-party servers live in `mcp-servers/<name>` as TypeScript packages using the official SDK; they execute workspace operations only through ForgeRuntime APIs and never hold control-plane credentials.

## 8. Phase-wide contracts

- `ToolInvocation`: tenant, principal, mode, run, attempt, step, tool server ID and pinned version, tool name, schema SHA-256, normalized arguments, resource references, environment, idempotency key, trace context.
- `PolicyDecision`: decision ID, effect (`allow`, `deny`, `require_approval`), reason codes, policy bundle version and hash, obligations (redaction, output bounds, dry run, egress policy, approver requirements).
- `Approval`: binding hash, requester, required approver role and count, approvers, expiry, nonce, state (`pending`, `approved`, `denied`, `expired`, `consumed`, `revoked`).
- `ToolResult`: status, normalized error code, structured content validated against output schema when present, content digests, truncation flags, untrusted-content markers.
- Binding hash: SHA-256 over RFC 8785 canonical JSON with domain separation `agentforge/approval-binding/v1`.

## 9. Phase-wide security and threat summary

| Threat | Control |
|---|---|
| Prompt injection asks the model to call destructive tools | Deterministic policy; approvals bound to exact arguments; modes enforced server-side |
| Malicious or changed MCP server or tool schema | Pinning, schema hash, quarantine on drift, admin re-approval |
| Token passthrough and confused deputy | Never forward client tokens; audience validation; scoped downstream credentials |
| Approval replay or tampering | Nonce, expiry, binding hash, re-evaluation at execution |
| Path escape | `os.Root` in runtime; server-side root checks; escape corpus |
| Merge bypass or TOCTOU | Merge with expected head SHA and checks snapshot; server-side protections; agent cannot approve its own PR |
| Forged webhooks | HMAC-SHA256 verification, delivery ID dedupe, persist before acknowledge |
| Database writes through the read-only connector | Read-only role verified at registration, read-only transactions, statement parsing as defense in depth |
| Evidence tampering by AI | No mutation or deletion tools; read-only scoped access; redacted exports through approval only |

## 10. Evidence, audit and forensic impacts

Every invocation produces linked records: request, decision, approval, execution grant, result digest, timing and errors. Git activity adds commit SHAs, PR numbers, check states, merge commit SHA and GitHub delivery IDs; pre-squash commit relationships are preserved as provenance. These records join model, tool, runtime and Git activity in Phase 6.

## 11. Subphase order and gate procedure

1. [5A](05a-policy-approval-mcp-gateway.md). 2. [5C step group 1](05c-build-database-evidence-connectors.md) (filesystem server) if strict section 7 order is chosen. 3. [5B](05b-git-github-app.md). 4. [5C](05c-build-database-evidence-connectors.md) remaining groups (or all of 5C). 5. Complete [5D](05d-connectors-and-plugins.md) and its provider matrix. 6. Gate session: re-run all suites on `main` at a recorded commit, record evidence in `docs/evidence/phase-5/README.md`, update status, stop.

## 12. Error handling and recovery (phase rules)

Fail closed when the PDP, approval store, schema registry or credential broker is unavailable. Tool calls with ambiguous outcomes (timeouts on side-effecting tools) are reconciled (for example by querying GitHub for the PR or merge state) before any retry; consequential operations are never replayed blindly. Webhooks are persisted before acknowledgement and processed idempotently.

## 13. Phase gate test plan

| Check | Label |
|---|---|
| Denied tool calls (policy deny, mode violation, unpinned tool, quarantined server) | macOS, CI |
| Approval replay, expiry, altered arguments, schema change after approval, self-approval, cross-tenant approval | macOS, CI |
| Schema drift detection and quarantine | macOS, CI |
| Path escape corpus through the filesystem server | macOS, CI, plus runtime results from 4A |
| Webhook signature, replay (duplicate delivery ID), oversize, malformed | macOS, CI |
| Branch, commit, PR, checks, merge with head SHA binding and checks, no force-push, agent self-approval denied | Mocked GitHub (macOS, CI) and **GitHub sandbox** (labeled) |
| Read-only DB corpus | Local disposable PostgreSQL |
| Evidence server has no mutating tools; redacted export only through approval | macOS, CI |

## 14. Reproducible commands (placeholders until tools exist)

```bash
pnpm install --frozen-lockfile
docker compose -f infrastructure/docker/compose.dev.yaml up -d postgres nats
pnpm --filter @agentforge/policy-engine test
pnpm --filter @agentforge/mcp-gateway test
pnpm --filter @agentforge/mcp-server-filesystem test
pnpm --filter @agentforge/mcp-server-github test             # mocked GitHub
pnpm --filter @agentforge/mcp-server-github test:sandbox     # owner-provided test App only
pnpm --filter @agentforge/mcp-server-build test
pnpm --filter @agentforge/mcp-server-postgres test
pnpm --filter @agentforge/mcp-server-forensics test
pnpm check
```

## 15. CI, documentation and traceability

CI adds jobs for the policy engine, gateway and each server (mocked GitHub only; sandbox tests never run in hosted CI unless Daniel approves storing test App credentials as repository secrets). Update `docs/architecture/module-map.md`, `docs/architecture/trust-domains.md`, `docs/security/threat-model.md`, `docs/api/conventions.md`, `docs/traceability/matrix.md` (FR-MCP-*, FR-GIT-*, FR-POL-*, NFR-*), `THIRD_PARTY_NOTICES.md`, `CHANGELOG.md`, `DEVELOPMENT.md`, planning records and ADRs.

## 16. Phase 5 EXIT GATE (from CLAUDE.md section 11, verbatim in substance)

Phase 5 builds the policy/approval service, filesystem and Git MCP, GitHub App, build/test connector, and read-only DB and evidence interfaces, and (5D, owner amendment DEC-1D-196) the full connector catalogue, Plugins, projects, tasks, reminders and reviewed actions. The exit gate is:

- [ ] **Mocked and sandbox integration of branch/PR/checks**: task branch, commits, PR creation and update, check status reading, and merge flow pass against the mocked GitHub API and, separately labeled, against the owner-provided GitHub sandbox (or Blocked with reason).
- [ ] **Denied tool calls** tested (policy deny, mode scope, unpinned or quarantined tools, cross-tenant).
- [ ] **Replay** tested (approval nonce reuse, webhook delivery duplicates, expired approvals, altered arguments).
- [ ] **Schema change** tested (tool schema or version drift after pinning or after approval is rejected).
- [ ] **Path escape** tested through the filesystem/workspace server.
- [ ] **Webhook tests** pass (signature, dedupe, persist before acknowledge, malformed and oversize payloads).
- [ ] **No merge bypass**: merge requires the approved head SHA and required checks; agent identity cannot approve its own PR; no force-push; protected branches respected; races reconciled and resulting merge SHA recorded.
- [ ] Master prompt row 5 satisfied: secure MCP gateway, first-party Git/filesystem/build/DB/evidence adapters, GitHub App, scoped approvals and authorized branch/PR/check/merge/squash operations; replay, path escape, schema change, webhook and policy tests.
- [ ] **Repository and issue creation (5B)**: all three project starts (create, connect existing, start without a repository, with later linking); private default and separate public confirmation; issue creation after review (FR-GIT-006, FR-GIT-007).
- [ ] **5D catalogue**: every provider and local tool in [prompts/05d](05d-connectors-and-plugins.md) has its capability matrix, contract tests and authorized isolated integration evidence, or is recorded Blocked with the reason; nothing is counted as covered by a generic HTTP client, mock or directory entry (FR-MCP-006).
- [ ] **Plugins and grants**: personal and organization installations, multiple accounts, access requests, reconnect and revocation; cross-tenant denial; skills confer no grants (FR-MCP-007).
- [ ] **Projects, tasks and reminders**: persisted without a repository; the ClickUp end-to-end scenario of 5D; recurrence, time zones, daylight changes, restart, missed occurrences and deduplication; a reminder never authorizes a change (FR-MCP-008).
- [ ] **Reviewed actions**: Gmail and Outlook drafts edited, cancelled and sent once after review; approvals bound to exact content and invalidated by edits or expiry; calendar and messaging changes reviewed (FR-MCP-009).
- [ ] **Uncertain writes**: operation ID before dispatch, redacted receipts, reconciliation before retry, no duplicate side effect (FR-MCP-010).
- [ ] Evidence records link invocation, decision, approval and Git provenance; docs and traceability updated; owner review requested.

## 17. Acceptance and definition of done (phase)

All gate items checked with evidence at a recorded commit on `main`; 5A, 5B, 5C and 5D acceptance met, including every provider and the three project starts; ADRs for policy language, MCP SDK and spec revision, GitHub App permissions and webhook ingestion recorded; no unresolved critical finding.

## 18. Review, rollback and known limitations

Rollback through revert PRs; revoke the test App's installation tokens by uninstalling it from the sandbox repository if needed (Daniel's action). Known limitations: GitHub is the only Git provider; live webhooks depend on an approved forwarding method; remote third-party MCP servers are supported by contract but none are approved yet. Owner decisions: test GitHub App creation and sandbox repository (to be decided, owner); webhook forwarding method (to be decided, owner); policy language (ADR).

## 19. Git delivery

Branches `feat/policy-approval-mcp-gateway`, `feat/git-github-app`, `feat/mcp-connectors` (and `feat/mcp-filesystem-server` if split), `docs/phase-5-gate-evidence`. Delivery policy: inspect actual diff, target, head SHA, review state, conflicts and CI for that exact revision; run checks; prefer squash; verify the merge and record its SHA. No force-push, history rewrite, self-approval of a required review, protection bypass or weakened checks; if blocked, leave the PR open and report the blocker and next action; never report a pending PR as merged. Stop at the phase boundary.

## 20. Completion and handoff report

`docs/planning/handoffs/<YYYY-MM-DD>-phase-5-gate.md` from [TEMPLATE.md](../docs/planning/handoffs/TEMPLATE.md); update [current.md](../docs/planning/current.md) and [implementation-status.md](../docs/planning/implementation-status.md): commit SHA, each gate item with PASS, FAIL, BLOCKED, NOT RUN or NOT APPLICABLE, environment labels (mock, GitHub sandbox, local), the server order used, owner decisions, PR URLs and merge SHAs, next prompt (Phase 6 overview and 6A) with model and effort.

## 21. Known cross-phase hand-offs

Phase 6 consumes the gateway's invocation API and the policy decisions for its tool registry and modes. Phase 8 adds security scanners as connectors under the same policy. Phase 7 uses versioned design outputs. Phase 9 extends discovery under deployment policy. Phase 10 reuses 5D adapters and 5B webhook ingestion for automation.

## 22. Session start instruction (phase gate)

> Read CLAUDE.md, prompts/SESSION-PROTOCOL.md, docs/planning/current.md, the latest handoff and prompts/05-forgemcp-git-infrastructure.md completely. Execute only the Phase 5 exit-gate verification: confirm 5A through 5D are merged, check every provider against prompts/05d-connectors-and-plugins.md and run the project, reminder and send suites, re-run denied-call, replay, schema-change, path-escape, webhook and merge-binding suites on main at a recorded commit (mocked GitHub, and the GitHub sandbox only if I have provided test App credentials), record evidence and status, merge eligible in-scope documentation PRs under the delivery policy, report results and stop at the phase boundary. No Coolify VPS access, paid resources, public deployment or real secrets.
