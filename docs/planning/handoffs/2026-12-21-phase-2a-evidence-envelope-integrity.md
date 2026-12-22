# Handoff: 2A Evidence envelope and integrity engine

| Field | Value |
|---|---|
| Date | 2026-12-21 (session end) |
| Phase or subphase | 2A (prompt: `prompts/02a-evidence-envelope-integrity.md`) |
| Environment | macOS local (Apple M2, macOS 26.5.1), worktree `~/Desktop/AgentForge-worktrees/feat-2a-evidence-envelope` |
| Branch | `feat/2a-evidence-envelope`, from `c3edd9b` (verified at session start; the local `main` is `78e2714`) |
| Starting `main` SHA | `78e2714` (the branch base `c3edd9b` carries the unpushed coordination records) |
| Ending state | Committed locally; **not pushed, no PR, no hosted CI, no merge** (DEC-1D-116). Phase 2A gate **open**: Linux CI, sanitizer runs and the 10-minute sanitized fuzz runs are outstanding |
| Model and effort used | `opus` (Claude Code 2.1.337); the effort level is set by Daniel's session and is not visible to it. The coordination handoff names `fable` `high`, with `opus` `xhigh` as the alternative; no switch |
| Records cited | Decisions above DEC-1D-95, and register entries that the published register does not hold, are recorded in coordination records not yet published |

## 1. Scope executed and scope not executed

**Executed** (prompt section 13, steps 1 to 9):

- **Native library** `native/evidence-integrity/`:
  - strict JSON parser and the `agentforge-jcs-1` canonical form;
  - tagged SHA-256;
  - RFC 9162-shaped Merkle trees and inclusion proofs;
  - Ed25519 over framed messages;
  - key records, key IDs and verification policy v1;
  - TypeID evidence, batch and tenant IDs;
  - source records, batch manifests, per-stream chains, checkpoints, envelope checks;
  - deterministic verification reports.
- **Separate targets:** `anchor_local` (`LocalFileAnchorSink`, development only, never independent) and `testing` (deterministic randomness, fixed clock, test keys).
- **Contracts:** eight JSON Schemas in `packages/contracts/schemas/evidence/`, the open event type registry `event-types.json` and released 1.0 snapshots, with drift pins in `contract-compat.test.ts` and package exports.
- **Golden vectors:** 128 files in `packages/contracts/fixtures/evidence/` (canonical, merkle, signing, envelope, chains, policy, negative). They are produced by the `evidence_vectors` generator, and a test fails on drift.
- **Independent TypeScript cross-check:** `packages/contracts/test/evidence-vectors.test.ts`.
- **Tests:** 78 ctest entries (unit, property and security). Two fuzz harnesses with a 68-input seed corpus and replay tests. Benchmarks.
- **CI:** the job `evidence-fuzz-smoke` (no other job touched).
- **ADRs:**
  - [ADR-0024](../../adr/ADR-0024-evidence-canonicalization-hashing-and-merkle.md): canonicalization, hashing, Merkle, IDs;
  - [ADR-0025](../../adr/ADR-0025-evidence-signatures-keys-and-verification-policy.md): signatures, keys, policy;
  - [ADR-0026](../../adr/ADR-0026-evidence-envelope-chains-and-checkpoints.md): envelope, chains, checkpoints, anchors, provisional clock fields, loss categories, the C5 evaluation.
- **Docs:** the module [README](../../../native/evidence-integrity/README.md) and the [evidence](../../evidence/phase-2a/README.md).

**Deliberately not executed:**

- Push, PR, hosted CI and merge (DEC-1D-116).
- Edits to the coordinator's records (section 3 of this handoff lists what they need).
- Any change to `native/forge-sensor/` or the sensor schemas.
- Lab runs. No dependency was added.
- Ingestion, storage, custody, the verifier CLI and the external anchor (2B, 2C, 9B).
- Finalizing the clock fields (DEC-1D-120).
- Any sensor or protocol change for C5.

## 2. Starting state and discrepancies

