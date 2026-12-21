# Handoff: Phase 2A publication candidate

| Field | Value |
|---|---|
| From | Session 3 (Phase 2A), 2026-12-21 |
| To | Session 1 (coordination, the lab, the pull request and CI) and Daniel |
| Branch | `publish/2a-evidence-envelope`, local, no upstream. To be pushed to `refs/heads/feat/2a-evidence-envelope` of `officialjwise/AgentForge` |
| Base | `origin/main` at `ca951cc01a7fc75ded3668a8513d2840ec71c213` |
| Validation commit | **The commit that adds this file**: the tip of the branch. Its full ID is in Session 3's message to Session 1 and in the coordinator's execution matrix; a file cannot name its own commit |
| State | **Not pushed.** No pull request, no hosted CI, not merged. Not run on Linux. Phase 2A is not accepted |
| Authorization | Daniel's message of 2026-12-21, recorded by the coordinator as DEC-1D-134: a clean, publication-safe branch may be prepared, and pushed once Linux validation succeeds and the publication checks are clean. No force push, no private evidence, no production credentials |

## 1. Why a separate branch

The reviewed 2A history is on the local branch `feat/2a-evidence-envelope`. Its base, `c3edd9b`, is sixteen coordination commits ahead of the published `main`, and those commits are not 2A's to publish. This branch starts at the published `main` and carries only the 2A commits. The local history is unchanged and stays local; nothing in it was amended, rebased or discarded.

## 2. How it was made

Each 2A commit was replayed in order with `git cherry-pick`. For every one of the 24 replayed commits the author, author date, committer date and message are the original's, and `git patch-id --stable` of the replay equals that of the original. Author and committer are the GitHub no-reply address throughout. No commit conflicted.

| Local commit | Replay | Subject |
|---|---|---|
| `a74461f` | `c8e32f1` | Add the evidence integrity library (Phase 2A): canonicalization, hashing, signatures |
| `c226440` | `d4d8fea` | Add evidence golden vectors, fuzz harnesses, benchmarks and property tests (Phase 2A) |
| `d23d9c1` | `3f6d6ea` | Add the evidence JSON Schemas and the TypeScript cross-check (Phase 2A) |
| `46c5bf3` | `1edc99d` | Make the evidence integrity library clean under clang-tidy 18 (Phase 2A) |
| `5379b42` | `fc01961` | Add the evidence fuzz smoke CI job and remove a duplicated CMake option (Phase 2A) |
| `cb9e2b0` | `9ab950d` | Record the Phase 2A ADRs, evidence and handoff |
| `cadcaac` | `b365e28` | Record the failing output of the Phase 2A review tests before the fixes |
| `4d67f43` | `91977ba` | Check envelope metadata against the signed event |
| `bcc6ed2` | `b1593bb` | Apply the document size limit to built values in canonicalize |
| `d1f9a58` | `8720118` | Give revocation precedence and make the retirement grace explicit |
| `48e8eec` | `f06b685` | Never report a pass when records are absent |
| `a578dcf` | `76ea0e4` | Recompute chain and policy outcomes in the TypeScript reference |
| `b656629` | `c720ec1` | Amend ADR-0024 to ADR-0026 after the Phase 2A review |
| `55ed2bf` | `cb1f45a` | Record the Phase 2A review and add the Linux validation runbook |
| `738a4b4` | `42a04d0` | Name the validation commit in the Linux runbook by ancestry |
| `06ca9fa` | `e5dcc90` | Add the Phase 2A review handoff for Session 1 |
| `3761032` | `3dd71e1` | Record the failing output of the epoch-link test before the fix (R9) |
| `a2aeb85` | `bcc4207` | Verify stream ends and give each epoch its own verdict (R9, owner decision 1) |
| `441bfe8` | `9171cf7` | Allow an unknown observed time and bound each timestamp separately (owner decision 2) |
| `7026f15` | `afa9215` | Recompute negative vectors, checkpoint consistency and report order in TypeScript (owner decision 5) |
| `82e6206` | `4226669` | Record the owner's 2A decisions in ADR-0024 to ADR-0026 |
| `d2e4a46` | `8fb3749` | Record the second 2A round and update the Linux runbook |
| `f708e00` | `723de80` | Hand the second 2A round to Session 1 |
| `2c1b357` | `683fe41` | Prepare the Phase 2B implementation handoff |

Two commits exist only on this branch:

| Commit | Content |
|---|---|
| `781c26b` | ADR-0026 names `docs/planning/sensor-contract-clock-health-proposal.md` in plain text. The file exists only in the coordinator's unpublished records, so the link would be broken here. Found by Session 1's review of the first candidate |
| the tip | This file |

Both change documents only. The first replay of the local validation commit `d2e4a46` is `8fb3749`; nothing under `native`, `packages`, `cmake`, `.github` or `scripts`, and none of `CMakeLists.txt`, `CMakePresets.json`, `vcpkg.json`, `package.json` or `pnpm-lock.yaml`, differs between `8fb3749` and the tip.

## 3. What differs from the local history

