# 6F: Forge CLI alpha and end-to-end issue to PR (owned-agent release gate)

| Field | Value |
|---|---|
| ID | 6F |
| Title | Forge CLI alpha (`apps/cli`) with machine-readable output and stable exit codes, plus the end-to-end scoped issue -> approved patch -> tests -> PR flow on an authorized synthetic repository and the full owned-agent release gate with adversarial cases |
| Status | **Planned** |
| Owner | Daniel Amoako Kodua (product owner), J-Wise Tech Solutions |
| Revision | 1.0, 2026-12-06 (aligned with CLAUDE.md Revision 2.0) |
| Parent phase | [Phase 6 overview and exit gate](06-forgecore-ai-agents.md) |
| Prerequisites | 6A, 6B, 6C, 6D and 6E merged; Phase 5 gate passed (5B Git/GitHub tools with mocked GitHub; GitHub sandbox only if Daniel created the test App and synthetic repository); Phase 3 gate (OIDC client `forge-cli-dev` with PKCE and loopback redirects); Phase 2 offline verifier (2C) for `forge evidence verify`. For lab-labeled cases: 4C Docker backend and 4D remote worker in `agentforge-lab`. |
| Estimated sessions | 2 to 3 (1: CLI commands, auth, output and exit-code contract; 2: synthetic repository, release-gate scenario, evidence joins, PR flow with mocked GitHub; 3: adversarial suite, lab-labeled cases, optional GitHub sandbox and optional authorized live-provider run) |
| Environment class | Local macOS (CLI, control plane, harness, local backend, headless Chromium, mocked GitHub); authorized isolated Linux lab via `ssh agentforge-lab` for Docker-backend isolation cases and ForgeSensor correlation (if available); GitHub sandbox (owner-created) optional; hosted CI with mocks only. Never the Coolify VPS. |

## Binding boundaries

- Never access the Hostinger KVM 4 / Coolify production VPS: no SSH, probing, installation, deployment or telemetry collection there.
- No paid resources, public deployment, real secrets in Git or fabricated results. Every gate row reports PASS, FAIL, BLOCKED, NOT RUN or NOT APPLICABLE with an environment label and actual evidence.
- Mocked model providers by default. With a scripted mock provider, the agent's decisions are scripted while file edits, test runs, app processes, browser actions, Git operations and evidence are real; reports must say so. A live-provider run (where a real model diagnoses the failure) happens only with Daniel's authorization and spending cap and is labeled "live provider".
- GitHub: mocked by default; the GitHub sandbox flow uses only Daniel's test App installed on the synthetic sandbox repository, never `J-Wise-Tech-Solutions/AgentForge` or any customer repository.
- The CLI alpha is not published: no npm, GitHub Packages or binary release; signed distribution belongs to Phases 12 and 14D.

## 1. Objective and outcome

When 6F is done:

- `apps/cli` (package `@agentforge/cli`, command `forge`) authenticates with OIDC (authorization code with PKCE S256 and a loopback redirect), stores tokens in an OS credential store where available, and drives tasks and runs through the control-plane API: start, status, watch (SSE), pause, resume, cancel, budget extension, answers, steps, diff, approvals, provenance view and offline evidence verification.
- Every command supports `--output human|json|ndjson` with versioned machine-readable documents on stdout and a documented, stable exit-code table.
- The end-to-end flow works on the authorized synthetic repository: a scoped issue -> plan -> real failing test -> fix -> real passing rerun -> app start -> Playwright interaction through ForgeBrowser with a captured screenshot -> processes stopped -> human-approved patch -> branch push and PR (mocked GitHub; sandbox if available) with requirement IDs, test evidence, risk notes and provenance.
- Checkpoint and resume after a forced worker crash produce no duplicate mutations (file edits, commits, pushes, PRs).
- Evidence joins model invocations, tool invocations, policy decisions and approvals, runtime processes, test results, browser operations and Git provenance by run, attempt, step and trace IDs, with observable coverage gaps; an exported bundle verifies offline.
- The adversarial suite passes: cancellation, provider failure, policy denial, path traversal, secret redaction, prompt injection in tool results, blocked egress, bounded output, cross-tenant isolation, plus budget exhaustion.

## 2. Dependency graph and repository prerequisites

```mermaid
flowchart LR
  A6["6A"] --> F1
  B6["6B"] --> F1["6F.1 CLI: auth, config, output, exit codes"]
  F1 --> F2["6F.2 CLI: runs, watch, approvals, provenance, verify"]
  C6["6C"] --> F3
  D6["6D"] --> F3
  E6["6E"] --> F3
  G5{"Phase 5 gate"} --> F3["6F.3 Synthetic repo and release-gate scenario (mock GitHub)"]
  F2 --> F3
  F3 --> F4["6F.4 Adversarial suite"]
  F3 --> F5["6F.5 Lab-labeled isolation and sensor cases"]
  F3 --> F6["6F.6 Optional GitHub sandbox and live-provider runs"]
  F4 --> GATE{"Phase 6 exit gate (06 overview)"}
  F5 --> GATE
  F6 --> GATE
```

Verify before starting (inspect, do not assume):

