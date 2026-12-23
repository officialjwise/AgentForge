# Claude Code model and effort strategy

| Field | Value |
|---|---|
| Status | Active guidance (revise when Claude Code or Daniel's plan changes) |
| Owner | Daniel Amoako Kodua (product owner), J-Wise Tech Solutions |
| Revision / date | 1.0, 2026-12-06; amended 2026-12-08 planning amendment (DEC-PAM-01 to DEC-PAM-36, SRS 0.8): rows for 3C, 9C and 11C |
| Facts verified | 2026-12-06, from the official Claude Code documentation: [Model configuration](https://code.claude.com/docs/en/model-config) and [Manage costs effectively](https://code.claude.com/docs/en/costs) |
| Applies to | Every Claude Code session that builds AgentForge (cloud and local), and the model rows in every file under `prompts/` |

This file answers one question: **which Claude model and effort level should run the Claude Code session that builds a given AgentForge phase or subphase?** It does not choose the language models that AgentForge itself calls at runtime; that is a product decision made in Phase 6A (see [section 10](#10-separation-from-agentforge-runtime-provider-choices)).

Every phase and subphase prompt carries a "Model and effort" section that must agree with the table in [section 7](#7-recommendation-for-every-phase-and-subphase). If they disagree, this file wins until the prompt is corrected; record the discrepancy in `docs/planning/decisions.md`.

## 1. Rules that never change

1. **Never assume Daniel's plan grants a model.** Before starting, open the `/model` picker in his installed Claude Code and confirm the recommended model is listed and usable. If it is not, use the lower-cost alternative from the table and record the substitution in the handoff.
2. **Never invent model names, IDs, effort levels or flags.** Use only what is listed below or what the installed Claude Code and the official docs show at the time. If the docs cannot be reached, treat this file as provisional and use `/model` and `claude --help` in the installed version.
3. **Escalate on evidence, not by default.** Start at the recommended level, escalate only on a listed trigger, and de-escalate for mechanical follow-up work.
4. **Record what actually ran.** Every handoff states the model and effort actually used, any change during the session and why, and the recommendation for the next session.
5. **Model choice is never a substitute for verification.** A stronger model does not turn a mock or compile-only result into live evidence, and does not replace tests, reviews or owner approval.

## 2. Verified facts (Claude Code, 2026-12-06)

Source: <https://code.claude.com/docs/en/model-config>, read 2026-12-06. Re-verify when Claude Code is updated.

### 2.1 Models, aliases and minimum Claude Code versions

| Alias | Selects | Minimum Claude Code version | Default effort |
|---|---|---|---|
| `fable` | The current Fable model (strongest reasoning; never a plan default) | v2.1.321 | `medium` |
| `opus`, `best` | The current Opus model | v2.1.280 | `medium` |
| `sonnet` | The current Sonnet model | v2.1.284 | `medium` |
| `haiku` | The current Haiku model | v2.1.293 | `medium` |

This repository records model aliases only, never full model IDs or versioned model names, so prompts stay valid when a model is updated. The resolved model is whatever `/model` shows in the session.

Other aliases:

| Alias | Behavior |
|---|---|
| `default` | Reverts to the runtime default for the account. On Pro, Max, Ultra, Team, Enterprise and the Anthropic API it resolves to the `opus` model |
| `best` | Same model as `opus` |
| `sonnet[1m]`, `opus[1m]` | 1 million token context variants. The docs state that the current models already run with a 1M window by default, so the suffix has no effect on them |
| `opusplan` | Uses `opus` in plan mode, then switches to `sonnet` for execution |

The aliases above resolve as listed when Claude Code talks to the Anthropic API. The docs show that `sonnet` and `haiku` can resolve to older models on some cloud providers (for example Amazon Bedrock). Check the resolved model in `/model` rather than assuming.

**Fable specifics:** no Fable model is the default on any plan or provider; select it explicitly (`/model fable` or `claude --model fable`). Depending on plan and seat tier, Fable usage can bill to **usage credits** instead of the plan's included limits; the `/model` picker then shows "Requires usage credits" on the Fable row. In interactive sessions Claude Code can ask for consent before continuing on usage credits. In non-interactive `-p` mode it does not ask and bills Fable requests to usage credits. **Do not run Fable in `-p` mode for AgentForge work without Daniel's explicit approval.**

### 2.2 Selecting the model

| Method | Example | Notes |
|---|---|---|
| In session | `/model opus` | `/model` with no argument opens the picker. In the picker, `Enter` switches and saves as the default; `s` switches for this session only |
| At startup | `claude --model opus` | Preferred for phase sessions: explicit and visible in the terminal history |
| Environment | `ANTHROPIC_MODEL=opus` | Avoid for phase work; it is easy to forget it is set |
| Settings | `"model": "opus"` in a settings file | Do not commit a model setting to the repository's shared settings; model choice is per session |

Full model IDs are also accepted, but prompts and repository records use aliases only so they stay valid when a model is updated. Check the resolved model in `/model` during the session.

### 2.3 Selecting the effort level

Effort values for the current models: `low`, `medium`, `high`, `xhigh`, `max`. Default is `medium` for all four current models.

| Method | Example | Notes |
|---|---|---|
| In session | `/effort high`, `/effort status` | `/effort` with no argument opens a slider; `/effort auto` clears the saved level for the active model |
| At startup | `claude --effort high` | Combine with `--model` |
| Environment | `CLAUDE_CODE_EFFORT_LEVEL=high` | Takes precedence over everything else; avoid leaving it set between sessions |
| Settings | `"effortLevel": "high"` | Accepts `low`, `medium`, `high`, `xhigh`; **not** `max` |

Resolution order (first match wins): `CLAUDE_CODE_EFFORT_LEVEL`, a level picked in the session, `--effort`, settings, the model default. If a session behaves at an unexpected level, check the environment variable first.

### 2.4 Checking and updating Claude Code

```bash
claude --version     # compare with the minimum version for the chosen model
claude update        # upgrade when below the minimum
```

## 3. Plan and availability caveats

- Plan entitlements are not known to this repository and must not be assumed. Daniel confirms availability in his own `/model` picker at the start of each session.
- If the picker shows "Requires usage credits" on a recommended row (Fable today), the session must not proceed on that model without Daniel's explicit consent. Use the lower-cost alternative otherwise.
- Usage limits are shared across models on subscription plans. If a session hits a limit, stop at a safe checkpoint, write the handoff and resume later; do not drop to a weaker model mid-way through a security-critical change without recording it.
- When a recommended model is unavailable, record **BLOCKED (model unavailable)** for that recommendation in the handoff and state which alternative ran.

## 4. How to start a session

From the repository root on the Mac, in VS Code's integrated terminal:

```bash
claude --version                              # confirm minimum version for the model
claude --model opus --effort high             # example: model and effort from the prompt's table
```

Then confirm inside the session:

```text
/model          # confirm the resolved model and that it is available on the plan
/effort status  # confirm the effort level actually in force
```

Then paste the short instruction from the prompt's final section. To change mid-session: `/model <alias>` and `/effort <level>`, and note the change in the handoff.

## 5. General guidance by model tier

| Tier | Use it for in AgentForge | Avoid using it for |
|---|---|---|
| **Fable** (`fable`) | Major architecture decisions; security-critical design (evidence integrity, approval binding, authorization models); difficult provenance and correlation semantics; cross-layer phase-gate reviews where errors are costly to reverse; threat model reviews | Routine implementation, docs, UI work, mechanical edits; any `-p` or scripted run without explicit approval |
| **Opus** (`opus`) | Complex C++ and systems work (ForgeSensor, eBPF, native forensics); difficult debugging (sanitizers, races, verifier errors); distributed services, durable workflows and state machines; major integrations (GitHub App, OIDC, cloud, Code - OSS); most phase-gate reviews | Well-scoped CRUD, copy edits, formatting |
| **Sonnet** (`sonnet`) | Well-scoped API, UI, test, documentation and refactoring work; adapters with clear contracts; website and design-system work; follow-up fixes after an Opus or Fable design is settled | Security-critical design decisions, kernel work, cross-layer gate reviews |
| **Haiku** (`haiku`) | Low-risk mechanical tasks: link fixes, changelog and handoff formatting, renames with tests already in place, small doc corrections, simple subagent tasks | Anything that changes security, evidence, concurrency or contract behavior |
| **`opusplan`** | Implementation sessions where the design is clear but planning benefits from Opus: Opus plans, Sonnet executes | Sessions whose main output is a security-critical design |

The [costs page](https://code.claude.com/docs/en/costs) gives the same general direction: Sonnet handles most coding tasks well and costs less than Opus; reserve Opus for complex architectural decisions or multi-step reasoning; use Haiku for simple subagent tasks.

## 6. Effort guidance

| Effort | When to use it here |
|---|---|
| `low` | Mechanical edits with existing tests (Haiku or Sonnet) |
| `medium` | Default for the current models; well-scoped UI, docs and adapter work |
| `high` | Default for AgentForge implementation sessions that touch native code, security, evidence, concurrency, contracts or cross-module integration, and for phase-gate reviews |
| `xhigh` | As a starting level only where section 7 names it for a security-critical design session (4C, 5A policy and approval binding, 6B, 14C S1 to S3, M6 of Phase 13, and the `opus` alternative to `fable` in 2A, 2C and 8B). Otherwise only on an escalation trigger: unexplained sanitizer or race failures, BPF verifier rejections, cryptographic or canonicalization disagreements, authorization edge cases, or a gate review that finds contradictory evidence |
| `max` | Not recommended for any default. Use only for a single, bounded investigation that `xhigh` failed to resolve, with Daniel aware of the cost. It cannot be saved in `effortLevel` |

High or above is recommended only where the table says so. Thinking tokens are billed (the docs state that thinking cannot be turned off on `opus`, `sonnet`, `haiku` or Fable), so a higher effort level costs more on every turn.

## 7. Recommendation for every phase and subphase

"Gate" rows are the phase-overview sessions that verify the phase exit gate after all subphases merge. IDs and files follow [PHASE-INDEX.md](PHASE-INDEX.md).

| ID | Session focus | Model | Effort | Reason | Lower-cost alternative | Escalate when |
|---|---|---|---|---|---|---|
| 0A | Public website (Next.js, design tokens, Playwright) | `sonnet` | `medium` | Well-scoped UI, content and test work | `haiku` `low` for copy, link and label fixes only | Hydration, build or accessibility failures persist after two focused attempts: `opus` `high` |
| 0B | Engineering foundation: ADRs, SRS, threat model, CMake/vcpkg, native scaffold, verify script, CI | `opus` | `high` | Cross-language foundation and architecture decisions that every later phase inherits | `sonnet` `high` for doc-only follow-up sessions after the scaffold merges | ADR-0007 or ADR-0008 decisions remain contested, or toolchain/CI design conflicts: `fable` `high` for a design-review session |
| 1 (gate) | ForgeSensor exit-gate review and consolidated lab validation | `opus` | `high` | Cross-subphase verification of kernel evidence, loss accounting and benchmarks | `sonnet` `high` for evidence collation only | Live results contradict design assumptions (attribution, loss, ordering): `fable` `high` |
| 1A | Portable sensor core, interfaces, bounded queue, mock source, fuzzing | `opus` | `high` | Complex C++20 RAII, concurrency and parser safety | `sonnet` `high` for adding fixtures and tests to an existing design | Unexplained ASan/UBSan/TSan findings or fuzz crashes: `opus` `xhigh` |
| 1B | Linux eBPF exec/exit, CO-RE, ring buffer, libbpf loader | `opus` | `high` | Kernel interfaces, verifier constraints, ARM64/x86-64 differences, privilege minimization | `opusplan` once the hook design is settled | Verifier rejections, CO-RE relocation failures or unexplained ring-buffer loss: `opus` `xhigh` |
| 1C | Scoped file and network metadata hooks and privacy filters | `opus` | `high` | Kernel hooks plus privacy and scope enforcement | `sonnet` `high` for userspace normalizer and redaction tests | Scope leak or redaction gap found: `opus` `xhigh` |
| 1D | Workload attribution, transport, spool, backpressure, health | `opus` | `high` | Durable delivery, mTLS identity, loss accounting under failure | `opusplan` | Spool corruption, dedupe or reconnect races: `opus` `xhigh`; collector identity design disputes: `fable` `high` |
| 1E | Extended file and network telemetry: socket system calls (1E-1), descriptor and file identity architecture (1E-2), conditional read and write metadata (1E-3) | `opus` | `high` | Kernel hooks, a new contract version, privacy and scope enforcement | `sonnet` `high` for userspace normalizer and contract tests | 1E-2 architecture and its privacy assessment: `fable` `high`; verifier rejections or unexplained loss: `opus` `xhigh` |
| 2 (gate) | ForgeForensics exit-gate review: ingest, preserve, verify, reconstruct | `fable` | `high` | Cross-layer forensic review where integrity or provenance errors are costly | `opus` `high` | Contradictory tamper or gap results: `fable` `xhigh` |
| 2A | Canonical envelope, domain-separated hashing, signing, verification | `fable` | `high` | Security-critical design: canonicalization, signatures, key rotation and revocation semantics | `opus` `xhigh` | Cross-implementation canonicalization mismatch or verification-policy ambiguity: `fable` `xhigh` |
| 2B | Append-only ingestion, dev vault, custody | `opus` | `high` | Durable-before-ack ingestion, crash recovery, custody chains | `sonnet` `high` for custody record views and tests | Crash-recovery or idempotency defects: `opus` `xhigh`; custody semantics disputes: `fable` `high` |
| 2C | Provenance graph, timeline, offline verifier, sensor end-to-end | `fable` | `high` | Provenance and correlation semantics, partial ordering and clock uncertainty | `opus` `xhigh` | Ordering or attribution conclusions not supported by evidence: `fable` `xhigh` |
| 3 (gate) | Identity and control plane exit-gate review | `opus` | `high` | Cross-tenant and permission-matrix verification | `sonnet` `high` | Any cross-tenant leak: `fable` `high` |
| 3A | TypeScript API foundation, PostgreSQL, contracts, outbox | `opus` | `high` | Outbox correctness, transaction boundaries and migration design that later phases inherit | `sonnet` `high` for contracts, client generation and CI wiring, or `opusplan` | Lost or undetected duplicate events in relay crash tests, isolation anomalies: `opus` `xhigh` |
| 3B | OIDC identity, tenancy, authorization, evidence API | `opus` | `high` | Security-critical identity and authorization flows | `sonnet` `high` for API views and tests after the model is settled | Authorization model disputes or token handling issues: `fable` `high` |
| 3C | Platform administration foundation (API only) | `opus` | `high`; `xhigh` for the approval engine, single-operator mode, bootstrap and recovery | One wrong default gives a single account the platform | `sonnet` `high` for generated matrix tests and repetitive endpoints after the approval engine is merged | A matrix cell where record and code disagree, an invariant failing under concurrency, any design needing class C to fall back to self-approval: `fable` `high` and an owner question |
| 4 (gate) | ForgeRuntime exit-gate review | `opus` | `high` | Isolation, credential and cleanup verification across backends | `sonnet` `high` | Isolation boundary failure: `fable` `high` |
| 4A | BackendAdapter contract, workspace and run lifecycle | `opus` | `high` | Durable lifecycle state machine and contract design | `sonnet` `high` | Lifecycle races or reconciliation defects: `opus` `xhigh` |
| 4B | ForgeTerminal: processes, PTYs, streaming | `opus` | `high` | Process groups, signals, PTYs and bounded streaming in Go | `sonnet` `high` for client and test work | Orphaned processes or stream corruption: `opus` `xhigh` |
| 4C | Docker isolation, egress, credentials, quotas | `opus` | `xhigh` | Security-critical isolation and egress control where one missed path defeats the boundary | `opus` `high` for adapter plumbing and test authoring | Any escape, egress leak or credential exposure: `fable` `high` review before fixing |
| 4D | Remote backends, enrollment, switching, sensor mapping | `opus` | `high` | Mutual authentication, migration semantics, cross-layer sensor mapping | `sonnet` `high` | Spoofing or cross-tenant event issues: `fable` `high` |
| 5 (gate) | ForgeMCP and Git exit-gate review | `opus` | `high` | Approval binding, replay and merge-safety verification | `sonnet` `high` | Policy bypass found: `fable` `high` |
| 5A | Policy and approval service, MCP gateway | `opus` | `xhigh` (policy and approval binding sessions), `high` for gateway plumbing | Deterministic policy and approval binding are the core security control for agents | `opusplan` or `sonnet` `high` for plumbing and fixtures after the design merges | A changed argument still matching an approval, an accepted consumed nonce, an unnoticed schema change: `fable` `high` review |
| 5B | Git/GitHub MCP and GitHub App | `opus` | `high` | Major integration with head-SHA-bound merges and webhook verification | `sonnet` `high` | Merge race or token-scope issues: `opus` `xhigh` |
| 5C | Build/test, read-only DB and evidence connectors | `opus` | `high` | Path safety, database read-only guarantees and evidence access are security-critical | `sonnet` `high` for toolchain detection and fixtures | Filesystem escape, a successful write through the database connector, out-of-case evidence: `opus` `xhigh` |
| 5D | Plugins catalogue, projects, tasks, reminders and reviewed actions | `opus` | `high`; `xhigh` for the approval binding of reviewed sends and for grant and revocation design | Many provider integrations behind one policy and approval model; content-bound approvals and uncertain writes are security-critical | `sonnet` `high` for individual provider adapters once the catalogue, grant and approval contracts are settled | A send or write that bypasses or outlives its approval, a cross-tenant grant, or a duplicated side effect: `opus` `xhigh` |
| 6 (gate) | ForgeCore and initial agent exit-gate review | `opus` | `high` | End-to-end agent evidence join across model, tool, runtime and Git | `sonnet` `high` | Evidence join gaps: `fable` `high` |
| 6A | Model gateway: Anthropic and Gemini adapters | `opus` | `high` | Provider-neutral contract, streaming, tool calls, fallback policy and budgets | `sonnet` `high` | Streaming, cancellation or fallback-policy defects: `opus` `xhigh` |
| 6B | ForgeHarness loop and durable state machine | `opus` | `xhigh` | Durable execution, lease fencing, idempotency and crash reconciliation | `opusplan`, or `sonnet` `high` for SSE plumbing and fixtures after the design merges | Duplicate mutation after resume, stale worker writes, guard bypass: `fable` `high` review |
| 6C | ForgeMemory and ForgeIndex | `opus` | `high` | Tenant isolation, secret exclusion and deterministic context assembly | `sonnet` `high` for extractor plumbing and fixtures | Seeded secret reaching context, cross-tenant retrieval, stale symbols: `opus` `xhigh` |
| 6D | ForgeTest | `sonnet` | `high` | Framework adapters and report parsers | `sonnet` `medium` | Misclassified results across frameworks: `opus` `high` |
| 6E | ForgeBrowser headless slice and web tools | `opus` | `high` (`xhigh` for the egress and SSRF portion) | SSRF, egress and injection boundaries; sensitive data in screenshots and traces | `sonnet` `high` for tool plumbing and fixtures after the isolation design merges | SSRF reaching a private address, shared context state, unmasked sensitive data: `opus` `xhigh`, then `fable` `high` review |
| 6F | CLI alpha and end-to-end issue to PR | `opus` | `high` | Cross-module integration of Phases 3 to 6 | `sonnet` `high` for CLI UX and output formatting | Repeated cross-layer failures: `opus` `xhigh` |
| 7 (gate) | Lifecycle and specialized agents exit-gate review | `opus` | `high` | Independent verification of approvals, previews and coverage | `sonnet` `high` | Evidence gaps needing architectural judgment: `fable` `high` |
| 7A | ForgeArtifacts: versioned artifacts and approvals | `opus` | `high` | Approval binding, hashing and safe rendering are security-critical | `sonnet` `high` for rendering UI and tests | Invalidation or sanitization design disputes: `opus` `xhigh` |
| 7B | Specialized agents with separate permissions | `opus` | `high` | Permission model and separation of duties | `sonnet` `high` for role manifests and evaluations | Policy bypass found: `fable` `high` |
| 7C | Safe previews, wireframes, responsive validation | `opus` | `high` | Origin isolation, CSP and untrusted HTML | `sonnet` `high` for Playwright suites | Any CSP or webview escape: `opus` `xhigh` |
| 7D | Idea to working application, end to end | `opus` | `high` | Cross-module integration across Phases 3 to 7 | none recommended | Repeated cross-layer failures: `opus` `xhigh` or `fable` `high` |
| 8 (gate) | ForgeShield and investigation exit-gate review | `opus` | `high` | Independent verification of incident reconstruction with uncertainty | `sonnet` `high` | Reconstruction conclusions exceed evidence: `fable` `high` |
| 8A | Scanning adapters, findings, detection rules | `opus` | `high` | Scanner isolation, secret handling, license constraints and rule semantics | `sonnet` `high` for adapter parsers, fixtures and docs | Canary secret outside the scan workspace, unclear scanner license, disputed rule semantics: `opus` `xhigh` |
| 8B | Cases, forensic agent, signed reports | `fable` | `high` (or `opus` `xhigh` if Fable is not used) | Cross-layer correlation, uncertainty and evidence-citation guarantees | `opus` `high` for API, CLI and report plumbing; lab session `opus` `high` | An agent path that could alter evidence or cite out-of-scope IDs, or a tamper case passing verification: stop and review at the strongest available setting |
| 9 (gate) | ForgeDeploy and AWS exit-gate review | `opus` | `high` | Signed artifact to staging to runtime evidence chain | `sonnet` `high` | Provenance or audit chain gaps: `fable` `high` |
| 9A | Build provenance, signing, private registry | `opus` | `high` | Supply-chain integrity (SLSA, in-toto, Sigstore) | `sonnet` `high` | Signature or provenance verification failures: `opus` `xhigh` |
| 9B | AWS testbed, staging, CloudTrail, evidence vault | `opus` | `high` | Cloud security boundaries and cost controls; owner approval gates | `sonnet` `high` for Terraform module tests | IAM, Object Lock or CloudTrail validation issues: `fable` `high` |
| 9C | Managed cloud execution fleet (slices 9C-1 to 9C-5, optional 9C-E) | `opus` | `high`; `xhigh` for admission, reservations, leases, enrollment and network policy | Concurrency and money in 9C-1; tenant boundary and worker identity in 9C-2; evidence honesty in 9C-4 | `sonnet` `high` for Terraform module tests, simulator scenarios and documentation after designs are merged | An invariant failing in the simulator without explanation: `fable` `high`. Any unexpected provider behaviour or cost: stop and report |
| 10 (gate) | ForgeObserve and automations exit-gate review | `opus` | `high` | Failure-mode verification of dedupe, replay and authorization | `sonnet` `high` | Duplicate or unauthorized executions: `opus` `xhigh` |
| 10A | OpenTelemetry, metrics, alerting, dashboards | `sonnet` | `high` | Well-bounded instrumentation with objective checks | `sonnet` `medium` for dashboard JSON, alert rule tests and docs | Redaction or cardinality disputes, propagation bugs, a canary string in a backend: `opus` `high` |
| 10B | Scheduler, webhooks, templates, integrations | `opus` | `high` | Durable scheduling, timezone/DST rules, replay protection | `sonnet` `high` | Missed-run, duplicate or replay defects: `opus` `xhigh` |
| 11 (gate) | Forge Web and VS Code extension exit-gate review | `opus` | `high` | Shared contracts and permissions across clients | `sonnet` `high` | Secrets reachable from a client: `fable` `high` |
| 11A | Shared design system and Forge Web console (milestones) | `sonnet` for M1 component library; `opus` for M2 to M6 | `high` | Auth BFF, streaming, approvals and preview isolation are security-sensitive | `sonnet` `medium` for presentational follow-ups | Session handling, stream tickets, preview isolation or CSP changes, suspected cross-tenant leak: `opus` `xhigh` or `fable` `high` |
| 11B | VS Code extension (milestones) | `opus` | `high` (M1, M4), `medium` (M2, M3) | OAuth flows, secret storage, settings scoping and signing | `sonnet` `high` for M2 and M3 views after M1 merges | Webview CSP or message protocol changes, token handling, patch-apply path safety: `opus` `xhigh` or `fable` `high` |
| 11C | Platform Administration Console (`apps/admin`) | `opus` for the shell, session handling, step-up and approval flows; `sonnet` for panels | `high` | Interface work on an existing API and design system; the session and approval flows are security-relevant | `sonnet` `medium` for presentational follow-ups | A token reachable from browser script, a panel needing data its port does not return, any view of tenant content: stop and surface |
| 12 (gate) | Forge IDE exit-gate review | `opus` | `high` | Signed builds, license and branding compliance | `sonnet` `high` | Signing or update integrity gaps: `fable` `high` |
| 12A | Pinned Code - OSS, branding, licensing, registry | `opus` | `high` | Large upstream build system and licensing obligations | `sonnet` `high` for branding asset and notice updates | Upstream build or license conflicts: `opus` `xhigh` |
| 12B | Welcome actions, agent, terminal, browser panel, optional ForgeComputer | `opus` | `high` | Secure webviews and integration with runtime and policy | `sonnet` `high` for UI polish | Webview isolation issues: `fable` `high` |
| 12C | Signed installers, update and rollback pipeline | `opus` | `high` | Signing, notarization and update integrity | `sonnet` `high` | Update manifest or rollback integrity gaps: `fable` `high` |
| 13 | Enterprise hardening and private release (milestones) | `opus` for most milestones; `fable` (or `opus` `xhigh`) for M2 threat-model review; `opus` `xhigh` for M6 tenant isolation; `sonnet` for M4, M7, M10, M11 | `high` unless noted (`medium` for M11) | Cross-layer security and reliability judgment, then systems work | `sonnet` `high` for documentation-only follow-ups | Any critical or high finding, cross-tenant leak, evidence verification failure after restore, rollback failure: `fable` `high` or `opus` `xhigh` |
| 14 (gate) | Commercial SaaS and launch readiness exit-gate review | `opus` | `high` | Cross-system commerce, identity and release verification | `sonnet` `high` | Entitlement or billing integrity gaps: `fable` `high` |
| 14A | Integrate and refresh the 0A website (sessions) | `sonnet` for S1 audit and S3 validation; `opus` for S2 wiring | `high` | UI and content work, plus identity redirects, forms, privacy and release metadata integrity | `sonnet` `medium` for copy-only edits after owner review | Personal-data forms, analytics proposals, download or sign-in integrity changes: `opus` `high` or `xhigh` |
| 14B | Public docs, trust, status, support (sessions) | `sonnet` for S1 and S2 docs site; `opus` for S3 trust and status and S4 support | `high` | Documentation tooling, then claims integrity, monitoring semantics and tenant data access | `sonnet` `medium` for content edits | Boundary-check bypass, unsupported trust claims, support access changes: `opus` `xhigh` |
| 14C | Commerce, customer portal, entitlements (sessions) | `opus` | `xhigh` for S1 to S3 (domain, webhooks, state machine, entitlements, metering); `high` for S4 to S6 | Ordering, idempotency, replay and entitlement integrity | `sonnet` `high` for presentational portal work after S4 merges | Entitlement bypass or cross-tenant finding: `fable` `high` design review |
| 14D | Signed downloads, release channels, updates | `opus` | `high` | Distribution integrity, update manifests, revocation | `sonnet` `high` | Signature or rollback failures: `opus` `xhigh` |
| 14E | End-to-end commercial launch readiness | `opus` | `high` | Cross-system acceptance verification | `sonnet` `high` | Any gate evidence contradiction: `fable` `high` |

Start commands follow directly from the table, for example `claude --model opus --effort high`, `claude --model fable --effort high` (after confirming availability and usage-credit status) or `claude --model sonnet --effort medium`.

## 8. Escalation and de-escalation rules

Escalate (raise effort first, then model) when any of these occur:

- The same failure survives two focused fix attempts with real test output.
- Sanitizer, race-detector, fuzzer or BPF verifier output is not understood.
- A security-critical design choice (canonicalization, signing, authorization, approval binding, isolation, egress) is ambiguous or contested.
- Evidence from different layers contradicts the design or another layer.
- A phase-gate review finds results that do not support the gate claim.

De-escalate (lower effort or switch to `sonnet` or `haiku`) when:

- The remaining work is mechanical: formatting, link fixes, changelog and handoff text, renames covered by tests.
- The design is settled and recorded in an ADR, and the remaining work is tests or documentation.

Do **not** escalate to compensate for an oversize session. If context is the problem, write the handoff and split the work (see [SESSION-PROTOCOL.md](SESSION-PROTOCOL.md), "Splitting oversize sessions").

## 9. Cost awareness

From the official [costs page](https://code.claude.com/docs/en/costs), applied to AgentForge sessions:

- Check usage with `/usage`; see what consumes context with `/context`.
- Use `/clear` between unrelated tasks (stale context costs tokens on every message). Use `/compact` with a focus instruction when continuity matters. One phase or subphase per session keeps context small by design.
- Use plan mode (Shift+Tab) for complex tasks so a wrong direction is caught before expensive rework.
- Write specific requests: the phase prompts name exact files and checks so the session does not scan the whole repository.
- Delegate verbose operations (long test logs, documentation fetches) to subagents and pick a smaller model for simple subagent tasks; subagents that inherit the session model inherit Opus or Fable costs.
- Background work, scheduled tasks and idle check-ins keep consuming tokens; stop them when the session ends.
- Thinking tokens are billed; higher effort costs more on every turn.
- Fable can bill to usage credits, and in `-p` mode it does so without asking. Treat Fable sessions as owner-approved spending.
- The `/usage` cost figure is an estimate. On subscription plans, usage counts against plan limits rather than a per-session bill.

AgentForge-specific habits: read only the files the prompt lists before planning; run the narrowest relevant test target first; keep lab logs out of the conversation by summarizing them into the evidence file; stop at the slice boundary instead of continuing into the next phase.

## 10. Separation from AgentForge runtime provider choices

| Question | Where it is decided | Rules |
|---|---|---|
| Which Claude model runs the Claude Code session that writes AgentForge code? | This file | Claude Code aliases and effort levels above; Daniel's plan; confirmed in `/model` |
| Which language models does the AgentForge product call at runtime? | Phase 6A ([prompts/06a-model-gateway.md](06a-model-gateway.md)), ADRs and runtime configuration | Anthropic API (primary) and Google Gemini API (second) through AgentForge's own provider-neutral model gateway. Model IDs, tools, context windows and pricing are discovered from the providers' official documentation and configuration at implementation time, never copied from this file |

Claude Code is the tool that builds AgentForge. AgentForge's runtime is a separate product that uses provider APIs and does not depend on the Claude Code application. Nothing in this file selects, configures or prices a runtime model. Provider keys for the runtime live server-side or in ignored local environment files, never in prompts, IDE settings, web bundles, logs or Git.

## 11. Recording model use in handoffs

Each handoff (see [docs/planning/handoffs/TEMPLATE.md](../docs/planning/handoffs/TEMPLATE.md)) records:

- Model alias, effort level from `/effort status`, and Claude Code version. Record the alias only, not the full model ID shown in `/model`.
- Any escalation or de-escalation, with the trigger.
- Any substitution because a model was unavailable or required usage credits.
- The recommended model and effort for the next session, taken from section 7 and adjusted with a stated reason if the session learned something new.

## 12. Maintenance

Re-verify section 2 against <https://code.claude.com/docs/en/model-config> whenever Claude Code is updated or a new model appears in `/model`. Update the verification date, keep the table in section 7 consistent with every prompt's "Model and effort" section, and record the change in `CHANGELOG.md`.
