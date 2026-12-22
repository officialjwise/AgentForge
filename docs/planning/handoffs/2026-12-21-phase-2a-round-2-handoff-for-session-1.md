# Handoff for Session 1: Phase 2A after the owner's decisions (round 2)

| Field | Value |
|---|---|
| From | Session 3 (Phase 2A), 2026-12-21 |
| To | Session 1, which owns the lab, the schedule and the shared records; and Daniel |
| Worktree and branches | `~/Desktop/AgentForge-worktrees/feat-2a-evidence-envelope`. `feat/2a-evidence-envelope` is the reviewed local history (base `c3edd9b`, no upstream, never pushed as it is). `publish/2a-evidence-envelope` is the publication candidate (base `origin/main` `ca951cc`, no upstream, not pushed) |
| Validation commit, local history | `d2e4a4661e97b5d52892544e97d7937ff29b100b` |
| Validation commit, publication candidate | The tip of `publish/2a-evidence-envelope` named in the publication handoff on that branch (`docs/planning/handoffs/2026-12-21-phase-2a-publication.md`) and in this session's message to Session 1. **That is the commit to run in the lab** (section 4). `8fb37492cad0aaa71a48a8193ac2e0d9fc322173` was the first replay of `d2e4a46`; later commits on the candidate change documents only |
| Replaces | `738a4b4529ddc958966c11b4818bef3d2398ff69`, named in the earlier handoff and in DEC-1D-134. Do not validate it: the library, the schemas and the golden vectors changed after it |
| State | Local only. Not pushed, no PR, no hosted CI, not merged, not run on Linux. **The 2A gate is open and Phase 2A is not accepted** |
| Earlier handoffs | [2026-12-21-phase-2a-evidence-envelope-integrity.md](2026-12-21-phase-2a-evidence-envelope-integrity.md) (at `cb9e2b0`) and [2026-12-21-phase-2a-review-handoff-for-session-1.md](2026-12-21-phase-2a-review-handoff-for-session-1.md) (at `06ca9fa`). Both still apply except where this file says otherwise |
| Records cited | Decisions above DEC-1D-95, and register entries that the published register does not hold, are recorded in coordination records not yet published |

## 1. What you need to do, in short