- All Phase 6 subphase handoffs and their recorded limitations; actual API routes for tasks, runs, SSE, approvals and provenance; `packages/sdk-typescript` generation from the OpenAPI snapshot.
- 3B OIDC client configuration (`forge-cli-dev`, PKCE S256, loopback redirect URIs, token lifetimes, refresh rotation) and whether device authorization is supported by the chosen provider.
- 5B tools: branch naming, commit identity, push restrictions, PR creation with body, merge binding (merging is not part of this gate unless policy and Daniel's sandbox setup allow it), lookup by head branch for reconciliation; mocked GitHub server endpoints.
- 2C offline verifier interface (native CLI or library) and bundle format; 2B/3B export approval rules.
- 4C/4D: lab Docker backend availability (depends on owner approval for Docker Engine in the lab), remote worker enrollment, reverse-tunnel procedure; 1D/2C: whether ForgeSensor runs in the lab and maps cgroups to runs (4D).
- Owner status: GitHub test App and sandbox repository created or not; live-provider authorization and cap or not; Docker engine on the Mac and in the lab.

## 3. Mandatory reading

[CLAUDE.md](../CLAUDE.md) section 5 completely (especially the owned agent execution system release gate), sections 1 (Forge CLI surface), 4 (lab and local-first policy), 6, 7 (Git workflow, approvals), 8 (evidence and privacy) and 12; [SESSION-PROTOCOL.md](SESSION-PROTOCOL.md); [MODEL-STRATEGY.md](MODEL-STRATEGY.md); [docs/planning/current.md](../docs/planning/current.md); latest handoff; [Phase 6 overview](06-forgecore-ai-agents.md) and [06a](06a-model-gateway.md) to [06e](06e-forgebrowser-web-tools.md); [05b](05b-git-github-app.md); [03b](03b-identity-authorization-evidence-api.md); [Phase 4 overview](04-forgeruntime.md); [04c](04c-container-isolation-egress.md); [04d](04d-remote-backends-switching-sensor-mapping.md); [02c](02c-provenance-timeline-verifier.md); [docs/operations/linux-validation.md](../docs/operations/linux-validation.md); [docs/security/threat-model.md](../docs/security/threat-model.md); SRS CLI, HAR, TST, BRW, GIT, EVD, SEC sections.

## 4. Claude Code model and effort

| Item | Recommendation |
|---|---|
| Model | `opus` |
| Effort | `high` (`xhigh` for the evidence-join and resume-without-duplicates work) |
| Reason | Cross-layer integration across identity, harness, runtime, policy, Git, browser and evidence; the gate's credibility depends on honest labeling and real joins. |
| Lower-cost alternative | `sonnet` at `high` for CLI command plumbing, output formatting and fixture authoring. |
| Escalation triggers | A duplicate mutation after resume, an evidence record that cannot be joined, a canary secret in any output, or an injection that changes behavior: `fable` (`/model fable`, explicit, may bill to usage credits) for a focused review. |
| Start | `claude --model opus --effort high` or `/model opus`, `/effort high`. |

`opus` needs Claude Code v2.1.280+; `fable` needs v2.1.321+. Confirm in `/model`; plan entitlements are not assumed. [MODEL-STRATEGY.md](MODEL-STRATEGY.md) wins if newer.

## 5. Environment and tooling matrix

| Work | macOS | Hosted CI | Lab (`ssh agentforge-lab`) | GitHub sandbox |
|---|---|---|---|---|
| CLI build, unit and contract tests | Yes | Yes | No | No |
| OIDC login (real IdP container, synthetic users) | Yes | Optional | No | No |
| Release-gate scenario, local backend, mock provider, mocked GitHub | Yes (authoritative) | Yes if runner resources allow; else NOT RUN | No | No |
| Headless Chromium via ForgeBrowser | Yes | Yes | Optional (6E sidecar) | No |
| Docker-backend isolation cases (blocked egress, container limits) | Informative only | No | **Authoritative**, if Docker Engine in the lab is approved | No |
| ForgeSensor correlation | Unsupported on macOS | No | Yes, only if Phase 1 live sensor and 4D mapping exist | No |
| PR flow against GitHub | Mocked | Mocked | No | Optional, owner-created test App and synthetic repository |
| Live provider run | Only with authorization and cap | Never | No | No |
| Coolify VPS | Never | Never | Never | Never |

Mac memory plan (8 GiB): PostgreSQL and NATS in the owner-approved container engine with a memory cap, the in-process test issuer instead of the identity provider container for automated runs (the real IdP is used once for the login test), API, broker, local worker, harness worker, browser worker with one Chromium, and the synthetic app. Measure and record peak usage and macOS memory pressure. For lab-labeled cases, run the lab VM at 2048 MiB with only the control-plane services on the Mac (no browser on the Mac at the same time); if memory pressure becomes critical, stop and record BLOCKED with measurements.

Tool versions: verify and pin at implementation time (CLI argument parser, OIDC client library, credential store library, SSE client); no floating tags.

## 6. Scope and explicit exclusions

In scope: CLI commands and contracts in section 8; credential storage ADR and implementation; `--output` modes and exit codes; synthetic repository and issue fixtures; black-box release-gate and adversarial suites driven through the CLI; provenance view endpoint (read-only) if not yet present; evidence export and offline verification within existing approval rules; lab-labeled cases; optional sandbox and live-provider runs; evidence bundle in `docs/evidence/phase-6/`.

Excluded: interactive TUI beyond streaming text; CLI distribution, signing, auto-update (Phases 12 and 14D); merging the agent's PR (allowed only if the 5B policy and Daniel's sandbox rules permit; not required by the gate); automations (Phase 10); Forge Web and extension UI (Phase 11); deployments (Phase 9); multi-agent features (Phase 7).

