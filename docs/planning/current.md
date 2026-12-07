# Current state

| Field | Value |
|---|---|
| Last updated | 2026-12-07 (local Mac session, website Film V2 back-port) |
| Owner | Daniel Amoako Kodua (product owner), J-Wise Tech Solutions |
| Repository | Private [`officialjwise/AgentForge`](https://github.com/officialjwise/AgentForge), transferred from `J-Wise-Tech-Solutions/AgentForge` on 2026-12-07 ([ADR-0013](../adr/ADR-0013-repository-hosting-personal-account.md), DEC-OPS-02). J-Wise Tech Solutions remains the product owner |
| Current phase | **Between phases.** Phase 1A is merged; Phase 1B is **not started** and waits for Daniel |
| Phase status | 0B and 1A are **Implemented**: [PR #3](https://github.com/officialjwise/AgentForge/pull/3) merged as `7afebdb`, [PR #4](https://github.com/officialjwise/AgentForge/pull/4) (SRS 0.3 amendment) as `b6206a2` and [PR #5](https://github.com/officialjwise/AgentForge/pull/5) as `844ccf4`, each after every CI job passed on its exact head. Their owner gate reviews remain open |
| Previous phase | 1A, ForgeSensor portable core ([handoff](handoffs/2026-12-07-phase-1a-portable-core.md)); 0B ([handoff](handoffs/2026-12-07-phase-0b-engineering-foundation.md)); 0A, public website (merged through PR #1 `8f61f43` and PR #2 `fed0522`; deployed on Vercel from the separate repository `officialjwise/AgentForge-Web`, REC-0B-10) |
| Next phase | 1B, Linux eBPF process exec and exit adapter ([prompt](../../prompts/01b-linux-ebpf-process-events.md)), **not started**. It needs Daniel's go-ahead and his presence for every privileged lab step. It now branches from `main` |
| Latest handoff | [2026-12-07-website-film-v2-backport.md](handoffs/2026-12-07-website-film-v2-backport.md); before it [2026-12-07-repository-migration-reconciliation.md](handoffs/2026-12-07-repository-migration-reconciliation.md) |
| Evidence | Hosted CI runs: the migration handoff, section 3. Phase records: [1A](../evidence/phase-1a/README.md), [0B](../evidence/phase-0b/README.md), [0A](../evidence/phase-0a/README.md) |
| Related | [roadmap.md](roadmap.md), [implementation-status.md](implementation-status.md), [decisions.md](decisions.md), [PHASE-INDEX.md](../../prompts/PHASE-INDEX.md), [SESSION-PROTOCOL.md](../../prompts/SESSION-PROTOCOL.md) |

Status vocabulary follows [SESSION-PROTOCOL.md section 9.1](../../prompts/SESSION-PROTOCOL.md#91-update-planning-and-project-records): Planned, In progress, Implemented, Verified, Blocked.

## 1. What exists now

Everything below is on `main`.

- **Phase 0A:** a private pnpm monorepo with root standards, formatting and editor configuration; `packages/ui` (design tokens) and `apps/website` (the public website). Details: [docs/evidence/phase-0a/README.md](../evidence/phase-0a/README.md).
- **Phase 0B:** `packages/contracts` (sensor process event contract, fixtures, drift check with frozen snapshots); the native build foundation (CMake presets, vcpkg at a pinned baseline, clang-format and clang-tidy configuration, VS Code files); `scripts/verify-ebpf-env.sh` and the license check with their tests; CI jobs for the website, secret scan, licenses, native format, lint, Linux builds, sanitizers, integration compile and the script, all actions pinned by commit SHA.
- **Phase 1A:** `native/forge-sensor` with the six interfaces and portable implementations, wire layout v1 and a bounds-checked, allocation-free parser, normalizer, sequencer and tracker, bounded queue, two-thread pipeline, health snapshots and strict configuration; the separate mock library `agentforge::sensor_mock` with a deterministic fault plan; 164 native tests, three libFuzzer harnesses and microbenchmarks; process event contract 1.1 and health contract 1.0; CI jobs `native-fuzz-smoke` and `native-bench-build` and the portability check.
- **Requirements and records:** SRS-AF-001 version 0.4 on `main` (287 requirements: 236 FR, 51 NFR, including the ten approved SRS 0.3 collaboration requirements, DEC-0B-17; version 0.5 with 290 is in PR #7), threat model 0.4, ADR-0001 to ADR-0013, traceability matrix, operations and development guides, prompts for every phase.

Nothing else is implemented. There is no eBPF program, kernel collection, live evidence, service, database, model call, MCP server, infrastructure, billing, identity or deployment from this repository.

## 2. Migration closeout checklist

| Item | Status | Evidence |
|---|---|---|
| Repository private, origin updated, PRs #1 to #5 preserved | PASS | `gh repo view`: `officialjwise/AgentForge`, `PRIVATE`; local `origin` is `https://github.com/officialjwise/AgentForge.git` |
| Transfer recorded as an owner-approved decision | PASS | ADR-0013, DEC-OPS-02 |
| Branch protection | **Unavailable on the Free plan** (HTTP 403); temporary exception approved by Daniel | DEC-OPS-03; procedural enforcement in [SESSION-PROTOCOL.md section 8.3](../../prompts/SESSION-PROTOCOL.md#83-merge-procedure) |
| Hosted CI executes | PASS | First run started 2026-12-07 18:24 UTC after PR #3 was closed and reopened (DEC-OPS-04) |
| CI failures fixed in scope | PASS | REC-MIG-01 (ShellCheck 0.9.0, `760353c`), REC-MIG-02 (vcpkg pipe, `1e86e2b`) |
| PR #3, #4, #5 merged in order, each green on its exact head | PASS | `7afebdb`, `b6206a2`, `844ccf4`; conflicts of PR #5 resolved by keeping both sides (REC-MIG-04) |
| Active repository references reconciled; history kept | PASS | Reconciliation pull request; historical records unchanged (DEC-OPS-02) |
| Website back-port planned | PASS (plan only) | Section 3, step 2; migration handoff section 5 |
| Push-triggered `main` run for `844ccf4` | NOT RUN: GitHub created no run, probably because of the GitHub Actions incident of 2026-12-07 (REC-MIG-05) | Covered by the reconciliation pull request's run and its merge |

## 3. What happens next

1. **Owner settings review** (no code): the open decisions on Actions workflow permissions, third-party GitHub Apps, Dependabot alerts, the Actions allowance and spending limit, and the GitHub Pro upgrade for branch protection ([decisions.md](decisions.md#open-owner-decisions)).
2. **Website back-port: in review.** [PR #7](https://github.com/officialjwise/AgentForge/pull/7) brings Film V2 from `officialjwise/AgentForge-Web` `b89f042` (trailer `Mirror-Backport: AgentForge-Web@b89f042`), the film-toolchain license exceptions (DEC-WEB-01) and SRS 0.5 with FR-LIF-013, FR-WAP-005 and FR-WAP-006 (DEC-WEB-02). It stays open for Daniel's review (DEC-WEB-03); results in the [back-port handoff](handoffs/2026-12-07-website-film-v2-backport.md). After the merge, the mirror's `scripts/sync-guard.sh` must print `OK` against the merge commit (it already does against the PR head) and `apps/explainer` joins the mirror's sync paths.
3. **Phase 1B** ([prompts/01b-linux-ebpf-process-events.md](../../prompts/01b-linux-ebpf-process-events.md)) waits for Daniel. It branches from `main` and its pull request targets `main` (the stacked-branch exception ended, DEC-OPS-05). It is the first privileged lab work: each `sudo` step needs Daniel present. Start instruction: last section of the [1A handoff](handoffs/2026-12-07-phase-1a-portable-core.md), with `main` in place of the 1A tip.
4. **Owner gate reviews** for 0B and 1A and the other open items in [decisions.md](decisions.md#open-owner-decisions): FR-EVD-001's move to 2A (REC-0B-01), SRS approval (OD-01), the ADR statuses (including the ADR-0007 sequence addendum), whether the exec filename ever enters the contract (DEC-1A-03), powering off `agentforge-lab`, a dedicated secret scanner (AR-0B-01) and the macOS CI cadence.

## 4. Active blockers and constraints

| Item | Status | Next action |
|---|---|---|
| GitHub branch protection on `main` | Unavailable on the Free plan; **temporary exception** (DEC-OPS-03) | Procedural enforcement until Daniel upgrades to GitHub Pro; then protect `main` with the 13 CI jobs required. Nothing is bought on his behalf |
| Local working tree on Daniel's Mac | On `feat/website-film-v2-backport` (PR #7) at the end of the back-port session, clean. Daniel's Prettier reflow of `prompts/11a-design-system-forge-web.md` is saved as `stash@{0}` ("Owner 11a design-system edit before main sync"), untouched | Untouched by the session. PR #4 changed four lines of that file, so the reflow was made against the earlier text; Daniel decides whether to keep it (for example `git stash`, `git switch main`, `git pull`, `git stash pop`, then resolve). `.prettierignore` excludes `*.md`, so tooling does not need the reflow |
| Distributing an artifact that contains libvips (`@img/sharp-libvips-*`, LGPL-3.0-or-later) | Constraint attached to the approval (DEC-0B-14) | An LGPL compliance review before any such artifact goes to anyone outside J-Wise Tech Solutions |
| Mac sanitizer presets | Blocked (macOS 26.5.1 toolchain) | Recheck after the next macOS or Command Line Tools update; the lab and hosted CI cover sanitizers |
| Live kernel validation of AgentForge code | Not applicable yet: no BPF program exists | Phase 1B in the lab, with owner authorization for privileged steps |
| `agentforge-lab` power state | Running (`VBoxManage list runningvms`, 2026-12-07); not used by the migration session | Daniel decides when to power it off (`ssh -t agentforge-lab 'sudo poweroff'`, then `VBoxManage list runningvms`) |
| `--generate-vmlinux` in the lab | Not run; needs owner authorization | Phase 1B |
| Existing Coolify production VPS | Excluded; not accessed | None |

## 5. Open owner decisions

Tracked with recommendations in [decisions.md](decisions.md#open-owner-decisions). Resolved on 2026-12-07: the repository location (ADR-0013), the branch-protection exception (DEC-OPS-03), hosted CI (ended by the transfer), the Phase 1 plan (DEC-0B-15), the license exceptions (DEC-0B-14) and the stacked-branch exception (DEC-0B-16, now ended). Newly open: Actions workflow permissions, third-party GitHub App access, Dependabot alerts and secret scanning, and the Actions allowance and spending limit.
