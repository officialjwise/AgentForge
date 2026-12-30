# Contributing to AgentForge

AgentForge is private, proprietary software owned by J-Wise Tech Solutions. This guide is for **internal, authorized contributors only**.

## 1. Who may contribute

- Contributions are accepted only from people and sessions explicitly authorized by the owner (Daniel Amoako Kodua, J-Wise Tech Solutions).
- **Public contributions are not accepted.** There is no open-source license, no public issue tracker and no outside pull request process. Do not fork the repository outside the organization, mirror it, or publish any part of it.
- Claude Code sessions are authorized assistants working under the owner's direction, within the scope of the phase or subphase they were started for.
- All contributions become the property of J-Wise Tech Solutions under the terms in [LICENSE](LICENSE) and [LICENSING.md](LICENSING.md).
- Professional conduct expectations are in [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md).

## 2. Before you start

1. Read [CLAUDE.md](CLAUDE.md) (the engineering constitution) completely.
2. Read [prompts/SESSION-PROTOCOL.md](prompts/SESSION-PROTOCOL.md), [docs/planning/current.md](docs/planning/current.md), the latest handoff in [docs/planning/handoffs/](docs/planning/handoffs/README.md) and the prompt for the phase or subphase you are working on ([prompts/PHASE-INDEX.md](prompts/PHASE-INDEX.md)).
3. Inspect the real repository state: `git status`, current branch, existing files and installed tooling. Do not assume earlier prompts were followed exactly.
4. Work only inside the assigned phase or subphase. Never start the next phase automatically.
5. Set up your machine with [DEVELOPMENT.md](DEVELOPMENT.md).

## 3. Branches

Never commit directly to `main`. Create a branch from the current `main` for each coherent slice.

**Format:** `<type>/<short-kebab-case-description>`

| Type | Use for | Example |
|---|---|---|
| `feat/` | New capability | `feat/forgesensor-event-source` |
| `fix/` | Bug fix | `fix/website-mobile-nav-focus` |
| `docs/` | Documentation only | `docs/linux-validation-update` |
| `refactor/` | Behavior-preserving restructuring | `refactor/ui-token-exports` |
| `test/` | Tests only | `test/website-accessibility-checks` |
| `ci/` | CI workflow changes | `ci/linux-compile-only-job` |
| `build/` | Build system or dependency changes | `build/cmake-presets` |
| `perf/` | Performance work with measurements | `perf/sensor-ring-buffer` |
| `chore/` | Repository maintenance | `chore/engineering-foundation` |

Cloud Claude Code sessions may use the `claude/<generated-name>` branch the tool creates. Keep branch names short, lowercase and without personal data.

## 4. Commit messages

