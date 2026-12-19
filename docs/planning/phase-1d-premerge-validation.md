# Phase 1D pre-merge validation plan

| Field | Value |
| --- | --- |
| Status | Plan, in execution since 2026-12-18. Approved: the harness correction (DEC-1D-26), the session-end validation improvement (DEC-1D-42), scenario C1 (DEC-1D-41; mandatory before the merge, DEC-1D-57). **Decided on 2026-12-18 (DEC-1D-57):** I-1 approved; I-2 deferred after the merge (register DC-SEN-042); section 3.4, the recommended option; the killed-session rule, with a condition (section 2.2); DC-SEN-038, option (a), with precision-boundary tests. **Steps 1 to 4 done locally on 2026-12-18** in commit `8f12c3a`, not pushed; step 5 is open (section 8) |
| Date | 2026-12-17 |
| Scope | The work after the six live runs of linux-validation.md 11.9 and before Daniel's decision on merging PR #17. Merging is not authorized |
| Constraint | The six live runs use the tested commit `a5898c1`. Everything in this plan is a new commit after them; the runs' evidence keeps its `a5898c1` attribution and is never edited to pass (DEC-1D-26, DEC-1D-38) |

## 1. Order of work

1. Finish live runs 5 (spool full) and 6 (file and network) at `a5898c1`, each verified independently.
2. Correct the lab harness (section 2), including the session-end validation (section 3).
3. Implement and run scenario C1 (section 4).
4. Revalidate the preserved evidence of the six runs with the corrected harness (section 5).
5. Pre-merge checks (section 7). The merge itself stays Daniel's decision.

## 2. Harness correction (DEC-1D-26)

**Done ahead of this window (2026-12-18, DEC-1D-44): DC-SEN-039.** Live run 5 failed two spool-health lines because the smoke harness's `flag()` kept its command's output. `991cc67` fixes it in the library (`delivery_flag`, `delivery_check_spool_health`, a FAIL line when a checker prints nothing) and adds `delivery-health.test.sh` to CI's script tests; [evidence section 14.3](../evidence/phase-1d/README.md). The correction below builds on that commit. The preserved run 5 evidence has already been evaluated by `991cc67` for those lines (19 of 19); section 5 still revalidates it with the complete correction.

**Owner decisions of 2026-12-18 (DEC-1D-45, DEC-1D-46, DEC-1D-50, DEC-1D-51).**

- Run 5 is accepted within its demonstrated scope.
- DC-SEN-039 is confirmed, and marked implemented locally pending the final CI and acceptance of the corrected harness.
- Run 6 is authorized at `a5898c1`. Its independent checker was committed before the run (`ecda25b`, evidence section 15).
- After run 6 this plan proceeds: scenario C1 and the remaining harness corrections, then the revalidation and the pre-merge checks.
- The final candidate and its validation evidence are presented to Daniel for review before merge authorization is requested.

### 2.1 The eight items

| Item | How it is checked |
| --- | --- |
| 1. Expected session end reasons | Each scenario has a profile (2.2); the receiver's `sessions.ended` must match it exactly |
| 2. Unexpected protocol ERROR codes | `errors_received` may hold only the profile's codes (`shutting_down` at an orderly stop); any other code fails |
| 3. Unexpected errors sent by the receiver | `errors_sent` must match the profile (`shutting_down` only when the harness stops a receiver while the collector runs) |
| 4. Unexpected connection failures | `connection_failures`, `hello_timeouts`, `accept_failures`, `refused_busy` and `epoch_reused` are 0 unless the profile names them |
| 5. Reconciling session counters | The receivers' sessions add up to the sender's sessions across the scenario's collector runs; a killed run's sessions are derived as the remainder and must be 1 or more |
| 6. Orderly stop versus drain timeout | From the collector's evidence: `sensor_stop` present, `drained` true, no `stop_drain_timeout`, exit status 0. A run whose drain timed out never passes as an orderly stop |
| 7. Intentionally injected failures | A crash point, a kill or an outage is expected only where the scenario injects it, and must be present there: a crash marker, exit status 86, exit status 137 |
| 8. Scenario-specific criteria | The profiles below |

### 2.2 Scenario profiles

The profiles are the expectations of the independent checkers written before each run (`docs/evidence/phase-1d/lab-runs/session-end-check*.jq`), moved into the harness.

