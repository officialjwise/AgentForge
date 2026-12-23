# Handoff: Phase 3C platform administration foundation

| Field | Value |
|---|---|
| Date | 2026-12-23 |
| Phase or subphase | 3C (prompt: `prompts/03c-platform-administration-foundation.md`) |
| Environment | macOS local with Docker; hosted CI for the pull request |
| Branch | `publish/3c-platform-admin`. Its commits are ordered by subject for the review. The content is that of the working branch, which stays local |
| Starting `main` SHA | `8525a15` (after the merge of Phase 3B); the pull request starts from `9f3eed9` |
| Ending state | See section 8. Not formally accepted |
| Model and effort used | `opus` (Claude Opus 5.6) at `max`, both chosen by the owner; Claude Code in the VS Code extension |

## 1. Scope executed and scope not executed

- Executed: the backend of all four parts of the prompt, as an API without screens. 71 endpoints for staff, 5 for support access with a customer's consent, and 5 new ones for customers. With the 97 of Phase 3B that makes 178, plus three health checks that both APIs answer. Also the ceremonies at the command line, the background work, the staff realm of Keycloak and a generated client.
- Also executed, because the owner asked for it or the tests found it: a second recovery stage; Google's and GitHub's rules for their buttons; no evidence export from an organization that began as a personal workspace; and six corrections in earlier code of Phase 3 (the health check of the identity provider, what a browser sees while the provider is away, a tab that waited during sign-in, the first passkey, a role that did not count for a few milliseconds, and the message of a migration that cannot reach the database).
- Deliberately not executed: the Postman collections and the two integration guides, which follow in changes of their own; connecting the staff console; and the Phase 3 gate.
- Not possible yet: anything that needs the evidence vault. The API says that it is not connected.

## 2. Starting state and discrepancies