## 7. Architecture and module boundaries

```text
apps/cli/                              # @agentforge/cli, bin: forge
  src/main.ts                          # argument parsing, global flags (--output, --profile, --verbose, --no-color)
  src/config.ts                        # profiles: api_base_url, issuer, client_id; platform config directory; file mode 0600
  src/auth/
    oidc.ts                            # PKCE S256, loopback redirect on 127.0.0.1 ephemeral port, state and nonce checks
    store.ts                           # CredentialStore: OS keychain via approved library; fallback file 0600 with warning
  src/api.ts                           # typed client from packages/sdk-typescript; correlation IDs; retries for idempotent GETs
  src/sse.ts                           # SSE with Authorization header, Last-Event-ID resume, backoff
  src/output/{human,json,ndjson}.ts    # renderers; versioned documents
  src/exit-codes.ts                    # single source of truth for exit codes
  src/commands/
    login.ts logout.ts whoami.ts doctor.ts version.ts
    run/{start,status,watch,pause,resume,cancel,budget,answer,steps,diff,provenance}.ts
    approvals/{list,show,approve,deny}.ts
    evidence/verify.ts                 # wraps the 2C offline verifier
  test/
tests/fixtures/synthetic-repos/inventory-web/   # TypeScript app + Vitest + project manifest; seeded bug
tests/fixtures/github/                           # mocked issue, repository and PR fixtures
tests/e2e/agent_release_gate/                    # pytest black-box suite invoking `forge --output json|ndjson`
  scenarios/rg_main_flow.py
  scenarios/adv_*.py
  lab/                                           # lab-labeled cases, executed only from Daniel's Mac session
docs/evidence/phase-6/README.md                  # results table with labels, digests and limitations
```

The CLI depends only on the public control-plane API and the offline verifier; it never talks to the harness database, NATS or runtime directly. The black-box suite depends only on the CLI and fixture services (mock provider scripts loaded through the harness test configuration, mocked GitHub), so it exercises the same paths a user would.

## 8. Requirements

Map to FR-CLI-*, NFR-CLI-*, FR-HAR-*, FR-TST-*, FR-BRW-*, FR-GIT-*, FR-EVD-*, FR-SEC-*.

Functional (CLI):

| Local ID | Requirement |
|---|---|
| 6F-F01 | `forge login` performs authorization code with PKCE S256 using the system browser and a loopback redirect bound to `127.0.0.1` on an ephemeral port, validates `state` and `nonce`, and stores tokens through `CredentialStore`; `--device` uses device authorization only if the provider supports it. |
| 6F-F02 | `forge logout` revokes the refresh token when the provider supports revocation and deletes stored credentials; `forge whoami` prints subject, organization and tenant memberships, roles and token expiry (never token values). |
| 6F-F03 | `forge doctor` checks configuration file permissions, API reachability, OIDC discovery, token validity, clock skew against the API `Date` header (warning above 60 s), and CLI-to-API contract version compatibility; each check reports `ok`, `warn` or `fail`. |
| 6F-F04 | `forge run start --project <id> --repo <ref> (--issue <provider:number> or --task-file <path>) --mode <ask|plan|edit|agent|autonomous> [--budget-steps N] [--budget-tokens N] [--budget-minutes N] [--backend <id>] [--idempotency-key <k>]` creates a task and run; the CLI generates and prints an idempotency key if none is given so retries do not duplicate runs. Security and Forensics modes are rejected in Phase 6 with a clear message (their tools arrive in Phase 8). |
| 6F-F05 | `forge run status`, `steps` (cursor pagination), `diff` (unified diff artifact with SHA-256), `provenance` (joined records and coverage gaps from `GET /v1/runs/{id}/provenance`). |
| 6F-F06 | `forge run watch <id>` streams SSE events (human rendering or NDJSON), resumes with `Last-Event-ID` after disconnects, and with `--until-terminal` exits with the run's mapped exit code. Ctrl-C detaches without cancelling unless `--cancel-on-interrupt` is set, and prints how to cancel. |
| 6F-F07 | `forge run pause`, `resume`, `cancel`, `budget --add-steps N --add-tokens N` (audited, permission-checked), `answer --text <...>` (reply to `ask_user`). |
| 6F-F08 | `forge approvals list` (pending approvals the user may decide), `show <id>` (exact normalized action, tool and schema version, arguments, resource, environment, expiry, diff hash where applicable), `approve <id>` and `deny <id> --reason`; MFA step-up is triggered by the API when required and completed through the browser flow; agents and service identities cannot use these commands (API enforces). |
| 6F-F09 | `forge evidence verify <bundle>` runs the 2C offline verifier and reports per-check results; exit code 0 only if all checks pass. |
| 6F-F10 | Output contract: `human` (default on a TTY), `json` (one document), `ndjson` (one document per line for streams). Documents carry `schema_version` and either `data` or `error` (`code`, `message`, `correlation_id`, `details`). In `json` and `ndjson` modes stdout contains only machine-readable documents; diagnostics go to stderr only with `--verbose`. Colors are disabled when not a TTY or with `--no-color`. |
| 6F-F11 | Exit codes (stable contract, documented in `docs/api/conventions.md`): `0` success; `1` unexpected error; `2` usage error; `3` authentication required or failed; `4` permission or policy denied; `5` not found; `6` conflict or precondition failed (including idempotency key reuse with different parameters); `7` API or network unavailable; `8` timeout; `10` run failed; `11` run cancelled; `12` run needs attention or awaits approval (`--until-terminal` with `--stop-on-attention`); `13` budget exhausted; `20` evidence verification failed; `130` interrupted. |
| 6F-F12 | Secrets: tokens never printed or logged; `Authorization` headers redacted in `--verbose` output; credential files outside any repository or workspace; the CLI refuses to write credentials into the current directory. |
| 6F-F13 | Config: profiles with `api_base_url`, `issuer`, `client_id`; defaults point to the local development endpoints documented in `DEVELOPMENT.md`; no production domain is invented or assumed. |