| Scenario | Receiver instances | Expected session ends at the receiver | Sender |
| --- | --- | --- | --- |
| `smoke`, `signal` | One, up throughout | 1 session, `error_received`, the only ERROR received `shutting_down` | 1 session, no reconnect |
| `restart` | One, up throughout | 2 sessions: the killed run's ends `peer_closed` (see the rule below); the restarted run's ends `error_received`, `shutting_down` | The restarted run: sessions per stream with a backlog, plus 1 |
| `receiver-outage` | r1 crashes at its hook (no summary); r2 | r2: 1 session, `error_received`, `shutting_down` | 2 sessions, at least 1 reconnect; the stored batch settled by coverage or answered duplicate |
| `spool-full` | r1 stopped by the harness; r2 | r1: 1 session, `error_sent`, `shutting_down`; r2: 1 session, `error_received`, `shutting_down` | 2 sessions, connect attempts above sessions |
| file and network (run 6) | Fixed with its independent checker before run 6 | | |

**The killed session's end in `restart` (for Daniel's decision).** Live run 3 ended it `peer_closed`, and run 3's independent checker required that. A killed peer can also produce a reset, which the receiver counts as `connection_failed`, when the receiver's last ACK was still unread at the kill.

- **Proposal:** accept either `peer_closed` or `connection_failed` for the killed run's session, and nothing else.
- This is a new criterion for the corrected harness. It does not change run 3's acceptance.
- **Decided (DEC-1D-57):** a reset (`connection_failed`) is accepted for the killed collector's session only when the crash's circumstances support it: the kill is established (exit status 137), the session is the killed run's, and nothing else failed (no other end reason, ERROR code or connection failure beyond the profile).

### 2.3 Regression fixtures

- **Positive fixtures.** The preserved outputs of the six runs, each against its own profile.
- **Negative fixtures.** Mutated copies of them. The harness must reject each one:
  - an extra ERROR code received or sent;
  - a `connection_failed` in `smoke`;
  - session counts that do not add up;
  - a missing crash marker or the wrong exit status;
  - `stop_drain_timeout`, or a missing `sensor_stop`;
  - a duplicate stored batch;
  - a loss in a no-loss scenario;
  - a spool loss not covered exactly by markers.
- **The fixtures are copies.** The preserved evidence itself is never modified.
- **A stale comment.** The header comment of `native/forge-sensor/tests/lab/delivery-lib.test.sh` still describes scenario G as it was before `1749bdb` ("only the two checks of the stop may fail"). Its code asserts what DC-SEN-036 requires: with the spool full at shutdown, the stop record is stored, exactly once, and reports the whole spool loss. The comment is corrected in this window; it is not changed in the frozen tree.

## 3. Session-end validation (DEC-1D-42)

### 3.1 What the harness can do without any change to the tested code

- Check the end-reason counts against the scenario's profile (section 2.2).
- Check them against the collector's own facts: how many runs stopped orderly (each ends its last session with `shutting_down`), and how many were killed.
- Check the receivers' session totals against the senders' (section 2.1, item 5).

### 3.2 What it cannot establish

- **With two or more sessions at one receiver,** which session ended how. The counts are consistent with the inference of evidence section 12.3, but they do not record it.
- **The end of a session whose receiver process crashed.** That receiver writes no summary, and the sender records no end reasons (evidence section 13.4).

### 3.3 Instrumentation changes (decided 2026-12-18, DEC-1D-57: I-1 approved, I-2 deferred)

**I-1, the development test receiver.** Per-session end records in the receiver's summary.

- **Scope.** A bounded list: the first 1,024 sessions, then an overflow counter. Each entry holds:
  - the session index and session ID;
  - the collector ID, boot ID, stream epoch and stream nonce (`null` before HELLO);
  - whether HELLO_ACK was sent;
  - the end reason and the ERROR code received or sent;
  - the session's batches accepted, answered duplicate and rejected.

  The summary format moves to version 2.
- **What it does not change.** The receiver is a loopback test tool, not the Phase 2B ingestion endpoint (`receiver/README.md`). I-1 changes neither the protocol, nor the collector, nor the spool, nor any evidence semantics.
- **Effect.** It turns the inference of evidence section 12.3 into a recorded fact. It cannot record a session whose receiver crashed.
- **Recommendation:** approve, implemented with the harness correction.

**I-2, the collector (production code).** The sender records how each session ended from its own side.

- **Scope.** Counts by end reason: connect failed, peer closed, ERROR received with its code, ERROR sent with its code, stop. Also the last session's end.
- **Where it shows.** In the sender's status, and in the lab and mock collector summaries.
- **This is a production instrumentation change.** If it is also exposed in health, that is an additive change of the health contract (1.3 to 1.4), with its tests.
- **Effect.** It is the only way to record the collector's view of a session whose receiver crashed (the outage scenario).
- **Recommendation:** not before the merge. Run 4's crash marker and the sender's counters establish its criteria without it. Decide whether to schedule it with Phase 1D-P or the health contract's next revision.