| Expected (prompt) | Actual (repository) | Reconciliation |
|---|---|---|
| Branch `feat/forensics-evidence-integrity` from `main` (prompt section 20) | `feat/2a-evidence-envelope` from `c3edd9b` (coordination handoff section 1) | The coordination handoff takes precedence (DEC-1D-116, DEC-1D-119) |
| OpenSSL added in 2A, with a notice and ADR-0006 update (section 17) | Already a dependency since 1D (`vcpkg.json`, notices row) | Nothing added. The notices row should also name evidence-integrity (section 3) |
| Prompt section 16: `pnpm --filter @agentforge/contracts test` | The package test script runs vitest. `node_modules` was absent in the worktree | Installed with `pnpm install --frozen-lockfile --offline` from the existing lockfile (gitignored; no lockfile change) |
| Conventions section 9 draft: evidence IDs "case-insensitive", `clock_source` without a fixture value, no leaf index field | Implemented: lowercase only, `synthetic_fixture` added, `signed_batch_leaf_index` added | Recorded in ADR-0024 and ADR-0026; the conventions update is for the coordinator |
| Prompt section 18: ASan, UBSan and TSan pass | ASan test discovery deadlocks on this Mac (REC-0B-08) | **BLOCKED** here; the existing Linux jobs run them once pushed |

## 3. Files changed, decisions, ADRs and requirements

**Files:** five commits from `c3edd9b` plus the documentation commit that adds this handoff (276 files, 20,504 lines added, through `5379b42`).

- Owned paths: `native/evidence-integrity/**`, `packages/contracts/schemas/evidence/**`, `packages/contracts/fixtures/evidence/**`, `docs/evidence/phase-2a/README.md`, ADR-0024 to ADR-0026, this handoff.
- Shared files, within their rules:
  - `native/CMakeLists.txt`: the granted `add_subdirectory(evidence-integrity)` line;
  - `.github/workflows/ci.yml`: one new job, 51 lines;
  - `packages/contracts/package.json`: exports for the evidence schemas;
  - `packages/contracts/test/contract-compat.test.ts`: eight pins; the `schema_version` check skips evidence objects without that property, as the prompt authorizes.

**Requirements covered** at library and contract level, Mac only:

- FR-FOR-001, FR-FOR-002 (library), FR-FOR-003 (layout);
- FR-EVD-002 to FR-EVD-007;
- NFR-FOR-001 (Partial: Linux not run);
- NFR-SEC-002.

### For the coordinator

1. **ADR index** (`docs/adr/README.md`): add rows for ADR-0024, ADR-0025 and ADR-0026, all Proposed (Phase 2A), dated 2026-12-21, for Phase 2A to 2C. The "next free number" line still says ADR-0024. Under the reservations it should name the coordinator's ADR-0033 (3A holds 0027 to 0029, 3D 0030, 1E-2 0031 and 0032).
2. **ADR-0007** sections 2 and 3: point the canonicalization, hashing, signature and chain rows to ADR-0024, ADR-0025 and ADR-0026. Status as Daniel confirms.
3. **`docs/api/conventions.md`:**
   - Section 5: evidence 64-bit values are canonical decimal strings, and `agentforge-jcs-1` rejects JSON integers beyond ±(2^53−1).
   - Section 6: evidence, batch and tenant IDs are lowercase only, which narrows the draft's case-insensitivity.
   - Section 9:
     - add `signed_batch_leaf_index`;
     - add `synthetic_fixture` to `clock_source`;
     - add the `time_uncertainty_reason` enum (six values, ADR-0026 section 3), with `time_uncertainty_ms` at least 1 or null;
     - `collector_id` is the sensor's simple identifier (`^[A-Za-z0-9._:-]{1,128}$`), not a `col_` TypeID. Decide whether the draft's `col_` prefix stays reserved for enrolled collector records in 2B.
4. **Threat model** (`docs/security/threat-model.md`), proposed rows:
   - cross-tag confusion (tag registry, framed hashing);
   - algorithm substitution (policy allowlist, `alg` in the signed form);
   - test-key acceptance (`allow_test_keys` false by default);
   - canonicalization differential between implementations (the strict C++ parser; TypeScript has none, so 3B needs one);
   - equivocation and checkpoint forks (detected, failed);
   - a non-independent anchor (`LocalFileAnchorSink`, R-18-like residual);
   - signing-key custody (OD-07).