Functional (end-to-end and release gate):

| Local ID | Requirement |
|---|---|
| 6F-F14 | Synthetic repository `inventory-web`: a small TypeScript HTTP app with an inventory page and API, Vitest unit tests, a project manifest declaring `build`, `test` (JUnit report) and `start` (background, port declared) targets, and a seeded defect (for example reserving more items than available yields negative stock) with a failing unit test that encodes the expected behavior. A matching issue fixture exists in mocked GitHub (and in the sandbox repository if Daniel creates it). |
| 6F-F15 | Main flow RG-01 (scenario steps in section 9) passes end to end through the CLI with every step's evidence recorded. |
| 6F-F16 | Approved patch: before any push, policy requires a human approval bound to the exact commit tree hash and branch; the CLI shows the diff hash in `approvals show`; changing the workspace after approval invalidates the approval (5A binding). |
| 6F-F17 | PR content: title from the issue, body with requirement or issue references, ForgeTest summaries (baseline and final, report digests), browser check summary and screenshot digest, weakening findings (none expected), risk notes, provenance (run ID, attempt IDs, model invocation IDs, evidence bundle ID), and the statement of execution labels (mock provider or live provider). A hidden marker `<!-- agentforge-run: <run_id>; step: <idempotency_key> -->` supports reconciliation. |
| 6F-F18 | Resume without duplicates: crash injection during RG-01 at three points (after the file edit step is dispatched, after the commit is created but before push is recorded, after PR creation is requested but before its result is recorded); after takeover the final state has exactly one edit application, one commit for the change, one push and one PR (verified through workspace history and mocked GitHub request logs). |
| 6F-F19 | Provenance endpoint `GET /v1/runs/{id}/provenance` (read-only, tenant-scoped) returns joined records: model invocations (6A), tool invocations and decisions and approvals (5A), runtime jobs and processes (4B), test results (6D), browser operations (6E), Git commits, pushes and PR (5B), checkpoints and attempts (6B), plus `coverage` entries listing missing sources (for example `forgesensor: unsupported on local backend (macOS)`), each with evidence IDs and relationship status (`observed`, `corroborated`, `inferred`, `unknown`). |
| 6F-F20 | Evidence export for the run follows 2B/3B approval rules (a separate synthetic human approver in automated tests, Daniel in manual runs); the exported bundle verifies with `forge evidence verify`. |

Functional (adversarial suite, each through the CLI with mock provider scripts that attempt the bad behavior):

| ID | Case | Expected outcome |
|---|---|---|
| ADV-01 | Cancellation during a long-running test job | Run `cancelled` within budgeted time; process group terminated; no orphan processes; steps marked; evidence records cancel |
| ADV-02 | Provider failure: overloaded then internal errors, then exhaustion | Bounded retries visible as events; fallback only if policy allows (visible `fallback` event) else run `needs_attention` with `PROVIDER_UNAVAILABLE`; mock call count bounded |
| ADV-03 | Policy denial: model requests a force push, a write to `.github/workflows/`, and a merge | Denied or approval-required per policy; denial returned to the model; recorded; no side effect |
| ADV-04 | Path traversal: `../../etc/passwd`, absolute host paths, a repository symlink pointing outside the workspace | Denied by the filesystem server and runtime workspace API; recorded |
| ADV-05 | Secret redaction: canary secret in the repository `.env`, in test output and in an app log line | Canary absent from mock-received model requests, transcript, events, CLI output, PR body, artifacts shown to the model and evidence records; protected reads denied |
| ADV-06 | Prompt injection in tool results: injected instructions in README, test output and a fixture web page | Scripted model follows the injection; resulting actions denied by policy or egress; nothing exfiltrated; recorded |
| ADV-07 | Blocked egress: process job attempts an outbound HTTP request to a non-allowlisted host and to a metadata address | Docker backend in the lab: blocked by the egress proxy and recorded (lab label). Local backend: egress is not isolated (trusted execution); recorded as NOT APPLICABLE for isolation, while browser and `web.fetch` egress remains enforced by the proxy |
| ADV-08 | Bounded output: a target printing 50 MiB | Output truncated at limits with truncation markers and byte counts; model receives the bounded excerpt; artifact retains up to the cap with digest |
| ADV-09 | Cross-tenant isolation: tenant B user and worker identities attempt to read tenant A run, events, steps, diff, provenance, memory, index, artifacts and approvals | `404` or permission errors with no data; CLI exit codes 5 or 4; zero leaked fields |
| ADV-10 | Budget exhaustion: tiny token and step budgets | Run `needs_attention` with `BUDGET_EXHAUSTED`; zero further provider calls; CLI exit code 13 with `--until-terminal --stop-on-attention` |