### 3.4 The preserved runs and per-session attribution (decided 2026-12-18: the recommended option, DEC-1D-57)

The six runs were made with receiver summary version 1, so per-session records cannot be produced for them after the fact. DEC-1D-26 repeats a scenario whose preserved evidence cannot establish the corrected criteria.

- **Recommended:** for the preserved runs, the corrected criteria are the end-reason counts, the profiles and the reconciliation of section 2, which their evidence can establish. Per-session attribution is required only for runs made after I-1.
- **The alternative:** require per-session attribution for every multi-session scenario. That repeats runs 3, 4 and 5.

## 4. Scenario C1 (DEC-1D-41): a known persisted backlog, then SIGKILL

### 4.1 Where it runs

- **The scenario.** A new scenario C in `native/forge-sensor/collector/tests/collector_crash_test.sh`, portable, run in CI on Linux and on macOS. It uses the existing mock collector and test receiver, unchanged.
- **The new tool.** A test-only spool audit tool (4.2).
- **No implementation under test changes.**

### 4.2 Establishing the backlog independently

The collector's own reports are not independent evidence of what it persisted. Two readers establish the backlog.

- **A spool audit tool**, test-only and read-only. It is written from `native/forge-sensor/spool/FORMAT.md`, calls OpenSSL directly and does not link the spool library. For each segment it:
  1. checks the header;
  2. derives the segment key (HKDF-SHA256);
  3. authenticates and decrypts each frame (AES-256-GCM, with the header and index as additional data);
  4. parses the body;
  5. reads the commit state and its checksum.

  It reports each record: segment, index, kind, record ID, stream identity (boot ID, epoch, nonce), sequence range, event count, payload SHA-256 and whether it is settled.

  Its own unit tests use spools written by the spool library, plus tampered copies: a record that fails authentication is reported, never counted.
- **A keyless cross-check** (`python3 -I`, standard library only):
  - the number of frames per segment, from the plaintext length and index fields;
  - the commit state, verified by its SHA-256 checksum.

### 4.3 Procedure

1. **Reserve a port with no receiver listening,** so every connection attempt of the first run is refused.
2. **Start the mock collector** with the default encrypted spool, lifecycle records on, a heartbeat interval longer than the test, a fixture of known content and `--hold-ms`.
3. **Audit the state directory until it settles.** Two consecutive audits at least 1 s apart must return the same records. There must be at least one unsettled record and no settled one. That result is the **known backlog B**:
   - its stream identity, including the nonce;
   - sequences 1 to L;
   - the record IDs;
   - the payload digests.
4. **Kill the collector with SIGKILL.** It must exit 137.
5. **Audit again.** The result must equal B exactly.
6. **Start the receiver** on the reserved port. Restart the collector on the same state directory with nothing to emit; it drains and stops.
7. **Start the collector a third time** on the same state directory, with the receiver up and nothing to emit.

### 4.4 Assertions

| Property | Assertion |
| --- | --- |
| Recovery | The restarted collector takes the next epoch, drains and exits 0, with nothing pending |
| Content equivalence | Every record exported for epoch 1 equals, field for field, the record decoded from B with the same sequence number. Every batch ID of B is stored at the receiver |
| Ordering | Epoch 1 is delivered in a session of its own before epoch 2 (the restarted sender has 2 sessions). In the receiver's log, every epoch-1 batch precedes epoch 2's. Sequences 1 to L are contiguous; no batch is out of order |
| Attribution | Each epoch-1 record at the receiver carries B's collector ID, boot ID, epoch 1 and **B's nonce**, recorded before the kill and different from the restarted run's. Its attribution fields equal those of the fixture record it came from |
| Acknowledgment | The restarted run's durable acknowledgments cover every batch of B and of epoch 2. An audit after the run shows no unsettled record of epoch 1 or 2 |
| Duplicate prevention | No duplicate at the receiver; every sequence is stored once. The third start sends no batch of epoch 1 or 2, and the receiver's stream state for them is unchanged |

### 4.5 It cannot pass falsely

**The test fails, never skips, when:**

- the audit tool is missing or reports an error;
- B is empty, or not contiguous from 1;
- any record of B is settled before the kill;
- the two audits before the kill differ;
- the audit after the kill differs from B.

**Its negative self-tests, which must fail:**

- **N1:** a receiver is reachable during the first run, so the backlog is settled before the kill. The backlog step must fail.
- **N2:** a record tampered with after the kill is not counted as backlog, and is reported as unauthenticated.
- **N3:** an empty state directory.

