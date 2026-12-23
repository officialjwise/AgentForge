# Handoff: Phase 3B identity, authorization and evidence API

| Field | Value |
|---|---|
| Date | 2026-12-23 |
| Phase or subphase | 3B (prompt: `prompts/03b-identity-authorization-evidence-api.md`) |
| Environment | macOS local with Docker; hosted CI for the pull request |
| Branch | `feat/identity-authorization-evidence-api` |
| Starting `main` SHA | `67609955c632baef103cefe683ab5ddd0d2d9ea8`; `main` was merged in up to `7afb41907dcf2b20007f7571105cdabb4e5aca47` |
| Ending state | See section 8. Not formally accepted |
| Model and effort used | `opus` (Claude Opus 5.6) at `max`, both chosen by the owner; Claude Code 2.1.337 |

## 1. Scope executed and scope not executed

- Executed: the customer backend of the prompt with 100 operations. On the owner's instructions of 2026-12-22 also personal workspaces with a safe way to a managed organization, AgentForge's own sign-in pages in Keycloak, 36 email templates and their delivery, Google and GitHub sign-in (switched off until there are credentials), one command each for setup, tests and example data, and the setup guides.
- Deliberately not executed: platform administration (3C), the Postman collections, connecting the web applications, and the Phase 3 gate.
- Not possible yet: reading from a real vault (2B is not merged), and timelines, verification reports, raw evidence and export bundles (2C). These operations answer 503 `evidence.store_unavailable`.

## 2. Starting state and discrepancies

| Expected (prompt) | Actual (repository) | Reconciliation |
|---|---|---|
| Routes under `/v1`, error codes in capitals | `/api/v1` and dotted codes | The [conventions](../../api/conventions.md) win |
| The matrix in YAML | JSON in `packages/contracts/authz` | The gateway, its tests and the web applications read one file without another dependency |
| Access record, audit entry and event in one transaction | Two transactions, one before the vault is asked and one before the answer | A crash in between leaves a trace: [ADR-0045](../../adr/ADR-0045-cases-and-access-to-evidence.md) |
| Playwright drives the sign-in | The tests fill in Keycloak's pages over HTTP | They need no browser and run in CI. A browser was used for pictures and by hand |
| Credentials of programs are rotated by hand in the realm configuration | The API rotates them | [ADR-0044](../../adr/ADR-0044-service-identities.md) |
| Keycloak files under `infrastructure/docker` | `infrastructure/identity` | They include the pages, the email texts and their tests |
| Fetching keys is retried with growing pauses | A fixed pause of 30 seconds, or 1 second when no key is usable | Both are bounded, and the short one ends an outage sooner |
| Workload or run IDs can limit a case | Sources, time of arrival and ranges of evidence can | The contract with the vault has no such member: [ADR-0045](../../adr/ADR-0045-cases-and-access-to-evidence.md) |
| Evidence needs a membership that somebody else gave | An exception for organizations that one person governs alone | The owner asked for it: [ADR-0048](../../adr/ADR-0048-personal-workspaces.md) |
| Oversized evidence filters are refused | At most 100 records a page and a time limit; the period asked for is not limited | The vault answers page by page |

## 3. Files changed, decisions, ADRs and requirements

- Files: `services/api-gateway`, `packages/contracts`, `packages/email`, `packages/sdk-typescript`, `infrastructure/{docker,environment,identity}`, `.github/workflows/ci.yml`, `docs`.
- ADRs: [0034](../../adr/ADR-0034-identity-provider-and-token-strategy.md) is accepted for local development. [0035](../../adr/ADR-0035-sessions-sign-in-and-online-checks.md), [0042](../../adr/ADR-0042-organizations-roles-and-permission-matrix.md) to [0046](../../adr/ADR-0046-transactional-email-and-operational-retention.md) and [0048](../../adr/ADR-0048-personal-workspaces.md) are proposed.
- Requirements: FR-IDN-001 to FR-IDN-008, FR-IDN-010 (new), NFR-IDN-001, NFR-IDN-002, FR-SEC-007 and FR-PRV-003, with their rows in the [traceability matrix](../../traceability/matrix.md).

## 4. Commands and results

All on the Mac at `f37b015`, on 2026-12-23. Later commits change documents, and one test helper that only Linux uses (`test/live/bridge.ts`). Counts, measurements and the list of tests for each requirement are in the [Phase 3B evidence](../../evidence/phase-3b/README.md).

| Check | Environment | Command | Exit | Result | Notes |
|---|---|---|---|---|---|
| Install | Clean clone | `pnpm install --frozen-lockfile` | 0 | PASS | |
| Format, lint, types | Clean clone | `pnpm format:check`, `pnpm lint`, `pnpm typecheck` | 0 | PASS | One package at a time |
| Tests of every package | Clean clone | `pnpm test` | 0 | PASS | Contracts 327, email 91, shared components 81, staff console 151, customer web 188, website 45, API 79 |
| Contracts | Clean clone | `pnpm contracts:check` | 0 | PASS | Compared with `main` at `7afb419` |
| Vulnerabilities and licenses | Clean clone | `pnpm audit --audit-level high`, `node scripts/check-licenses.mjs --pnpm license-inventory.json` | 0 | PASS | None known. 638 packages allowed, 24 with an approved exception |
| Backend | Clean clone, containers | `pnpm backend:test environment unit integration isolation crash outages restore` | 0 | PASS | 317 integration tests, 100 operations in 530 cases, 85,061 decisions |
| Keycloak | Clean clone, containers | `pnpm identity:start`, `pnpm identity:check`, `pnpm backend:test identity journeys live seed` | 0 | PASS | 16, 25, 21 and 5 tests |
| Restart of Keycloak | Clean clone, containers | `pnpm identity:verify-restart` | 0 | PASS | 4 tests |
| All eleven suites in one run | Working copy, containers | `pnpm backend:test` | 0 | PASS | 110 seconds from an empty database |
| Secrets | Working copy | `gitleaks git --log-opts="origin/main..HEAD"` | 1 | PASS | One false alarm, a checksum |
| Browser tests of the web applications | | `pnpm test:e2e` | | NOT RUN | No web application was changed here. Hosted CI runs them |