- **2A's own files are byte-identical** in the two histories: `native/evidence-integrity`, the evidence schemas, fixtures and contract tests, `docs/evidence/phase-2a`, the four 2A handoffs. The one exception is the link in ADR-0026 described above.
- **Files of the two bases differ**, because the sixteen coordination commits are absent here: planning records, prompts, and four files near the sensor (three documents, and one comment in `native/forge-sensor/include/agentforge/sensor/config.hpp`). The evidence targets include no sensor header. This branch changes nothing under `native/forge-sensor`.
- Documents on this branch name some records that are not published yet (decisions DEC-1D-116 to DEC-1D-138, register entries DC-EVD-002 to DC-EVD-005, the execution matrix, the session coordination handoff). They are named in plain text and are not linked.

## 4. Publication checks

Run on the Mac on 2026-12-21 at `781c26b`, the commit before this file.

| Check | Result |
|---|---|
| `origin/main` is an ancestor; commits ahead | Yes; 25 at `781c26b`, 26 with this file |
| The unpublished base `c3edd9b` and its parent line | Not reachable from the branch |
| Author and committer of every commit | The GitHub no-reply address |
| Commits reachable from a private ref (`local-only/`, the proposal branch, `worktree-agent-`, the stash) | 0 of 25 |
| `gitleaks git --log-opts=origin/main..HEAD --redact` (8.30.1) | 25 commits scanned, no leaks |
| `gitleaks dir --redact` on a `git archive` of the tree | 1 finding: the known synthetic demonstration token in `native/forge-sensor/tests/lab/prepare-file-net-demo.sh`, which is already in `main` and already documented in the visibility record. Not added or changed here |
| CI secret pattern scan (the `secrets` job's `git grep`) | No match |
| Local account name, absolute home paths, temporary paths, personal addresses in the 323 added or changed files and in the 25 commit messages | None |
| Relative Markdown links in the added or changed files | 0 broken in 10 files, after `781c26b` |
| `cmake --build build/dev --parallel 2` (evidence targets), `ctest --preset dev -R '^EvidenceIntegrity\.'` | Exit 0; 99 of 99 |
| `evidence_vectors --check` | Exit 0; `162 fixture files and 68 corpus files match` |
| `pnpm exec vitest run` and `pnpm run typecheck` in `packages/contracts` | Exit 0; 306 of 306 in 10 files |
| `prettier --check .`; `clang-format --dry-run --Werror` on the 51 evidence C++ files | Exit 0 each |

Not checked here, and recorded in the evidence record (`docs/evidence/phase-2a/README.md`, sections 7.5 and 8.4): sanitizers (blocked on the Mac), Linux, hosted CI, `actionlint` for the new `evidence-fuzz-smoke` job. clang-tidy, the license checks and the portability script were run on the local history's identical sources and not again on this branch.

Owner names. The ADR headers name the product owner as decider, as the ADRs already in `main` do. No other personal data is in the branch.

## 5. Before the push

All three, in this order:

1. **The Linux run** of `docs/evidence/phase-2a/linux-validation-runbook.md` on the tip of this branch, with `LOCAL=publish/2a-evidence-envelope`, scheduled and run by Session 1. Required: build, 99 tests, 162 golden files identical, ASan with UBSan, the TSan concurrency test, 600 seconds of sanitizer-backed fuzzing per harness with no artifact. A blocked or skipped step is not a pass.
2. **The publication checks again** on the commit that is pushed, if any commit was added after the run. A commit added after the run may change documents only; a change to code means a new run.
3. **Session 1's confirmation** that the lab record exists and that nothing else is being published with it.

Then, by Session 3:

```bash
git push --dry-run origin publish/2a-evidence-envelope:refs/heads/feat/2a-evidence-envelope
git push origin publish/2a-evidence-envelope:refs/heads/feat/2a-evidence-envelope
```

No force. The pre-push hook stays active. Nothing else is pushed: not `feat/2a-evidence-envelope` as a local branch, no tag, no other ref.

## 6. After the push

| Step | Who |
|---|---|
| The row in `docs/security/repository-visibility-exception.md` | Session 1 |
| The pull request against `main` and hosted CI | Session 1, after Daniel authorizes them for 2A. DEC-1D-134 covers the branch and its publication; Session 1 has asked Daniel for the pull request and CI separately |
| A CI failure: cause, fix, regression assessment | Session 3, in the 2A worktree, on both histories |
| The merge | Daniel's decision |

A push of a feature branch starts no workflow: `ci.yml` runs on pull requests and on pushes to `main`. Hosted CI therefore starts once, when the pull request is opened. That run is the first ever of `evidence-fuzz-smoke`.

## 7. Open items

- If the Linux run finds a defect, the fix is committed on `feat/2a-evidence-envelope` with the failing output kept, replayed here as a new commit, and the affected steps run again on the new tip. This branch is extended, never rewritten.
- The Linux and hosted CI rows of the evidence record are added after those runs, as documents.
- When the coordination history is published, the plain-text names in section 3 can become links again.
