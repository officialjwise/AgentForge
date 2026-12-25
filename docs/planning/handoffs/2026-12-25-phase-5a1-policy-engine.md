# Handoff: Phase 5A.1 policy engine

| Field | Value |
|---|---|
| Date | 2026-12-25 |
| Phase or subphase | 5A.1, the first slice of 5A (prompts: `prompts/05a-policy-approval-mcp-gateway.md` and section 2.1 of `prompts/05-forgemcp-git-infrastructure.md`) |
| Environment | macOS local, without Docker |
| Branch | `feat/5a1-policy-engine` |
| Starting `main` SHA | `ee6e42db`; `c4b497fe` was merged in later |
| Ending state | A draft pull request. Reviewed by a session that did not write it, and corrected. Not merged, not accepted |
| Model and effort used | `opus` (Claude Opus 5.6) at `max`, both chosen by the owner; Claude Code in the VS Code extension |

## 1. Scope executed and scope not executed

- Executed: the package `@agentforge/policy-engine`; the contracts `packages/contracts/policy` (a bundle of rules, a decision, the 21 default rules) with fixed vectors; ADR-0049 and ADR-0050; the entry exception in the Phase 5 prompt.
- Deliberately not executed: everything that section 2.1 of that prompt leaves out. The library has no database, no API and no network. Nothing calls it, so **it enforces nothing**.
- Unchanged: the code, migrations and contracts of 3A, 3B and 3C.

## 2. Starting state and discrepancies

| Expected (prompt) | Actual (repository) | Reconciliation |
|---|---|---|
| The Phase 3 gate is passed before 5A begins | Its evidence part is Blocked | The 5A.1 entry exception was approved by the owner on 24 December 2026 (DEC-1D-268, recorded in coordination records not yet published). It covers this slice only |
| Section 9 of the 5A prompt extends the decision type of 3B with `require_approval` | The decision has a type of its own | A condition of the exception: 5A.1 changes no contract of 3B |
| A default bundle in YAML | JSON | One parser less, and the hash is computed over JSON anyway. Provisional |
| The presence of an approval is a fact for the rules (5A-F03) | It is not | It is looked up right before the call, in 5A.2 |
| Nobody approves their own request (5A-F07, prompt 05, prompt 06, FR-LIF-012) | For a push, an installation or a protected file, a person may agree alone | Provisional, for whoever works alone. The owner decides. Until then 5A.2 holds to 5A-F07. In ADR-0049, item 9 |
| `credential_use` in a browser is denied by default (6E-F08) | It needs an approval | One of the two has to change with 6E. In ADR-0049 |

## 3. Files changed, decisions, ADRs and requirements

- Files: `packages/policy-engine/`, `packages/contracts/policy/`, `packages/contracts/fixtures/policy/`, `packages/contracts/test/policy.test.ts`, and the documents named here.
- Decisions and ADRs: [ADR-0049](../../adr/ADR-0049-policy-rules-and-evaluation.md) and [ADR-0050](../../adr/ADR-0050-canonical-form-and-fingerprint-of-a-call.md), both Proposed.
- Requirement IDs and traceability rows updated: FR-POL-001, FR-POL-002 and FR-POL-004, all "In progress (Phase 5A.1, library only)".
- New dependency, for tests only: fast-check 5.0.1 (MIT).

## 4. Commands and results