## 5. Security, privacy and evidence impact

- New in the [threat model](../../security/threat-model.md): boundary TB-16, threats I-01 to I-19 and residual risk R-20, the identity provider as the root of trust.
- People's names and addresses are stored for the first time. Every table names its data class. Session tokens, client credentials and waiting emails are encrypted, links and session values are stored as hashes.
- Every attempt to read evidence is on record before the vault is asked. Without that record there is no request, and without its outcome no answer.
- Whoever loses the right to read while the vault answers gets nothing, and an answer that does not belong to the case is held back.
- Only an owner of a personal workspace reads evidence without somebody else's consent, and only their own. No existing organization got more rights.
- No operation changes or deletes evidence.

## 6. Known issues, BLOCKED and NOT RUN items

| Item | Status | Missing prerequisite | Command to run later |
|---|---|---|---|
| Evidence, custody records and scopes with the real vault | BLOCKED | 2B on `main` | The connection has to be written first |
| Timelines, verification reports, raw evidence, bundles | BLOCKED | 2C | The same |
| Google and GitHub sign-in with the real providers | NOT RUN | Credentials | [Google](../../setup/oauth-google.md) and [GitHub](../../setup/oauth-github.md) sign-in |
| Email to a real mailbox | NOT RUN | A mail provider and a staging server | [Email](../../setup/email-configuration.md) |
| Safari, Gmail, Outlook and Apple Mail | NOT RUN | Somebody who looks | By hand |

## 6A. Deferred capabilities review

The register is kept by the coordinator and was not changed here. New limits and postponed work are recorded in these places:

| Subject | Record |
|---|---|
| Connecting the vault, later evidence operations, full case management (8B) | [ADR-0045](../../adr/ADR-0045-cases-and-access-to-evidence.md) |
| The vault's part for personal workspaces: which sources belong to an organization, and the limit for late records | [ADR-0048](../../adr/ADR-0048-personal-workspaces.md) |
| Staff sign-in, ending the provider's session from the command line, company sign-in | [ADR-0035](../../adr/ADR-0035-sessions-sign-in-and-online-checks.md), [identity federation](../../architecture/identity-federation.md) |
| Platform roles, approvals by policy, roles for runs and deployments | [ADR-0042](../../adr/ADR-0042-organizations-roles-and-permission-matrix.md) |
| Programs bound to an enrolled worker | [ADR-0044](../../adr/ADR-0044-service-identities.md) |
| Staff emails, preferences, a real mail provider, how long audit entries are kept | [ADR-0046](../../adr/ADR-0046-transactional-email-and-operational-retention.md) |
| Backups of a production database | [Restoring the control plane](../../operations/control-plane-restore.md) |

## 7. Lab cleanup checklist (Linux work only)

NOT APPLICABLE

## 8. Commit and PR status

| PR | Head SHA | CI on head | Merge method | Merge SHA | State |
|---|---|---|---|---|---|
| [PR #30](https://github.com/officialjwise/AgentForge/pull/30) | The last commit of the pull request | 17 jobs, on the pull request | Merge commit | On the pull request | See the [phase index](../../../prompts/PHASE-INDEX.md) |

## 9. Open owner decisions

| Decision | Recommended option | Reason |
|---|---|---|
| Accept ADR-0035, ADR-0042 to ADR-0046 and ADR-0048 | Accept | They describe what is built and tested |
| Personal workspaces: raw evidence, renaming and closing one's own cases, a report about one's own activity, who may connect a machine | Leave them closed for now | The questions are in [ADR-0048](../../adr/ADR-0048-personal-workspaces.md#owner-decisions-pending). Opening them later is easy, closing them again is not |
| May reading the list of members stay without a record? | Yes | It is read with almost every page. Refused attempts are recorded |
| May anybody register in production, or only invited people? | Only invited people, to begin with | It can be opened later without a change in the code |
| Residual risk R-20 | Accept for local development | It has to be looked at again with the production provider (OD-10) |
| The tenant stays part of every event's subject | Yes | [Measured](../../evidence/phase-3b/README.md#event-subjects) |

## 10. Model and effort

`opus` at `max` in the VS Code extension. No escalation to another model, no subagent.

## 11. Recommended next model and effort

3C: `opus` at `high`, and `xhigh` for the approval engine, bootstrap and recovery, as the [model strategy](../../../prompts/MODEL-STRATEGY.md) says.

## 12. Next-session instruction

> Read `prompts/03c-platform-administration-foundation.md` and this handoff. Start 3C from `main` after the pull request of 3B is merged.
