# 5B: Git/GitHub MCP and GitHub App

| Field | Value |
|---|---|
| ID | 5B |
| Title | Git/GitHub MCP server and GitHub App: worktrees, branches, commits, PRs, checks, bound merges, verified webhooks, provenance |
| Status | **Planned** |
| Owner | Daniel Amoako Kodua (product owner), J-Wise Tech Solutions |
| Revision | 1.0, 2026-12-06 (aligned with CLAUDE.md Revision 2.0) |
| Parent phase | [Phase 5 overview and exit gate](05-forgemcp-git-infrastructure.md) |
| Prerequisites | 5A merged (policy, approvals, gateway). 4B and 4C merged (ForgeTerminal jobs and secret broker for workspace Git). 3B for webhook endpoint hosting and identities. |
| Estimated sessions | 2 to 3 (1: GitHub App token service, mocked GitHub, webhook ingestion; 2: workspace Git operations, PR and checks tools, merge binding, provenance; 3: sandbox integration if Daniel provides test App credentials) |
| Environment class | Local macOS with mocked GitHub; GitHub sandbox integration with an owner-created test App and synthetic repository (labeled); hosted CI with mocks only. No Linux lab. |

## Binding boundaries

- Never access the Hostinger KVM 4 / Coolify production VPS. No paid resources, no public deployment, no public webhook endpoint.
- Do not create GitHub Apps, repositories, rulesets or webhooks yourself. Daniel creates the test GitHub App (minimal permissions) and the dedicated synthetic sandbox repository (name to be decided, owner) and installs the App only on that repository. Never install it on `officialjwise/AgentForge` or any customer repository.
- The App private key and webhook secret are Daniel's secrets: they stay in ignored local files or the OS keychain, are never printed, logged, committed or pasted into chat.
- No fabricated results: PR URLs, check results and merge SHAs come only from actual mocked or sandbox responses, labeled accordingly.
- The product's agents never get blanket merge permission. The Claude Code development merge authorization for AgentForge itself is unrelated and does not apply here.

## 1. Objective and outcome

When 5B is done:

- A GitHub App token service creates App JWTs from the private key and requests installation tokens narrowed to specific repositories and permissions, cached until shortly before expiry and never exposed to models or logs. User identity (humans via OIDC) and App or agent identity are separate.
- Workspace Git operations run inside ForgeRuntime workspaces (4A/4B/4C): clone allowed repository and ref with hardened Git configuration, isolated worktree per task, task branch, reviewable commits with provenance trailers, push without force through a credential helper fed by the secret broker.
- The Git/GitHub MCP server (`mcp-servers/github`) exposes typed tools for issues, PRs, review comments, status checks, merge and branch cleanup, all governed by 5A policy; consequential tools require approval.
- Merges bind to the approved head SHA, base, merge method and a snapshot of required check results; the GitHub merge call passes the expected head SHA; races and unknown outcomes are reconciled; the resulting merge commit SHA and provider response are recorded. The agent identity cannot approve its own PR, cannot force-push, cannot bypass protected branches.
- Webhooks are verified with HMAC-SHA256 on the raw body, persisted before acknowledgement, deduplicated by delivery ID and processed idempotently.
- Pre-squash commit relationships are preserved in provenance records.
- All of this passes against a mocked GitHub API in CI, and separately (labeled) against the GitHub sandbox when Daniel provides credentials.

## 2. Dependency graph and repository prerequisites

```mermaid
flowchart LR
  A5["5A Policy, approvals, gateway"] --> T["5B.1 App token service and mocked GitHub"]
  T --> W["5B.2 Webhook ingestion (verify, persist, dedupe)"]
  R4["4B/4C ForgeTerminal and secret broker"] --> G["5B.3 Workspace Git: clone, worktree, branch, commit, push"]
  T --> G
  G --> P["5B.4 PR, comments, checks tools"]
  P --> M["5B.5 Bound merge, reconciliation, provenance"]
  M --> S["5B.6 Sandbox integration (owner credentials)"]
  S --> N5C["5C Connectors"]
```

