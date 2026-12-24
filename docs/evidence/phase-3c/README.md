# Phase 3C evidence

What was checked for the staff administration, with which result, and what was not checked. How to run the backend and its tests is in [Local development](../../setup/local-development.md), and how it is built is in [ADR-0047](../../adr/ADR-0047-administration-entry-point.md).

**State on 2026-12-23.** The requirements in [section 8 of the prompt](../../../prompts/03c-platform-administration-foundation.md#8-requirements) are built, except for what needs a deployment or the evidence vault ([Not checked](#not-checked)). A complete run passed on one computer. Hosted CI checks everything again on the pull request. The owner has not formally accepted the phase.

## Results

The complete run passed on 2026-12-23, from 20:05 to 20:15 UTC: 25 steps, no failed and no skipped test. It tested exactly the files of commit `24e5088675e60d9c2d240050a72f9b5c6863408e` of the pull request: a fresh clone of the local working branch, which held the same tree (`e8ce9fcb93a6f27bffa3946ee021fbb784e4e859`). What was committed after that changes documents only.

The computer was a MacBook with an Apple M2 and 8 GB of memory: macOS 26.5.1, Node.js 22.23.5, Docker 29.3.1. The run also covered format, lint, types, the tests of every package, the published contracts, vulnerabilities, licenses and secrets. Those commands and their results are in the [handoff](../../planning/handoffs/2026-12-23-phase-3c-platform-administration.md#4-commands-and-results).

| Suite | What it checks | With | Result |
|---|---|---|---|
| `environment` | Settings, their templates and the checks at start | | 12 tests passed |
| `unit` | Decisions of the staff matrix, labels, tokens, settings, email | | 87 tests passed, and 9 more for the scripts |
| `integration` | Every endpoint for customers, upgrades of the database, and that queries find their rows through an index | A | 323 tests passed |
| `administration` | Every endpoint for staff, the approvals, the ceremonies at the command line, the background work, and what the database lets each program do | A | 161 tests passed |
| `audited` | That each operation with a duty wrote to the audit trail, allowed and denied | A | 62 operations with a duty, 31 of them changing something, 1,965 entries, none missing |
| `isolation` | Every customer operation, called by somebody from another organization | A | 105 operations, 556 cases, no operation without one |
| `crash` | The relay is killed while it sends 1,000 events | A | All arrived, and each took effect once |
| `outages` | NATS and PostgreSQL stop and come back. An event that was given up is set aside and released by a person | A | Passed |
| `restore` | A backup is restored after the server and its volume were deleted | A | All 59 tables are the same |
| `identity` | The settings of both Keycloak realms and the commands around them | | 19 tests passed |
| `journeys` | Sign-in, second factor, password reset and sign-out on Keycloak's own pages, and that a refresh token counts once in both realms | K | 29 tests passed |
| `live` | Both APIs together with Keycloak: staff sign in with a passkey, accounts of staff, the first owner, and Keycloak stopped and started again | K | 36 tests passed |
| `seed` | The example data | K | 5 tests passed |
| `pnpm identity:verify-restart` | Keycloak is restarted and replaced, and a start fails | K | 4 tests passed |

- **A:** the real programs with PostgreSQL 17.12 and NATS 2.12.15 in containers. The identity provider is a small one inside the tests. It signs real tokens, and a test can stop it or let it answer wrongly.
- **K:** the same with Keycloak 26.8.4 and a local mail catcher. The passkeys are software ones, and all staff are synthetic.

**Two complete runs failed before this one.** They ran at earlier commits. Each failure was followed to its cause:

| What failed | Why | Now |
|---|---|---|
| Somebody who had just created an organization got 404 for it | A mistake of Phase 3B: the database's clock was a few milliseconds ahead of the API's | Corrected, and described in the [record of Phase 3B](../phase-3b/README.md#found-afterwards) |
| The secret scan of this repository | Made-up keys in a test looked real | The test puts them together where it uses them. The scan is unchanged |
| The suites with Keycloak never started | The database did not answer the migration in time, on an overloaded computer | The migration command waits longer and says what is wrong |
| `crash` | The test's own count ran into the time limit of a request, on a busy computer | The count has a limit of its own |
| `journeys` | The test looked for the former subject of an email | Corrected |
| `live` | The test signed people in within the second of a decision that ends every earlier sign-in. Keycloak tells the time of a sign-in in whole seconds, so the API cannot know which came first. It asks once more and then refuses | The test waits for the next second. The API still refuses: otherwise a sign-in from before a suspension could count after it |

## Found afterwards

After the merge, a second reading of the code, the [first start in a new clone](../../setup/local-development.md) and a check of the tests found seven things. None of them let anybody see or do something without the right or the second person that it takes. The pull request that adds this section corrects them, and the results of the complete run with the corrections stand there.

| Found | What it meant | Now |
|---|---|---|
| A change that does not say which rights it needs would have accepted a right to look | No operation was affected | Only rights that change something count for a change, unless the operation says otherwise. `matrix.test.ts`: "a change that does not say what it takes is closed to whoever may only look" |
| The same request could wait twice: an invitation, an export of the trail, a notice, an emergency access | Two people could be asked about the same thing. Each request still needed its own approval | The second one is refused with `already_requested`. `governance.test.ts`, `support.test.ts`: "an emergency is asked for once, and by everybody for themselves" |
| The list of one's own sessions could show one that had already ended | The session itself was refused | The list uses the limits that apply at the moment. `signin.test.ts` |
| Only the code asked for the approval of a role or of an emergency access | No way around it was found | The tables ask as well (`migrations/0022_what_was_approved.sql`), with tests that write past the code |
| The very first staff sign-in on a new realm was refused | Keycloak makes its signing key with the first token. The API looks for an unknown key once in 30 seconds, and a health check a moment before had counted as that look. The next attempt worked | Looking for an unknown key has a pause of its own. `test/unit/identity.ts`: "a new key is found right after a fetch for something else, too" |
| Ctrl+C on `pnpm backend:dev` could end with an error although nothing had failed | One program got the signal to stop twice | Each program is asked once. `infrastructure/environment/environment.test.mjs` |
| The check that every operation has a test from another organization did not know the five reads of support | One of the five had such a test, in `support.test.ts` | Each of the five has one in `test/integration/isolation.test.ts`, and `scripts/isolation.mjs` reads every contract except the administration's, whose staff work across organizations |

**Three tests failed now and then after that.** The first two failed when two things met at the same moment, and the first of them also made a complete run of the corrections above fail. The third was a mistake in the test alone.

| What failed | Why | Now |
|---|---|---|
| A file with tests of the administration, after every test in it had passed | A helper changes what PostgreSQL knows about the size of the tables, to ask for its query plans. PostgreSQL's own statistics job writes the same two catalogs in the other order, so each waited for the other | The helper keeps that job away from the tables while it works |
| The page for signing out of the staff realm | Keycloak uses a client of its own for a page that belongs to no application. The usual one is switched off for staff, so it made another with the first request. When several came at once, only one succeeded. This could happen once in the life of a realm, and nobody got in or stayed in because of it | The realm file brings that client, with every way to sign in switched off. `journeys.test.mjs`: "lets several people sign out of a new staff realm at the same moment". Tried by hand on 2026-12-24: a realm that had the client already takes the new file over, and nobody gets a token with it or a look at one, not even with the secret that Keycloak keeps for it |
| The test that changes copies of the audit trail and expects each change to be noticed | It wrote a zero over the first digit of a digest. One digest in 16 begins with a zero already, so nothing was changed. The check itself has no gap there: in 4,000 copies it missed the 257 that had stayed the same, and no other | The test writes another digit than the one that stands there |

## Requirements

The numbers are those of the [Phase 3C prompt](../../../prompts/03c-platform-administration-foundation.md#8-requirements). The files are in `services/api-gateway`, most of them in `test/administration`, and the names of tests stand in quotes.

| Requirement | Subject | Tests |
|---|---|---|
| 3C-F01 | Staff have a realm of their own, and each API refuses the other's credentials | `signin.test.ts`: "no credential of a customer or a program opens the administration", "no credential of staff opens the customer API". `test/live/staff.test.ts`: "no token opens the administration, whoever it was made for". `test/live/keycloak.test.ts`: "a token of the staff realm opens nothing here" |
| 3C-F02 | No tenant, tenant role or claim gives a right on the platform | `signin.test.ts`: "with a passkey, and arrive with no right at all", "the same person on both sides is two accounts" |
| 3C-F03 | A process, a database role, secrets, an audience and a contract of its own | `programs.test.ts`: "the programs say that they run, and what they offer is not open to the outside". `signin.test.ts`: "neither knows a path of the other". `test/unit/settings.ts`: "customers and staff share neither a realm nor a host" |
| 3C-F04 | Nine roles and one matrix, which decides every request | `test/unit/administration.ts`: "every role, action and condition is decided as the approved matrix says", "taking a role away never allows more", "a matrix with something unknown in it stops the process". `matrix.test.ts`: "every role can ask over HTTP for what the approved matrix gives it, and for nothing else" |
| 3C-F05 | A fresh factor for every change | `matrix.test.ts`: "no change is made with a second factor that is too old or too weak". `test/live/staff.test.ts`: "a change takes a passkey from the last minutes" |
| 3C-F06 | Nobody gives themselves a role or approves their own request, and some roles stay apart | `governance.test.ts`: "nobody decides about their own request or gets something from their own decision", "no record can say that somebody decided alone, except in the mode made for it", "roles that are held apart stay apart, and an elevated one runs out". `test/unit/administration.ts`: "nobody holds roles together that the owner has separated" |
| 3C-F07 | Roles that end, and sessions that end with a change of roles | `signin.test.ts`: "a role that has run out is gone, and nothing had to be done for it". `support.test.ts`: "a ticket ends no later than the role with which it was issued" |
| 3C-F08 | Every operation that changes something has exactly one label | `test/unit/administration.ts`: "an operation that can change something and has no label stops the process", "nothing weighty can be made routine, whatever the file says" |
| 3C-F09 | Approvals by class | `governance.test.ts`: "a role takes two people, and both stand in the trail, the grant and the messages", "a protective action happens at once and is reviewed by somebody else", "a founder alone waits, everybody is told, and somebody looks at it afterwards", "acting alone needs a period that the owner has decided, and never covers class C", "of two people who decide at the same moment, one does" |
| 3C-F10 | Deciding alone ends and does not come back by itself | `governance.test.ts`: "a second person ends acting alone, and their leaving does not bring it back". `ceremonies.test.ts`: "one person decides alone again only after a recovery" |
| 3C-F11 | No standing access to what customers keep | `boundary.test.ts`: "the administration sees of the customers' tables what stands here, and nothing else". `customers.test.ts`: "staff see who a customer is and nothing of what they keep here". `overview.test.ts`: "no answer of the administration can carry evidence or tell where it is" |
| 3C-F12 | The audit trail is a chain, its head stands outside, and a copy can be checked offline | `audit.test.ts`: "the check finds a changed entry and the place from which the trail is no longer the same", "a copy that was changed, cut or made up is noticed without the platform". `worker.test.ts`: "the head of the trail stands in a file outside, and a trail that was changed does not agree" |
| 3C-F13 | What concerns a customer also stands in their trail, once, and a difference is reported | `worker.test.ts`: "whatever fails and whenever, a record ends with one copy in the trail", "what does not arrive is reported until it does" |
| 3C-F14 | The first owner, once | `ceremonies.test.ts`: "the first owner is appointed once, with a token and a passkey", "two people with the same token do not both become owners". `test/live/staff.test.ts`: "the first owner shows a passkey at the command line, and is the owner" |
| 3C-F15 | Recovery with a key from outside, a waiting period, messages and a way to stop it | `ceremonies.test.ts`: "a recovery begins only with the right signature, and only when somebody has decided how", "a lost owner is replaced after everybody was told and the waiting period is over", "any owner stops a recovery, and one that nobody completes is over", "nothing that answers requests can do what a ceremony does". The second stage: "an owner whom nobody can ask for anything gets the operations back by a recovery of its own" |
| 3C-F16 | The platform keeps an owner, also when several people act at once | `governance.test.ts`: "the platform keeps an owner, also when two of them act at the same moment", "an owner who was only invited is not the one who stays" |
| 3C-F17 | Support reads what a customer agreed to, for a while, and nothing else | `support.test.ts`: "support reads what a customer agreed to, and both trails say so", "an access for one project opens nothing else", "a ticket is worth nothing without its person, its session and its hour", "the administration cannot agree in the customer's place, whatever its code does". `test/integration/isolation.test.ts` asks each of the five addresses about another organization |
| 3C-F18 | Emergency access takes two people, is limited, and the customer hears of it | `support.test.ts`: "an emergency takes two people, and the customer hears of it at once", "an emergency opens one kind of content, for as long as was agreed and no longer", "no emergency without the owner's limit or without somebody who can agree", "a law can keep the customer from hearing of it for a while, never for good" |
| 3C-F19 | Suspending an organization and letting it back in | `customers.test.ts`: "an organization is closed at once, and two people open it again". `worker.test.ts`: "a decision about a customer arrives in their trail once" |
| 3C-F20 | Accounts of customers, and requests about their data | `customers.test.ts`: "support asks for protection, and whoever may act carries it out". `effects.test.ts`: "what the platform does to an account counts before the provider has heard of it". `provider.test.ts`: "a customer's account follows what was decided about it" |
| 3C-F21 | Settings with a history. A switch never decides about rights | `configuration.test.ts`: "a looser rule takes two people, whoever asks", "a former value comes back as a new revision and needs what any change needs". `effects.test.ts`: "no organization can be looser than the platform is now". `scripts/boundaries.mjs` refuses switches in the files that decide |
| 3C-F22 | A pause, and notices for customers | `effects.test.ts`: "a pause stops every change and leaves every way out open", "everybody who is signed in finds what the platform has to say" |
| 3C-F23 | A register of what can be stopped at once | `overview.test.ts`: "every way to stop something at once is registered, and none is undone as quickly" |
| 3C-F24 | Exports carry only what their schema names, and no secret | `audit.test.ts`: "an export takes a second person, a recent factor and lasts for a day", "an export holds what was asked for and never a secret" |
| 3C-F25 | Passkeys of staff: adding, removing, setting up again | `test/live/staff.test.ts`: "another passkey, and never without one", "somebody invited, suspended, let back in and set up again". `provider.test.ts`: "a factor that nobody asked for is found, told and written down", "a reset leaves nothing with which anybody could sign in". Without a passkey nothing opens and nothing can be added: `infrastructure/identity/test/staff.test.mjs` |
| 3C-F26 | Who has which role, what waits, and what still needs a look | `governance.test.ts`: "the review of access shows every role that counts and marks what deserves a look", "what somebody is told they can do is what they then can" |
| 3C-F27 | The state of evidence, without evidence | `overview.test.ts`: "what does not exist yet has a phase and no number". The vault is not connected, and the API says so |
| 3C-N01 | Every table is classified, and the administration is refused where it has no business | `boundary.test.ts`, `test/integration/data-classes.test.ts` |
| 3C-N02 | Nothing of the administration in the customers' contract, client or application | `scripts/separation.test.mjs`, `programs.test.ts`. The part about networks is [open](#not-checked) |
| 3C-N03 | A change that is not written down does not happen | `governance.test.ts`: "a change that cannot be written down does not happen". `scripts/audited.mjs` |
| 3C-N04 | Staff need a factor that resists phishing | `signin.test.ts`: "not with less than a passkey, whatever the provider lets through". `test/live/staff.test.ts`: "an authenticator app is not a passkey, and leads to none". `infrastructure/identity/test/staff.test.mjs`, with the realm as its file says |
| 3C-N05 | Whoever takes over the customers' program gets nothing of the administration | `boundary.test.ts`: "the customers' process sees nothing of the platform's tables", "no process can become another one" |
| 3C-N06 | Nothing secret in logs and in the trail | `signin.test.ts`: "nothing secret is logged" |

## Acceptance criteria

The list is [section 17 of the prompt](../../../prompts/03c-platform-administration-foundation.md#17-acceptance-criteria-and-definition-of-done).

| Criterion | State | Shown by |
|---|---|---|
| Each API refuses the other's credentials, for every operation | Met | 3C-F01, F02. Both loops go over every guarded operation of both APIs |
| A process and a database role of its own, and containment | Met | 3C-F03, N05 |
| The matrix is tested for every action, role and condition, and the record equals its source | Met | 3C-F04, F08. `packages/contracts/test/platform-matrix.test.ts` compares the record with the source |
| Classes A to D, deciding alone, its end, and the refusal of class C for one person | Met | 3C-F09, F10 |
| Bootstrap once, governed recovery, both rules under concurrency | Met | 3C-F14 to F16 |
| Every table classified, and the administration refused where it has no business | Met | 3C-F11, N01 |
| Every change audited, the chain checked offline, alteration and truncation found, differences reported | Met | 3C-F12, F13, N03 |
| Support and emergency access refused at the point of access | Met | 3C-F17, F18 |
| Organizations, settings and protective controls. Each suspension and return names who acted | Met | 3C-F19 to F23 |
| No planted content or secret in an export | Met | 3C-F24 |
| Phishing-resistant sign-in, tested with a virtual authenticator | Met | 3C-F25, N04 |
| No graphical interface. Nothing marked Verified without evidence | Met | The console of Phase 3E still runs on example data. The three requirements marked "Should" (F22, F26, F27) are built |
| Records updated, and the residual risks presented | With the pull request | [Threat model](../../security/threat-model.md), [traceability](../../traceability/matrix.md), [handoff](../../planning/handoffs/2026-12-23-phase-3c-platform-administration.md). R-14, R-18 and R-21 wait for the owner's acknowledgment |

The prompt names commands that did not exist when it was written. These do the same:

| In the prompt | Now |
|---|---|
| `test:admin-matrix`, `test:admin-db-negative`, `test:admin-approvals`, `test:admin-audit`, `test:delegated-access` | `pnpm backend:test unit administration audited` |
| `idp:bootstrap` | `pnpm identity:start` |
| `admin:bootstrap -- --dry-run` | The same |

## Trying the first owner in a browser

On 2026-12-23, before the last commits, the [documented first steps](../../setup/local-development.md#the-administration-api) were followed in a real Chromium with a software passkey and Keycloak 26.8.4, on a disposable database. One synthetic person set up a password, an authenticator app and a passkey, confirmed the code of the command line, and became Platform Owner and Super Administrator. Then they signed in to the administration API and found both roles. A second bootstrap was refused.

It found three things that the tests had not, and all three are corrected: the default address of the administration API shared a host with the customers' application, a passkey added a moment ago needed a clearer message, and one slow answer of Keycloak ended the ceremony. The walk described above passed with these corrections. It was not repeated at the last commit. Since 2026-12-24 the way is another one: signing in no longer adds a first passkey, only a link does.

## Measurements

The prompt sets no figure for this phase. One thing was measured because it is the largest answer that the administration gives: an export of 10,000 audit entries, the most that one export may hold. It was made twice on 2026-12-23, on a computer that was busy with other work, and downloaded five times each.

| Export | Size | Request | Approval | Downloads | Check without the platform |
|---|---|---|---|---|---|
| With the reasons | 10.7 MiB | 0.16 s | 0.04 s | 0.5 to 1.8 s | 0.19 s, nothing found |
| Without the reasons | 8.5 MiB | 0.51 s | 0.38 s | 0.7 to 4.3 s | 0.17 s, nothing found |

These are single measurements and no promise. The figures for the customer API are in the [record of Phase 3B](../phase-3b/README.md).

## Would the tests notice a mistake?

109 mistakes were put into the compiled code or the database's rules, one at a time: a condition left out, a second person not asked for, a right too many, a comparison turned around. After each one the tests of that part ran, and every mistake was noticed. Some were not noticed at first. The missing tests were added, and those mistakes were tried again. One of them led to a real gap: a role that may change something hid another role's right to look, so taking a role away could allow more.

This was done on 2026-12-23 while the branch was being finished. It was not repeated at the last commit.

## Not checked

| What | State | What is missing |
|---|---|---|
| Who can reach the administration over a network | NOT RUN | The owner's decision about private access (OD-20), and a deployment |
| Security keys and passkeys of real devices | NOT RUN | Software passkeys prove the steps, not a property of hardware |
| Where the heads of the audit trail stand in production | NOT RUN | The owner's decision (OD-07). Locally it is a file on the same computer, which proves the method and protects nothing |
| Who keeps the recovery key, and who is told | NOT RUN | The owner's decision (OD-18). Every key in the tests is made for one run and thrown away |
| The staff console together with this API | NOT RUN | Connecting it is a task of its own |
| State of a real evidence vault, evidence behind an emergency access | BLOCKED | The vault is not connected yet |
| Email to a real mailbox | NOT RUN | A mail provider and a staging server, see [Email](../../setup/email-configuration.md) |

What stays true even when everything works:

- With one operator, actions of class C are not available. A decision that one person made alone is one person's decision, whatever is recorded about it (R-14).
- The audit trail shows that it was changed. It cannot prevent it (R-18).
- The program that sends events and email also holds the keys with which accounts are managed at Keycloak (R-21).