5. **Module map** (`docs/architecture/module-map.md`, section 2): "Evidence integrity" changes from Planned to "Implemented locally (2A), not merged", with links to the ADRs.
6. **Traceability** (`docs/traceability/matrix.md`): rows for the requirements in this section, with test references (`EvidenceIntegrity.*`, `evidence-vectors.test.ts`, `contract-compat.test.ts`) and Mac-only results from the [evidence](../../evidence/phase-2a/README.md). NFR-FOR-001 is Partial.
7. **`CHANGELOG.md`:** a 2A entry (evidence integrity library, evidence contracts 1.0, golden vectors, CI job), marked unmerged.
8. **`current.md`, `implementation-status.md` and `PHASE-INDEX.md`:** 2A implemented locally and not merged. The gate stays open on Linux CI, sanitizers and sanitized fuzzing.
9. **`THIRD_PARTY_NOTICES.md`:** the OpenSSL row should add that `native/evidence-integrity` links libcrypto (SHA-256, Ed25519). No new dependency.
10. **`scripts/check-native-portability.sh`:** extend it to `native/evidence-integrity/{src,include,testing}`, excluding `anchor_local`, which does file I/O by design. It currently checks ForgeSensor only.
11. **Proposed decisions** (IDs for the coordinator to assign):
    - **P-2A-1:** adopt the `agentforge-jcs-1` profile and the tag registry (ADR-0024);
    - **P-2A-2:** verification policy v1 with its defaults: no test keys, unknown keys fail, non-independent anchors not accepted, warnings not allowed (ADR-0025);
    - **P-2A-3:** envelope v1 with source-asserted and ingestion-assigned fields, the open event type registry, and the four loss categories never merged (ADR-0026);
    - **P-2A-4:** the clock fields are provisional (list below);
    - **P-2A-5:** the C5 recommendation E1 with E2, for Daniel's decision (ADR-0026 section 5);
    - **P-2A-6:** evidence IDs are lowercase only.
12. **Register** updates: section 6A.

**Provisional fields (DEC-1D-120)**, envelope v1 (`envelope.v1.schema.json`, each description marked "Provisional (DEC-1D-120)"):

- `event_time_utc`, `observed_time_utc`, `ingest_time_utc`;
- `monotonic_time_ns`;
- `clock_source`, `clock_sync_state`;
- `time_uncertainty_ms`, `time_uncertainty_reason`.

D1 and D2 are applied: null uncertainty with a reason after a detected discontinuity, and separate source, ingestion and external-reference detection values. If the fields change, they change before the first merge of envelope 1.0: repin the released snapshot, regenerate the vectors.

## 4. Commands and results

The full table is in [docs/evidence/phase-2a/README.md](../../evidence/phase-2a/README.md) section 3. In summary, every result is from the Mac:

| Check | Commit | Exit | Result | Notes |
|---|---|---|---|---|
| `ctest --preset dev -R '^EvidenceIntegrity\.'` (dev build) | `5379b42` | 0 | PASS | 78 of 78 |
| Golden vectors match the generator | `5379b42` | 0 | PASS | fixtures tree `c71a8e8b…`, corpus tree `c706a28f…` |
| Contracts vitest, typecheck | `5379b42` | 0, 0 | PASS | 237 of 237 |
| prettier `--check .` | final tree | 0 | PASS | |
| clang-format 18, clang-tidy 18 | `46c5bf3` | 0, 0 | PASS | 66 findings fixed |
| Portability script, licenses, secret scan | `5379b42` | 0, 0, 1 (no match) | PASS | |
| libFuzzer 600 s per harness, without sanitizers | `46c5bf3` sources | 0, 0 | PASS | see the evidence, section 3 |
| ASan, UBSan, TSan | `d23d9c1` | not 0 | BLOCKED | REC-0B-08 |
| Linux CI, `evidence-fuzz-smoke`, actionlint | | | NOT RUN | no push; actionlint not installed |
| Benchmarks | `d23d9c1` | 0 | Recorded | no targets |

## 5. Security, privacy and evidence impact