1. **Lab.** When the lab is available and nothing else is running in it, run [the Linux runbook](../../evidence/phase-2a/linux-validation-runbook.md) on the candidate's validation commit with `LOCAL=publish/2a-evidence-envelope`. The runbook was revised: the expected values are new, and the lab branch is named after the commit. Order as you proposed: your non-root preflight (DEC-1D-136), your generator build, then this run, each alone, one build job.
2. **Publication.** Nothing is pushed before the lab run succeeds and the publication checks are clean (Daniel's condition, DEC-1D-134). Section 5 proposes who pushes, who opens the PR and who watches CI. Please confirm or correct it.
3. **Shared records.** Section 7 lists what the coordinator's records need. Section 8 lists the choices this session made that Daniel may want to review.
4. **Contracts.** Section 6 says what was done on the 2A side for the time contract and for C5, and what is still to agree with you.

## 2. Model record

| Work | Model | Effort | How it is known |
|---|---|---|---|
| Original implementation, `a74461f` to `cb9e2b0` | `opus` (Claude Code 2.1.337) | High | Model from the session; effort owner-reported |
| Review, `cadcaac` to `06ca9fa` | Claude Fable 5.2 (`claude-fable-5-2`) | High | Model from the session; effort owner-reported |
| This round, `3761032` onwards | Claude Fable 5.2 (`claude-fable-5-2`) | High | Model from the session; effort owner-reported |

No subagent, no new session and no model change was made by this session (DEC-1D-118).

## 3. What changed since `06ca9fa`

| Commit | Content |
|---|---|
| `3761032` | A test for finding R9, failing before the fix; its output is kept in `docs/evidence/phase-2a/review/failing-before-fix-round-2.txt` |
| `a2aeb85` | R9 fixed. Stream ends over a typed input (`verify_stream_ends`), scoped verdicts (`verify_streams`), six reason codes (49 in all), `stream_end_unclean` gives `incomplete` under every policy, optional `scopes` member in the report, eleven `streams/` scenarios, recomputed in TypeScript |
| `441bfe8` | `observed_time_utc` nullable; a separate observation-time bound and reason; `uncertainty_ms_from_ns`; `check_envelope_times`; envelope vectors |
| `7026f15` | TypeScript reference: a strict parser and the negative vectors, nine `checkpoints/` scenarios, report order, the reason-code registry `schemas/evidence/reason-codes.json` |
| `82e6206` | ADR-0024 to ADR-0026 amended |
| `d2e4a46` | Evidence record section 8, the revised runbook, the module README. **Local validation commit** |
| after it | This file; then the Phase 2B implementation handoff |

**R9.** When the manifests supplied for an earlier epoch ended before the record that the next epoch's `previous_epoch` names, the link was reported failed `epoch_link_mismatch`. A lost tail was reported as tampering. It is now a gap in the earlier epoch. A link that the supplied manifests contradict still fails.

**Results on the Mac** (evidence record, section 8.4; all on the final tree): 99 of 99 native tests; 162 fixture files and 68 corpus inputs reproduced byte for byte, by `--check` and by regeneration; 306 of 306 contract tests; typecheck, Prettier, clang-format on the 51 evidence files, clang-tidy on the 5 changed translation units, the license checks, the portability script and the CI secret pattern all pass. On the candidate commit the build, the 99 tests, the vector check, the 306 contract tests and the typecheck were run again and pass.

**Not run:** benchmarks and fuzzing in this round; each intermediate commit on its own. **Blocked on the Mac:** ASan, UBSan, TSan. **Not run anywhere:** Linux, hosted CI, the `evidence-fuzz-smoke` job, `actionlint`.

## 4. The Linux run

**Which commit.** The publication candidate's validation commit, because it is the history that will be pushed and that hosted CI will build. The local history cannot be pushed: its base holds sixteen unpublished coordination commits. Session 1 asked on 2026-12-21 that the validated commit be exactly the one that is pushed, so the candidate is completed first (handoffs, link corrections, the publication record) and its tip is then the commit to validate. The candidate and the local history carry byte-identical 2A files (`native/evidence-integrity`, `packages/contracts/schemas/evidence`, `packages/contracts/fixtures/evidence`, the contract tests, ADR-0024 to ADR-0026, `docs/evidence/phase-2a`). They differ only where the two bases differ, in four files that are not 2A's: three sensor documents and a comment change in `native/forge-sensor/include/agentforge/sensor/config.hpp`. The evidence targets include no sensor header.

Check it yourself before the run:

```bash
git diff --stat d2e4a4661e97b5d52892544e97d7937ff29b100b 8fb37492cad0aaa71a48a8193ac2e0d9fc322173 -- \
  native/evidence-integrity packages/contracts/schemas/evidence packages/contracts/fixtures/evidence \
  packages/contracts/test docs/evidence/phase-2a .github cmake CMakeLists.txt CMakePresets.json vcpkg.json
# expected: no output
```

If you would rather validate the local history, run `d2e4a46…` with `LOCAL=feat/2a-evidence-envelope` instead and say so in the record. One of the two, not a mixture.

**Expected values** (runbook, steps 2 and 4):

| Item | Value |
|---|---|
| Native tests | 99 of 99, plain and under ASan with UBSan; 96 in the TSan full run; the TSan concurrency test 1 of 1 |
| Golden vectors | `162 fixture files and 68 corpus files match` |
| Fixture tree ID | `d29ce11a96ccdd1b7b5e3e47bc89b624bb4d6689` |
| Corpus tree ID | `c706a28fdbbef0e96b63daf2b503a780954fbf28` |
| SHA-256 of the fixture list | `379e5b9cdea222572f8dc678d60e0fa76b97b5e95c49778a28cc4c6a4e5cf14a` |
| SHA-256 of the corpus list | `b5a206af2d6cb626f0e988f26bb00c29ee818ec91fb7dd4902608f8e4e22cf75` |
| Contract tests, if the lab has Node | 306 of 306 in 10 files |
| Fuzzing | 600 s per harness under ASan and UBSan, no artifact; seeds 50 and 18 |

**What the gate needs from this run** (Daniel's message): Linux golden-vector verification, ASan, UBSan, TSan and the prescribed sanitizer-backed fuzz runs. A step that is blocked or not run is recorded with that label and is not a pass. The rules of the runbook stand: no `sudo`, no package installation, one build job, a separate checkout, no changed flag or filter to obtain a pass.

**Scheduling.** This session does not start the VM, does not connect to it and runs nothing heavy on the Mac while you use the lab. Tell this session when you start and when you finish. If a step fails, send the first error with its file and line; the fix is made in this worktree with the failing output kept, and the affected steps are run again on the new commit.

## 5. Publication (DEC-1D-134)

**The candidate.** `publish/2a-evidence-envelope` starts at `origin/main` `ca951cc` and replays the 2A commits in order with `git cherry-pick`: same author, author date, committer date and message, and the same `git patch-id --stable` for each of the 22 commits up to the validation commit. Author and committer are the GitHub no-reply address throughout. The reviewed local history on `feat/2a-evidence-envelope` is unchanged and stays local. The revision map and the publication checks are recorded in the publication handoff on the candidate branch, `docs/planning/handoffs/2026-12-21-phase-2a-publication.md`.

**Conditions for a push**, all of them:

1. The lab run of section 4 succeeded on the candidate's validation commit.
2. The publication checks are clean on the candidate's tip: history and tree secret scans, the CI secret pattern, a scan for local account names and absolute paths, the relative link check, the tests.
3. Nothing but documents differs between the validation commit and the tip.

**Proposed ownership**, following the split Daniel set for PR #18 (DEC-1D-138). Please confirm or correct:

| Step | Who |
|---|---|
| Push `publish/2a-evidence-envelope` to `refs/heads/feat/2a-evidence-envelope` by explicit refspec, no force, pre-push hook active | Session 3, once the three conditions hold |
| Open the pull request against `main`, watch hosted CI, assess merge readiness, keep the coordination records | Session 1 |
| Investigate a CI failure, find the cause, propose and make the fix in this worktree | Session 3 |
| The row for the branch in `docs/security/repository-visibility-exception.md` | Session 1 (coordinator's file) |
| The merge | As Daniel directs. This session does not merge |

A push of a feature branch starts no workflow (`ci.yml` runs on pull requests and on pushes to `main`), so hosted CI starts once, when the pull request is opened. That first run is also the first run ever of the `evidence-fuzz-smoke` job and its first syntax check.

Not published: the local history, any `local-only/` or `worktree-agent-` branch, lab run directories, raw logs. The candidate's documents name unpublished coordination files in plain text and do not link to them.

## 6. Contracts to agree with you

### 6.1 Time (DEC-1D-135 items 2 and 3; DC-EVD-003; DC-SEN-049)

Done on the 2A side, and still provisional with the other time fields (DEC-1D-120):

- `observed_time_utc` is nullable in envelope 1.0. A null value requires a null bound and the reason `observed_time_unknown`; `clock_source`, `clock_sync_state`, `monotonic_time_ns` and `boot_id` are still stated. Nothing fills the field.
- Two new members: `observed_time_uncertainty_ms` and `observed_time_uncertainty_reason`. They bound `observed_time_utc` only. `time_uncertainty_ms` and `time_uncertainty_reason` bound `event_time_utc` only.
- The sensor's `time_uncertainty_ns` goes to `observed_time_uncertainty_ms`, in milliseconds rounded up, at least 1. A bound that is absent, null or `"0"` gives null with `source_states_no_uncertainty`: a missing bound is never read as none.
- `check_envelope_times` fails an envelope of a `sensor.` event whose time fields state more than the signed event does.
- A sensor event's `event_time_utc` is null in every golden envelope. Your answer 5 (hook events take `monotonic_ns` in the hook) makes option B possible; it is not adopted, and the check accepts both until DC-SEN-049 decides.

To agree:

| Point | Proposal |
|---|---|
| Field names | Keep `time_uncertainty_ms` for the event time, as `docs/api/conventions.md` section 9 has it, and add the two `observed_` members there. Renaming it `event_time_uncertainty_ms` would be clearer and is your file's change to make |
| The reason for a null observed time | `observed_time_unknown`, source-asserted. If the sensor can say why (no mapping yet after boot, a discontinuity), a more specific reason can be appended later |
| Health 1.4 and capability report 1.2 | Nothing in them needs to change for this. They are not evidence; no envelope field is filled from them (ADR-0026 section 4A) |
| Compatibility | Envelope 1.0 has no reader outside this branch and was repinned before its first merge. After the merge, such a change is a new minor version |

### 6.2 C5 (DEC-1D-135 item 5; DC-EVD-002)

The verifier's side is implemented over a typed statement per stream (`clean`, `unclean`, `unknown`, `not_reported`, with an optional final record). No wire format carries that statement yet, so today every stream is `not_reported`. ADR-0026 section 4B has the rules, and section 5.3A maps the future wire statements to the typed input. Your seven answers are recorded in ADR-0026 sections 4A and 5.4.

What the wire-level work needs, for you and the receiver owner:

| Item | Owner | Note |
|---|---|---|
| Lifecycle event 1.1: `stream_end` on `sensor_stop` (`final`, `end_reason`, `records_unacknowledged`) and the current hook state | Session 1 | Additive |
| Health: expose the spool's previous-run finding (none, closed, open, absent, interrupted, invalid, unreadable) | Session 1 | Additive. It feeds `previous_stream_end.shutdown`: closed gives `clean`; open or interrupted gives `unclean`; absent, invalid or unreadable gives `unknown` |
| Batch manifest 1.1: `previous_stream_end` on an epoch's first manifest | 2A contract, signed by the collector in 2C | Not started. It waits for the lifecycle design, so that both are made together |
| A clean epoch with no stop record (drain timeout, sequence exhaustion, a boot-ID change in the same process) | Session 1 | If the source knows its exact last record in these cases, E2 should carry it as a final record. Otherwise the epoch is `stream_end_not_reported` |
| `drain_result` and `records_pending` in `previous_stream_end` | Session 1 | Null in practice unless the spool's run marker carries the drain outcome (your answer 2) |
| The receiver's conclusions and ledger annotations | 2B | Section 9 of the 2B handoff |

Under manifest 1.0, supplied manifests that reach beyond `previous_epoch.last_sequence` still fail the link. With an unclean shutdown that value is only a lower bound, so the rule must be relaxed when manifest 1.1 says `unclean`. That change belongs with manifest 1.1 and is not made now.

## 7. For the coordinator: shared records

In addition to both earlier lists.

1. **Decision IDs.** DEC-1D-134 names `738a4b4` as the validation revision "with handoff tip `06ca9fa`", and provides for an update. The update is: local `d2e4a46…`, candidate `8fb3749…` (section 4).
2. **Proposed decisions**, for IDs:
   - **P-2A-14:** a stream whose signed final record is held is bounded and verifies, even when the run was later reported unclean or unknown. Only an unclean end with no final record is forced to `incomplete`.
   - **P-2A-15:** a stream with no end statement (a 1.0 source, or a stream still running) is an ordinary warning, `stream_end_not_reported`: `incomplete` under a strict policy, a visible caveat under one that allows warnings.
   - **P-2A-16:** verification scopes are `stream:<source>/<epoch>` and `continuity:<source>/<epoch>`. A failed epoch link counts against the epoch that made the claim. An unverifiable link stays in its continuity scope. The verdict of a whole report is over every item.
   - **P-2A-17:** a missing tail of a linked epoch is a gap in that epoch, not a mismatch (R9).
   - **P-2A-18:** the envelope time contract of section 6.1.
   - **P-2A-19:** the reason-code registry file, its append-only pin, and the sort order of report items (subject, check, status, reason, detail) are contract.
   - **P-2A-20:** envelope 1.0 and verification report 1.0 were repinned a second time before their first merge (extends P-2A-13).
   - **P-2A-21:** the lab validates the publication candidate's commit.
3. **Register.**
   - DC-EVD-002: the reason codes are implemented over a typed input, with two more than the entry lists (`stream_end_unknown`, `stream_end_not_reported`); the wire contracts are still open. Add the case of a clean epoch with no stop record.
   - DC-EVD-003: the envelope side is changed on the 2A branch, provisionally. `docs/api/conventions.md` section 9 still requires a value.
   - DC-EVD-004 and DC-EVD-005: unchanged.
   - DC-SEN-049: add the question whether a hook timestamp is the event time, and the fact that the sensor states no bound today.
4. **`docs/api/conventions.md`** section 9: `observed_time_utc` nullable; the two `observed_` members; a null timestamp requires a null bound and its `_time_unknown` reason; a zero source bound is not a bound.
5. **ADR-0007**: point to ADR-0026 section 4B for stream ends and scopes, and to the reason-code registry. ADR-0007 itself was not edited.
6. **Threat model**, rows to consider: a lost tail reported as tampering (closed, R9); a crash used to hide a truncated tail (detected as `incomplete` for that epoch; the tail itself is not recoverable); an ingestion that fills an unknown time (prevented by `check_envelope_times` for sensor events).
7. **Traceability and `CHANGELOG.md`**: tests added in this round: `ManifestChain.AMissingTailOfTheLinkedEpochIsAbsentDataNotAMismatch`, `StreamEnd.*` (6), `Scopes.*` (5), four `Envelope.*` tests, and 63 contract tests. NFR-FOR-001 stays Partial until Linux runs.
8. **`current.md`, `implementation-status.md`, `PHASE-INDEX.md`, the execution matrix**: 2A implemented and reviewed locally, second round complete, publication candidate prepared, not pushed, gate open.
9. **`docs/security/repository-visibility-exception.md`**: a row for `feat/2a-evidence-envelope` when the push is made.
10. **Notices**: no dependency was added or changed. The earlier request about the OpenSSL row stands.

## 8. Decisions requested from Daniel

These are this session's readings of the decisions. Each is implemented and tested, and each can be changed without touching the others.

| Choice made | Why | The alternative |
|---|---|---|
| "Unclean termination with an unknown tail" is read literally: an end reported unclean whose signed final record is held verifies, because the tail is then known | In a normal stop the stop record is the last record sequenced, after the queue is drained (your answer 1). When it is held, nothing of the stream can lie beyond it, whatever happened to the process afterwards | Force `incomplete` for every unclean report. Then a crash after a complete stream lowers its verdict for no missing record |
| A stream with no end statement is an ordinary warning | A 1.0 source cannot make the statement, and a running stream has not ended. Treating both like a crash would mean no such stream ever passes | Force `incomplete` for these too, once every supported source is at lifecycle 1.1 |
| A failed epoch link lowers the later epoch, which made the claim, and not the earlier one | The earlier epoch's own evidence is unaffected by another manifest's false statement about it | Lower both |
| `check_envelope_times` covers `sensor.` event types only | The library does not know the layout of other events | A per-type table, when other sources exist |

Open as before: OD-07 and the 9B choices; the production retirement grace (DC-EVD-004); the status of ADR-0024 to ADR-0026, which stay Proposed until Linux and hosted CI results exist.

## 9. Remaining actions for 2A acceptance

1. Session 1 runs the Linux runbook on the candidate's validation commit and records every step with its label.
2. Any finding is fixed in this worktree with the failing output kept; the affected steps run again; the candidate is extended, never rewritten.
3. Publication checks on the candidate's tip; the push by explicit refspec.
4. The pull request and hosted CI on the pushed head: `native-linux`, `native-sanitizers`, `native-fuzz-smoke`, `evidence-fuzz-smoke`, `web`, `native-format`, `native-lint`, `secrets`, `licenses`.
5. The coordinator's records and decision IDs.
6. The merge, as Daniel directs, and the Linux and CI rows in the evidence record.
7. Daniel's acceptance.

Not needed for 2A acceptance, and recorded as open: the C5 wire contracts, DC-SEN-049, the 9B choices.

## 10. What this session did not do

- No push, pull request, hosted CI run or merge. No force operation, no amended or rewritten commit.
- No lab access: the VM was not started or contacted. No `sudo`, no package installation, no cloud or hosting access, no spending.
- No edit to the coordinator's files, to `native/forge-sensor`, to `packages/contracts/schemas/sensor` or to another session's worktree.
- No dependency, key file, credential or real personal data added. Every fixture is synthetic.
- No claim that Phase 2A is accepted, that a sanitizer passed, or that anything ran on Linux.

## 11. Owner authorization for validation, publication, the pull request and one CI run

Received by Session 3 from Daniel on 2026-12-21, after this handoff and the publication candidate were written (about 21:10Z). It approves the sequence Session 1 and Session 3 had agreed, with conditions. It is recorded here as received; the decision ID is the coordinator's to assign. Session 1 should hold its own copy from Daniel: a message between sessions is not an owner approval.

**What is authorized, and on what condition.**

| Action | Status | Condition |
|---|---|---|
| The Linux lab validation of candidate commit `d5301e0`, run by Session 1 with the approved runbook | Authorized | Only once the Mac's memory pressure is back to normal. Session 4's Playwright suite is not interrupted, no other session's process is stopped, and no competing heavy work is run |
| Documents-only commits that add the Linux results | Authorized | After the validation succeeds. The validated implementation and the existing history are preserved |
| Publication of the candidate by the agreed explicit refspec | **Conditional** | All of: the Linux validation succeeded; nothing but documents changed after `d5301e0` (no executable code, dependency, workflow, build configuration or runtime behaviour); every established publication and security check was repeated and is clean; Session 1 confirmed that the lab evidence record exists. No private coordinator record and no unrelated unpublished commit is published |
| The Phase 2A pull request, opened by Session 1 | **Conditional** | All of the above completed. Before opening: the source branch, target branch, exact head SHA, ancestry, publication scope and expected CI resource use are verified |
| One hosted CI run | **Conditional** | The same. Every required job must pass on the exact head of the pull request (DEC-OPS-03). No duplicate workflow and no unnecessary rerun |

**What is not authorized.**

| Action | Status |
|---|---|
| A corrective implementation push | Not authorized |
| Any further CI run | Not authorized |
| Publication of coordinator records | Not authorized |
| The merge into `main` | Not authorized. Daniel gives it explicitly, after the merge-readiness assessment |

**If a mandatory validation fails:** stop, report the failure, and do not publish.

**Ownership.** Session 1: the pull request, hosted CI monitoring, the coordination records and the merge-readiness assessment. Session 3: technical investigation, evidence preparation and regression assessments. Actions are coordinated so that nothing is done twice.

**The final report** is one consolidated report: the Linux validation results; the validated candidate SHA; the published documents-only tip SHA; the evidence that the implementation did not change; the publication and security check results; the pull request number and URL; the hosted CI job outcomes and runner minutes used; compliance with the Phase 2A acceptance criteria; outstanding limitations and risks; a merge-readiness recommendation. Work then stops until Daniel authorizes the merge.

**What this changes in this file.** Section 5's table stands. Session 1's point that the pull request and CI needed Daniel's own authorization for 2A is answered by this message, conditionally. Section 9's steps 3 and 4 are now authorized under the conditions above; steps 6 and 7 stay with Daniel. A CI failure is investigated by Session 3, and its fix is not pushed without a new authorization.

**Follow-up from Daniel, the same day.** He approved the division of the reporting and granted no additional authorization:

- Session 1 owns the consolidated Phase 2A report, the pull request, hosted CI monitoring and the merge-readiness assessment.
- Session 3 supplies four parts: the evidence that the implementation is unchanged from `d5301e0`; the publication and security verification results; compliance with the acceptance criteria; and the outstanding limitations, risks and evidence gaps.
- Before publication, Session 3 verifies that replaying this authorization record and the Linux evidence onto the candidate introduces documents-only changes and brings no unrelated or private coordinator record with it.
- The conditional boundaries above are unchanged. No heavy work starts while the Mac is under memory pressure, and Session 4's Playwright suite is left to finish. If a mandatory validation or publication check fails, work stops and the failure is reported without a push.
- Session 3 continues once Session 1 confirms that the Linux validation succeeded and that the evidence record exists.

**Clarification from Daniel, the same day.** A later instruction ("do not push, open a pull request, trigger hosted CI or merge without my explicit authorization") does not revoke, replace or supersede the authorization above, which the coordinator recorded as DEC-1D-139. Once every condition of that decision is met, including a successful Linux validation and the existence of the evidence record, Session 3 pushes the documents-only tip by the agreed refspec without asking again. Session 1 opens the pull request and starts the single authorized CI run. The merge authorization is Daniel's alone. If the validation fails, the candidate changes, the publication scope grows, or a condition cannot be met, work stops and is reported to Daniel before anything else is done. Nothing beyond DEC-1D-139 is granted. Until the validation, the candidate stays at `d5301e0`, unmodified and unpublished; Daniel authorized Session 1 to stop the two preview development servers temporarily to free memory for the lab window.

**Amendment to the publication timing, from Daniel, the same day.** Session 1 found that 3A and 2A both change `.github/workflows/ci.yml` and `packages/contracts/package.json`. Daniel approved merging 3A first, so that the 2A pull request is tested against the updated `main` and no CI run is repeated. Session 1 records the formal amendment to DEC-1D-139. As received by Session 3:

- Unchanged: the Linux validation of `d5301e0`, the evidence record and the preparation of the documents-only candidate go ahead when Session 1 opens the lab window.
- New: no push directly after a successful validation. The push waits until all four hold: 3A is accepted and merged into `main`; the automatic CI run on `main` after that merge has passed; Session 1 has confirmed that 2A is still compatible with the updated `main`; every original condition of DEC-1D-139 still holds.
- When they hold, the conditional authorization for the push, the pull request and the single CI run before the merge stays valid without a fresh approval.
- If compatibility needs a change to the validated implementation, work stops and is reported to Daniel first. A changed implementation would no longer be covered by the Linux validation of `d5301e0`.
- The validated candidate, the evidence and these records are preserved.

A first, read-only look at compatibility, made by Session 3 on the Mac without a checkout: `git merge-tree --write-tree publish/2a-evidence-envelope publish/3a-api-foundation` (`d5301e0` with 3A's pull request head `9425992`) exits 0, with no conflict. The two files both branches change merge cleanly: the merged `package.json` parses and keeps both sets of exports, and the merged `ci.yml` parses with both new jobs, `evidence-fuzz-smoke` and `control-plane`. This shows that the texts merge. It does not show that the merged tree builds or passes its tests: nothing was built or run on it.

**Commit identity, from Daniel, 2026-12-22 (DEC-1D-151).** From this decision on, every commit is made as Daniel Amoako Kodua, his `officialjwise` GitHub account, with that account's no-reply address. The repository's own Git configuration sets it for every worktree; the per-commit `Bot` override is no longer used. The Claude co-author trailer stays. For 2A, Daniel decided, with no further approval needed:

- Commits made before the decision keep the author name `Bot`. That covers the 26 commits of the candidate through `d5301e0` and the local record commits that are replayed onto it later. A replay by `git cherry-pick` keeps the original author, date, message and patch; only the committer of the new commit carries the new name.
- Commits made after the decision carry the new name as author on both branches.
- The publication checks therefore report one approved no-reply address under two author names. This is an accepted historical exception, not a finding. A third name, or any other address, is still a finding.
- No existing commit is rewritten to make the names uniform.

The candidate and the validation sequence above are unchanged.

**Lab disk space and the removal of temporary build trees, from Daniel, 2026-12-22 (DEC-1D-153, DEC-1D-154).** Session 1 started the lab and its preflight was clean, but the guest had 5.13 GiB free and the runbook's precondition is 6 GiB, so the run did not start. The 6 GiB figure is a margin chosen without a Linux measurement. Daniel approved this session's option over freeing space by removing preserved builds, with no further approval needed:

- The run is still the runbook on exactly `d5301e0`, sections in order. Each temporary 2A build tree (`build/ci-linux`, `build/asan`, `build/tsan`, `build/fuzz`, in the 2A lab checkout only) is removed after its own section succeeds.
- Before a tree is removed, everything of evidential value that lives only inside it is saved outside it: its size, its `CMakeCache.txt`, the compiler lines, `Testing/Temporary/LastTest.log`, the dependency install log and the SHA-256 of each built executable. The step logs, the digest lists and the fuzz corpora are already written outside the trees.
- A tree whose section failed is kept for diagnosis. `build/fuzz` is kept if a harness wrote an artifact. Historical builds, earlier run records and other checkouts are not touched.
- Free space is read before each section and after each removal.

This is a deviation from the runbook as it stands at `d5301e0`, approved by Daniel. It changes no command that produces a result and no commit. It is written in the run record and will be noted beside the Linux rows of the evidence record. Checked by this session on 2026-12-22: no later section reads an earlier tree. Section 4 uses `build/ci-linux` only; section 5 uses no build tree; sections 6, 7 and 8 each use their own tree; the fuzz reproduction of section 10 applies only while `build/fuzz` exists. Two lines of the runbook read a tree after its section: the compiler line from `build/asan/CMakeCache.txt`, which the saved copy answers, and the final `du` of all four trees in section 11, which the saved sizes replace.

**The result of the Linux run and the ASan step, from Daniel, 2026-12-22 (DEC-1D-156, recorded in coordination records not yet published).** Session 1 ran the runbook on `d5301e0` on 2026-12-22. Every section passed except section 6: with the lab's default compiler, GCC 13.3.0, three tests reached their time limits under ASan, with no sanitizer report. The same tests pass under Clang 18 with the same options. The results are in section 9 of the evidence record (`docs/evidence/phase-2a/README.md`). Because a mandatory step failed, this session stopped and reported to Daniel before doing anything to the candidate. Daniel decided:

- `d5301e0` stays the tested implementation candidate. It is not changed.
- The Clang sanitizer evidence is accepted within its demonstrated scope. The GCC ASan step stays a FAIL, and the unexplained cost stays an open investigation (DC-VAL-007).
- The Linux results and the runbook corrections are added as documents-only commits. The tested implementation revision and the later documentation commits are kept distinct: the validated commit is `d5301e0`, and the published tip is a later commit that differs from it in documents only.
- The implementation is not changed for the GCC slowdown unless the investigation finds a genuine defect.
- The compatibility and publication requirements above are unchanged. No push happens before 3A is in `main`, its CI run on `main` has passed and Session 1 has confirmed that 2A is compatible with the updated `main`.

This session's reading of the decision, for the conditions above: where the authorization says that the Linux validation succeeded, the condition is now that the validation ran, its one failed step is recorded as failed, and the owner accepted the evidence as section 9.7 of the evidence record states. Nothing else in the authorization changes.