| Expected (prompt) | Actual (repository) | Reconciliation |
|---|---|---|
| A recovery restores an owner or acting alone, and nothing else | A second, separate recovery restores the role that can propose, when nobody has one | The owner's written decision, 2026-12-23 (DEC-1D-187, recorded in coordination records not yet published). FR-ADM-011 and [ADR-0017](../../adr/ADR-0017-platform-identity-roles-and-privileged-access.md) are amended |
| Three periods with values approved by the owner | Each deployment sets them. There is no built-in value, and without one the function refuses | Values for production are open: OD-17, OD-18 and OD-19 |
| The administration's process does all of its work | The relay process manages the accounts at Keycloak, copies the audit entries and keeps their heads outside | [ADR-0047](../../adr/ADR-0047-administration-entry-point.md), and residual risk R-21 |
| Emergency access to tenant content | One kind of content at a time: the organization, its teams or its projects. No evidence | The vault is not connected |
| Commands named `test:admin-*` and `idp:bootstrap` | `pnpm backend:test` and `pnpm identity:start` | A table in the [evidence](../../evidence/phase-3c/README.md#acceptance-criteria) |
| Two processes in the same place | The same, and each must have a host name of its own | A browser sends cookies to every port of a host, so the program refuses to start otherwise |

## 3. Files changed, decisions, ADRs and requirements

- Files: `services/api-gateway` (`src/admin`, `src/modules/{support,delegated,notices}`, `src/outbox`, migrations 0016 to 0021), `packages/contracts`, `packages/email`, `packages/sdk-administration` (new), `packages/sdk-typescript`, `infrastructure/{environment,identity}`, `.github/workflows/ci.yml`, `docs`.
- ADRs: [0047](../../adr/ADR-0047-administration-entry-point.md) is new and proposed. 0016, 0017, 0018, 0029, 0035, 0042, 0043, 0045 and 0048 have dated additions.
- Requirements: FR-IDN-009, FR-ADM-002 to FR-ADM-018, FR-ADM-024, FR-ADM-026, FR-ADM-028 to FR-ADM-030, NFR-ADM-001 to NFR-ADM-003, NFR-ADM-005 and NFR-ADM-006, with their rows in the [traceability matrix](../../traceability/matrix.md).

## 4. Commands and results

All on the Mac on 2026-12-23, with exactly the files of commit `24e5088675e60d9c2d240050a72f9b5c6863408e`: a fresh clone of the local working branch, which held the same tree. What was committed after that changes documents only. Counts, measurements and the list of tests for each requirement are in the [Phase 3C evidence](../../evidence/phase-3c/README.md), and so are the two complete runs that failed before.

| Check | Environment | Command | Exit | Result | Notes |
|---|---|---|---|---|---|
| Install | Clean clone | `pnpm install --frozen-lockfile` | 0 | PASS | |
| Format, lint, types | Clean clone | `pnpm format:check`, `pnpm lint`, `pnpm typecheck` | 0 | PASS | One package at a time |
| Tests of every package | Clean clone | `pnpm test` | 0 | PASS | 1,298: contracts 641, email 96, shared components 81, staff console 151, customer web 188, website 45, API 96 |
| Contracts | Clean clone | `pnpm contracts:check` | 0 | PASS | Compared with `main` at `9f3eed9`: the contract for customers is compatible, and the other two are new |
| Vulnerabilities and licenses | Clean clone | `pnpm audit --audit-level high`, `node scripts/check-licenses.mjs --pnpm license-inventory.json` | 0 | PASS | None known. 638 packages allowed, 24 with an approved exception |
| Backend | Clean clone, containers | `pnpm backend:test environment unit integration administration audited isolation crash outages restore` | 0 | PASS | 484 tests against real databases, 105 customer operations in 556 cross-tenant cases, 59 tables restored |
| Matrix of the staff | The same run | `test/unit/administration.ts`, `matrix.test.ts` | 0 | PASS | 620 requests: 62 operations, each asked for by the nine roles and by somebody without one. Every row, role and condition again without HTTP. The customers' matrix: 86,161 decisions |
| What the database refuses | The same run | `boundary.test.ts` | 0 | PASS | Every table of both schemas is classified: 22 of the platform, 37 of the customers |
| Audit coverage | The same run | `scripts/audited.mjs` | 0 | PASS | 62 operations with a duty, 1,965 entries, 0 missing |
| Keycloak | Clean clone, containers | `pnpm identity:start`, `pnpm identity:check`, `pnpm backend:test identity journeys live seed` | 0 | PASS | identity 19, journeys 29, live 36, seed 5 |
| Restart of Keycloak | Clean clone, containers | `pnpm identity:verify-restart` | 0 | PASS | 4 tests |
| Secrets | Clean clone | The scan of the CI job `secrets` | 0 | PASS | |
| The first owner in a browser | Working copy, containers | The steps of the [setup guide](../../setup/local-development.md#the-administration-api) | 0 | PASS | Before the last commits. Chromium, software passkey, disposable database |
| Browser tests of the web applications | | `pnpm test:e2e` | | NOT RUN | No web application was changed here. Hosted CI runs them |

## 5. Security, privacy and evidence impact

- New in the [threat model](../../security/threat-model.md): threats I-20 to I-35 and residual risk R-21.
- The administration has its own process, realm, cookies, secrets and database role. The role is refused every table of customers' content, and a new table that nobody has classified fails the tests.
- No platform role reads what customers keep. Support reads what a customer agreed to, and an emergency takes two people. Each request is checked where the content is, and the customer sees every read.
- Every decision, allowed or denied, is an entry in a chain of digests. If it cannot be written, the change does not happen.
- A suspension counts at the next request, even while Keycloak is away.
- Nobody was ever let in with less than a passkey where one is required. Somebody who added their first passkey on the way was refused with an error before, and is now asked to use it.
- No operation reads, changes or deletes evidence.

## 6. Known issues, BLOCKED and NOT RUN items

| Item | Status | Missing prerequisite | Command to run later |
|---|---|---|---|
| State of a real vault, the check of a legal hold before deleting | BLOCKED | The connection to the vault | It has to be written first |
| Private access to the administration | NOT RUN | OD-20 and a deployment | |
| Hardware security keys | NOT RUN | OD-17 and a device | By hand |
| The place outside for the heads of the audit trail in production | NOT RUN | OD-07 | |
| Staff console on this API | NOT RUN | A task of its own | |
| Email to a real mailbox | NOT RUN | A mail provider and a staging server | [Email](../../setup/email-configuration.md) |

An event that was given up is released by somebody with access to the database, with a statement from the [runbook](../../operations/control-plane-operations.md). There is no command for it yet.

## 6A. Deferred capabilities review

The register is kept by the coordinator and was not changed here. New limits and postponed work are recorded in these places:

| Subject | Record |
|---|---|
| Private access, anchors, authenticators, a process of its own for the work at Keycloak, evidence health, releasing events | [ADR-0047](../../adr/ADR-0047-administration-entry-point.md#follow-ups) |
| Exports from an organization that began as a personal workspace | [ADR-0048](../../adr/ADR-0048-personal-workspaces.md) |
| Controls, approvals and views that later phases add | [Platform administration](../../security/platform-administration.md), with the phase of each |
| Financial actions and their thresholds (14C) | OD-21 |

## 7. Lab cleanup checklist (Linux work only)

NOT APPLICABLE

## 8. Commit and PR status

| PR | Head SHA | CI on head | Merge method | Merge SHA | State |
|---|---|---|---|---|---|
| The pull request that contains this file | Its last commit | 17 jobs, on the pull request | Merge commit | On the pull request | See the [phase index](../../../prompts/PHASE-INDEX.md) |

## 9. Open owner decisions

| Decision | Recommended option | Reason |
|---|---|---|
| Acknowledge R-14, R-18 and R-21 | Acknowledge the first two for the Phase 3 gate. For R-21, decide before production whether the work at Keycloak gets a process of its own | They are described in the [threat model](../../security/threat-model.md) |
| Accept ADR-0047, with the choices in its section "Owner decisions pending" | Accept | It describes what is built and tested |
| Values of the three periods for production, and who keeps the recovery key (OD-17 to OD-19) | Before any production activation | Until then the functions refuse there |
| How staff reach the console privately (OD-20) | Before any staging environment | An allowlist of addresses alone is not enough |
| Where the heads of the audit trail stand (OD-07) | A place that the platform cannot write to afterwards | On the same computer it protects nothing |

## 10. Model and effort

`opus` at `max` in the VS Code extension. No escalation to another model, no subagent.

## 11. Recommended next model and effort

The Phase 3 gate: `opus` at `high`, as the [overview prompt](../../../prompts/03-identity-control-plane.md) says.

## 12. Next-session instruction

> Read `prompts/03-identity-control-plane.md` and this handoff. Run the Phase 3 gate on `main` after the pull request of 3C is merged and its checks have passed there.
