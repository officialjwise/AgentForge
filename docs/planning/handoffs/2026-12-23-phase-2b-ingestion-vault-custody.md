# Handoff: Phase 2B ingestion, development vault and custody

| Field | Value |
|---|---|
| Date | 2026-12-23 |
| Phase or subphase | 2B (prompt: `prompts/02b-ingestion-vault-custody.md`) |
| Environment | macOS local; hosted CI for the foundation only |
| Branch | `feat/2b-vault` (the vault). The contracts and rules came with `feat/2b-foundation`, which is merged |
| Starting `main` SHA | `116a943` is merged in |
| Ending state | See section 8. Not complete and not accepted |
| Model and effort used | `opus`; the owner's allocation also asks for an independent review by `fable`, which has not taken place |

## 1. Scope executed and scope not executed

- Executed: the transport codec in a library of its own; the contracts of the vault; storage, enrollment, ledgers, ingestion, checkpoints, custody, cases, holds, retention, disposition, queries, signed access requests, export bundles and recovery; `forge-ingestd`, `forge-evidence` and a synthetic test client; the crash matrix, a fuzz harness and a benchmark.
- Deliberately not executed: transport 1.1, which stays unpublished; everything of Phase 2C; a real loss of power; any work in the lab.

## 2. Starting state and discrepancies

| Expected (prompt) | Actual | Reconciliation |
|---|---|---|
| Collectors send signed batches over transport 1.1 | Transport 1.0 carries no signature, and 1.1 is not published | Signed batches arrive as files with `forge-evidence ingest`. Over TLS only unsigned batches arrive, and only if the vault allows them |
| A copy of every refused batch in the quarantine | A copy only for the six reasons in which the bytes are evidence of a contradiction or an alteration | [ADR-0040](../../adr/ADR-0040-development-evidence-vault.md), section 3A |
| `derived_from` and `checkpoint_ref` on original records | Null | The released envelope keeps them for derived records: ADR-0040, section 5 |
| Opening the vault for one request must not verify all of it | It does | ADR-0040, section 15. To be solved where a reader process keeps the vault open |
| Benchmarks with 100, 1,000 and 10,000 batches | NOT RUN when this was written | [Evidence](../../evidence/phase-2b/README.md), section 10 |

## 3. Files changed, decisions, ADRs and requirements

- Code: `native/forge-forensics`, `native/evidence-integrity/{access,ledger,export}`, `native/event-processing`; an accessor for the key of a peer's certificate in `native/forge-sensor/{tls,transport}`; CI jobs in `.github/workflows/ci.yml`.
- Contracts: `packages/contracts/schemas/evidence`, `schemas/evidence-access`, `evidence-access/evidence-access-v1.md`, fixtures.
- Decisions: [ADR-0040](../../adr/ADR-0040-development-evidence-vault.md), adopted for development. [ADR-0007](../../adr/ADR-0007-evidence-semantics-and-integrity.md) has a note.
- Requirements: FR-FOR-002 to FR-FOR-006, NFR-FOR-003, FR-EVD-002 and FR-EVD-003 are In progress. None is Verified.

## 4. Commands and results

The [evidence record](../../evidence/phase-2b/README.md) has every result with its commit, the matrices of crash points, refusals and isolation, and the benchmarks. In short, on one Mac at `e343411a9e26b1b74850efd339561ccd5aca57b9`:

| Check | Result |
|---|---|
| Tests of the vault, the command line and the service | 421 passed, 0 failed |
| Crash matrix | 31 passed, 0 failed |
| Linux, x86-64, GCC 13, AddressSanitizer, ThreadSanitizer | NOT RUN |

## 5. Security, privacy and evidence impact

New trust boundaries: the TLS listener of `forge-ingestd` on the loopback address, the vault's directories, its keystore and anchors, and the signed access request. [Threat model](../../security/threat-model.md), section 10H, threats V-01 to V-15.

- The vault takes the tenant from the enrollment and applies its own case scope to every read and export. What the caller states about its rights never widens it.
- Nothing is deleted by itself. A disposition needs an expired period, no hold, a reason and an approval reference, and it is not erasure.
- **A bundle must not be exported for a case of a converted personal workspace yet.** The scope cannot limit the times that a source itself states ([ADR-0048](../../adr/ADR-0048-personal-workspaces.md)). The vault cannot recognize such a case, so the gateway has to refuse it.

## 6. Known issues, BLOCKED and NOT RUN items

| Item | Status | Missing prerequisite | Command to run later |
|---|---|---|---|
| Linux, GCC 13, sanitizers, crash matrix on Linux, fuzzing | NOT RUN | The pull request of the vault | Hosted CI |
| Independent review of the order of ingestion and of the integrity rules | NOT RUN | The owner's choice of model for a session | |
| A real loss of power | NOT RUN | A machine that may lose power | |
| A bad batch holds up its stream | Known | A published minor version of the transport with an answer that says so | |
| One writer serves every tenant, and handshakes run one at a time | Known | Not needed for development | |

## 6A. Deferred capabilities review

The register's entries DC-EVD-008 and DC-EVD-010 to DC-EVD-017 belong to this phase. They are recorded in coordination records not yet published. The coordinating session keeps the register; this handoff changes nothing in it. New limitations are in section 13 of the evidence record and in section 15 of ADR-0040.

## 7. Lab cleanup checklist (Linux work only)

NOT APPLICABLE. The lab was not used.

## 8. Commit and PR status

| PR | Head SHA | CI on head | Merge method | Merge SHA | State |
|---|---|---|---|---|---|
| [#34](https://github.com/officialjwise/AgentForge/pull/34), foundation | `f0bd3d4` | 17 of 17 jobs passed | Merge commit | `116a943` | Merged. Not accepted |
| The vault | not pushed when this was written | | | | No pull request yet |

## 9. Open owner decisions

| Decision | Recommended option | Reason |
|---|---|---|
| Durations of retention and who may place and release holds in production | Decide before Phase 9B | The vault keeps everything until then |
| May unsigned development batches stay enabled after Phase 2C? | No | Nobody can check who made them |
| Default quota of a vault (now 2 GiB) | Keep it for development | A record takes about 4 KB in the vault, by a trial with 400 records: room for about 500,000 synthetic records |
| What the redaction of an export removes | The policy `development-default` | It was built as a default before the owner answered. Until the answer the export is for development only |
| Does an export from a development vault need an approval? | Not in development; always outside it | Nobody can check an approval in development. Built this way before the answer |
| Does a batch that is only partly in a case stay out of the export? | Yes | Its original would show records outside the case. Built this way before the answer |

## 10. Model and effort

`opus`. The independent review named in section 6 is planned for `fable`.

## 11. Recommended next model and effort

`fable` `high` for the review of 2B. For 2C `fable` `high`, or `opus` `xhigh`.

## 12. Next-session instruction

> Read `CLAUDE.md`, `docs/planning/current.md` and this handoff. Finish Phase 2B: open the pull request of the vault, repair what Linux and the sanitizers find, and complete the evidence record. Do not start Phase 2C before the owner has accepted 2B. The start instruction for 2C is in section 22 of `prompts/02c-provenance-timeline-verifier.md`.
