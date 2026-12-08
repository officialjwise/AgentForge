# Current state

| Field | Value |
|---|---|
| Last updated | 2026-12-08 (local Mac session, Phase 1B ForgeSensor Linux eBPF process events) |
| Owner | Daniel Amoako Kodua (product owner), J-Wise Tech Solutions |
| Repository | Private [`officialjwise/AgentForge`](https://github.com/officialjwise/AgentForge), transferred from `J-Wise-Tech-Solutions/AgentForge` on 2026-12-07 ([ADR-0013](../adr/ADR-0013-repository-hosting-personal-account.md), DEC-OPS-02). J-Wise Tech Solutions remains the product owner |
| Current phase | **Between phases.** 1B, ForgeSensor Linux eBPF process exec and exit, is merged ([PR #9](https://github.com/officialjwise/AgentForge/pull/9), `b12f764`) and awaits Daniel's gate review. Phase 1C is **not started** and waits for Daniel |
| Phase status | 0B and 1A **Verified** (owner-accepted 2026-12-07, DEC-1B-05). 1B **Implemented**: [PR #9](https://github.com/officialjwise/AgentForge/pull/9) merged as `b12f764` (merge commit, 2026-12-08 05:56 UTC) after all 13 CI jobs passed on its exact head `9834f6f` (run 47996836077). Six automated live runs at `8e0857a` and Daniel's two-terminal demonstration at `070ffd5` PASS on `6.8.0-155-generic` `aarch64` (DEC-1B-13); x86-64 live BLOCKED (OD-05). Verified after Daniel's gate review |
| Previous phase | 1A, ForgeSensor portable core ([handoff](handoffs/2026-12-07-phase-1a-portable-core.md)); 0B ([handoff](handoffs/2026-12-07-phase-0b-engineering-foundation.md)); 0A, public website (deployed on Vercel from `officialjwise/AgentForge-Web`, REC-0B-10); website Film V2 back-port (PR #7 `2996eb0`) |
| Next phase | 1C, scoped file and network metadata ([prompt](../../prompts/01c-file-network-metadata.md)), **not started**: it needs Daniel's go-ahead and his presence for every privileged lab step |
| Latest handoff | [2026-12-08-phase-1b-ebpf-exec-exit.md](handoffs/2026-12-08-phase-1b-ebpf-exec-exit.md); before it [2026-12-07-website-film-v2-backport.md](handoffs/2026-12-07-website-film-v2-backport.md) |
| Evidence | Phase records: [1B](../evidence/phase-1b/README.md), [1A](../evidence/phase-1a/README.md), [0B](../evidence/phase-0b/README.md), [0A](../evidence/phase-0a/README.md). Hosted CI runs: the migration handoff, section 3, and each phase handoff |
| Related | [roadmap.md](roadmap.md), [implementation-status.md](implementation-status.md), [decisions.md](decisions.md), [deferred-capabilities.md](deferred-capabilities.md), [PHASE-INDEX.md](../../prompts/PHASE-INDEX.md), [SESSION-PROTOCOL.md](../../prompts/SESSION-PROTOCOL.md) |

Status vocabulary follows [SESSION-PROTOCOL.md section 9.1](../../prompts/SESSION-PROTOCOL.md#91-update-planning-and-project-records): Planned, In progress, Implemented, Verified, Blocked.

## 1. What exists now

Everything below is on `main`.

- **Phase 0A:** a private pnpm monorepo with root standards, formatting and editor configuration; `packages/ui` (design tokens) and `apps/website` (the public website). Details: [docs/evidence/phase-0a/README.md](../evidence/phase-0a/README.md).
- **Phase 0B:** `packages/contracts` (sensor process event contract, fixtures, drift check with frozen snapshots); the native build foundation (CMake presets, vcpkg at a pinned baseline, clang-format and clang-tidy configuration, VS Code files); `scripts/verify-ebpf-env.sh` and the license check with their tests; CI jobs for the website, secret scan, licenses, native format, lint, Linux builds, sanitizers, integration compile and the script, all actions pinned by commit SHA.
- **Phase 1A:** `native/forge-sensor` with the six interfaces and portable implementations, wire layout v1 and a bounds-checked, allocation-free parser, normalizer, sequencer and tracker, bounded queue, two-thread pipeline, health snapshots and strict configuration; the separate mock library `agentforge::sensor_mock` with a deterministic fault plan; 164 native tests, three libFuzzer harnesses and microbenchmarks; process event contract 1.1 and health contract 1.0; CI jobs `native-fuzz-smoke` and `native-bench-build` and the portability check.
- **Website back-port (Film V2):** `apps/explainer` (the Remotion source of the product film, audio and narration scripts, narration clips) and the homepage film section, media, product routes `deploy`, `integrations` and `projects`, and the deferred homepage demos in `apps/website`, from `officialjwise/AgentForge-Web` `b89f042`; film-toolchain license exceptions and the fail-closed `declared` license list (DEC-WEB-01, REC-WEB-01). Film V2 is owner-approved (DEC-WEB-04). The masters stay outside Git.
- **Phase 1B (PR #9, `b12f764`):** restricted C CO-RE programs on `tp_btf/sched_process_exec` and `tp_btf/sched_process_exit` (ring buffer, cgroup allowlist filtered in the kernel, per-CPU loss counters and `kernel_seq`); `LibbpfProcessSource` (fails closed on a required hook, reports every hook, accounts kernel and delivery loss, detaches through RAII), `LinuxClock` and capability reading; the lab tool `forge_sensor_smoke`, the checker, harness and probe; capability report 1.0 and health 1.1 contracts; CI job `native-ebpf-compile`; ADR-0014 (CAP_BPF and CAP_PERFMON only). Live on the lab kernel: exec and exit with PID, start time, parent, UID, cgroup, `comm` and exit status, zero loss in normal runs and counted loss under overflow, fail-closed start, clean detach after every run. Details: [Phase 1B evidence](../evidence/phase-1b/README.md).
- **Requirements and records:** SRS-AF-001 version 0.5 (290 requirements: 239 FR, 51 NFR, including the ten approved SRS 0.3 collaboration requirements, DEC-0B-17; version 0.5 with 290 merged through PR #7: FR-LIF-013, FR-WAP-005 and FR-WAP-006, named in prompts 07d and 11a), threat model 0.4, ADR-0001 to ADR-0013, traceability matrix, operations and development guides, prompts for every phase.

Nothing else is implemented. Kernel collection covers process exec and exit on the lab kernel only; there is no file or network collection, transport, spool, signed evidence, service, database, model call, MCP server, infrastructure, billing, identity or deployment from this repository. Sensor output is not yet forensic evidence: integrity, custody and ingestion arrive in Phase 2.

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
| Website back-port planned | PASS (plan only); executed and merged as `2996eb0` | Section 3, step 2; [back-port handoff](handoffs/2026-12-07-website-film-v2-backport.md) |
| Push-triggered `main` run for `844ccf4` | NOT RUN: GitHub created no run, probably because of the GitHub Actions incident of 2026-12-07 (REC-MIG-05) | Covered by the reconciliation pull request's run and its merge |

## 3. What happens next

1. **Owner settings review** (no code): the open decisions on Actions workflow permissions, third-party GitHub Apps, Dependabot alerts, the Actions allowance and spending limit, and the GitHub Pro upgrade for branch protection ([decisions.md](decisions.md#open-owner-decisions)).
2. **Website back-port: done.** [PR #7](https://github.com/officialjwise/AgentForge/pull/7) merged as `2996eb0` (merge commit, 2026-12-07 22:11 UTC) after all 13 CI jobs passed on its exact head `6eb57c4` (run 47928606893). The mirror's `scripts/sync-guard.sh` prints `OK (2996eb0…; back-port trailer: yes)`; the mirror's sync path list includes `apps/explainer` ([AgentForge-Web PR #4](https://github.com/officialjwise/AgentForge-Web/pull/4), `24e8dd8`; nothing deployed). Before the next actual mirror sync: the lockfile's `packages/contracts` importer and this repository's native CI jobs need handling in the mirror (back-port handoff, second addendum).
3. **Phase 1B closeout: done.** [PR #9](https://github.com/officialjwise/AgentForge/pull/9) merged as `b12f764` after all 13 CI jobs passed on its exact head `9834f6f` (run 47996836077); the closeout records pull request set the merge SHA in the handoff, the matrix, `implementation-status.md` and PHASE-INDEX. Evidence: [Phase 1B evidence](../evidence/phase-1b/README.md); handoff: [2026-12-08-phase-1b-ebpf-exec-exit.md](handoffs/2026-12-08-phase-1b-ebpf-exec-exit.md).
4. **Owner gate review of 1B** and the items it raised ([decisions.md](decisions.md#open-owner-decisions)): accept ADR-0014 and ADR-0008, the x86-64 live environment (OD-05; 1B closes with it BLOCKED), sensor health while starting, the UTC bound on the lab guest, the eBPF license review (OD-06), whether the exec filename ever enters the contract (before 1C), and powering off `agentforge-lab`.
5. **Phase 1C** ([prompts/01c-file-network-metadata.md](../../prompts/01c-file-network-metadata.md)) is **not started**. It waits for Daniel's go-ahead after the 1B gate review; start instruction: last section of the [1B handoff](handoffs/2026-12-08-phase-1b-ebpf-exec-exit.md).
6. Standing items: owner settings review (Actions permissions, third-party GitHub Apps, Dependabot alerts, Actions allowance, GitHub Pro for branch protection), SRS approval (OD-01), FR-EVD-001's move to 2A (REC-0B-01), a dedicated secret scanner (AR-0B-01), the macOS CI cadence. Website back-port: done (PR #7 `2996eb0`); before the next mirror sync, the mirror needs the lockfile's `packages/contracts` importer and this repository's native CI jobs handled (back-port handoff, second addendum).

## 4. Active blockers and constraints

| Item | Status | Next action |
|---|---|---|
| GitHub branch protection on `main` | Unavailable on the Free plan; **temporary exception** (DEC-OPS-03) | Procedural enforcement until Daniel upgrades to GitHub Pro; then protect `main` with the 13 CI jobs required. Nothing is bought on his behalf |
| Local working tree on Daniel's Mac | On the closeout branch `docs/phase-1b-closeout`, clean; `main` at `b12f764` or later after the closeout merge. Daniel's Prettier reflow of `prompts/11a-design-system-forge-web.md` is still saved as `stash@{0}` ("Owner 11a design-system edit before main sync"), untouched (checked 2026-12-08) | Untouched by the session. Daniel decides whether to keep it (for example `git switch main`, `git pull`, `git stash pop`, then resolve). `.prettierignore` excludes `*.md`, so tooling does not need the reflow |
| Distributing an artifact that contains libvips (`@img/sharp-libvips-*`, LGPL-3.0-or-later) | Constraint attached to the approval (DEC-0B-14) | An LGPL compliance review before any such artifact goes to anyone outside J-Wise Tech Solutions |
| Hosted CI (GitHub Actions) | **Blocked** since 2026-12-08: run 48017657553 on PR #11 head `77b5a8d` started no job; every job reports "recent account payments have failed or your spending limit needs to be increased". The last run that executed (48015247761, head `23ad24f`) passed 11 jobs, failed the clang-tidy step of `native-ebpf-compile` and had `native-lint` cancelled by the next push | Daniel checks "Billing & plans" in the GitHub account settings. Nothing is paid or changed on his behalf. No merge until all 13 jobs pass on the exact head (DEC-OPS-03) |
| Mac sanitizer presets | Blocked (macOS 26.5.1 toolchain) | Recheck after the next macOS or Command Line Tools update; the lab and hosted CI cover sanitizers |
| Live kernel validation of AgentForge code | Process exec and exit validated on `6.8.0-155-generic` `aarch64` only (Phase 1B); x86-64 live **BLOCKED**: no authorized environment (OD-05) | Owner decision on an x86-64 live environment before any x86-64 support claim |
| `agentforge-lab` power state | Running (`VBoxManage list runningvms`, 2026-12-08); no AgentForge BPF object loaded and no sensor process running; Daniel's `af-demo.scope` shell may still be open | Daniel ends `af-demo` with `exit` and decides when to power the guest off (`ssh -t agentforge-lab 'sudo poweroff'`, then `VBoxManage list runningvms`) |
| eBPF license and libelf distribution | `Dual BSD/GPL` provisional (DEC-1B-02); libelf LGPL-3.0-or-later dynamic only (DEC-1B-03) | Legal review (OD-06) before any BPF object, loader binary or libelf-linked artifact leaves J-Wise Tech Solutions |
| Existing Coolify production VPS | Excluded; not accessed | None |

## 5. Open owner decisions

Tracked with recommendations in [decisions.md](decisions.md#open-owner-decisions). Resolved on 2026-12-07: the repository location (ADR-0013), the branch-protection exception (DEC-OPS-03), hosted CI (ended by the transfer), the Phase 1 plan (DEC-0B-15), the license exceptions (DEC-0B-14) and the stacked-branch exception (DEC-0B-16, now ended). Newly open: Actions workflow permissions, third-party GitHub App access, Dependabot alerts and secret scanning, and the Actions allowance and spending limit.
