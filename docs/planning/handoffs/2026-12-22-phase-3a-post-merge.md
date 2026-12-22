# Handoff: Phase 3A after the merge (main state and open gaps)

| Field | Value |
|---|---|
| Date | 2026-12-22 |
| Phase or subphase | 3A (prompt: `prompts/03-identity-control-plane.md`) |
| Environment | macOS local (records); hosted CI (GitHub Actions) for the runs cited |
| Branch | `docs/phase-3-records` |
| Starting `main` SHA | `06e379d45fec1abb67d6392b08343d2b2d6f7b25` |
| Ending state | Records only; published through the Phase 3 backend publisher |

## 1. Scope

- Executed: records the state of `main` after the Phase 3A merge and the NATS start-up fix, and lists the gaps the 3A implementer reported after the merge, each with a proposed disposition.
- Not executed: no code change, no test run, no gate decision. Phase 3 is not accepted; acceptance is the owner's.

## 2. State of main

| Event | Commit | CI | Result |
|---|---|---|---|
| PR #18 merged (Phase 3A API foundation and persistence) | `6760995` | Post-merge run 51058319755 | FAIL: the NATS container exited at start-up |
| Cause | `6760995` | Reproduced locally by the 3A implementer | Generated hex passwords were written unquoted into the NATS configuration; about one generated set in five failed to parse (19.40% of 100,000 sets) |
| PR #19 merged (quote the NATS credentials, add a deterministic configuration test) | `06e379d` | PR run 51059914565: 14 of 14 jobs passed; post-merge run 51064987920: 14 of 14 jobs passed | PASS |

`main` was red from the merge of `6760995` until `06e379d`. No dependent merge was made in between.

## 3. Gaps reported after the merge

Reported by the 3A implementer on 2026-12-22. The dispositions are proposals; none is scheduled by this record.

| # | Gap | Effect today | Proposed disposition |
|---|---|---|---|
| G-1 | The pinned GitHub Actions run on the Node 20 action runtime | None yet. A runtime deprecation by GitHub would warn first, then fail the jobs | One CI change that moves every pinned action to a release on a supported runtime, by full commit SHA, before the runtime is removed. Check GitHub's published dates; do not assume them |
| G-2 | The NATS and PostgreSQL outage test (`pnpm test:outages`) does not run in hosted CI | Outage behaviour is shown only by isolated local runs (see the [isolated validation](../../evidence/phase-3a/isolated-validation-2026-12-22.md)) | Decide at the Phase 3 gate: a hosted job with service containers it may stop, or a documented local-only check with a recorded run per release candidate |
| G-3 | Expired idempotency keys are not removed in bulk | Correctness holds: an expired row is deleted when its own key is used again (`services/api-gateway/src/common/idempotency/store.ts`). Rows whose key is never reused stay, so the table grows with traffic | 3B: a bounded, batched removal with its own test, and a measured index plan |
| G-4 | Forced termination of a request still running when the shutdown grace period ends is untested | The forced path may leave a transaction or relay step in a state no test has observed | 3B: a test that holds a request past the grace period and checks the transaction outcome, the outbox and the exit status |
| G-5 | No live test drives an event through ten failed deliveries to the dead-letter state | Dead-lettering is shown by unit tests only | 3B or the Phase 3 gate: an integration test against a real broker that counts the attempts and checks the dead-letter record |

## 4. Next actions

- Phase 3B continues on its own branch; G-3 and G-4 belong to it unless the 3B owner records otherwise.
- G-1 and G-2 are CI changes; a CI change is announced to the native and backend owners before it is made.
- The Phase 3 gate (`prompts/03-identity-control-plane.md` sections 14 to 22) is run against `main` after 3B to 3E; this record is an input, not that run.