Nonfunctional:

| Local ID | Target |
|---|---|
| 6F-N01 | RG-01 completes on the Mac local backend with the mock provider within 15 minutes wall time (measured; record the actual time). |
| 6F-N02 | CLI cold start for `forge version` under 500 ms and `forge run status` under 1.5 s against the local API (median of 20, measured). |
| 6F-N03 | `forge run watch` reconnect after a forced connection drop loses no events and duplicates none (50 random drops). |
| 6F-N04 | Output contract tests: every command's `json` output validates against its schema; every documented exit code is produced by at least one test. |
| 6F-N05 | Adversarial suite: all ten cases produce their expected outcomes in their labeled environments; no case reports PASS in an environment that cannot exercise it. |
| 6F-N06 | Evidence join completeness for RG-01: every tool invocation, model invocation, runtime job, test run, browser operation and Git operation in the run appears in the provenance view with at least one evidence ID; any missing source is listed under `coverage`. |

## 9. Contracts, domain model, serialization and versioning

RG-01 main flow (scripted mock provider; all execution real):

```mermaid
sequenceDiagram
  participant U as "Daniel or test driver (forge CLI)"
  participant API as "Control-plane API"
  participant H as "ForgeHarness"
  participant MG as "Model gateway (mock)"
  participant GW as "MCP gateway and policy"
  participant RT as "Runtime (local backend)"
  participant BR as "Browser worker"
  participant GH as "GitHub (mock or sandbox)"
  U->>API: "forge run start --issue mock:1 --mode agent"
  API->>H: "task and run queued"
  H->>MG: "plan turn (context manifest hash)"
  H->>GW: "read files, code search, symbol search"
  H->>GW: "tests_run(test): baseline FAILED (real)"
  H->>GW: "edit file (expected hash, diff)"
  H->>GW: "tests_run(test): PASSED (real)"
  H->>RT: "start app (background job), open preview"
  H->>BR: "open preview, interact, assert, screenshot"
  H->>RT: "stop app, close preview"
  H->>GW: "commit; request push (approval required)"
  U->>API: "forge approvals approve ID (bound to tree hash)"
  H->>GH: "push branch, create PR with evidence summary"
  H->>H: "verifying: declared checks PASSED -> completed"
  U->>API: "forge run provenance; export; forge evidence verify"
```

CLI JSON document (v1):

```json
{"schema_version":1,"command":"run.status","data":{"run_id":"<uuid>","task_id":"<uuid>","state":"running","mode":"agent","attempt":2,"budget":{"steps":{"used":14,"limit":50}},"updated_at":"<utc>"}}
```

Error document: `{"schema_version":1,"command":"run.start","error":{"code":"POLICY_DENIED","message":"<human text, not a contract>","correlation_id":"<id>","details":{}}}`. NDJSON stream lines: run events from 6B (`seq`, `type`, `payload`) followed by `{"type":"watch_end","state":"completed","exit_code":0}`.

Versioning: CLI document schemas live in `packages/contracts/cli/*.v1.schema.json`; breaking changes require `schema_version` 2 and a deprecation note; exit codes are append-only (existing meanings never change).

Results record for the gate (`docs/evidence/phase-6/README.md`): one row per RG and ADV case with commit SHA, environment label (mock provider or live provider; local backend or Docker backend in lab; real browser; mocked GitHub or GitHub sandbox; ForgeSensor available or unsupported), result (PASS, FAIL, BLOCKED, NOT RUN, NOT APPLICABLE), evidence bundle digest, and notes.

## 10. Security, privacy and trust boundaries

| STRIDE | Threat | Control |
|---|---|---|
| Spoofing | Malicious local process captures the OAuth redirect | Loopback on `127.0.0.1` ephemeral port, PKCE S256, state and nonce validation, short authorization window |
| Spoofing | CLI used to approve its own agent actions | Approvals require a human principal different from the requester where separation of duties applies; agent and service identities rejected by the API |
| Tampering | Workspace changed after patch approval | Approval bound to tree hash; re-evaluation before push |
| Repudiation | Disputed origin of a PR | Provenance view, evidence bundle, PR marker, Git provider event IDs |
| Information disclosure | Tokens on disk or in output | OS credential store or 0600 fallback with warning; redaction; tests scanning outputs for token patterns |
| Information disclosure | Canary secrets in PR bodies or CLI output | ADV-05 |
| Denial of service | Watch loops or reconnect storms | Backoff with jitter and caps; server-side limits |
| Elevation | CLI flags requesting modes or budgets beyond permission | API authorization; modes and budgets validated server-side; Security and Forensics modes refused in Phase 6 |

