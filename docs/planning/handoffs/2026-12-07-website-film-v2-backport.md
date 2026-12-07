# Handoff: website back-port of Film V2 (not a phase)

| Field | Value |
|---|---|
| Date | 2026-12-07 (session end) |
| Phase or subphase | None. Website back-port between phases, planned in the [migration handoff](2026-12-07-repository-migration-reconciliation.md#5-website-back-port-plan) section 5. Phase 1B not started |
| Environment | macOS local (Claude Code in VS Code); GitHub-hosted CI |
| Branch | `feat/website-film-v2-backport` |
| Starting `main` SHA | `b5b5e01` |
| Ending state | [PR #7](https://github.com/officialjwise/AgentForge/pull/7) open for owner review (DEC-WEB-03); CI passed all 13 jobs on `b06f152` (run 47920776559); the records commit that follows re-runs CI on the final head |
| Model and effort used | `opus`, low effort, Claude Code in VS Code |

## 1. Scope executed and scope not executed

- Executed: back-port of `officialjwise/AgentForge-Web` `b89f042` (Film V2 with the corrected title animation and the Modern Tech Pulse score): film source, media, website integration, dependencies, tests and reproduction documents; hand merge of `.prettierignore` and `THIRD_PARTY_NOTICES.md`; lockfile regeneration; license-policy exceptions and a fail-closed `declared` mechanism in the license check; reconciliation of PM-NEW-1 to PM-NEW-3 and, after Daniel's approval, SRS-AF-001 0.5; local validation; hosted CI; PR #7.
- Deliberately not executed (owner instruction): no re-render of the film; no change to the live Vercel deployment or project; Phase 1B not started; no paid resource; Daniel's `stash@{0}` (the `prompts/11a` reflow) left untouched; PR #7 not merged.
- Not executed, follow-ups: prompts 07d and 11a do not yet name FR-LIF-013, FR-WAP-005 and FR-WAP-006 (11a also carries Daniel's stashed reflow); the mirror's sync path list does not yet include `apps/explainer` (mirror side, after the merge).

## 2. Starting state and discrepancies

| Expected | Actual | Reconciliation |
|---|---|---|
| Mirror handoff: overlay `apps/explainer apps/website pnpm-workspace.yaml .prettierignore THIRD_PARTY_NOTICES.md docs/handoff` | `.prettierignore` and `THIRD_PARTY_NOTICES.md` changed here since `5064fe0` (REC-MIG-06) | Overlay limited to the three unchanged paths; both files merged by hand as additions (REC-WEB-03) |
| Mirror handoff: `pnpm install`, `pnpm check`, Playwright | The mirror predates the Phase 0B license check; 18 film-toolchain packages failed it | Daniel approved exceptions (DEC-WEB-01); notices gained the transitive packages (REC-WEB-02) |
| An approved exception lets a package pass | pnpm reports Remotion's `SEE LICENSE IN LICENSE.md` as `Unknown`; the check cannot except unknown licenses | Fail-closed `declared` policy list with a license-file SHA-256 (REC-WEB-01), six new tests, ADR-0009 section 2 |
| `git push` over HTTPS | HTTP 408 on the 107 MB pack, also on a single 24.5 MB blob over HTTP/2; small pushes worked | `git -c http.version=HTTP/1.1 -c http.postBuffer=524288000 push` succeeded. Two video-free or single-blob temporary branches (`tmp/backport-upload-*`) were used while diagnosing and deleted afterwards; CI runs only on PRs and `main`, so they started no run. No configuration was changed |
| Default shell Node | 22.17.0, below the `engines` floor `^22.22.2` | All checks used `~/.nvm/versions/node/v22.23.5` |

## 3. Files changed, decisions, ADRs and requirements

- Files, commit `a5d262c` (171 paths, trailer `Mirror-Backport: AgentForge-Web@b89f042`): `apps/explainer/**` (new), `apps/website/**` (164 `apps/` paths from the mirror in total, `apps/website/CLAUDE.md` kept), `pnpm-workspace.yaml`, `pnpm-lock.yaml`, `.prettierignore`, `THIRD_PARTY_NOTICES.md`, `docs/planning/handoffs/website/{website-backport,film-v2-continuation,pm-collaboration-requirements}.md` (imported mirror records, `6182667`).
- Files, commit `b06f152`: `scripts/check-licenses.mjs`, `scripts/license-policy.json`, `scripts/tests/check-licenses.test.mjs`, `docs/adr/ADR-0009-proprietary-licensing-and-code-oss-upstream.md`, `docs/srs/SRS-AF-001.md`, `docs/traceability/matrix.md`, `docs/planning/decisions.md`, `docs/planning/implementation-status.md`, `CHANGELOG.md`.
- Decisions: DEC-WEB-01 to DEC-WEB-03, REC-WEB-01 to REC-WEB-03 in [decisions.md](../decisions.md#website-film-v2-back-port-2026-12-07).
- Requirements: FR-LIF-013, FR-WAP-005, FR-WAP-006 added (Planned); SRS 0.5 with 290 requirements (239 FR, 51 NFR); a script checked that the SRS and the matrix each define 290 unique IDs with no difference, and that the per-phase counts sum to 290 (7D 9, 11A 8).

## 4. Commands and results

All local checks ran on macOS (Node 22.23.5, pnpm 10.28.0) on the branch's working tree, which equals `b06f152` except where noted.

| Check | Environment | Commit | Command | Exit | Result | Notes |
|---|---|---|---|---|---|---|
| Lockfile | macOS | `a5d262c` tree | `pnpm install` | 0 | PASS | Package set equal to the mirror's `b89f042` lockfile; nothing removed from `main`'s; only `ws@8.23.1` resolved. Peer warnings (eslint 10 against `eslint-plugin-*`) and the ignored `esbuild` build script are the same policy as before |
| Audit | macOS | `b06f152` | `pnpm audit --audit-level high` | 0 | PASS | "No known vulnerabilities found" |
| Format | macOS | `b06f152` | `pnpm format:check` | 0 | PASS | |
| Lint | macOS | `b06f152` | `pnpm lint` | 0 | PASS | |
| Type check | macOS | `b06f152` | `pnpm typecheck` | 0 | PASS | Includes `@agentforge/explainer` (`build-css.mjs` and `tsc`) |
| Unit tests | macOS | `b06f152` | `pnpm test` | 0 | PASS | ui 40, contracts 90, website 45 |
| Build | macOS | `b06f152` | `pnpm build` | 0 | PASS | Includes `/product/deploy`, `/product/integrations`, `/product/projects` |
| End to end | macOS | `b06f152` | `pnpm exec playwright test --project=desktop --project=mobile` (in `apps/website`) | 0 | PASS | 273 passed (3.6 min) |
| Homepage JS budget | macOS | `b06f152` | gzip (level 9) of the 13 scripts referenced by `.next/server/app/index.html` | n/a | PASS | 226.2 KiB of 230 KiB |
| Web encodes | macOS | `a5d262c` | `shasum -a 256 apps/website/public/media/explainer/*` | 0 | PASS | Prefixes equal the mirror handoff's |
| License checker tests | macOS | `b06f152` | `node --test scripts/tests/check-licenses.test.mjs` | 0 | PASS | 16 tests |
| License policy | macOS | before `b06f152` | `node scripts/check-licenses.mjs --pnpm <inventory>` | 1 | FAIL | 18 packages without an approved license (the trigger for DEC-WEB-01) |
| License policy | macOS | `b06f152` | same | 0 | PASS | 558 packages: 535 allowed, 23 approved exceptions |
| Secret pattern scan | macOS | `b06f152` tree | CI regex with `git grep --untracked` | 1 (no match) | PASS | |
| Sync guard | macOS, mirror checkout | `b06f152` | `scripts/sync-guard.sh /Users/phill/Desktop/AgentForge b06f152` (in AgentForge-Web) | 0 | PASS | `sync-guard: OK (b06f152; back-port trailer: yes)`; against `b5b5e01` it still refuses (168 files) |
| Native build and tests | | | | | NOT RUN locally | No native file changed; hosted CI covers them |
| Hosted CI | GitHub-hosted `ubuntu-24.04` | `b06f152` | run 47920776559 (`pull_request`) | success | PASS | 13 of 13 PASS: Website and tokens (audit, format, lint, type check, unit, build, Playwright desktop and mobile), Secret scan, License inventory, Native format, Native lint (clang-tidy 18), Native Linux (gcc-13, clang-18), Native Linux integration (compile-only), Native sanitizers (asan, tsan), Native fuzz smoke, Native benchmarks, Verify-eBPF-env script |

## 5. Security, privacy and evidence impact

- No new runtime surface: the website serves static video, poster and caption files; it imports no Remotion code. The film toolchain is local-only and not distributed.
- Supply chain: `ws` override closes GHSA-37g9-w4hg-h9qr for `@remotion/renderer`; `pnpm audit` is clean. The license check stays fail-closed; the new `declared` path is bound to an exact version and license-file digest.
- License condition to track: the Remotion Free License holds while J-Wise Tech Solutions has at most three employees; review again before Remotion 5 (DEC-WEB-01).
- No evidence, secrets or personal data handled. No threat-model change.

## 6. Known issues, BLOCKED and NOT RUN items

| Item | Status | Missing prerequisite | Command to run later |
|---|---|---|---|
| Merge of PR #7 | Open for owner review | Daniel's review (DEC-WEB-03) | `gh pr merge 7 --merge --match-head-commit <head>` once CI passes on that head |
| Mirror sync guard against the merge commit | NOT RUN | The merge | In AgentForge-Web: `scripts/sync-guard.sh /Users/phill/Desktop/AgentForge <merge-commit>`, then add `apps/explainer` to the sync path list (mirror handoff section 5) |
| Prompt alignment for FR-LIF-013, FR-WAP-005, FR-WAP-006 | NOT RUN | Owner go-ahead; 11a waits for Daniel's stashed reflow | Edit prompts 07d and 11a acceptance keys |
| Human listening review of the film audio | NOT RUN | Daniel | Carried over from the mirror handoff |
| macOS sanitizer presets, native CI on macOS | Unchanged (see current.md) | | |

## 7. Lab cleanup checklist (Linux work only)

NOT APPLICABLE: no lab command was run. `agentforge-lab` was not touched.

## 8. Commit and PR status

| PR | Head SHA | CI on head | Merge method | Merge SHA | State |
|---|---|---|---|---|---|
| [#7](https://github.com/officialjwise/AgentForge/pull/7) | `b06f152`, then the records commit (handoff and planning records only) | PASS, 13 of 13 (run 47920776559) on `b06f152`; the records commit's own run is reported in the PR | Merge commit recommended (keeps the `Mirror-Backport` trailer commit in `main`'s history, which the sync guard looks for) | none | Open for owner review |

A squash merge would also work only if the squash message keeps the trailer line `Mirror-Backport: AgentForge-Web@b89f042`.

## 9. Open owner decisions

| Decision | Recommended option | Reason |
|---|---|---|
| Merge PR #7 | Merge commit after review, bound to the reviewed head | Preserves the trailer commit for the sync guard |
| Align prompts 07d and 11a with FR-LIF-013, FR-WAP-005, FR-WAP-006 | After Daniel resolves his stashed 11a reflow | Avoids a third conflicting edit of 11a |
| Remotion company-size condition | Re-check whenever headcount changes and before Remotion 5 | DEC-WEB-01 condition |

## 10. Model and effort

`opus`, low effort, no escalation.

## 11. Recommended next model and effort

Unchanged from [MODEL-STRATEGY.md](../../../prompts/MODEL-STRATEGY.md) for Phase 1B.

## 12. Next-session instruction

> Review and merge PR #7 if approved, then run the mirror sync guard against the merge commit and add `apps/explainer` to the mirror's sync paths. Phase 1B starts only on Daniel's instruction.

## Addendum: owner closeout before the merge (2026-12-07)

Daniel accepted PR #7's implementation and validation results and asked for the closeout below before the merge.

| Item | Result |
|---|---|
| Prompts 07d and 11a with the three SRS 0.5 requirements | Done: revision 1.2 of each; 7D-F16 (FR-LIF-013), 11A-F22 (FR-WAP-005) and 11A-F23 (FR-WAP-006), each with its acceptance criterion in section 18. Daniel confirmed that his stashed 11a edit is formatting only and its conflict resolved; `stash@{0}` is kept unchanged |
| Film V2 approval | Recorded as DEC-WEB-04. It closes the "human listening review of the audio" item in section 6 |
| Media checksums against the approved revision | PASS: for all six files in `apps/website/public/media/explainer/`, `git rev-parse b89f042:<path>` in the mirror equals `git rev-parse HEAD:<path>` here, and the SHA-256 values are equal (full values in DEC-WEB-04). `git ls-tree -r` of `apps/explainer` is identical to `b89f042`; for `apps/website` the only difference is the kept `apps/website/CLAUDE.md`; `pnpm-workspace.yaml` is identical |
| License declarations and distribution gates | Unchanged: the `declared` entry stays bound to `remotion`/`@remotion/*` 4.0.548 and the reviewed `LICENSE.md` digest; DEC-0B-14 (libvips) and DEC-WEB-01 conditions stay in force |

The merge, the mirror's guard result and the mirror's sync-path change are recorded by the follow-up records change after the merge.

## Addendum: merge and mirror closeout (2026-12-07)

| Item | Environment | Command | Exit | Result |
|---|---|---|---|---|
| CI on PR #7's final head `6eb57c4` | GitHub-hosted `ubuntu-24.04` | run 47928606893 (`pull_request`) | success | PASS, 13 of 13 jobs |
| Merge of PR #7 | GitHub | `gh pr merge 7 --merge --match-head-commit 6eb57c44a20f5babaf5c3a86c77739e06b7c9163` | 0 | MERGED as `2996eb0b983ca5c3941c8fa3a5776cb03d76a969`, 2026-12-07 22:11:08 UTC; merge commit, so `a5d262c` with the `Mirror-Backport` trailer is in `main`'s history |
| Local `main` | macOS | `git switch main && git pull --ff-only origin main` | 0 | `2996eb0`, clean; `stash@{0}` unchanged |
| Mirror guard against the merge commit | macOS, AgentForge-Web checkout | `scripts/sync-guard.sh /Users/phill/Desktop/AgentForge 2996eb0b983ca5c3941c8fa3a5776cb03d76a969` | 0 | PASS: `sync-guard: OK (2996eb0…; back-port trailer: yes)`, run before and after the mirror merge |
| Mirror sync path list | macOS | README archive command with `apps/explainer`, run against `2996eb0` into a scratch directory | 0 | PASS: 275 files extracted |
| Mirror PR | GitHub-hosted | [AgentForge-Web PR #4](https://github.com/officialjwise/AgentForge-Web/pull/4), head `61575d8`, run 47931428990 (Secret scan, Website and tokens) | success | PASS, 2 of 2; squash-merged (the mirror's convention for PRs #1 to #3) as `24e8dd8`, 2026-12-07 22:20:06 UTC, bound with `--match-head-commit`. Docs only (`README.md`, `docs/handoff/website-backport.md`); `MIRROR_HEAD` stays `b89f042` |
| Vercel | | `gh api repos/officialjwise/AgentForge-Web/deployments` | 0 | No deployment (0 records before and after the merge; Git is not connected to the Vercel project). The live site was not touched |

Open for the next actual mirror sync (found in the dry run, not changed here): this repository's `pnpm-lock.yaml` has a `packages/contracts` importer that the mirror's path list does not bring, and its `.github/workflows/ci.yml` has seven native jobs the mirror cannot run. Both need a decision in that sync session; the README's step "reapply the mirror-specific files" does not cover them yet.

The mirror checkout's untracked `docs/evidence/` screenshots are untouched. No Phase 1B work, no render, no deployment.