Verify before starting:

- 5A gateway, registry, approvals and execution grants on `main`; 4C secret broker supports on-demand helper delivery.
- GitHub documentation at implementation time for: App authentication (JWT claims and lifetime), installation access tokens (narrowing `repositories` and `permissions`, expiry), the pull request merge endpoint (the `sha` parameter that must match the head, merge methods, conflict responses), checks and commit status APIs, rulesets and branch protection read access, webhook signature header `X-Hub-Signature-256`, delivery headers, payload size cap and redelivery semantics. Record the exact URLs and dates read.
- Whether Daniel has created the test App and sandbox repository; if not, run mocks only and mark sandbox items NOT RUN.
- Whether a webhook forwarding method to the Mac is approved; if not, use signed fixtures and API polling.

## 3. Mandatory reading

[CLAUDE.md](../CLAUDE.md) section 7 (Git/GitHub integration paragraph in full), section 6 (signed webhooks, replay windows, delivery IDs, persist before ack), section 5 (tools, never replay consequential operations blindly), section 8 (provenance) and section 12; [SESSION-PROTOCOL.md](SESSION-PROTOCOL.md); [MODEL-STRATEGY.md](MODEL-STRATEGY.md); [docs/planning/current.md](../docs/planning/current.md); latest handoff; [Phase 5 overview](05-forgemcp-git-infrastructure.md); [5A](05a-policy-approval-mcp-gateway.md); [04b](04b-forgeterminal-execution.md); [04c](04c-container-isolation-egress.md); [docs/security/threat-model.md](../docs/security/threat-model.md); [ADR-0007](../docs/adr/ADR-0007-evidence-semantics-and-integrity.md); SRS GIT, MCP, POL, EVD sections.

## 4. Claude Code model and effort

| Item | Recommendation |
|---|---|
| Model | `opus` |
| Effort | `high` |
| Reason | External API integration with TOCTOU-sensitive merge logic, webhook security and provenance. |
| Lower-cost alternative | `sonnet` at `high` for mocked GitHub fixtures, PR body templates and documentation. |
| Escalation triggers | Any path that merges without the expected head SHA or checks, accepts an unsigned webhook, or exposes a token: raise to `xhigh`; `fable` (`/model fable`) for a focused review if the design is disputed. |
| Start | `claude --model opus --effort high` or `/model opus`, `/effort high`. |

`opus` needs Claude Code v2.1.280+. Confirm in `/model`. [MODEL-STRATEGY.md](MODEL-STRATEGY.md) wins if newer.

## 5. Environment and tooling matrix

| Item | Environment | Notes |
|---|---|---|
| GitHub REST client | macOS, CI | Candidate Octokit packages (MIT) or a minimal typed fetch client; pin versions |
| App JWT signing | macOS | Node `crypto` or `jose`; private key from ignored file or keychain |
| Mock GitHub server | macOS, CI | Local fake implementing the endpoints used, validated against GitHub's published REST description where licensing allows |
| Git in workspaces | ForgeRuntime local backend (macOS) or Docker backend | Git version recorded per run |
| Webhook delivery | Signed fixtures (default); owner-approved forwarding for live tests | Live delivery NOT RUN unless approved |
| Linux lab | Not required | Isolation already covered in 4C |

## 6. Scope and explicit exclusions

In scope: token service; mocked GitHub; webhook endpoint and ingestion; workspace Git tools; GitHub tools (repository creation, issues read, search and creation, PR create, update, get, list commits, comment, review comment, request reviewers, checks and statuses read, merge, branch cleanup); merge binding and reconciliation; provenance records; sandbox test plan.