Use [Conventional Commits](https://www.conventionalcommits.org/en/v1.0.0/):

```text
<type>(<scope>): <summary in imperative mood, at most 72 characters, no trailing period>

<body: what changed and why, wrapped at about 72 characters>

Refs: <requirement IDs, for example FR-WEB-001, NFR-WEB-004>
```

- **Types:** `feat`, `fix`, `docs`, `style`, `refactor`, `perf`, `test`, `build`, `ci`, `chore`, `revert`.
- **Scopes** follow the module or area: `website`, `ui`, `docs`, `prompts`, `ci`, `repo`, `sensor`, `forensics`, `identity`, `runtime`, `terminal`, `mcp`, `git`, `policy`, `model-gateway`, `harness`, `memory`, `index`, `forgetest`, `browser`, `artifacts`, `agents`, `shield`, `deploy`, `observe`, `automation`, `cli`, `web`, `extension`, `ide`, `commerce`, `release`.
- **Breaking changes** use `!` after the scope and a `BREAKING CHANGE:` footer describing the migration.
- **Requirement IDs** use the SRS format (`FR-<AREA>-NNN`, `NFR-<AREA>-NNN`, `CON-NNN`) defined in [docs/srs/SRS-AF-001.md](docs/srs/SRS-AF-001.md).
- Keep attribution trailers that tooling adds (for example `Co-Authored-By`). Never put secrets, personal data or customer data in commit messages.

Examples:

```text
feat(website): add pricing comparison with planned-tier labels
fix(ui): raise muted text contrast in light theme to meet WCAG 2.2 AA
docs(operations): record lab cleanup checklist
```

## 5. Pull requests

1. Push your branch and open a PR against `main` (or the intended target branch).
2. Use the template in [.github/pull_request_template.md](.github/pull_request_template.md) and complete every section. If a section does not apply, write NOT APPLICABLE and say why.
3. Title the PR in Conventional Commit form. With squash merging, the PR title becomes the commit subject on `main`.
4. A PR description includes at least:
   - Phase or subphase ID and a summary of the slice.
   - Requirement IDs implemented or affected.
   - Exact commands run, their exit status and results, grouped by environment (macOS, Linux compile-only CI, authorized lab, cloud session), each labeled PASS, FAIL, BLOCKED, NOT RUN or NOT APPLICABLE.
   - Screenshots or artifact paths for UI changes.
   - Security, privacy and evidence impact.
   - Documentation, contract and traceability updates made.
   - Known limitations, untested paths, risks and the rollback approach.
5. Keep PRs reviewable: one coherent slice per PR. Split large work.
6. Ownership and required reviewers follow [.github/CODEOWNERS](.github/CODEOWNERS) and the branch protection rules configured by the owner. Do not change branch protection or repository settings.

## 6. Required checks

- The jobs in [.github/workflows/ci.yml](.github/workflows/ci.yml) that branch protection marks as required must pass for the exact head commit before merging.
- Run the local equivalents before pushing:

  ```bash
  pnpm check      # format check, lint, typecheck, unit tests, production build
  pnpm test:e2e   # Playwright checks, required for website and UI changes
  ```

- From Phase 0B onward, native, Python, Go and contract checks are added to CI as each language appears (build, format, lint, type checks, tests, sanitizers, contract drift, secret scanning, dependency and SBOM scanning, license inventory).
- Never weaken, skip or disable a check to make CI pass. If a check cannot run (missing tool, missing credential, no Linux capability), record it as BLOCKED with the reason and the reproducible command.

### Quality gates

**Definition of done** (from the constitution): acceptance criteria linked to requirements, a reviewable diff, tests run with real output, docs, contracts and ADRs updated, security and evidence implications assessed, backward compatibility and migrations checked, operations and rollback documented, and no unresolved critical findings except an explicitly approved risk acceptance. A feature is not complete because a UI exists.

| Gate type | Expectation |
|---|---|
| Per-language checks | Build, formatting, lint, type checks and tests for each language present |
| Contracts | Contract drift detection and cross-language compatibility tests |
| Supply chain | Secret scanning, dependency and SBOM scanning, license inventory |
| Native | Warnings as configured, sanitizers (ASan, UBSan, TSan) in separate jobs, fuzzing, real Linux integration only in the authorized lab |
| Web | Lint, typecheck, unit tests, production build, Playwright navigation, accessibility (target WCAG 2.2 AA) and screenshots at about 1440, 1024, 768 and 390 px |
| CI hygiene | Least-privilege workflow tokens, pinned trusted actions, safe handling of untrusted PR input |
| Evidence | Exact commands, exit codes, sanitized output and artifact paths recorded for every claim |

Validation results use exactly these labels: **PASS**, **FAIL**, **BLOCKED**, **NOT RUN**, **NOT APPLICABLE**. Mocked, compile-only and live lab results are always reported separately. No test count, benchmark, CI result, merge or deployment is ever reported without evidence.

## 7. Delivery and merge policy

This is the standing repository delivery and merge policy from [CLAUDE.md](CLAUDE.md) (revision 2.0) and the master initialization prompt.

**Standing authorization.** Daniel grants standing authorization to push feature branches, open pull requests and merge **all eligible AgentForge development PRs within the authorized session scope** into their intended target branches in `officialjwise/AgentForge`. This includes the initial cloud foundation PR and every later phase and subphase PR. A completed, eligible PR is not left open just to request another manual merge approval. Daniel reviews source and diffs during local development and can inspect merged history afterward.

**Before merging, every time:**

1. Inspect the actual PR diff, target branch, current head SHA, review state, merge conflicts and CI results for that exact revision.
2. Run the relevant available checks and confirm that required checks and repository-mandated approvals are satisfied for that exact head SHA.
3. Resolve in-scope findings, then rerun the checks.
4. Merge with a repository-permitted method. Prefer **squash** for a self-contained phase slice. Preserve provenance and meaningful commit messages.
5. Merge eligible PRs in dependency order.
6. Verify the resulting merge state and record the merge commit SHA.

**Auto-merge** may be enabled for eligible PRs that are waiting only on required checks, but a pending merge is reported as pending. **Never report a pending PR as merged.**

**Never:**

- Force-push or rewrite history.
- Self-approve a required independent review.
- Bypass branch protection, weaken checks or change protected branch settings.
- Merge unrelated or unverified third-party changes just because they are open (report them separately).
- Expose secrets or overwrite existing work.

**If blocked** by access, required reviews, CI, conflicts, security findings or unverified mandatory tests: leave the PR open, state the exact blocker and give the next action.

**After merging:** update status and handoff records, report each PR URL and its actual merge status and SHA, keep the local working tree intact, synchronize with the target branch only when safe, and **stop at the assigned phase boundary**. There is no automatic progression to a new phase.

**Limits of this authorization.** It covers development of AgentForge itself only. It does not grant production deployment, paid resources, public distribution, credential access or any access to the existing Coolify VPS. It does not give AgentForge's future agents blanket merge permission on customer repositories and does not weaken the product's own approval model for customer repositories.

## 8. Review and evidence rules

- **Real results only.** Report exact commands, exit codes and real output. Never fabricate a test count, coverage figure, benchmark, CI result, release, merge, deployment or security claim.
- **Result labels:** PASS, FAIL, BLOCKED, NOT RUN, NOT APPLICABLE. Mock or portable results, Linux compile-only results, environment inventory and live lab results are reported separately. A compile-only or mocked result is never presented as live kernel validation.
- **Lab results** record the commit SHA, architecture, kernel, toolchain versions, exact command, exit status and sanitized output, and follow [docs/operations/linux-validation.md](docs/operations/linux-validation.md).
- **Historical reference evidence** (the two owner-reported smoke tests of the out-of-repo eBPF experiment) is labeled as such and never counted as repository test evidence.
- **Independent review** is required for high-risk changes (security boundaries, evidence integrity, authorization, cryptography, deployment). An agent review supplements but never replaces a required human approval.
- **Status vocabulary** for features and gates: Planned, In progress, Implemented, Verified, Blocked.
- **Definition of done** follows [CLAUDE.md](CLAUDE.md) section 12: acceptance criteria linked to requirements, reviewable diff, tests run with real output, docs, contracts and ADRs updated, security and evidence implications assessed, compatibility and migration checked, operations and rollback documented, and no unresolved critical findings without an approved risk acceptance.

## 9. Documentation and traceability in the same change

Code and its documentation change together, in the same PR:

| If you change | Also update |
|---|---|
| Behavior or a capability | [docs/srs/SRS-AF-001.md](docs/srs/SRS-AF-001.md) (if requirements change) and [docs/traceability/matrix.md](docs/traceability/matrix.md) |
| An API, event or schema | Contracts, migrations and [docs/api/conventions.md](docs/api/conventions.md) where conventions change |
| An architectural decision | A new or updated ADR in [docs/adr/](docs/adr/README.md) |
| Security or trust boundaries | [docs/security/threat-model.md](docs/security/threat-model.md) and [docs/architecture/trust-domains.md](docs/architecture/trust-domains.md) |
| Module ownership or paths | [docs/architecture/module-map.md](docs/architecture/module-map.md) |
| Dependencies, fonts or assets | [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) and, for new license categories, [LICENSING.md](LICENSING.md) |
| Anything user-visible or notable | [CHANGELOG.md](CHANGELOG.md) |
| Phase status | [docs/planning/current.md](docs/planning/current.md), [docs/planning/implementation-status.md](docs/planning/implementation-status.md) and a handoff in [docs/planning/handoffs/](docs/planning/handoffs/README.md) |
| Linux lab procedure | [docs/operations/linux-validation.md](docs/operations/linux-validation.md) and [DEVELOPMENT.md](DEVELOPMENT.md) |

## 10. Secrets and sensitive data

- Never commit secrets, credentials, private keys, tokens, `.env` files or real customer data. Use `.env.example` with placeholders when a phase needs configuration.
- Never paste secrets into Claude Code, issues, PRs or chat.
- Use synthetic fixtures only. Redact terminal output, logs and screenshots before sharing.
- If a secret is exposed, follow [SECURITY.md](SECURITY.md) immediately.

## 11. Restricted actions

These always need separate, explicit owner approval and are never covered by the standing merge authorization:

- Any access to the existing Hostinger KVM 4 (Coolify) production server.
- Creating cloud resources, paid services, domains or any spending.
- Production or public deployments, public releases or publishing packages, extensions or binaries.
- Changing repository visibility, branch protection or organization settings.
- Live billing, payment provider accounts or real charges.
- Installing packages, upgrading the distribution or kernel, or restoring or deleting snapshots in the local Linux lab.
- Adopting copyleft, restrictive or paid dependencies (see [LICENSING.md](LICENSING.md)).