- **New trust components:** the canonical form, the tag registry, signature framing and policy v1. A verified record proves integrity and which key signed it. It does not prove truthfulness (R-01, R-02; ADR-0026 section 6).
- **Tenant:** never read from content. `metadata` and `event` reject members named `tenant_id` and `tenant` at any depth.
- **No key material in Git:** test keys are derived at run time from public labels (`SHA-256("agentforge/evidence/test-key/v1/"+label)`) and fail under the default policy. Error messages carry no key bytes (security tests).
- **Per-record salt:** low-entropy events do not get guessable hashes.
- **No real data:** all fixtures are synthetic, and fixture times are marked `synthetic_fixture`.
- **No new runtime exposure:** no network, no storage. `LocalFileAnchorSink` writes `0600` files only into a directory the caller names, and refuses unsafe paths.

## 6. Known issues, BLOCKED and NOT RUN items

| Item | Status | Missing prerequisite | Command to run later |
|---|---|---|---|
| ASan and UBSan, all evidence tests | BLOCKED (Mac) | A Linux runner (CI after the push) or an authorized lab session | `cmake --preset asan && cmake --build --preset asan && ctest --preset asan -R EvidenceIntegrity` |
| TSan concurrency test | BLOCKED (Mac) | Same | `cmake --preset tsan && cmake --build --preset tsan && ctest --preset tsan -R 'EvidenceIntegrity.*Concurrent'` |
| 10-minute sanitized fuzz run per harness (prompt section 18) | NOT RUN | Linux with Clang 18 and libFuzzer | `cmake --preset fuzz && cmake --build --preset fuzz --target fuzz_json_parser fuzz_merkle_proof`, then `setarch "$(uname -m)" -R build/fuzz/native/evidence-integrity/fuzz/fuzz_<h> -max_total_time=600 <scratch> native/evidence-integrity/fuzz/corpus/<dir>` |
| Golden vectors on Linux (NFR-FOR-001) | NOT RUN | Hosted CI | Runs in the existing `ci-linux` job |
| `evidence-fuzz-smoke` job | NOT RUN | Push (DEC-1D-116) | |
| actionlint on `ci.yml` | NOT RUN | Tool not installed (no system install allowed) | `actionlint .github/workflows/ci.yml` |

## 6A. Deferred capabilities review

Register: [docs/planning/deferred-capabilities.md](../deferred-capabilities.md), read at `docs/phase-1d-closeout` (`1684e80`) on 2026-12-21. **Not edited by this session** (coordinator-only). Proposed changes:

| Register ID | Change in this slice | Disposition | Record |
|---|---|---|---|
| DC-SEN-049 | Updated: the envelope's clock fields are designed with D1 and D2 and marked provisional. Not closed: the sensor contract change is still open | Deferred pending review | ADR-0026 section 3 |
| DC-EVD-001 | Updated: the envelope keeps per-record uncertainty or its reason, the clock source, `boot_id` and monotonic time. No correlation model is decided | Deferred pending review (2C) | ADR-0026 section 3 |
| DC-SEN-047 | Updated: FR-SEC-006's statement is recorded in ADR-0026 section 6. Not in a report field (option R1 is not implemented) | Partial, unchanged | ADR-0026 section 6 |
| DC-SEN-040 | Updated: the four loss categories are kept distinct. Verification reports declared and undeclared gaps and never sums notices. The authoritative total is still 2B and 2C | Decided (DEC-1D-55), 2A part done | ADR-0026 section 4 |
| DC-SEN-045 | Updated: `agentforge-jcs-1` rejects JSON integers beyond ±(2^53−1) instead of losing precision. A sensor event that carries a counter above that as a JSON number would fail canonicalization, never be silently rounded | Deferred pending review; recommend decimal strings for any 64-bit counter that enters evidence | ADR-0024 |
| DC-SEN-044, DC-SEN-046 | None: key custody stays with OD-07. ADR-0025 defines key records and rotation for evidence keys only, not the spool key | Deferred pending review | ADR-0025 |
| DC-ADM-005 | None: the anchor interface exists, but no external target | Postponed owner decision (OD-07) | ADR-0026 section 2 |
| New: sanitizer and sanitized-fuzz runs for evidence-integrity | Added (proposed) | Blocked until Linux CI or the lab | Section 6 |
| New: strict TypeScript parser and canonicalizer before 3B canonicalizes untrusted input | Added (proposed) | Deferred to 3B | ADR-0024 |
| New: C5 stream-end signal (E1 `stream_end` lifecycle event, E2 `previous_epoch` end state in manifest 1.1) | Added (proposed) | Owner decision; no protocol change authorized | ADR-0026 section 5 |
| New: ordering-consistency check between a sensor event's stream fields and its record `ordering` | Added (proposed) | Scheduled with 2B | ADR-0026 section 1 |
| New: production anchor and production signing (KMS Ed25519 support unverified) | Covered by OD-07 and 9B | Postponed owner decision | ADR-0025, ADR-0026 |