Excluded: other Git providers; GitHub Actions workflow authoring or triggering (Phase 9); repository administration (rulesets, protection changes, webhooks configuration) by the product (never automated here); approving PRs by the agent (forbidden); force-push (disabled; would need explicit elevated approval design and ADR if ever enabled); automations triggered by webhooks (Phase 10 consumes the ingestion built here); commit signing with Sigstore (Phase 9 evaluates).

## 7. Architecture and module boundaries

```text
mcp-servers/github/                      # @agentforge/mcp-server-github (stdio, launched by the gateway)
  src/tools/git-local.ts                 # git.* tools executed as ForgeRuntime jobs (argv), never raw shell
  src/tools/issues.ts  pulls.ts  checks.ts  merge.ts  branches.ts
  src/github/client.ts                   # typed REST client, rate-limit aware
  src/provenance/                        # pre-squash commit capture, provenance records
  test/mock-github/                      # fake server and fixtures
services/api-gateway/src/modules/github/ # token service and webhook ingestion (control plane)
  app-auth.service.ts                    # App JWT, installation tokens, cache, narrowing
  webhooks.controller.ts                 # POST /v1/integrations/github/webhooks (raw body)
  webhooks.service.ts                    # verify, persist, dedupe, enqueue via outbox
  migrations/                            # github schema
```

Token flow: the GitHub MCP server requests a narrowed installation token from the control-plane token service using its service identity; tokens are held in memory only. For workspace Git operations, the secret broker (4C) obtains a narrowed token (contents scope for one repository) and serves it to Git through the credential helper in the container; the model never sees it; the redactor knows it.

Hardened Git invocation for every workspace Git command (argv form):

```text
git -c core.hooksPath=/dev/null -c core.fsmonitor=false -c protocol.file.allow=never \
    -c protocol.ext.allow=never -c submodule.recurse=false -c transfer.fsckObjects=true \
    -c credential.helper=<forge helper> -c safe.directory=<workspace path> <subcommand> ...
```

Clones use `--no-recurse-submodules`; repository-local configuration that sets hooks, filters, `fsmonitor` or alternate helpers is ignored or rejected; LFS and submodules are opt-in by policy.

```mermaid
sequenceDiagram
  participant H as "ForgeHarness / CLI"
  participant G as "mcp-gateway"
  participant P as "Policy service"
  participant M as "mcp-servers/github"
  participant GH as "GitHub API"
  H->>G: "github.pr.merge(repo, pr, expected_head_sha, method)"
  G->>P: "decide -> require_approval (binding includes head SHA, base SHA, method, checks snapshot hash)"
  Note over P: "Human approver (not the agent identity) approves with MFA if required"
  H->>G: "invoke again with approval_id"
  G->>P: "authorizeExecution: re-evaluate, recompute binding, consume nonce"
  G->>M: "execute with grant"
  M->>GH: "GET PR: verify head SHA, base, mergeable state"
  M->>GH: "GET check runs and statuses for head SHA: verify required set all success"
  M->>GH: "PUT merge with sha=expected_head_sha, merge_method"
  GH-->>M: "merged, merge commit SHA (or 405/409 conflict)"
  M->>GH: "GET PR to confirm merged state and merge_commit_sha"
  M-->>G: "result + provenance record (pre-squash commits -> merge commit)"
```

## 8. Requirements

Map to FR-GIT-*, NFR-GIT-*, FR-MCP-*, FR-POL-*, FR-EVD-*, FR-SEC-*.

Functional:

| Local ID | Requirement |
|---|---|
| 5B-F01 | App JWTs are short-lived (lifetime within GitHub's documented maximum, with clock-skew backdating as documented); installation tokens are requested with explicit `repositories` and minimal `permissions` for the task and cached until 5 minutes before expiry. |
| 5B-F02 | Tokens never appear in tool results, logs, events, errors or workspace files outside the helper path; redaction registration is mandatory. |
| 5B-F03 | Clone only repositories and refs allowed by the project configuration and policy, into the run's workspace, with hardened Git configuration; record remote URL (without credentials), ref, resolved commit SHA and Git version. |
| 5B-F04 | One worktree per task (`git worktree add -b <branch> <path> <base-sha>`); branch names follow a configurable prefix (default `agentforge/<run-short-id>/<slug>`), validated against Git ref rules; cleanup removes worktrees and local branches. |
| 5B-F05 | Commits: authored by the configured agent identity (from App configuration; never a human's identity), with trailers `AgentForge-Run`, `AgentForge-Attempt`, `AgentForge-Requirements` (requirement IDs) and `AgentForge-Evidence` (evidence reference). Commits contain only reviewed workspace changes; empty commits are rejected. |
| 5B-F06 | Push: refspec constructed by the tool without `+` and without `--force` or `--force-with-lease`; pushing to protected or default branches is denied by policy; the sandbox repository is expected to have a ruleset blocking force pushes and deletions on all branches (documented requirement for Daniel's setup, verified read-only when the App has permission, otherwise recorded as not verified). |
| 5B-F07 | Issues: create after review, read and search within installed repositories; results marked untrusted. |
| 5B-F08 | PRs: create (draft by default) and update with a body template containing requirement IDs, test results (actual, with environment labels, or "not run"), risk notes, provenance (run ID, attempt, evidence links) and a statement that the PR was produced by an agent; list commits; comment; review comments on lines; request reviewers. |
| 5B-F09 | Checks: read check runs and commit statuses for a specific SHA; compute a checks snapshot (name, conclusion, app, completed time) and its hash. |
| 5B-F10 | Merge: always `require_approval`; binding includes repository, PR number, expected head SHA, base ref and base SHA, merge method (must be allowed by the repository), required checks list and checks snapshot hash. Before calling merge: re-fetch PR and checks; any difference denies with `MERGE_PRECONDITION_CHANGED`. The merge call passes `sha = expected_head_sha`. |
| 5B-F11 | Reviews: the agent identity cannot submit an approving review on any PR; policy denies; tests prove it. Required human reviews are enforced by GitHub protections and by policy (`approver_count`). |
| 5B-F12 | Unknown outcomes: on timeout or 5xx during merge or PR creation, query state (PR merged? PR exists for branch?) before any retry; never blind retry. Record the resolution. |
| 5B-F13 | Provenance: before a squash or rebase merge, capture the PR's commits (SHA, tree, parents, author, committer, message digest, signature verification state); after merge, record merge commit SHA and provider response; emit `derived_from` relationships from the merge commit to each pre-squash commit and `generated` relationships from the run attempt to commits it created. |
| 5B-F14 | Branch cleanup: delete only agent-created branches after merge or abandonment, with approval per policy; never delete default or protected branches. |
| 5B-F15 | Webhooks: endpoint reads the raw body (size cap per GitHub's documented maximum), verifies `X-Hub-Signature-256` (HMAC-SHA256, constant-time comparison) before parsing; rejects missing or invalid signatures with 401 without processing; persists delivery (delivery ID, event, hook ID, installation, received time, payload digest, minimized payload) before returning 2xx; unique constraint on delivery ID makes duplicates a no-op; processing happens asynchronously through the outbox and inbox; respond well within GitHub's delivery timeout. |
| 5B-F16 | Webhook payload content (issue bodies, comments) is untrusted data; never executed or treated as instructions. |
| 5B-F17 | Rate limits: honour GitHub rate-limit headers; back off; surface `RATE_LIMITED` with reset time. |
| 5B-F18 | Repository creation (`github.repo.create`, FR-GIT-006): owner (personal or organization) the installation or a dedicated narrowly scoped grant may create under, name, description, visibility private by default; public only after a separate disclosure confirmation; approval and reconciliation as in 5D; no code is uploaded by creation; installation access rechecked afterwards. |
| 5B-F19 | Issue creation (`github.issue.create`, FR-GIT-007): exact destination, title, body, labels and assignees reviewed and approved; permission checked before dispatch; the issue URL returned; duplicate submission reconciled, never repeated. |

Nonfunctional:

| Local ID | Target |
|---|---|
| 5B-N01 | Webhook verification and persistence p95 under 100 ms for a 100 KiB payload locally. |
| 5B-N02 | Webhook suite: invalid signature, missing signature, wrong secret, body modified by one byte, duplicate delivery ID (processed once), oversize, malformed JSON after valid signature: 100 percent handled as specified. |
| 5B-N03 | Merge binding suite (mocked): head SHA moved after approval, base moved, check turned red, check added to required set, method not allowed, approval reused, agent approves own PR, force-push attempt: 100 percent denied. |
| 5B-N04 | Token leak test: run the full mocked flow with a canary token; zero occurrences in logs, events, tool results and stored artifacts. |
| 5B-N05 | Hardened Git test: a malicious fixture repository with hooks, `core.fsmonitor`, a `file://` submodule and an `ext::` URL executes none of them during clone, checkout, commit and push (verified by marker files). |

## 9. Contracts, domain model, serialization and versioning

Tables (`github` schema; tenant RLS):

```text
app_installations(id, tenant_id, github_installation_id, account_login, repositories jsonb, created_at)
repo_bindings(id, tenant_id, project_id, installation_id, owner, name, default_branch,
              allowed_refs text[], required_checks text[], merge_methods text[])
webhook_deliveries(delivery_id PRIMARY KEY, tenant_id NULL, event, action NULL, hook_id,
                   installation_id NULL, payload_sha256, payload_min jsonb, received_at, processed_at NULL,
                   processing_error NULL)
git_provenance(id, tenant_id, run_id, attempt_id, repo, pr_number NULL, kind, commit_sha,
               tree_sha, parent_shas text[], author, committer, message_sha256, verified bool NULL,
               merge_commit_sha NULL, provider_response jsonb NULL, created_at)
```

Tool schemas (JSON Schema, pinned in the 5A registry): `git.status`, `git.diff`, `git.create_branch`, `git.commit`, `git.push`, `github.repo.create`, `github.issue.create`, `github.issue.get`, `github.issue.search`, `github.pr.create`, `github.pr.update`, `github.pr.get`, `github.pr.list_commits`, `github.pr.comment`, `github.pr.review_comment`, `github.pr.request_reviewers`, `github.checks.get`, `github.pr.merge`, `github.branch.delete`. Risk classes: read tools `read_only`; local commits `workspace_write`; push, repository and issue creation, PR create and update, comments `external_side_effect`; merge and branch delete `destructive` (approval always).

Events: `github.webhook.received.v1`, `git.commit.created.v1`, `github.pr.opened.v1`, `github.pr.merged.v1` (with merge commit SHA and pre-squash list digest).

Versioning: tool schemas versioned; any change requires re-pinning (5A drift rules).

## 10. Security, privacy and trust boundaries

| STRIDE | Threat | Control and test |
|---|---|---|
| Spoofing | Forged webhook | HMAC verification before parsing; tests (5B-N02) |
| Spoofing | Agent acting as a human reviewer | Separate identities; approving review denied; test |
| Tampering | Head moved between approval and merge (TOCTOU) | Binding includes head SHA; merge passes `sha`; re-fetch before merge; tests |
| Tampering | Malicious repository config executes code | Hardened Git configuration; test (5B-N05) |
| Repudiation | Disputed merge | Provenance record with approval, decision, provider response and merge SHA |
| Information disclosure | Token exposure | Helper delivery, redaction, canary test (5B-N04) |
| Information disclosure | Over-broad installation token | Narrowed repositories and permissions per task |
| Denial of service | Webhook floods | Size cap, fast persist, async processing, rate limits |
| Elevation | Force-push or protected-branch writes | No force refspecs, policy denial, server-side rulesets; tests |
| Elevation | Prompt injection in issues or PR comments | Untrusted markers; policy independent of content |

## 11. Evidence, audit and forensic impacts

Git and GitHub activity becomes evidence linked to runs: clone source and resolved SHA, commits created with trailers, push results, PR numbers, check snapshots and hashes, approvals, merge commit SHA, provider responses, webhook delivery IDs and digests, pre-squash commit relationships. GitHub's own audit data is an independent source to correlate later (Phase 8 and 9); Phase 5 records the identifiers needed for that correlation.

## 12. Ordered implementation steps

1. Inspect prerequisites and current GitHub documentation; record URLs and dates; plan in `docs/planning/current.md`.
2. ADR: GitHub App permission set, token narrowing, agent commit identity, webhook ingestion design, merge binding.
3. Build the mock GitHub server and fixtures first (including a malicious repository fixture).
4. Implement the token service and its tests (no real key in tests: generate a throwaway key per test run).
5. Implement webhook ingestion with raw-body verification, persistence, dedupe and outbox processing.
6. Implement workspace Git tools as ForgeRuntime argv jobs with hardened configuration and the credential helper.
7. Implement PR, comment, checks and branch tools with policy risk classes and registry pins.
8. Implement merge with binding, re-fetch, `sha` precondition, reconciliation and provenance.
9. Run the full mocked flow end to end through the gateway with approvals.
10. If Daniel provided sandbox credentials: run the sandbox suite against the synthetic repository; record actual PR URLs and SHAs; clean up branches.
11. CI (mocks only), docs, traceability; open PR.

## 13. Error handling, retries, idempotency, concurrency, performance and recovery

- Idempotency keys for push, PR create and merge; PR create checks for an existing open PR from the branch before creating.
- Retries only for reads and for writes proven not applied (via state query).
- Concurrency: one merge per PR at a time (row lock on a merge intent record).
- Installation token refresh races: single-flight per installation and permission set.
- Webhook processing failures go to dead-letter after bounded retries with the delivery retained for replay by an operator.

## 14. Test plan

| Level | Tests | Label |
|---|---|---|
| Unit | Token narrowing, JWT claims, branch name validation, refspec construction, PR body template, checks snapshot hashing, signature verification | macOS, CI |
| Integration (mocked GitHub) | Full flow: clone, worktree, branch, commit, push, PR, comment, checks, approval, merge with binding, provenance; reconciliation after injected timeouts | macOS, CI |
| Security | 5B-N02 to 5B-N05 suites | macOS, CI |
| Sandbox | Same flow against the synthetic repository using Daniel's test App; force-push attempt rejected by ruleset; agent approval attempt denied by policy | **GitHub sandbox**, local only, labeled; NOT RUN without credentials |

## 15. Reproducible commands (placeholders until code exists)

```bash
pnpm install --frozen-lockfile
docker compose -f infrastructure/docker/compose.dev.yaml up -d postgres nats
pnpm --filter @agentforge/api-gateway db:migrate
pnpm --filter @agentforge/api-gateway test -- github
pnpm --filter @agentforge/mcp-server-github test
pnpm --filter @agentforge/mcp-server-github test:security
# Sandbox (only with owner-provided credentials in ignored config):
AGENTFORGE_GITHUB_SANDBOX_CONFIG=.local/github-sandbox.json pnpm --filter @agentforge/mcp-server-github test:sandbox
pnpm check
```

The `.local/` directory must be ignored by Git; verify `.gitignore` before creating it.

## 16. CI, documentation and traceability updates

CI: mocked suites and security suites required; sandbox suite excluded from hosted CI unless Daniel approves repository secrets for a dedicated test App. Docs: `docs/architecture/trust-domains.md` (GitHub App identity), `docs/security/threat-model.md`, `docs/api/conventions.md` (webhook endpoint), `DEVELOPMENT.md` (sandbox setup steps for Daniel, no secrets), `docs/traceability/matrix.md`, `THIRD_PARTY_NOTICES.md`, `CHANGELOG.md`, ADRs, planning records.

## 17. Acceptance criteria and definition of done

- **FR-GIT-006.** Support Create a new repository, Connect an existing repository and Start without a repository from [project setup](../docs/planning/handoffs/phase-3d-plugins-and-repositories.md). Allow linking later. Show authorized owner, name, description and visibility. Default to private. Public requires a separate disclosure confirmation. Verify personal or organization creation authority before dispatch. Use a dedicated narrowly scoped grant if the installation lacks creation rights. Refuse when unavailable. Recheck installation access after creation. Creation alone never uploads code.
- **FR-GIT-007.** Preview the exact issue destination, title, body, assignees and labels. Check permissions and return the issue URL on success. Both creation tools enforce [5D](05d-connectors-and-plugins.md) approval and reconciliation. Test replay, denied access, wrong tenant, collision, lost reply and partial connection. Use mocks until a separate sandbox authorization covers the specific write and visibility.


- [ ] 5B-F01 to 5B-F19 implemented with tests; 5B-N01 to 5B-N05 measured.
- [ ] Mocked end-to-end flow passes including bound merge and provenance.
- [ ] Merge binding and webhook suites 100 percent as specified.
- [ ] Sandbox suite PASS with recorded actual URLs and SHAs, or NOT RUN or BLOCKED with reason.
- [ ] No token appears anywhere outside the helper (canary test).
- [ ] Docs, ADRs, traceability updated; CI green; PR merged or blocker reported.

## 18. Review, rollback and known limitations

Review focus: raw-body handling before JSON parsing, constant-time comparison, binding contents, re-fetch logic, reconciliation, Git hardening flags, redaction. Rollback: revert PR; Daniel can uninstall the test App. Known limitations: GitHub only; live webhooks need an approved forwarding method; commit signing not yet implemented; checks snapshot reflects the moment of re-fetch (GitHub enforces protections server-side as the final gate).

## 19. Owner decisions to surface

Test GitHub App creation, its permission set and the synthetic sandbox repository name (to be decided, owner); webhook forwarding method for local tests (to be decided, owner); agent commit identity display name and email (to be decided, owner).

## 20. Git delivery

Branch `feat/git-github-app`. PR template with results labeled mock and sandbox. Delivery policy for this AgentForge PR: inspect actual diff, target, head SHA, reviews, conflicts and CI for that revision; run checks; prefer squash; verify the merge and record its SHA. No force-push, history rewrite, self-approval, protection bypass or weakened checks; if blocked, leave open and report. Never report a pending PR as merged. Stop at the 5B boundary.

## 21. Completion and handoff report

`docs/planning/handoffs/<YYYY-MM-DD>-phase-5b-git-github.md` from [TEMPLATE.md](../docs/planning/handoffs/TEMPLATE.md); update [current.md](../docs/planning/current.md) and [implementation-status.md](../docs/planning/implementation-status.md). Include GitHub docs consulted with dates, App permission set, suite results by label, sandbox PR URLs and merge SHAs if run, owner decisions, PR URL and merge SHA of this slice, and next prompt [5C](05c-build-database-evidence-connectors.md) with model and effort.

## 22. Session start instruction

> Read CLAUDE.md, prompts/SESSION-PROTOCOL.md, docs/planning/current.md, the latest handoff, prompts/05-forgemcp-git-infrastructure.md and prompts/05b-git-github-app.md completely. Execute only 5B (GitHub App with short-lived narrowed installation tokens, hardened workspace Git with worktrees, branches and commits, PR and checks tools, merges bound to the expected head SHA and required checks, no force-push or self-approval, verified and deduplicated webhooks, pre-squash provenance) against mocked GitHub, and against my synthetic sandbox repository only if I have provided test App credentials, validate and document actual results by label, merge eligible in-scope PRs under the delivery policy, report results and stop at the 5B boundary. No Coolify VPS access, paid resources, public deployment or real secrets in Git.