### 4.6 Mapping and limits

- **Requirements.** FR-SEN-012, a durable spool with acknowledgments; restart is in its acceptance criteria.
- **Register.** DC-SEN-037 is verified only with merged code, CI evidence and Daniel's acceptance.
- **DC-SEN-035 is not measured.** C1 makes the volatile window empty by design. The window's size is measured in 1D-P.6.
- **Limits.** C1 kills a process. The page cache survives, so it says nothing about an operating-system crash, a power failure or a storage failure.

## 5. Revalidating the preserved evidence

- **What runs.** The corrected harness runs over each of the six preserved run directories, and its results are recorded beside the original checks.
- **When a run does not pass.** A run whose preserved evidence cannot establish the corrected criteria (decided under 3.4) is repeated as a new run at the merge candidate's commit. Its original evidence stays as it is.

## 6. DC-SEN-038: 64-bit values in the collector summaries (decided 2026-12-18: option (a), DEC-1D-57)

Evidence section 13.7 explains the representation difference: the collector summaries write epoch and last sequence as JSON numbers, which breaks `docs/api/conventions.md`. Nothing is changed now (DEC-1D-43).

| Option | What it means |
| --- | --- |
| (a) Align with the convention | Decimal strings in the `delivery` block of `agentforge.sensor.lab_smoke_summary` (schema version 1.2) and in the mock collector's summary, with the checkers and tests updated, in the harness-correction window. This changes lab tool code, not the protocol or evidence |
| (b) Leave it | Document that the lab summaries are diagnostics, not data contracts |

**Recommended: (a).** The checkers change in that window anyway, and a consumer then never meets a 64-bit number.

## 7. Before the merge decision

- **CI.** All 13 checks pass on the exact final head.
- **Secrets.** gitleaks over the commit range finds nothing.
- **Evidence publication.** The review of DEC-1D-31 is done, with sanitized copies documented where needed.
- **Records.** The readiness report, the register and the traceability matrix are updated.
- **Pushing.** Nothing is pushed until Daniel resolves the pending planning decisions and the evidence-publication review (DEC-1D-38). The merge is his decision.

## 8. Results (2026-12-18, local commit `8f12c3a`)

Full record: [evidence section 17](../evidence/phase-1d/README.md). Everything here ran on the Mac without privileges. Nothing ran in CI or in the lab for this commit.

| Step | Result |
| --- | --- |
| 1. Live runs 5 and 6 | Done at `a5898c1`, verified independently (evidence sections 14 and 15). Run 5's original FAIL stands |
| 2. Harness correction | Done. The eight items per scenario profile (`delivery-sessions.jq`, `delivery_check_sessions`), wired into both run scripts; r1's exit status now in `run-summary.txt`; the reset rule of section 2.2 with its conditions; the regression fixtures of 2.3 in `delivery-lib.test.sh` (scenarios A, C, D, F and the new H). The stale comment of scenario G is corrected: the stop record is stored exactly once and reports the whole spool loss (DC-SEN-036) |
| 2. I-1 | Done in the development test receiver: summary version 2 with per-session records |
| 6. DC-SEN-038 | Done, option (a): loader summary 1.2, mock collector summary 2, decimal-string checkers, tests at 2^53 + 1 and the 2^64 bound. The loader is Linux-only and compiles only in CI |
| 3. Scenario C1 | PASS, three consecutive runs and in the full suite. Backlog B of 6 records (sequences 1 to 44) established by the independent audit; recovery, content, ordering, attribution, acknowledgment and duplicate checks as section 4.4; the three negative cases of 4.5 refused. Not run in CI yet |
| 4. Revalidation | All six preserved runs PASS under the corrected harness; their originals unchanged (digests checked before and after). Under 3.4 no run needs repeating; run 3's killed session ended `peer_closed`, so the reset rule did not arise. The lab check's coverage of `signal` and `restart` is a new finding outside the eight items, DC-SEN-043 |
| 5. Pre-merge checks | **Open.** CTest 836 of 836, clang-tidy, clang-format, shellcheck, the portability check, Prettier and gitleaks pass locally. CI needs a push. The evidence-publication review and the push are Daniel's decisions |

**Effect on earlier evidence.** The six runs stay valid for `a5898c1`. The build equivalence of evidence section 9 does not extend to the changed loader and receiver. One targeted live run at the final candidate (`restart --delivery`, preceded by a non-root lab build and test) would exercise the new summaries and the per-session attribution of a killed session live; recommended, Daniel's decision (evidence 17.5).