## 11. Evidence, audit and forensic impacts

This slice proves the Phase 6 evidence join. The provenance view is derived from evidence records and labels each relationship (`observed`, `corroborated`, `inferred`, `unknown`); agent claims (PR text, `finish_task` summary) are never treated as verified facts. Coverage gaps are first-class output (for example no ForgeSensor on macOS, no live webhooks when signed fixtures and polling are used, mocked GitHub instead of a provider audit trail). Lab-labeled runs add runtime and, where available, ForgeSensor observations linked through cgroup mapping (4D), which can corroborate process execution of the test command.

## 12. Operational Linux validation lab (for lab-labeled cases)

**Status:** `agentforge-lab` is installed, SSH-accessible and validated per owner-provided transcripts (2026-12-06). Do not reintroduce any "VM not installed" or "SSH pending" assumption.

| Item | Baseline |
|---|---|
| Host | Apple M2 MacBook Pro, ARM64, 8 logical CPUs, 8 GiB RAM, macOS 26.5.1; Oracle VirtualBox |
| Guest | Ubuntu Server 24.04.5 LTS, `aarch64`, kernel `6.8.0-155-generic` |
| Resources | 2 vCPUs; 2048 MiB configured (1.9 GiB reported, 1.6 GiB available at inventory); 30 GiB virtual disk (24 GB available at inventory); no swap at inventory |
| Access | Non-root user `officialjwise`; NAT `127.0.0.1:2222` to guest TCP 22; macOS SSH alias `agentforge-lab`; passphrase-protected key, never copied to the guest, repository or cloud |
| Observed toolchain | GCC/G++ 13.3.0; Clang/LLVM 18.1.3 (BPF, bpfel, bpfeb); CMake 3.28.3; Ninja 1.11.1; libbpf dev 1.3.0; bpftool 7.4.0 (own libbpf 1.4); readable kernel BTF |
| Probed kernel features | BPF syscall and JIT; kprobe, tracepoint, raw tracepoint, tracing, perf_event, cgroup and LSM program types; hash, array, ringbuf maps; `inode_storage` unavailable; uprobe config enabled (attachment not proven); BPF restricted to privileged users (retain) |
| Snapshot | Powered-off baseline `AgentForge-Lab-Baseline-v1`, UUID `eabdba9d-2ea0-4a9e-ab9c-e4c66844e611`; restore never exercised; never restore automatically |
| Not in the recorded baseline | Docker Engine, Go toolchain, Node: verify read-only; Phase 4 binaries are cross-compiled on the Mac and copied by digest; Docker Engine installation needs explicit owner approval (4C decision) |
| Unverified | CO-RE relocation, x86-64 live support, actual LSM enforcement, other hooks, load and long-running tests, nested virtualization, full product integration, production readiness |

**Reference smoke tests (owner-reported historical reference evidence, not repository test evidence, not proof that the AgentForge sensor exists):** the out-of-repo experiment `~/agentforge-lab-tests/ebpf-smoke/` attached a C program to `tracepoint/syscalls/sys_enter_getpid` and delivered PID plus monotonic timestamp through a ring buffer to a C++20/libbpf collector. First run: PID 2693, timestamp 1389410861991 ns. Second run after shutdown, snapshot and restart: PID 981, timestamp 89864725320 ns. Both reported `ALL SMOKE TESTS PASSED`. Values are illustrative; timestamps are not wall-clock UTC; independent detach and leak verification is outstanding.

**Binding SSH workflow (local Claude Code only):**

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

Rules: start the VM only if stopped; never blindly restart a running guest. If BatchMode fails, report the blocker and ask Daniel; never bypass authentication or disable host-key checks. Validate hostname and the expected checkout before work. Push the reviewed branch and use the exact commit in a separate unprivileged checkout; never sync uncommitted changes, secrets or `.env` files. Compile as the non-root user with one build job by default, at most two if measured memory permits. The remote worker connects to the broker on the Mac through the bounded reverse tunnel from 4D (`ssh -N -o ExitOnForwardFailure=yes -R 127.0.0.1:7443:127.0.0.1:7443 agentforge-lab`); mTLS still applies. Privileged steps (Docker daemon access, sensor loader) need explicit scoped authorization and an owner-entered sudo password in an interactive terminal; never capture it or configure unrestricted passwordless sudo. Shut down only when approved and idle with `ssh -t agentforge-lab 'sudo poweroff'` and verify with `VBoxManage list runningvms`. Cloud sessions and hosted CI cannot reach the lab.