## 7. Lab cleanup checklist (Linux work only)

NOT APPLICABLE: no lab or VM access in this session.

## 8. Commit and PR status

| PR | Head SHA | CI on head | Merge method | Merge SHA | State |
|---|---|---|---|---|---|
| None (DEC-1D-116) | The documentation commit after `5379b42` (see `git log`) | NOT RUN | | | Local only |

Local commits: `a74461f`, `c226440`, `d23d9c1`, `46c5bf3`, `5379b42`, then the documentation commit.

## 9. Open owner decisions

| Decision | Recommended option | Reason |
|---|---|---|
| OD-07: production signature algorithm and KMS | Keep Ed25519 for collectors. Add a KMS-supported suite (for example P-256 as policy v2) only if 9B finds Ed25519 unsupported | Policy v1 is Ed25519 only, and KMS support is not verified here |
| External anchor mechanism | A separate evidence account with S3 Object Lock in 9B, optionally with an RFC 3161 timestamp authority | Independent of the evidence store and of the administration plane |
| Retirement grace default | 24 hours in development | Covers batches still spooled at rotation. The key record carries `accept_until_utc` explicitly; there is no built-in default |
| C5 (DEC-1D-123): telling the receiver how a stream ended | E1 with E2 (ADR-0026 section 5) | Both are signed by the source; transport `HELLO` alone is not evidence |
| ADR-0024 to ADR-0026 status | Accept after the Linux CI run | Mac-only evidence so far |

## 10. Model and effort

`opus`, Claude Code 2.1.337 in the VS Code extension; effort as set for the session (not visible to it). No escalation, no subagent, no other session (DEC-1D-118).

## 11. Recommended next model and effort

- **2A completion** (push, Linux CI, sanitizers, merge, after Daniel lifts DEC-1D-116 for this branch): `opus` `high`, in this worktree. No switch is needed.
- **2B:** `opus` `high` (MODEL-STRATEGY; escalate to `opus` `xhigh` for crash-recovery or idempotency defects). It is a separate session after the 2A merge, on its own branch and worktree, which the coordinator assigns.

## 11A. Workstream ownership (concurrent development, DEC-1D-116)

- **Workstream:** Phase 2A.
- **Branch and worktree:** branch `feat/2a-evidence-envelope`, worktree `~/Desktop/AgentForge-worktrees/feat-2a-evidence-envelope`.
- **Owned paths:** as in coordination handoff section 1, all used.
- **Shared files touched,** each within its rule: `native/CMakeLists.txt` (granted line only), `.github/workflows/ci.yml` (own job only), `packages/contracts/package.json` and `test/contract-compat.test.ts` (evidence entries only; prompt sections 10 and 17).
- **Not touched:** `pnpm-lock.yaml`, root `package.json`, `vcpkg.json`, `native/forge-sensor/`, `packages/contracts/schemas/sensor/`, and every coordinator record.
- **Conflicts:** none found. At integration, `contract-compat.test.ts` and `package.json` may need a textual merge with 3A if 3A also edits them; both changes are additive. The `ci.yml` job is self-contained.

## 12. Next-session instruction

> Read CLAUDE.md, prompts/SESSION-PROTOCOL.md, docs/planning/current.md and docs/planning/handoffs/2026-12-21-phase-2a-evidence-envelope-integrity.md. In ~/Desktop/AgentForge-worktrees/feat-2a-evidence-envelope on feat/2a-evidence-envelope, once Daniel authorizes a push for this branch: push, open the PR, run CI, resolve in-scope findings, record the Linux sanitizer and fuzz results in docs/evidence/phase-2a/README.md, merge under the delivery policy and stop at the 2A boundary.
