# Handoff: <phase ID> <short title>

| Field | Value |
|---|---|
| Date | <YYYY-MM-DD> (session end) |
| Phase or subphase | <ID> (prompt: `prompts/<file>.md`) |
| Environment | <cloud container / macOS local / Linux compile-only CI / agentforge-lab> |
| Branch | `<branch>` |
| Starting `main` SHA | `<sha>` |
| Ending state | <PR URL and merge SHA, or the exact blocker> |
| Model and effort used | <model alias, effort, Claude Code version> |

## 1. Scope executed and scope not executed

- Executed: <...>
- Deliberately not executed: <...>

## 2. Starting state and discrepancies

| Expected (prompt) | Actual (repository) | Reconciliation |
|---|---|---|
| <...> | <...> | <...> (also recorded in `decisions.md`) |

## 3. Files changed, decisions, ADRs and requirements

- Files: <paths>
- Decisions and ADRs: <links>
- Requirement IDs and traceability rows updated: <IDs>

## 4. Commands and results

| Check | Environment | Commit | Command | Exit | Result | Notes |
|---|---|---|---|---|---|---|
| <check> | <environment> | `<sha>` | `<command>` | <code> | PASS / FAIL / BLOCKED / NOT RUN / NOT APPLICABLE | <counts copied from real output> |

Evidence files: <links under docs/evidence/>

## 5. Security, privacy and evidence impact

<What changed in trust boundaries, data handled, evidence produced, threat model updates.>

## 6. Known issues, BLOCKED and NOT RUN items

| Item | Status | Missing prerequisite | Command to run later |
|---|---|---|---|
| <...> | BLOCKED / NOT RUN | <...> | `<command>` |

## 6A. Deferred capabilities review

Register: [docs/planning/deferred-capabilities.md](../deferred-capabilities.md), reconciled on <date> at commit `<sha>` (or: not reconciled, with the reason).

| Register ID | Change in this slice (added, updated, closed, none) | Disposition | Record (SRS, ADR, decision, evidence) |
|---|---|---|---|
| <DC-...> | <...> | <scheduled / deferred pending review / blocked / rejected / prohibited> | <...> |

<List every new limitation, not-observed operation, reserved identifier, BLOCKED or NOT RUN test and postponed decision of this slice, and where each is now recorded. Write "none found" only after checking.>

## 7. Lab cleanup checklist (Linux work only)

<Copy the checklist from SESSION-PROTOCOL section 6 with each item ticked or explained, or write NOT APPLICABLE.>

## 8. Commit and PR status

| PR | Head SHA | CI on head | Merge method | Merge SHA | State |
|---|---|---|---|---|---|
| <URL> | `<sha>` | <result> | <squash> | `<sha>` | <merged / open with blocker> |

## 9. Open owner decisions

| Decision | Recommended option | Reason |
|---|---|---|
| <...> | <...> | <...> |

## 10. Model and effort

<Model alias, effort and Claude Code version actually used; any escalation and why. Record the alias (for example `opus`), not a full model ID.>

## 11. Recommended next model and effort

<From prompts/MODEL-STRATEGY.md for the next ID, adjusted with a reason if needed.>

## 12. Next-session instruction

> <The exact short instruction in SESSION-PROTOCOL section 11 format.>