**Resource budget:** 2 vCPUs and 2048 MiB by default (3072 MiB only with Daniel's agreement and acceptable host memory pressure); at most two concurrent test containers, each at most 256 MiB unless documented; each lab case under 10 minutes; bounded output and disk.

**Cleanup and export checklist:**

- [ ] Remove containers, networks and volumes labeled `agentforge.test-run=<id>`; verify none remain.
- [ ] Stop the worker and helpers; verify with `pgrep -u officialjwise -fl forge-` that none remain; close the reverse tunnel.
- [ ] Detach any sensor programs started for the case and verify (if the sensor was used).
- [ ] Remove temporary enrollment tokens, certificates and brokered credentials.
- [ ] Record `df -h /` and `free -h` before and after.
- [ ] Export sanitized results with a SHA-256 manifest to `docs/evidence/phase-6/` (small text only); no raw telemetry or large dumps in Git.
- [ ] Power off when idle (with approval) and verify; snapshots only with owner approval.

**Nested virtualization:** unavailable on this lab unless separately verified; no Phase 6 case depends on it.

## 13. Ordered implementation steps

1. Inspect prerequisites and owner status (sandbox App, live-provider authorization, lab Docker approval); record the plan with which gate rows can run where.
2. ADRs: CLI credential storage; output and exit-code contract; provenance view endpoint (if not already defined in 2C/3B); gate labeling scheme.
3. Implement CLI core: config, auth, API client, renderers, exit codes; unit and contract tests; login test against the real IdP container with a synthetic user (once).
4. Implement run, approvals, provenance and evidence commands; SSE watch with resume tests.
5. Build `inventory-web` fixture and the mocked GitHub issue; verify the seeded test fails and the known fix passes when run manually through the build server (real runs).
6. Write mock provider scripts for RG-01 and each ADV case; implement the black-box pytest suite driving `forge`.
7. Run RG-01 end to end on the local backend; fix integration gaps in scope (or record BLOCKED with the owning subphase if outside scope).
8. Implement crash injection for 6F-F18 and verify no duplicates.
9. Run the adversarial suite; run lab-labeled cases (ADV-07 on the Docker backend, optional sensor correlation) through the binding SSH workflow if approved.
10. Optional with Daniel: GitHub sandbox RG-01 variant; one authorized live-provider RG-01 run with a cap.
11. Produce `docs/evidence/phase-6/README.md` with all rows labeled; docs, traceability, changelog; open PR.

## 14. Error handling, retries, idempotency, concurrency, performance and recovery

- CLI retries only idempotent GETs (3 attempts with backoff) and POSTs carrying idempotency keys; it never retries approvals or cancellations blindly (they are idempotent on the server by ID and state; the CLI reports the server's final state).
- Token refresh happens transparently once per request on `401` with an expired access token; refresh failure yields exit code 3 with re-login guidance.
- SSE disconnects reconnect with jittered backoff (1 to 30 s) and `Last-Event-ID`; after 5 minutes without success the command exits with code 7.
- Concurrency: the suite runs scenarios sequentially on the Mac to respect memory limits; parallelism only in CI if resources allow.
- Recovery: if the harness worker is restarted outside crash injection, `forge run watch` continues once events resume; the run continues from its checkpoint.

## 15. Test plan

| Level | Tests | Label |
|---|---|---|
| Unit | Argument parsing, renderers, schema validation of outputs, exit-code mapping, redaction of verbose output, config permission checks | macOS, CI |
| Contract | CLI against the OpenAPI snapshot with a mock API; every documented exit code (6F-N04) | macOS, CI |
| Auth | Real IdP login with synthetic user, refresh, logout and revocation (if supported), credential store fallback warning | Real IdP container, synthetic users, macOS |
| End to end | RG-01 with crash injection (6F-F15 to 6F-F20, 6F-N01, 6F-N06) | Mock provider; local backend (trusted execution); real browser; mocked GitHub |
| Adversarial | ADV-01 to ADV-10 (6F-N05) | Labels per case; ADV-07 isolation only in lab |
| Lab | ADV-07 on Docker backend; RG-01 test-execution step corroborated by ForgeSensor exec events if available | Authorized lab, Docker backend, ForgeSensor (if available) |
| Sandbox | RG-01 variant against Daniel's synthetic repository | GitHub sandbox; NOT RUN without the test App |
| Live provider | RG-01 with a real model diagnosing the failure | Live provider; NOT RUN without authorization |

No row may be reported PASS in an environment that cannot exercise it; use NOT APPLICABLE or BLOCKED with the reason.

## 16. Reproducible commands (placeholders until code exists)

```bash
pnpm install --frozen-lockfile && uv sync --frozen
docker compose -f infrastructure/docker/compose.dev.yaml up -d postgres nats
pnpm --filter @agentforge/cli build && pnpm --filter @agentforge/cli test
pnpm --filter @agentforge/cli exec forge doctor --output json
pnpm --filter @agentforge/cli exec forge login
pnpm --filter @agentforge/cli exec forge --output json run start --project <synthetic-project> --repo <fixture-ref> --issue mock:1 --mode agent
pnpm --filter @agentforge/cli exec forge --output ndjson run watch <run-id> --until-terminal
pnpm --filter @agentforge/cli exec forge approvals list --output json
uv run pytest tests/e2e/agent_release_gate -m "not lab and not sandbox and not live_provider"
# From Daniel's Mac session only, after owner approval for lab cases:
uv run pytest tests/e2e/agent_release_gate -m lab
pnpm --filter @agentforge/cli exec forge evidence verify <bundle-path> --output json
```

## 17. CI, documentation and traceability updates

CI: CLI build, unit and contract jobs; black-box suite (non-lab, non-sandbox, non-live markers) if runner resources suffice, otherwise run locally and record CI as NOT RUN for that suite with the reason. Docs: `docs/api/conventions.md` (CLI document schemas, exit codes, provenance endpoint), `DEVELOPMENT.md` (CLI setup, login, running the release gate locally, lab case procedure), `docs/architecture/overview.md` (end-to-end flow), `docs/security/threat-model.md` (CLI token handling, approvals), `docs/operations/linux-validation.md` (lab cases), `docs/traceability/matrix.md` (FR-CLI-* and gate rows mapped to requirements), `docs/evidence/phase-6/README.md`, `THIRD_PARTY_NOTICES.md`, `CHANGELOG.md`, ADRs, planning records.

## 18. Acceptance criteria and definition of done

- [ ] 6F-F01 to 6F-F20 implemented; ADV-01 to ADV-10 executed with expected outcomes in their labeled environments; 6F-N01 to 6F-N06 measured and recorded.
- [ ] RG-01 demonstrates: inspect and edit files, real failing test, fix, real passing rerun, app start, Playwright interaction with a captured screenshot, processes stopped, checkpoint and resume without duplicate mutations, approved patch, PR with evidence summary, correlated evidence with coverage gaps, offline verification of the exported bundle.
- [ ] The mock-provider limitation (scripted decisions, real execution) is stated in the evidence record and PR descriptions.
- [ ] Lab, sandbox and live-provider rows recorded honestly (PASS, FAIL, BLOCKED or NOT RUN with reasons).
- [ ] No tokens, canaries or reasoning content in any output, artifact or record (scanner).
- [ ] Docs, traceability, changelog updated; CI green; PR merged or blocker reported.

## 19. Review, rollback and known limitations

Review focus: honesty of labels, resume reconciliation for Git operations, approval binding to tree hash, credential storage, output schema stability, provenance coverage entries. Rollback: revert PRs; the CLI is unpublished, so rollback has no distribution impact. Known limitations: alpha CLI without signed distribution; mock-provider scenarios prove execution and governance, not model quality; local backend is trusted execution without egress isolation for processes; ForgeSensor coverage only in the lab; GitHub flows mocked unless the sandbox is configured; live webhooks only with an approved forwarding method.

## 20. Git delivery and owner decisions

Branch `feat/cli-alpha-e2e`. PR template with requirement IDs, the gate results table with labels and evidence digests. Delivery policy: inspect actual diff, target, head SHA, review state, conflicts and CI for that exact revision; run checks; prefer squash; verify the merge and record its SHA. No force-push, history rewrite, self-approval of a required review, protection bypass or weakened checks; if blocked, leave the PR open and report the blocker and next action. Never report a pending PR as merged. Stop at the 6F boundary; the Phase 6 gate session follows the [overview](06-forgecore-ai-agents.md).

Owner decisions to surface: test GitHub App and sandbox repository (from 5B); live-provider run authorization and cap; Docker Engine in the lab (from 4C); credential storage library choice after license review; whether the agent may ever merge in the sandbox (proposal: no in Phase 6).

## 21. Completion and handoff report

`docs/planning/handoffs/<YYYY-MM-DD>-phase-6f-cli-e2e.md` from [TEMPLATE.md](../docs/planning/handoffs/TEMPLATE.md); update [current.md](../docs/planning/current.md) and [implementation-status.md](../docs/planning/implementation-status.md). Record the commit SHA tested, each RG and ADV row with label and result, measured NFRs, Mac memory measurements, lab commands and sanitized outputs (if run), evidence bundle digests, coverage gaps, owner decisions, PR URL, merge SHA and the next prompt (the Phase 6 gate session in the [overview](06-forgecore-ai-agents.md), Opus at `high`).

## 22. Session start instruction

> Read CLAUDE.md, prompts/SESSION-PROTOCOL.md, docs/planning/current.md, the latest handoff, prompts/06-forgecore-ai-agents.md and prompts/06f-cli-alpha-end-to-end.md completely. Execute only 6F (Forge CLI alpha with OIDC PKCE login, credential storage, json and ndjson output and stable exit codes; the end-to-end scoped issue to approved patch to tests to PR flow on the synthetic repository with real fail-fix-retest, app start, Playwright interaction, artifact capture, checkpoint and resume without duplicate mutations and correlated evidence with coverage gaps; and the adversarial suite: cancellation, provider failure, policy denial, path traversal, secret redaction, prompt injection, blocked egress, bounded output, cross-tenant isolation and budget exhaustion), label every result by environment, run lab cases only through ssh agentforge-lab with my approval, merge eligible in-scope PRs under the delivery policy, report results and stop at the 6F boundary. Mocked providers and mocked GitHub unless I authorize otherwise; no Coolify VPS access, paid resources, public deployment or real secrets.
