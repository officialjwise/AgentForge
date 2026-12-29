# Handoff: Phase 4A backend contract, workspace and run lifecycle

| Field                 | Value                                                                                                                     |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| Date                  | 2026-12-24                                                                                                                |
| Phase or subphase     | 4A (prompt: `prompts/04a-backend-contract-workspace-lifecycle.md`), under the entry exception of prompt 04 section 2.1    |
| Environment           | macOS local (arm64) with a disposable PostgreSQL 16; hosted CI on x86-64 Linux with PostgreSQL 17.12. Not the lab         |
| Branch                | `feat/runtime-backend-contract`                                                                                           |
| Starting `main` SHA   | `c5ff7423`                                                                                                                |
| Ending state          | Merged on 2026-12-25 with [#57](https://github.com/officialjwise/AgentForge/pull/57). Merging is not acceptance. See section 8 |
| Model and effort used | `opus`; see section 10                                                                                                    |

## 1. Scope executed and scope not executed

- Executed: the Protobuf contracts and JSON Schemas; the state machines of workspaces, runs and attempts; the `runtime` schema with its own migration runner; the broker with reconciliation; the worker and its link; a fake and a local backend; the confined file API; artifacts; the event stream and outbox relay; the contract suite; `runtimectl`; a CI job; documents.
- Deliberately not executed: PTYs, containers, remote enrollment, migration between backends, and the compute profile catalogue (4B, 4C, 4D, 9C-1). Nothing of 3A, 3B or 3C was changed.
- **The local backend isolates nothing.** It starts ordinary processes with the rights of the user. It is for synthetic workspaces.

## 2. Starting state and discrepancies

| Expected (prompt)                                                | Actual (repository)                                                                     | Reconciliation                                                                                                 |
| ---------------------------------------------------------------- | --------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| Upper-case error names, `run.state_changed`                      | Accepted conventions want `<domain>.<reason>` and `<domain>.<entity>.<past_tense_verb>` | Mapped in [ADR-0051](../../adr/ADR-0051-runtime-rpc-and-module-layout.md) decision 6                           |
| Service tokens for `forge-runtime` from 3B                       | 3B issues none with that audience                                                       | The checks are real and the tests sign their own tokens. `runtimectl` is of no use against a shared broker yet |
| The runner of 3A applies the migrations, or a documented command | It would need a change of 3A                                                            | A runner of its own with the same rules: `runtime-broker migrate`                                              |
| Outbox publishes to NATS in Docker Compose                       | No development NATS user may publish runtime subjects                                   | Tested against nats-server 2.15.3 inside the test process                                                      |
| `golangci-lint`                                                  | Its license is GPL-3.0 and needs the owner's approval                                   | `go vet` and `staticcheck`                                                                                     |
| `buf breaking` against `main`                                    | `main` has no Protobuf contracts yet                                                    | The target says so and passes. The first real comparison is after the merge                                    |

## 3. Files changed, decisions, ADRs and requirements

- Files: `services/sandbox-manager` (new), `packages/protobuf` (new), `packages/contracts/runtime` and its fixtures and test (new), `.github/workflows/ci.yml` (one job added), `DEVELOPMENT.md`, `THIRD_PARTY_NOTICES.md`, `docs/architecture`, `docs/security/threat-model.md`, `docs/operations/environment-matrix.md`, one row and the next free number in `docs/adr/README.md`.
- ADR: [0051](../../adr/ADR-0051-runtime-rpc-and-module-layout.md), Proposed. The behaviour is in [runtime state machines](../../architecture/runtime-state-machines.md).
- Requirements: FR-RUN-001, FR-RUN-002, FR-RUN-003 and the contract part of FR-RUN-009.

## 4. Commands and results

On 2026-12-24, and on the Mac unless the row says otherwise, with the code of `7fad817b`. Later commits change the CI workflow, the Makefile, documents and the formatting of JSON Schemas and one TypeScript test. The commands run in `services/sandbox-manager`, with Go 1.26.12.

| Check                            | Command                                                                       | Exit | Result  | Notes                                                                                                                                                                                               |
| -------------------------------- | ----------------------------------------------------------------------------- | ---- | ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| All tests with the race detector | `RUNTIME_TEST_REQUIRED=1 go test -race -count=1 ./...`                        | 0    | PASS    | 19 packages, PostgreSQL 16                                                                                                                                                                          |
| Static checks                    | `make fmt-check vet staticcheck`                                              | 0    | PASS    |                                                                                                                                                                                                     |
| Contracts                        | `make lint-proto generate-check breaking`                                     | 0    | PASS    | On the final files. `main` has nothing to compare with yet                                                                                                                                          |
| Schemas in TypeScript            | `vitest run test/runtime-contract.test.ts` in `packages/contracts`            | 0    | PASS    | 29 tests, on the final files                                                                                                                                                                        |
| Modules and licenses             | `go mod verify`, `go mod tidy -diff`, `make licenses`                         | 0    | PASS    | 20 modules                                                                                                                                                                                          |
| Fuzzing                          | `make fuzz`, three targets for 30 s each                                      | 0    | PASS    |                                                                                                                                                                                                     |
| Contract suite by hand           | `runtimectl contract-test -backend fake`, and `-backend local -root <folder>` | 0    | PASS    | 0 failed in each                                                                                                                                                                                    |
| The real programs                | Broker and local worker for a minute                                          | 0    | PASS    | Clean end on SIGTERM. Refused: `production`, and a second broker on the same database                                                                                                               |
| CI job `runtime`, x86-64 Linux   | the job's steps, at `561f3f15`                                                | 0    | PASS    | The same 19 packages with the race detector, contracts, static checks, licenses, and fuzzing for 20 s each. At `e8e4639d` the job failed before any test: it installed Go 1.26.0 instead of 1.26.12 |
| Lab, `aarch64` Linux             |                                                                               |      | NOT RUN | Belongs to 4C                                                                                                                                                                                       |

| Target | Measured                                                                                                                                |
| ------ | --------------------------------------------------------------------------------------------------------------------------------------- |
| 4A-N01 | 100 calls at once with one key made one run                                                                                             |
| 4A-N02 | 200 random sequences in a row kept the invariants, and 96 more with the race detector                                                   |
| 4A-N03 | 10,010 events, read again from 100 random places without a gap or a repetition, in 1.8 s                                                |
| 4A-N04 | 4 runs were reconciled and closed 0.7 s after the worker came back. A run that lost its connection 12 times was asked at once each time |
| 4A-N05 | 74 of 74 paths refused; during 3,779 swaps of a symlink no read left the workspace (counts from macOS). The same tests pass on Linux    |
| 4A-N06 | 2.7 s for the fake and 1.8 s for the local backend                                                                                      |
| 4A-N07 | At most 15.7 MiB for the idle broker, over one minute with one worker connected                                                         |

N03, N04 and N07 were measured with `fsync` on and without the race detector, on a machine that was short of memory.

**Failures on the way.** The first runs against a database failed and showed four defects, which are fixed and have tests: deadlocks between a start and the events of other runs; up to 30 s of waiting after several lost connections although a new one was there; a stop that was asked for during reconciliation and left the run in `running`; and a wrong error code for an unknown permission. Commit `a5b71256` was made although the suite had failed, since the command hid the exit code. `7fad817b` fixes what had failed.

Of 16 guards that were broken on purpose, 14 are caught by a test. The other two are second safeguards: the check for open runs when a workspace is destroyed, which the state table refuses as well, and `SKIP LOCKED` in the relay, which only changes who waits.

## 5. Security, privacy and evidence impact

- New rows in the [threat model](../../security/threat-model.md) section 6.6 and in [trust domains](../../architecture/trust-domains.md). The broker listens on loopback only and refuses every environment but `dev` and `test`.
- Decisions, the directory of services and worker credentials are development files. Whoever can write them controls the broker.
- Events hold IDs, states and digests, never output or file content. A run's command and environment are stored in `runtime.runs` (class C3).
- **Evidence gap.** Runtime events are claims of the platform about itself. Nothing sends them to the evidence ingestion, and no sensor observes the local backend.

## 6. Known issues, BLOCKED and NOT RUN items

| Item                                                 | Status  | Missing prerequisite                                   | Command to run later                            |
| ---------------------------------------------------- | ------- | ------------------------------------------------------ | ----------------------------------------------- |
| `aarch64` Linux                                      | NOT RUN | The lab, and an authorization for it (4C)              | `go test ./...`                                 |
| A broker on the shared development database and NATS | BLOCKED | Tokens for `forge-runtime`, the two roles, a NATS user | `runtime-broker migrate`, then `runtime-broker` |

Known limits:

- A child that leaves its process group outlives its run, and nobody sees it (4B).
- A process that a restarted worker cannot reach has no time limit any more. Its run stays `unknown_outcome` and needs attention, and its workspace is blocked until the process has ended. **Required for 4B:** a time limit that ends such a process although its worker is gone, and a way for an authorized person to settle a run about which nobody can say anything any more. Without the second, a run whose worker lost its journal, or crashed while it started the process, blocks its workspace for good.
- A run in `unknown_outcome` holds no place in the limits.
- The worker is asked to start a run after the start is stored, with a limit of 30 s, and the request does not carry the end of the decision. So a program can begin after its decision has ended, and the worker cannot check it. The start itself is stored directly after the last look at the end.
- A file change can be there without its event: after a crash of the broker between the two, a timeout, a lost connection or an error of the database.
- A hold that is accepted after a removal has timed out at the broker does not stop that removal at the worker.
- A workspace that a crash of the broker left in `requested` is made later without a new look at the expiry of its decision. A permission that is taken back while the worker is already making the workspace does not stop that call, and the workspace cannot be used afterwards.
- On the local backend a run has the user of its worker, so it is trusted as much as the worker. A separate user comes with the first isolated backend (4C, at the latest 4D).
- After a crash of the worker, leftovers of a write can remain, and a file can refuse changes through the API (4B).
- Events can be sent more than once between worker and broker when a subscription falls behind. The broker stores each once. A bound on the repeats is needed before output is streamed to terminals (4B).
- The end of a process group on the local backend is best effort (4B).
- An artifact is stored as `not_reviewed` and `standard`. Nothing sets, returns or acts on these two marks yet. Whoever builds redaction or longer retention has to.
- A backend can report itself as `degraded`. The broker stores that and goes on giving it work. Neither of the two backends of 4A ever says so on its own.
- Events that were set aside are released by hand; published outbox rows are not removed yet; artifact content stays with the worker.

[Runtime operations](../../operations/runtime-operations.md) says what to do.

## 6B. Findings of the independent review

The review of `558b1dbf` found defects that this handoff had not named. Those below are fixed on the same branch. The owner decided on 2026-12-25 which findings have to be fixed before a merge, and author and reviewer agreed on the split of the low ones: T12, T15, T16 and T19 are recorded in the known limits above, with their texts corrected. T21 to T25 were found when the reviewer looked at the fixes, at `f7cdcfc3`, and T26 in the hosted run of their commit, `d4be1d4f`.

| Finding | What was wrong                                                                                                                                                                                                                                                                                                                                                                                    | Now                                                                                                                                                                                                                                                                                                              |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| T4      | A stop of a run with an unknown outcome was answered with success and did nothing, and a restarted local worker did the same. The process went on, and the run was closed beside it                                                                                                                                                                                                               | The run stays `unknown_outcome` and needs attention, and its workspace is blocked, until its worker finds nothing left of the process. A stop is stored and reaches the worker once it is back. If nobody can reach the process, the stop is refused with `run.outcome_unknown`, and the cleanup report names it |
| T1      | The counters that prompt 04 section 2.1 asks for were missing                                                                                                                                                                                                                                                                                                                                     | The broker and the relay log plain numbers without a tenant or a run                                                                                                                                                                                                                                             |
| T2      | Nothing would have noticed a change of the token format in 3B, and the two checks already differed. This one accepted what 3B refuses: a `nonce`, `events` or `client_id` of null, an empty `client_id`, an empty or null `typ` next to a mark in the header, claim names in the wrong case, and names over 255 characters. It refused an `azp` that is not text, where 3B goes on to `client_id` | The claims are read as in 3B, and 43 shared cases are put to both checks                                                                                                                                                                                                                                         |
| T3      | No program made the event stream. A relay would have set every event aside after ten tries                                                                                                                                                                                                                                                                                                        | `runtime-broker migrate` makes the stream with `RUNTIME_OWNER_NATS_URL`, and the relay does not start without it                                                                                                                                                                                                 |
| T5      | A run that waited for its backend started after its decision had expired                                                                                                                                                                                                                                                                                                                          | The start needs a decision that is still good, and the run fails with `policy.decision_required` otherwise                                                                                                                                                                                                       |
| T6      | After a crash of the worker, a resume started a second process beside the first, on the same files                                                                                                                                                                                                                                                                                                | The worker keeps the attempt, and worker and broker refuse the resume until the process has ended                                                                                                                                                                                                                |
| T7      | A worker that was started without one of its earlier roots still ran programs, changed files and removed workspaces there                                                                                                                                                                                                                                                                         | It refuses all of it. A destroy reports the files as retained. A workspace that was asked for before its permission was taken back is not made afterwards either                                                                                                                                                 |
| T8      | A destroyed workspace was `terminated` although a worker without its records had removed nothing, or the removal had failed                                                                                                                                                                                                                                                                       | It is `failed` (new rule W14), the report names the files, and the destroy can be repeated                                                                                                                                                                                                                       |
| T9      | A worker that was there and gave no usable answer kept a run in `reconciling` without an end                                                                                                                                                                                                                                                                                                      | The bound of the reconciliation holds for it too                                                                                                                                                                                                                                                                 |
| T10     | 64 slow file calls held up a stop at the worker, and a digest had no size limit                                                                                                                                                                                                                                                                                                                   | Stops need no place among the file calls, and the worker does not let them wait for a removal of files (one case was left, see T21). A digest has the limit of a read                                                                                                                                            |
| T11     | The directory of a workspace could be replaced between the look at it and its opening                                                                                                                                                                                                                                                                                                             | What was opened is compared with what was looked at                                                                                                                                                                                                                                                              |
| T13     | A hold could be accepted while a cleanup was removing files                                                                                                                                                                                                                                                                                                                                       | The hold waits for the end of the cleanup                                                                                                                                                                                                                                                                        |
| T14     | An artifact that was there was trusted without reading it, and new ones were not synced to disk                                                                                                                                                                                                                                                                                                   | It is read and compared, a damaged one is replaced, and files and names are synced                                                                                                                                                                                                                               |
| T17     | A worker registered as `fake` could claim isolation and was then chosen by itself for untrusted work                                                                                                                                                                                                                                                                                              | The broker chooses a fake backend by itself in `test` only                                                                                                                                                                                                                                                       |
| T18     | `make breaking` passed if the base commit could not be read                                                                                                                                                                                                                                                                                                                                       | It fails                                                                                                                                                                                                                                                                                                         |
| T20     | A hold and its release made a workspace usable that had failed or was never made                                                                                                                                                                                                                                                                                                                  | It is `failed` again (new rule W15), and one with a run that is not closed is `in_use` again (new rule W16)                                                                                                                                                                                                      |
| T21     | A stop of a run with an unknown outcome could take up to 60 s while the worker removed the files of a workspace: the broker asked for a cleanup first, and that waited for the removal                                                                                                                                                                                                            | A cleanup of a run that has not ended is refused at once, so the stop is passed on                                                                                                                                                                                                                               |
| T22     | `migrate` for one environment took the event stream away from another one on the same NATS server                                                                                                                                                                                                                                                                                                 | It refuses, and leaves the stream as it is                                                                                                                                                                                                                                                                       |
| T23     | A workspace could be put on hold and lose its files all the same, if the broker still had to repeat its removal and was busy with another one. It stayed on hold, and no report said that the files were gone                                                                                                                                                                                     | The broker reads a workspace again before it goes on with it, and removes files only while the state is `terminating`. A hold that arrives while the files of the same workspace are being removed waits and is then refused |
| T24 | Nine protections worked, but no test failed when one of them was taken away: the permission that each call needs; a stop that failed at the worker is passed on again; a stop from before a reconnect shows as such; a lost run keeps its place in the limits; a workspace is not removed while one of its runs is being cleaned up; a process that the worker may not signal counts as running; and three checks of the file API against changes that somebody else makes at the same moment | Each of the nine has a test, and none of them depends on luck: the test itself puts the change of somebody else between the look and the use. The file API has a point for that, which only tests use. Nothing else in the code changed |
| T25 | Now and then a broker was refused right after another one had stopped, since the database still held its lock | The lock is given back before the connection is closed. The old test noticed the fault in 2 of 60 rounds; a new one looks at the lock at the moment of the close |
| T26 | A test of the relay expected its second look at an event within a pause of 37 to 50 ms, so it failed on a slow machine. One hosted job failed for it | The test sets the times itself. The relay was right and is unchanged |
| T27 | The end of a decision was checked before the locks for the limits. If these were slow, a run could start up to 30 s after its decision had ended. Found after the merge | It is checked again when all locks are held, directly before the start is stored, and by the clock of the database |
| T28 | A run gave up on a missing backend 30 s after it was accepted, not 30 s after the backend went missing. A run that had waited longer failed at the first short break, and so did every such run after a restart of the broker. Nothing was started. Found after the merge | The time counts from the moment the run finds its backend missing |

What was run after the fixes of T1 to T20, on 2026-12-25 on macOS (arm64) with a throwaway PostgreSQL 16, at `f7cdcfc3`. The results in section 4 are those of the commits named there.

| Check                                                                                              | Exit code | Result                                                                                                                                      |
| -------------------------------------------------------------------------------------------------- | --------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `go build ./...`, `go vet ./...`, staticcheck, `make fmt-check lint-proto generate-check licenses` | 0         | PASS                                                                                                                                        |
| `go test -race -count=1 ./...`                                                                     | 0         | PASS, 20 packages with tests                                                                                                                |
| `go test -v -count=1 ./...`                                                                        | 0         | PASS, 432 tests and subtests, none skipped                                                                                                  |
| Random sequences of starts, stops, resumes, holds and crashes                                      | 0         | PASS, 200 without and 40 with the race detector                                                                                             |
| `make breaking` against `558b1dbf`                                                                 | 0         | PASS                                                                                                                                        |
| `make breaking AGAINST=nothing/here`                                                               | 2         | PASS, it has to fail (T18)                                                                                                                  |
| Tests and typecheck of `packages/contracts`                                                        | 0         | PASS, 766 tests, 43 of them the shared token cases                                                                                          |
| Each of 38 parts of the fixes taken away, one at a time                                            | 1 each    | PASS, a test fails every time. Two of the 38 needed a second try: one test was too weak and is stronger now, and one change did not compile |
| `go vet ./...` at every commit of the fixes                                                        | 0         | PASS                                                                                                                                        |
| `aarch64` Linux                                                                                    |           | NOT RUN                                                                                                                                     |

What was run after the fixes of T21 to T25, on the same day and machine, with the code of their commit.

| Check | Exit code | Result |
| --- | --- | --- |
| `go build ./...`, `go vet ./...`, staticcheck, `make fmt-check lint-proto generate-check licenses` | 0 | PASS |
| `go test -race -count=1 -v ./...`, and the same without `-race` | 0 | PASS, 20 packages with tests, 447 tests and subtests, none skipped |
| Random sequences of starts, stops, resumes, holds and crashes | 0 | PASS, 200 without and 40 with the race detector |
| 36 parts of the code taken away, one at a time: 19 for T21 to T25 and T3, T10, and 17 more in the files that changed | 1 each | PASS, a test fails every time |
| The same mistake again and again, for the tests that control the order of events | 1 each | PASS, noticed in 50 of 50 rounds each (file API), 20 of 20 each (T23, places in the limits, removal during a cleanup) and 30 of 30 (T25) |
| `make breaking` against `f7cdcfc3` | 0 | PASS |
| `packages/contracts` | | NOT RUN again, nothing in it changed |
| `aarch64` Linux | | NOT RUN |

What was run for T26, on the same day and machine, with the code of its commit, `106e4032`. It changes one test and nothing else.

| Check | Exit code | Result |
| --- | --- | --- |
| `go vet ./...` and `go test -race -count=1 -v ./...` | 0 | PASS, 447 tests and subtests, none skipped |
| The tests of the outbox five times with and five times without the race detector | 0 | PASS |
| The old test with 60 ms of delay added | 1 | It fails, as in the hosted run |
| The new test with 60 ms of delay eight times, and with 2 s | 0 | PASS |
| Three parts of the relay taken away, one at a time: the pause, keeping the event, and the end after the last try | 1 each | PASS, a test fails every time |

Hosted CI on x86-64 Linux passed on `f7cdcfc3`, `106e4032` and the merged head `e01acdb6`, each at the first attempt, with all 21 jobs. On `d4be1d4f` the runtime job failed for T26, and that job was not repeated.

What was run for the acceptance, on 2026-12-25 on macOS (arm64) with a throwaway PostgreSQL 16. The first part is the merged commit `a8fb9750`, on battery.

| Check | Exit code | Result |
| --- | --- | --- |
| `go vet ./...`, `make fmt-check lint-proto generate-check licenses staticcheck` | 0 | PASS |
| `go test -race -count=1 -v ./...` | 0 | PASS, 20 packages with tests, 447 tests and subtests, none skipped |
| Random sequences of starts, stops, resumes, holds and crashes | 0 | PASS, 200 |
| `make fuzz`, three targets for 15 s each | 0 | PASS |
| `runtimectl contract-test` for the fake and the local backend | 0 | PASS, 0 failed in each |
| `make breaking` against `f7cdcfc3` | 0 | PASS |
| The same check with one field taken out of a contract | 100 | PASS, it has to fail |
| Tests of `packages/contracts` | 0 | PASS, 766 tests |
| 4A-N05, 4A-N06, 4A-N07, with `fsync` off | 0 | 74 of 74 paths refused and no read left the workspace during 2,499 swaps; 2.7 s and 2.0 s; at most 11.3 MiB |

An independent check of the acceptance then asked for a test of the two marks that are stored with an artifact. Two more gaps were found on the way: no test showed that a degraded backend still gets work, or that a backend whose tenancy or architecture is not verified is never chosen by itself. The code was right in all three cases and is unchanged. The second part was run with these tests, at `da836f0a`, on AC (charging).

| Check | Exit code | Result |
| --- | --- | --- |
| `go vet` and `go test -race -count=1 -v`, for `internal/domain` and `internal/broker` | 0 | PASS, 74 tests and subtests, none skipped |
| Six parts taken away, one at a time: two of the marks, two for a degraded backend, tenancy, architecture | 1 each | PASS, a test fails every time |
| 4A-N01, 4A-N03, 4A-N04, with `fsync` on | 0 | One run from 100 calls; 10,010 events read again from 100 places in 2.0 s; 4 runs reconciled 0.7 s after the worker came back |
| `aarch64` Linux | | NOT RUN |

What was run for T27 and T28, on 2026-12-26 on the same machine, on AC (charged). The independent check asked for T27 to be fixed before the acceptance, and named the mistakes that the tests have to notice. The first part is `72137732`, the commit with both corrections.

| Check | Exit code | Result |
| --- | --- | --- |
| `go vet ./...`, `make fmt-check staticcheck` | 0 | PASS |
| `go test -race -count=1 -v ./...` | 0 | PASS, 20 packages with tests, 453 tests and subtests, none skipped |
| The three new tests ten times with the race detector | 1 | **FAIL.** Two passed in all ten rounds, `TestPatienceCountsFromTheBreak` failed in 6 of 10 |
| Ten mistakes, one at a time: four for T27, four for T28, two in the same function | 1 each | PASS, a test fails every time |

The failure was a mistake in the test. It sets back the time of a run by an hour, and did so for every run in its database. If the second run of the test was lost at that moment, the broker gave up waiting for its worker, as it should. Now only the waiting run is set back. The broker is unchanged. The second part is `d894c917`, the commit with this correction.

| Check | Exit code | Result |
| --- | --- | --- |
| `go vet` and `go test -race -count=1 -v`, for `internal/broker` | 0 | PASS, 72 tests and subtests, none skipped |
| The three new tests 30 times with the race detector | 0 | PASS, 30 of 30 each |
| The four mistakes for T28 again | 1 each | PASS, `TestPatienceCountsFromTheBreak` fails every time |
| `aarch64` Linux | | NOT RUN |

## 6A. Deferred capabilities review

Not reconciled here: the register belongs to the coordinating session. Proposed for it: `DC-SEN-052` names "the sandbox rule at Phase 4A", but 4A has no sandbox, so the rule about `io_uring` belongs to 4C. The limits of section 6 need entries.

## 7. Lab cleanup checklist (Linux work only)

NOT APPLICABLE. The lab was not used. The disposable PostgreSQL cluster on the Mac was stopped and deleted.

## 8. Commit and PR status

| PR | Head SHA | CI on head | Merge method | Merge SHA | State |
| --- | --- | --- | --- | --- | --- |
| [#57](https://github.com/officialjwise/AgentForge/pull/57) | `e01acdb6` | [21 of 21 jobs passed](https://github.com/officialjwise/AgentForge/actions/runs/51847721759), first attempt | Merge commit | `a8fb9750`, with the same files as the head | Merged on 2026-12-25, not accepted |

The coordinating session merged it, after an independent review of this head. Since then `main` has Protobuf contracts, so `make breaking` compares with them.

**Added 2026-12-28:** Phase 4A is accepted for development only since 2026-12-26, at `193d3518` ([#81](https://github.com/officialjwise/AgentForge/pull/81)). [Terms, and what is missing](../current.md#accepted-for-development-only).

## 9. Open owner decisions

All of these were decided provisionally from the approved documents, so that work could go on. The reasons are in ADR-0051.

| Decision                                                                                   | Recommended option  | Reason                                                                                                                                                                           |
| ------------------------------------------------------------------------------------------ | ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Connect for Go, with `grpc-go` as the fallback                                             | Keep                | One handler for all three languages, over the same contracts                                                                                                                     |
| Module path below `github.com/officialjwise/AgentForge`                                    | Keep                | The repository's own address                                                                                                                                                     |
| `golangci-lint` (GPL-3.0) as a development tool                                            | Not needed now      | `go vet` and `staticcheck` cover the present code                                                                                                                                |
| One decision starts one attempt; a resume needs its own                                    | Keep                | No execution without a fresh decision                                                                                                                                            |
| A run has the trust of its workspace                                                       | Keep                | An untrusted run could leave something for a trusted one                                                                                                                         |
| Resume only from `closed`; an attempt once called unknown never starts                     | Keep                | No blind repetition                                                                                                                                                              |
| 15 minutes for reconciliation, 30 s of waiting for a backend, idle time of at most 30 days | Keep until measured | Bounds are needed. All three are fixed in the code; the first two can be changed by whoever starts the broker as a library, as the tests do, and not by a setting of the program |
| Two migration runners                                                                      | Decide after 4A     | 3A's code was not to be changed                                                                                                                                                  |

## 10. Model and effort

`opus`, in the Claude Code extension of VS Code. The effort is not recorded, since the session cannot read it. No other sessions or agents were used.

## 11. Recommended next model and effort

For 4B: `opus` at `high`, as in `prompts/MODEL-STRATEGY.md`.

## 12. Next-session instruction

> Phase 4B starts only once the whole Phase 3 gate has passed, evidence items included, and an independent check has confirmed it. The exception that let 4A start early does not cover it. Until 4C every run is synthetic test work, and nothing is isolated.
