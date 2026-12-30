# Phase 3B evidence

What was checked for identity, organizations, personal workspaces, authorization, cases, evidence access and email, with which result, and what was not checked. How to run the backend and its tests is in [Local development](../../setup/local-development.md).

**State on 2026-12-23.** Phase 3B is implemented and passes all its tests on one machine, also in a fresh clone. On 2026-12-28 it was accepted for development only ([terms, and what is missing](../../planning/current.md#accepted-for-development-only)). Only a developer's computer can have a connected evidence vault, with made-up records, and no message went to a real mailbox. What has changed since, and the results of 2026-12-26, are [below](#on-main-2026-12-26). On 2026-12-28 the API read evidence from the real vault process for the first time, in [a test](#with-the-real-vault-2026-12-28) that makes a vault and removes it, and the speed was [measured again](#measurements). A vault that stays beside the local API is [tested since 2026-12-29](#with-a-vault-that-stays-2026-12-29). The owner tried GitHub and Google afterwards, on 2026-12-23 and 2026-12-24: [what passed and what is open](#trying-google-and-github-for-real).

## Results

At commit `f37b015` on an Apple M2 with 8 GiB. `pnpm backend:test` runs every suite but the last and needs only Docker and Node.js. Hosted CI runs all of them again, and the checks of the pull request show how that went.

In the first hosted run, every test passed and one job still ran out of time. `test/live/bridge.ts` passes Keycloak's notices on to the gateway, and only Linux needs it. It left connections open that Keycloak keeps for 15 minutes, so the finished tests waited for them. It closes them now. The live suite passed again afterwards: 21 of 21.

| Suite | What it checks | With | Result |
|---|---|---|---|
| `environment` | Settings, their templates and the checks at start | | 11 tests passed |
| `unit` | Tokens, the permission matrix, request rules, email, limits | | 79 tests passed |
| `integration` | Every endpoint, upgrades from Phase 3A, and that queries find their rows through an index | A | 317 tests passed |
| `isolation` | Every operation, called by somebody from another organization | A | 100 operations, 530 cases, no operation without one |
| `crash` | The relay is killed while it sends 1,000 events | A | All arrived, and each took effect once |
| `outages` | NATS and PostgreSQL stop and come back | A | Passed |
| `restore` | A backup is restored after the server and its volume were deleted | A | All 32 tables are the same |
| `identity` | The settings of both Keycloak realms and the commands around them | | 16 tests passed |
| `journeys` | Registration, sign-in, second factor, password reset and sign-out on Keycloak's own pages | K | 25 tests passed |
| `live` | The API together with Keycloak, its messages and its sign-out notices, and Google and GitHub sign-in with simulated providers | K | 21 tests passed |
| `seed` | The example data | K | 5 tests passed |
| `pnpm identity:verify-restart` | Keycloak is restarted and replaced, and a start fails | K | 4 tests passed |

- **A:** the real API with PostgreSQL 17.12 and NATS 2.12.15 in containers. The identity provider is a small one inside the tests. It signs real tokens, and a test can stop it or let it answer wrongly.
- **K:** the same with Keycloak 26.8.4 and a local mail catcher. The journeys fill in Keycloak's pages over HTTP, without a browser.
- Evidence always comes from a store written for the tests. It is part of no build.

### On main, 2026-12-26

The counts above belong to `f37b015`. Phase 3C and the API's side of the connection to the vault ([ADR-0052](../../adr/ADR-0052-reading-evidence-through-the-vault.md)) came afterwards. The hosted run [51899050826](https://github.com/officialjwise/AgentForge/actions/runs/51899050826) on `af60870b002e210566a98475fa732c284aa63727` passed at the first attempt, and nothing was skipped:

| Suite | Result |
|---|---|
| `environment`, `unit`, `integration` | 22, 150 and 352 tests passed |
| `isolation` | 110 operations, 567 cases, no operation without one |
| `crash`, `outages`, `restore` | 1,000 of 1,000 events arrived and took effect once; the API recovered from both outages; 63 tables were the same after the restore |
| `identity`, `journeys`, `live`, `seed` | 24, 53, 51 and 12 tests passed |

Each test that the next table names is among them and passed, except for those in `test/joint`, which are newer.

### With the real vault, 2026-12-28

In the suite `joint` the API reads evidence from the real vault process (`forge-accessd`, release build), and the part of the relay that registers scopes tells that process what each case may look at. There are two organizations with 11,000 made-up records each. The suite passed at `97196f939b37c2e71488c881e0f383ec5e698429` on an Apple M2 with macOS:

| Part | Passed | Failed | Skipped |
|---|---|---|---|
| `test/joint/vault.test.ts`: two organizations | 29 | 0 | 1 |
| `test/joint/damaged.test.ts`: one of two organizations with a changed line in its stored data | 5 | 0 | 1 |

Each part skips the one test that belongs to the other part. After that run only a merge of `main` and of a correction to another test followed, and nothing changed in the API, in the vault, in the contracts or in this test. The vault is made for one run and removed after it. Somebody has to make it first, so `pnpm backend:test` runs this suite only when it is named, and hosted CI does not run it.

A first trial on the same day failed in five tests. One failure was a fault of the API: it went on asking for an organization that the vault refused, and called the vault working. Nothing was released, and it is corrected. The other four were faults of the test. A second trial and then this run passed.

### With a vault that stays, 2026-12-29

A developer can keep an evidence vault beside the local API ([how](../../setup/local-development.md#an-evidence-vault)). In the suite `kept` the API and the relay run with such a vault, which the test makes in a folder of its own with made-up records. It passed at `b5db479d3b5d94b5e98224f6a88e6b1f489e66fb` on an Apple M2 with macOS, all 10 steps, with the vault's programs of `489d66df07d0b40e857ee12eeadf7eb4ae14a8e7` (Release build). The folder `native` of that commit is the same as that of the tested one. The documented [first start](../../planning/handoffs/2026-12-29-phase-3-gate.md) with `pnpm evidence:vault` passed on the same commit, in a fresh clone.

The test shows:

| What was shown | How |
|---|---|
| A record is read in every way, with its custody history, after the API and the vault were both stopped and started again | In a managed organization: its metadata, its raw part (the answer names where it lies) and its history. In a personal workspace: its metadata and its history, and the raw part is refused |
| A second start enrolls nothing again and deletes nothing | The vault's list of who it knows, the note of what was made and the API's settings are the same before and after. Every earlier entry of the custody history is there, unchanged and in the same order |
| Without the vault nothing is read | Before it exists, while it is stopped and after it was removed, every read that the person may ask for answers `evidence.store_unavailable` |
| A personal workspace shows its own evidence, and nothing while one source is not confirmed | With the real answers of the vault, through the relay |
| A vault that was changed since is not started | A third service was enrolled by hand. The command says what differs, and nothing runs |
| Removing takes the vault and its settings, and nothing beside it | The vault's folder is gone, the keys of the two services beside it are still there, and every read is refused as before |

The suites with the database passed on the same commit: 384 tests of `integration`, 191 of `administration`, and the 68 tables of `restore`. So did the [joint test](#with-the-real-vault-2026-12-28) with a vault made for one run: 30 and 5 tests, none failed. The suite `kept` needs the vault's programs, so it runs only when it is named, and hosted CI does not run it.

Not shown by it: several computers or a network, staging or production, a loss of power, and a vault that has been in use for long.

## Requirements

The numbers are those of the [Phase 3B prompt](../../../prompts/03b-identity-authorization-evidence-api.md#8-requirements). The files are in `services/api-gateway`, and the names of tests stand in quotes.

| Requirement | Subject | Tests |
|---|---|---|
| 3B-F01 | Which access tokens count | `test/unit/identity.ts`: "everything else is refused, without a reason", "the three algorithms, and a header that marks an access token". `test/integration/signin.test.ts`: "tokens that are not for us" |
| 3B-F02 | Where signing keys come from and how long they are kept | `test/unit/identity.ts`: "signing keys", "nothing goes to the provider unencrypted, even where its own document says so". `test/integration/signin.test.ts`: "a new signing key" |
| 3B-F03 | A person comes from issuer and subject. A token gives no role | `test/unit/identity.ts`: "roles and organizations in a token are not even read". `test/integration/signin.test.ts`: "the same account from two browsers at once is one person" |
| 3B-F04 | Sessions and how they end | `test/integration/signin.test.ts`: "signing out ends everything", "the provider says that a session ended", "the provider ends a session and says nothing". `test/live/keycloak.test.ts`: "the provider's notice arrives before a remembered answer runs out" |
| 3B-F05 | Organizations, teams, projects, environments, and the database rules that keep them apart | `test/integration/tenancy.test.ts`. `test/integration/data-classes.test.ts`: "what belongs to a customer or a person is behind row-level security". `test/integration/control.test.ts`: "references between rows of an organization name the organization" |
| 3B-F06 | The organization comes from the address and the membership, never from a claim | `test/integration/isolation.test.ts`. `test/unit/http.ts`: "client claims cannot grant provisioning or tenant membership" |
| 3B-F07 | Invitations | `test/integration/invitations.test.ts` |
| 3B-F08 | Service identities | `test/integration/service-identities.test.ts`. `test/live/keycloak.test.ts`: "a program with a secret, then with its own key, then stopped" |
| 3B-F09 | One matrix decides | `test/unit/matrix.ts`, `test/integration/roles.test.ts` |
| 3B-F10 | Conditions on a permission | `test/unit/matrix.ts`: "every condition, one at a time, for every role and action". `test/integration/tenancy.test.ts`: "a production environment needs an admin and a recent second factor". `test/integration/evidence.test.ts`: "nobody decides about their own request" |
| 3B-F11 | Asking for a second factor | `test/integration/roles.test.ts`: "a privileged role without a second factor can look and not touch". `test/live/keycloak.test.ts`: "a password, and a second factor when it is asked for" |
| 3B-F12 | 404 across organizations, 403 with a reason inside | `test/integration/isolation.test.ts`. `test/integration/roles.test.ts`: "every operation lets in exactly the roles that may do it" |
| 3B-F13 | Company sign-in, prepared only | [Design](../../architecture/identity-federation.md), and a table that the application can only read. `test/integration/tenancy.test.ts`: "a planned sign-in of a company can be read and never written" |
| 3B-F14 | Plans and seats | `test/integration/entitlements.test.ts`: "the count is the one that is enforced", "a case that opens again needs room as well". `test/integration/invitations.test.ts`: "seats" |
| 3B-F15 | Cases, their members and their scope | `test/integration/cases.test.ts` |
| 3B-F16 | Asking for evidence | `test/integration/evidence.test.ts`: "filters and pages", "evidence arrives as it was recorded, except for two members", "what lies outside the scope does not exist". With the real vault `test/joint/vault.test.ts`: "every kind of read, with its records on both sides", "the list is complete, for each organization its own", "nothing of another organization, whichever way it is asked for", "a scope with an end shows nothing from after it" |
| 3B-F17 | Every access is on record, or it does not happen | `test/integration/evidence.test.ts`: "a request is on record before the store hears of it", "a request that cannot be written down is never made", "an outcome that cannot be written down is not shown". With the real vault `test/joint/vault.test.ts`: "the two histories fit, record by record", "killed before it hears a question, and in the middle of a release". The vault's own tests in `native/forge-forensics`: `AccessTest.WithoutACustodyRecordNothingIsReleased`, `AccessTest.TheRecordIsDurableBeforeAnythingIsReleased`, `AccessServiceTest.ACustodyLogThatCouldNotBeWrittenStopsTheTenantUntilTheNextStart` |
| 3B-F18 | Checking evidence | `test/integration/evidence.test.ts`: "a check has a result, runs or has failed" |
| 3B-F19 | Exports that somebody else approves | `test/integration/evidence.test.ts`: "exports" |
| 3B-F20 | Nothing changes or deletes evidence | `test/unit/evidence.ts`: "no published operation changes or deletes evidence" |
| FR-IDN-010, added by the owner | Personal workspaces, and what becomes of their cases when other people join | `test/integration/personal.test.ts`: "nobody can be let in", "their own evidence, on record and without the raw part", "nobody who joins finds any of it, whatever their role", "nobody decides about something of their own", "what was recorded then and arrives now stays closed as well" |
| 3B-N01, N02, N06 | Speed | [Measurements](#measurements) |
| 3B-N03 | A session that ended is refused within a minute | `test/unit/identity.ts`: "yes is remembered for 30 seconds", with a clock that the test sets |
| 3B-N04 | The whole matrix, and every condition switched | `test/unit/matrix.ts`: 85,061 decisions, and 86,161 on `main` |
| 3B-N05 | Every operation is tried from another organization | `scripts/isolation.mjs` fails when an operation has no such test. Its command is `test:isolation`; the [Phase 3 overview](../../../prompts/03-identity-control-plane.md) still calls it `test:cross-tenant` |
| 3B-N07 | The identity provider is away | `test/unit/identity.ts`: "during an outage the last ones work for an hour, and then nothing does". `test/integration/signin.test.ts`: "without the provider's keys nobody gets in, and the process says so", "an outage does not sign anybody out" |
| 3B-N08 | Nothing secret in the logs | `test/integration/signin.test.ts`: "nothing secret is logged". `test/unit/http.ts`: "HTTP boundary, readiness, correlation, redaction and body cap" |

F16 and F17 are tested with a synthetic store, with a made-up vault (`test/integration/vault.test.ts`) and [with the real one](#with-the-real-vault-2026-12-28). F18 and F19 are tested on the side of the API only, with a synthetic store. Two limits of the test with the real vault:

- It compares the IDs, the numbers and the sources of the records, and not their whole content with what the vault stored.
- It does not stop the vault from writing its own custody record. That nothing is given out then is shown by the vault's native tests in the table, and not by this one.

The timeline of F16, the verification of F18 and the file of an approved export (F19, DC-EVD-035 in the [register](../../planning/deferred-capabilities.md)) belong to the gate of Phase 2C, as [section 17 of the Phase 3 overview](../../../prompts/03-identity-control-plane.md#17-phase-3-exit-gate-from-claudemd-section-11-verbatim-in-substance) says. See [Not checked](#not-checked).

### Outside the database

The gate of Phase 3 also asks how organizations are kept apart in queues and caches.

- **Queue.** An event names its organization in its subject, and both sides compare it. `test/integration/control.test.ts`: "an event that does not belong to its row is never sent", "JetStream acknowledgement, scope checks and transactional inbox".
- **Cache.** There is no shared cache, so there is no test of one. Roles and data are read from the database for each request. Apart from its settings, a process of the API keeps this in its own memory between two requests, and none of it is a customer's data:
  - whether the provider still honours a token, under the hash of that token: a yes for up to 30 seconds, no answer from the provider for 5 seconds, and a no until newer answers push it out of a list of 10,000, because a refused token never becomes valid again;
  - what the provider publishes about itself, with its public signing keys;
  - how many requests a person, a program or an address made in the current minute;
  - with a vault: when the vault last verified each organization, and how many calls each has running. `test/unit/vault.ts`: "no organization takes the place of another", "a store that hangs is left, and does not hold up another organization".

## Measurements

### On main, 2026-12-28

| What | Required, p95 | Measured: p50 / p95 / p99 |
|---|---|---|
| Checking an access token (N01), 10,000 calls | under 5 ms | 0.040 / 0.063 / 0.085 ms with RS256, 0.078 / 0.105 / 0.124 ms with ES256 |
| One decision (N02), 10,000 calls | under 2 ms | 0.0007 / 0.0011 / 0.0018 ms |
| 100 of 10,000 records from the synthetic store (N06) | under 200 ms | 17.5 / 26.8 / 40.4 ms for the first page, 15.6 / 22.5 / 40.1 ms for the next ones, 16.0 / 24.8 / 35.0 ms with a filter |

This is one run of `node coverage/test/integration/performance.js` (as `pnpm bench:access`) on `84d45dfc603ac2ed4ea31c744bfb00f33c9bb732`. The machine, the power supply and the time are those of [the measurements of Phase 3A](../phase-3a/acceptance.md#measured-on-main-2026-12-28).

**A list from the real vault (N06) is under 200 ms as well.** The slowest p95 is 62 ms, with 11,000 records for each organization. This is what the caller waits, and it includes the two records that the vault writes to the disk. The numbers come from [the test with the real vault](#with-the-real-vault-2026-12-28) at `97196f939b37c2e71488c881e0f383ec5e698429`, with the Mac on AC for more than 30 minutes and Low Power Mode off:

| Read, 100 each | At the beginning: median, p95 | After all other tests: median, p95 |
|---|---|---|
| First page of 100 | 38 ms, 45 ms | 47 ms, 53 ms |
| Page after page | 40 ms, 48 ms | 49 ms, 62 ms |
| One event type | 41 ms, 49 ms | 50 ms, 56 ms |

**Telling the vault what a case may look at.** In the same test one step of the relay took 94 ms for the first scope of a case and 21 ms for a later one (medians of 20 each; the longest took 98 and 24 ms). How long one organization waits behind another was not measured ([DC-EVD-039](../../planning/deferred-capabilities.md)).

**Whether a list stays under 200 ms with a vault that has been in use for long is open** ([DC-EVD-040](../../planning/deferred-capabilities.md)). A call reads the newest file of the custody log again, and that file grows up to 64 MiB. Between the two measurements it grew by 5.0 MB. That is the likely cause of the longer times, not a proven one. A straight line through the two values of p95 gives about 150, 230 and 140 ms for the three lists with a full file, so one of them could go over the limit. That is an estimate from two points and not a result.

### At f37b015

An Apple M2, Node.js 22.23.5. The first three rows are 10,000 calls each, in one process.

| What | Required | Measured, p95 |
|---|---|---|
| Checking an access token | under 5 ms | 0.10 ms with RS256, 0.10 ms with ES256 |
| One decision | under 2 ms | 0.001 ms |
| 100 of 10,000 evidence records | under 200 ms | 19.4 ms for the first page, 28.9 ms for the next ones, 24.4 ms with a filter |

The synthetic store answers at once, so the last row is the share of the API alone.

These were required and measured in Phase 3A. They were measured again because much was added, and [once more on `main`](../phase-3a/acceptance.md#measured-on-main-2026-12-28):

| What | Required | Measured |
|---|---|---|
| Start of the API, until it is ready | under 10 s | 540 ms |
| Health check, p95 | under 20 ms | 0.34 ms |
| Reading one tenant, p95 | under 50 ms | 4.2 ms |
| From writing an event to its arrival at 100 events a second, p95 | under 2 s | 244 ms in five of six runs. 1.9 s in the first one, which began right after the measurement above |
| Memory of the API at rest | under 250 MiB | 139 MiB |

## Lookups in the database

The integration tests note every statement that the API and the relay send. Afterwards the database is asked how it would run each one if every table had a million rows. All 184 find their rows through an index, except one: the readiness check reads the short list of migrations whole. The most frequent questions:

| Question | Index |
|---|---|
| The roles of a caller, once per request | `grants_of_principal` (person, organization) |
| The role of one person in one organization, project or case | `one_active_role` (kind, place, person) |
| A case | `cases_by_organization` (organization, case) |
| The newest scope of a case | `scope_of_an_organization` (organization, case, revision), since migration 0027. Before, `case_scopes_pkey` (case, revision) |
| An access to evidence, when it ends | The key of `evidence_access_records` (tenant, access, attempt) |
| The checks of a case | `verifications_by_case` (case, access) |
| Accesses that were left open | `interrupted_accesses` (start) |

A run writes each statement with its index and condition to `services/api-gateway/coverage/plans`.

## Would the tests notice a mistake?

A test that never fails proves nothing. So 218 mistakes were put into the compiled code, one at a time: a condition left out, a limit moved, a filter dropped, a second person not asked for. After each one the tests of that part ran.

| | Mistakes |
|---|---|
| A test failed | 212 |
| Nothing failed, because a second safeguard does the same | 6 |

The six are four clean-up periods that the database enforces as well, one comparison of addresses that another check repeats, and one look for the last owner that the order of role changes makes unnecessary. Some of the others were not noticed at first. The missing tests were added, and those mistakes were tried again.

This was done on 2026-12-22 and 2026-12-23 while the branch was being finished. It was not repeated at the last commit.

## Secret scan

gitleaks 8.30.1 reports one finding in the commits of this phase, and it is a false alarm: the checksum of a stylesheet in `infrastructure/identity/themes/upstream.json`.

## Found afterwards

The complete run for Phase 3C found a mistake in the code of this phase on 2026-12-23. That code had been merged and was not yet accepted.

- **What happened.** A role begins at the time of the database, and the customer API judged it by its own clock. While the database's clock was ahead, even by a few milliseconds, somebody who had just created or joined an organization got 404 for it. In the run, one test of the administration met this once.
- **What it could do.** It refused too much and let nobody in. In the other direction, a role that ends would have counted for as long as the clocks differ; no operation gives a role an end. The minute between two messages for the same invitation was judged in the same way.
- **What changed.** The database's clock decides now, as it already did in the administration ([ADR-0042](../../adr/ADR-0042-organizations-roles-and-permission-matrix.md), decision 4).
- **How it is tested.** `tenancy.test.ts`, "a role counts by the clock that wrote when it begins and ends", runs the API with a clock that is an hour behind and one that is an hour ahead. It fails on the former code.

## Not checked

| What | State | What is missing |
|---|---|---|
| Google and GitHub themselves | Partly | The steps marked NOT RUN [below](#trying-google-and-github-for-real) |
| Email to a real mailbox | NOT RUN | A mail provider and a staging server, see [Email](../../setup/email-configuration.md) |
| Evidence from a vault that stays, outside of a developer's computer | BLOCKED | No staging or production exists. On one computer it is [tested](#with-a-vault-that-stays-2026-12-29), with made-up records |
| Timelines (F16) and verification reports (F18) | For the gate of Phase 2C | Phase 2C. The API answers that the store is unavailable |
| The decisions of this API as evidence in the vault | NOT RUN | Not built, although [section 11 of the prompt](../../../prompts/03b-identity-authorization-evidence-api.md#11-evidence-audit-and-forensic-impacts) asks for it since Phase 2B. They stand in the audit trail of each organization ([DC-EVD-041](../../planning/deferred-capabilities.md)) |
| The file of an approved export (F19) | For the gate of Phase 2C | Phase 2C. An approved export stays without a file, and "exports" in `evidence.test.ts` shows it |

## Trying Google and GitHub for real

The owner tried both on 2026-12-23 and 2026-12-24 with accounts of their own, on one Mac: the API at commit `cd71fc8`, Keycloak 26.8.4 and the local inbox. The results are what Keycloak's events and AgentForge's audit entries say about each step. No address, name or credential is kept here.

| Step | GitHub | Google |
|---|---|---|
| Somebody new signs in at the provider, confirms the address through the message, and arrives in AgentForge | PASS | PASS, in two parts: the account with its confirmed address on 2026-12-23, arriving in AgentForge with it on 2026-12-24 |
| Setting up an authenticator app | PASS | NOT RUN |
| Connecting it to an account that already uses the same address | NOT RUN | PASS: "You already have an account", a message, the code of the authenticator app, and then signed in to AgentForge |
| Signing in again later | NOT RUN | PASS |
| Signing out, in AgentForge and at Keycloak | NOT RUN | PASS, twice |
| Turning back at the provider | NOT RUN | NOT RUN |
| Disconnecting the provider from an account that has another way to sign in | NOT RUN | NOT RUN |
| Disconnecting the only way to sign in is refused | NOT RUN | PASS, with a message that was hard to understand |
| Connecting an account of the provider that is already connected to another AgentForge account is refused | PASS | NOT RUN |

**The two refusals** on 2026-12-24 were right, and neither of them changed an account. Neither message names an account or an address, so nobody can learn from it whose account it is.

- Google was the only way to sign in to an account, so Keycloak did not disconnect it, and said so in technical words. The page now says: "This is your only way to sign in. Add a password or connect another account first." `test/live/providers.test.ts`: "the only way to sign in stays, and the page says what to do first".
- A GitHub account was already connected to one AgentForge account and could not be connected to another one. Its message was clear.

**Two attempts to sign in with Google** on 2026-12-24 ended with an error, because Keycloak could not reach Google from that Mac. Minutes later it worked with the same settings.

**Why the new Google account did not arrive in AgentForge on the first day.** Nothing was broken. The first attempt began in AgentForge and ended at "We couldn't send the email", because the local mail server did not take that address yet. Once it did, the sign-in was started on Keycloak's own account page, so it also ended there. AgentForge learns of an account when somebody signs in to AgentForge with it. The test "somebody who began on Keycloak's own page" repeats this with a simulated Google.

What is NOT RUN here passes with the simulated providers of `test/live/providers.test.ts`. The staff realm has no provider at all, which was looked up in the running Keycloak on 2026-12-23, and `identity.test.mjs` keeps it so.

## Event subjects

[ADR-0027](../../adr/ADR-0027-control-plane-http.md) put the tenant into the subject of every event and asked for a measurement before a second kind of event is added. This is it, from 2026-12-22 on an Apple M2 with NATS 2.12.15 in a container with 256 MiB. Each subject got one message of about 700 bytes.

| Subjects | Messages | Publish p95 | New consumer for one tenant, p95 | Memory after a restart | Restart |
|---|---|---|---|---|---|
| 10,000 (500 tenants, 20 kinds) | 10,400 | 0.44 ms | 4.4 ms | 20 MiB | 0.5 s |
| 50,000 (2,500 tenants) | 50,400 | 1.07 ms | 2.4 ms | 35 MiB | 0.6 s |
| 200,000 (10,000 tenants) | 200,400 | 0.42 ms | 2.9 ms | 98 MiB | 2.2 s |
| 20, without the tenant | 200,400 | 0.36 ms | not applicable | 45 MiB | 0.7 s |

A subject costs about 280 bytes of memory in the server. Publishing does not get slower. In return, a consumer can ask for one tenant's events. The proposal is therefore to keep the layout. With 14 days in the stream, a million different subjects would need roughly 300 MB, which is the point to look at it again.