| Check | Environment | Commit | Command | Exit | Result | Notes |
|---|---|---|---|---|---|---|
| Types | macOS | `803f6de7` | `pnpm --filter @agentforge/policy-engine typecheck` | 0 | PASS | |
| Tests | macOS | `803f6de7` | `pnpm --filter @agentforge/policy-engine test` | 0 | PASS | 73 tests |
| Ten times as many made-up cases | macOS | `803f6de7` | `THOROUGH=10 pnpm --filter @agentforge/policy-engine test` | 0 | PASS | 73 tests |
| Contracts | macOS | `803f6de7` | `npx vitest run --maxWorkers=2 test/policy.test.ts` in `packages/contracts` | 0 | PASS | 34 tests |
| How long a decision takes | macOS | `803f6de7` | `pnpm --filter @agentforge/policy-engine measure` | 0 | PASS | 5A-N01 |
| Hosted CI | GitHub | `c2f41f4b` | The checks of the pull request | | FAIL | 16 of 17 passed. The [evidence page](../../evidence/phase-5a1/README.md#found-on-the-way) says what was wrong. It is corrected, and the pull request shows the runs after that |

Evidence files: [docs/evidence/phase-5a1/README.md](../../evidence/phase-5a1/README.md)

## 5. Security, privacy and evidence impact

- Nothing calls the library, so no trust boundary changes yet. The [threat model](../../security/threat-model.md) has a section for the policy engine with what it answers to each threat, and what it leaves to others.
- The library stores nothing and sends nothing. A decision and a refusal contain names of rules and places in the input, never a value.
- Everything in the tests is made up.

## 6. Known issues, BLOCKED and NOT RUN items

| Item | Status | Missing prerequisite | Command to run later |
|---|---|---|---|
| A last look of the reviewing session at the corrected rules | NOT RUN | It has to come before a merge. The first review is on the evidence page | |
| Fingerprint of a real run | BLOCKED | `spec_hash` of 4A | `pnpm --filter @agentforge/policy-engine test`, with vectors of 4A |
| Enforcement, approvals, evidence of decisions | NOT RUN | 5A.2 to 5A.4 and the normal prerequisites of 5A | |
| A slow decision (about 0.1 s) with rules and names of files that were made for it | Known. Nothing calls the library yet | 5A.2 has to keep organizations apart | `pnpm --filter @agentforge/policy-engine measure` |

## 6A. Deferred capabilities review

Register: [docs/planning/deferred-capabilities.md](../deferred-capabilities.md), read on 2026-12-25 at commit `404a643b`. No entry is added, changed or closed. What this slice leaves open is in ADR-0049 and ADR-0050 under "Follow-ups" and "Owner decisions pending", and in the prompts of 5A.2 to 5A.4, 5B, 5C and 6E:

| What is left open | Record |
|---|---|
| Storing, approving, judging again before the call, organizations that slow each other down | ADR-0049, follow-up for 5A.2 |
| Tools for deleting several files and for large writes | ADR-0049, follow-up for 5C |
| Reading a production database, merging into a protected branch, asking for a copy of evidence | ADR-0049, follow-up for 5B and 5C |
| Fetching from the internet, credentials in a browser | ADR-0049, follow-up for 6E |
| Regular expressions in the schema of a tool | ADR-0050 |

## 7. Lab cleanup checklist (Linux work only)

NOT APPLICABLE.

## 8. Commit and PR status

| PR | Head SHA | CI on head | Merge method | Merge SHA | State |
|---|---|---|---|---|---|
| The draft pull request that contains this file | Its last commit | On the pull request | | | Draft. A merge needs a review by somebody else and the owner's approval |

## 9. Open owner decisions

| Decision | Recommended option | Reason |
|---|---|---|
| Who may agree to what, and for how long | Nobody agrees to a call of their own. The person of a run may agree alone to what its agent asks for outside of staging and production. The rest of ADR-0049, item 9, as it stands | The approved documents are stricter: they want somebody else every time. Then whoever works alone could never push a branch |
| The lists of protected files and of files with secrets | Keep them until 5C | They are provisional, and nothing uses them yet |

## 10. Model and effort

`opus` at `max` in the VS Code extension. No escalation to another model, no subagent.

## 11. Recommended next model and effort

For 5A.2: the model and effort that prompt 05a names, unless the owner chooses others.

## 12. Next-session instruction

> Read `packages/policy-engine/README.md`, ADR-0049 and ADR-0050. Do not start 5A.2: it waits for the Phase 3 gate, 4A and the owner's word. When it starts, refuse an approval by whoever asked for the call, whatever the rule says, until the owner has decided about item 9 of ADR-0049.
