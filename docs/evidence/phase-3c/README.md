# Phase 3C evidence

What was checked for the staff administration, with which result, and what was not checked. How to run the backend and its tests is in [Local development](../../setup/local-development.md), and how it is built is in [ADR-0047](../../adr/ADR-0047-administration-entry-point.md).

**State on 2026-12-24.** The requirements in [section 8 of the prompt](../../../prompts/03c-platform-administration-foundation.md#8-requirements) are built, except for what needs a deployment or the evidence vault ([Not checked](#not-checked)). A complete run passed on one computer. Hosted CI checks everything again on the pull request. [A security review](#the-security-review) on 2026-12-24 found mistakes, which are corrected in a pull request of their own. On 2026-12-25 the owner accepted the phase for development only (a written decision, recorded in coordination records not yet published). That covers neither staging nor production, and DC-ADM-011 to DC-ADM-018 in [the register](../../planning/deferred-capabilities.md) keep their due dates.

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

## The security review

On 2026-12-24 a separate Claude Code session, which had written none of this code, read the merged administration and named fourteen points: one of medium weight, eight of low weight and five remarks. That is no audit by somebody outside of the project. The pull request that adds this section deals with all fourteen.

| No. | Found | Now |
|---|---|---|
| 1 | Whoever knew the password of a staff account without a passkey could add one while signing in, and then had all rights of that account | Signing in never adds a passkey. The first one takes a link: after an approved invitation or reset, for a signed recovery, or from the administrator of the realm. `infrastructure/identity/test/staff.test.mjs`. The first owner, somebody invited and somebody recovered get in with nothing but a link: `test/live/staff.test.ts` |
| 2 | Keycloak's own applications were open to staff. In one of them a password was enough to add an authenticator app, and another one told whether a password is right | All four are switched off, and the check of the realm finds every application that its file does not name. `infrastructure/identity/identity.test.mjs`, `staff.test.mjs` |
| 3 | Somebody could close a finding about their own account | Refused with `own_action`. `audit.test.ts`: "nobody closes what was found about themselves" |
| 4 | The commands of a recovery take the key and the contacts from the settings of whoever runs them, and a change left no trace | The audit trail shows another key or other contacts, and the staff and the former contacts get an email. One contact at least has to be somebody outside of the staff. `ceremonies.test.ts`: "another key or other contacts leave a trace, and those who would hear nothing more are told", "a recovery takes somebody outside of the staff who hears of it" |
| 5 | A support ticket could still read when the staff session had been idle for too long, until its own end | The ticket ends with the idle session. `support.test.ts`: "a ticket is worth nothing without its person, its session and its hour" |
| 6 | An emergency access counted as told to the customer even if no message could be sent to anybody there | That is a finding now, and the platform tries again every ten minutes. `support.test.ts`: "an access of which nobody there could be told stays open as a finding", "a finding about a customer who could not be told closes once they were" |
| 7 | After 30 messages of one kind within an hour, staff got no more of them, not even warnings, and nothing said so | Warnings are always sent, and the log names a message that was left out. `decisions.test.ts`: "a warning gets through, however many messages were sent before it" |
| 8 | The tables compared an emergency access with its approval only in part, for example not which project it is for | They compare every part (`migrations/0023_review_of_the_administration.sql`). `support.test.ts`: "the tables ask for the approval of an emergency as well, whatever the code thinks" |
| 9 | Staff could choose the name that a customer sees when agreeing to an access | At Keycloak, staff cannot change their name, their address or their ways to sign in. `infrastructure/identity/test/staff.test.mjs`. When an address changes, the former one gets a message: `signin.test.ts` |
| 10 | The example staff could be written to a database that is not a local one, through a tunnel | Only a database with the mark of a local one gets them. `infrastructure/environment/seed.test.mjs`: "nothing is written where real staff work" |
| 11 | Somebody who had signed in and had no role could make others wait for a moment | Permission is looked at before the lock and again under it. `governance.test.ts`: "whoever may not decide waits for nobody, and what counts is what somebody may do at the end" |
| 12 | The tables' checks of approvals stop a mistake in the code, not a process that was taken over | Stays. The [threat model](../../security/threat-model.md#10h1-trust-boundaries-touched) and the migration say so |
| 13 | Somebody can be tricked into entering the code of a ceremony | Stays. What that gives opens nothing at the administration API, and the [operations page](../../operations/control-plane-operations.md#the-first-owner) warns of it |
| 14 | Whoever has taken over an owner's account can stop every recovery | Stays, because any owner may stop one. The [operations page](../../operations/control-plane-operations.md#recovering-a-lost-owner) says how to get out of it |

**Left for later.** A recovery takes effect at the end of its waiting period even if no message about it was delivered. The owner has decided that this has to change before staging: [DC-ADM-011](../../planning/deferred-capabilities.md#33-platform-administration-dc-adm).

**The corrections were read again.** The reviewing session read them on 2026-12-24, at commit `3dfa9bea` before it was published, and ran nothing. It found all fourteen points closed and no changed test that checks less than before. It named five new points: two of low weight and three remarks. When it read the documents that were written after that, it named a sixth, of low weight. No code was changed because of them, so that the complete run still counts.

| New | Found | What becomes of it |
|---|---|---|
| 1, low | A reset does not end a setup link that is still open. The new link waits for it, and for that time another reset is refused | [DC-ADM-012](../../planning/deferred-capabilities.md#33-platform-administration-dc-adm). The [operations page](../../operations/control-plane-operations.md#when-an-account-or-a-link-is-in-the-wrong-hands) says what to do until then |
| 2, low | The operations page said to suspend somebody first and then to reset their ways to sign in. That reset is refused for whoever is suspended, for staff and for customers. This is older than the corrections | DC-ADM-013. The operations page is corrected. Since then a disabled customer can be reset; for staff nothing has changed |
| 3, remark | The check of the customers' realm lets a client pass that is named like a program and has four ways to sign in switched off. It does not look at two more: device codes and CIBA | DC-ADM-015. Nothing on the platform makes such a client |
| 4, remark | When Keycloak cannot be reached and its address is not known either, the answer to a sign-out looks as if Keycloak had confirmed it | DC-ADM-014. AgentForge's own session is over in that case too |
| 5, remark | The check of the realms does not report a client that uses a sign-in flow of its own, for example the former one of the staff, which stays for a rollback | DC-ADM-015. Only somebody who may manage the realm's clients can point one at it |
| 6, low | A reset leaves a customer's connected Google and GitHub accounts, and the operations page did not say to remove them. Such an account signs in without a password, and nothing else is asked once the second factor is gone. This is older than the corrections | DC-ADM-013. Changed on the same day in a pull request of its own: [a customer's reset](#a-customers-reset) |

**Runs on 2026-12-24 with the corrections.** The first three covered a part each. The complete run passed at the third attempt, and a clean first start followed at the same commit. The computer was the one described [above](#results).

All of them ran on local commits, before anything was published. For publication the commits were put on the newest `main`. That gave them new numbers, and the table uses those. The code that ran is the same: each local commit and the one named here differ only in `apps/web` and the changelog, where `main` had gone on. For the complete run that passed and for the first start, the published commit is `3dfa9bea187f0f1f8820fe99e35806070deb76bb`. Its trees are `7dcb541de14c02a15e8ec3eef3edfd30246711d7` for `services`, `2079f023c04de7e80d452f28c516a96357ea1073` for `packages` and `4d93e6b82c9e6becd2066ab6b8fa5ae5e81cc7ac` for `infrastructure`, as in the runs. The messages of `c1902c28` and `75ea9d42` still use local numbers: what they call `21bbd7ee`, `bd768197` and `dcce6c83` is `5464a960`, `c1902c28` and `3dfa9bea` here.

| Time (UTC) | Files | With | Result |
|---|---|---|---|
| 09:13 to 09:23 | Points 1, 2 and 9, before their commit | Keycloak 26.8.4, PostgreSQL 17.12, NATS 2.12.15 | Six ways to use these three points: with the former realm file all of them worked, with the new one none. `administration` passed with 166 tests, and `identity` with 24. In `journeys` 3 of 53 tests failed and in `live` 5 of 38, all because of mistakes in the tests |
| 10:13 to 10:31 | The files of `421a469c` | PostgreSQL 16.10, without NATS and without containers | An early check. `administration` passed with 177 tests, all but the file that starts the programs, which needs NATS. `audited`: 62 operations with a duty, 31 of them changing something, 2,338 entries, none missing |
| 10:48 to 10:53 | Commit `a72e6833` | Keycloak 26.8.4, PostgreSQL 17.12, NATS 2.12.15 | `journeys` passed with 53 tests and `live` with 39 |
| 11:11 to 11:24 | Commit `5464a960` | The same, complete run | **Failed** in 2 of 25 steps, because of `restore`, `seed` and the Postman collections. Everything else passed |
| 11:30 to 11:48 | Commit `c1902c28` | The same, complete run | **Failed** in 1 of 24 steps, because of one test in `journeys` and one in `live`. Everything else passed |
| 12:07 to 12:23 | Commit `3dfa9bea` | The same, complete run | **Passed** in all 24 steps, with no failed and no skipped test |
| 13:41 to 13:47 | Commit `3dfa9bea` | The same, clean first start: a new clone, the documented commands, everything stopped and started once more | **Passed** in all 25 steps |

Between the last two rows nobody worked on this. The session that made the corrections had reached its usage limit, from 12:16 to 13:31, and the complete run finished by itself in that time.

In the complete run that passed, `unit` had 89 tests and 9 for the scripts, `integration` 323, `administration` 178, `identity` 24, `journeys` 53, `live` 39 and `seed` 12. `audited` saw 62 operations with a duty, 31 of them changing something, 2,336 entries and none missing. `isolation` tried 110 operations in 567 cases, and `restore` brought back all 60 tables. The two Postman collections sent 571 requests with 1,531 tests.

Why the first two failed. All five causes were in tests and rehearsals, and nothing that runs on the platform was changed because of them:

| Run | What failed | Why | Now |
|---|---|---|---|
| First | `restore` | The rehearsal made a setup token that names nobody, which the database now refuses. It also left the new table with the recovery settings empty | It fills both, so restoring them is checked as well |
| First | `seed` | The test that example staff are never written where real staff work was refused for another setting, before the one that it is about | It sets that one as a real deployment would |
| First | Postman, staff, workflow 4 | It expected a second setup link within seconds. That one now waits until the first is over | It looks for the link that waits |
| Second | `journeys`: a member of staff cannot delete their account | Keycloak asks for a new sign-in first, as soon as the last one is a second old. The test expected the refusal at once, which only a fast run gives | It always signs in again and then expects the same refusal |
| Second | `live`: signing out after Keycloak was stopped and started | Keycloak did not confirm the first sign-out within the two seconds that the API waits. The API then sends the browser to Keycloak's own page, as its contract says. The computer was short of memory, with about 10 GB swapped out. That is the likely reason and not a proven one: a delay made on purpose gives the same answer, but the slow answer itself did not come back | The test lets Keycloak do each of these requests once before it counts. That a slow sign-out has no test of its own is in the register (DC-ADM-014) |

After `3dfa9bea` come documents only. The runs did not cover the newer `apps/web`, which is the same as on `main`. Hosted CI checks the result.

The early check says nothing about NATS, and nothing about how PostgreSQL 17 finds the rows of one older query of the email queue: both were left out there. The complete run covers them.

## The reset of a member of staff

A reset removed the ways of a member of staff to sign in and kept their account at Keycloak. On 2026-12-24 a test was written for what somebody can still do who was at that person's browser and in their mail before the reset. It leaves open: the page for a new passkey, the page for a new password, a setup link that was opened, two sign-ins after the password, and a sign-in that Keycloak had finished and AgentForge had not. All of that is tried twice: right after the reset, and once the rightful person is back. It is tried for somebody active and for somebody suspended.

**On `main`, one of them gets through: the setup link that was opened before the reset.** Its page took a new password and a new passkey after the reset, and both led into the staff console. That is the first result of this test, at commit `c4b497fee1f1be5830d2f7b61ede17e9aa6b4068`, with no program changed.

| On `main`, somebody active | Right after the reset | Once the person is back |
|---|---|---|
| A setup link that was opened before | **Sets a password and a passkey, and they lead into the console** | **Sets the password again**, in place of the one that the rightful person had chosen. The passkey from the first round is still on the account |
| The page for a new passkey, the page for a new password, both in a signed-in browser | Lead to the sign-in page | Lead to the sign-in page |
| The same link, opened once more | No longer works, because it had been used up | Opens, and refuses the password, because it had just been set |
| Two sign-ins after the password: with the old passkey, by loading the page again, and from its beginning | Lead nowhere | Lead nowhere |
| A sign-in that Keycloak had finished and AgentForge had not | Leads nowhere | Leads nowhere |
| The session in the console | Ended | Ended |

In the second round the test says that what they chose did not lead in. That is because it tried a new passkey, which Keycloak had refused for having the same name as the one from the first round. Keycloak's events show that the password was accepted. With the passkey from the first round it would have led in. That is a conclusion and was not tried.

The test stops at the first person for whom something gets through, so it did not reach the suspended one on `main`. All its results had been printed when its clean-up failed: on `main` the account stays the same, the helper of the test deleted it twice at the same moment, and Keycloak refused one of the two. The process then waited until it was ended by hand 56 minutes later.

Now a reset gives the person a new account, and the one from before is deleted. Why the account is not only cleaned is in [ADR-0047](../../adr/ADR-0047-administration-entry-point.md), decision 14 and the alternatives.

**Runs on 2026-12-25.** All but the first two at commit `1a3396348d08ca0783a693d156df74db52a03f6c`, with nothing else changed in the tree. The commit after it, which adds this section, changes documents only. The computer is the one described [above](#results), with Keycloak 26.8.4, PostgreSQL 17.12 and NATS 2.12.15.

| Time (UTC) | What ran | Exit | Result |
|---|---|---|---|
| 02:04 to 03:03 | The test on the code of `main`, `c4b497fe` | 1 | **Failed**, as described above. Another test in the same file failed too, because it expects a new account after a reset |
| 03:08 to 03:13 | `unit`, `administration`, `live`, `restore`, Postman, at the commit before, `b12bec6162daa5497664df29ac18fb981a3b02a5` | 1 | **Failed**: `administration` 180 of 182, `restore` stopped at once. The others passed |
| 03:18 to 03:21 | `unit`, `administration`, `restore` | 0 | **Passed**: `unit` with 89 tests and 9 for the scripts, `administration` with 182 |
| 03:21 to 03:24 | `live`, Postman | 0 | **Passed**: `live` with 40 tests, the collections with 571 requests |
| 03:29 to 03:31 | `administration` without two parts of the change: that a link has to be followed before it explains a passkey, and that nobody signs in while a reset waits | 1 | **Failed**, as it should, in exactly the two tests about them: "a link explains no passkey of somebody who has not followed it" and "nobody signs in between a reset and the work at the provider". The second is part of "staff sign in", which counts as failed with it. The other 179 passed |
| 03:32 | `restore` alone, with a new database | 0 | **Passed** |

No test was skipped. Format, lint, types, published contracts, the Postman check and the check of the environment variables passed at the same commit.

In the runs with the change, the page behind the opened link and the link itself both end on Keycloak's error page, in both rounds and for both people. Keycloak's own events were read after the first run with the change, at `b12bec61`. They name one new password for each of the two after the reset, on the new account, which is the one that the rightful person chose.

**What the failed run led to.** No program was changed, only tests and two documents:

- "a lost connection never makes a second account and never loses the link": the made-up person had registered passkeys without following the link, which is reported now. In the test they follow it. What is expected is the same as before.
- "a reset gives the account to nobody else" is new with this change. **What it expects was changed after the failed run.** It had expected that an open finding takes the code of the next failure. The finding keeps the first one until the work has succeeded, on `main` as well, so the expectation was wrong. The test now expects the first code, and that the audit trail names both.
- `restore` had been called together with `live`, which leaves a setting in the database that the rehearsal wants to write itself. The complete run calls them separately, and so do the runs after it.

**Not run for this change:** the complete run and the clean first start. Both followed [on `main`](#the-complete-run-on-main), together with the change for customers. A setup link that nobody had opened before the reset, a reset of the first owner or of a recovered owner, and a sign-in with a device code had no test of their own. They have one [now](#three-cases-that-had-no-test). Reinstating somebody without a reset gives them back the account as it was, and so does a reset that failed ([DC-ADM-016](../../planning/deferred-capabilities.md#33-platform-administration-dc-adm)).

### Three cases that had no test

A setup link that nobody had opened before the reset, a reset of the first owner and of an owner whom a recovery appointed, and a sign-in with a device code. A further written decision of the owner, 25 December 2026 (recorded in coordination records not yet published), asks for these tests before Phase 3C is accepted. Tests and documents changed, nothing under `src/`.

`live/staff.test.ts` prepares 20 ways for somebody else, in two sets. Each set has browsers, pages, links, codes, passwords and passkeys of its own. One set is tried right after the reset, the other once the rightful person is back. A password or a passkey that Keycloak accepts counts as a way in, whatever comes after it.

**The control comes first.** The same ways, with the same code, for somebody whom nobody resets: all 20 led in, and Keycloak took 5 passwords and 5 passkeys. So what is refused after a reset was closed by the reset, and not by a mistake of the test.

| Who is reset | How | Right after it | Once they are back |
|---|---|---|---|
| A security administrator | active | None of 20 led in | None of 20 |
| A security administrator | suspended, reset, reinstated | None of 20 | None of 20 |
| The first owner, from the real bootstrap | active, the only owner | None of 20 | None of 20 |
| The first owner | one of two owners; suspended, reset, reinstated | None of 20 | None of 20 |
| The owner whom a real recovery appointed | active, the only owner | None of 20 | None of 20 |
| The same | one of two owners; suspended, reset, reinstated | None of 20 | None of 20 |

Each way beside its own control. The answers were the same in all 12 rounds:

| Way | Without a reset | After a reset |
|---|---|---|
| A command line that the browser had let in and that had not fetched its token | A token | No token. Keycloak says `authorization_pending`, asked twice |
| A command line whose page waits for the passkey | A token | The passkey is not known any more. No token |
| A command line whose page asks whether to let it in | A token | Keycloak's error page (500). No token |
| A token of a command line, at Keycloak | Accepted | 401 |
| A refresh token of a command line | A new token | `invalid_grant` |
| A ceremony in this person's name that was stopped and goes on | Goes on to the end | Ends without a proof of who they are |
| The session in the console | Open | 401 `auth.session_revoked` |
| A sign-in that Keycloak had finished and AgentForge had not | Leads into the console | Refused |
| The browser in which they are signed in at Keycloak | Leads into the console | The sign-in page |
| A page after the password: with the old passkey | Leads into the console | The passkey is not known any more |
| The same, opened again | Leads into the console | The page that says that this account has no passkey |
| The same, from its beginning | Leads into the console | The sign-in page |
| The password and the passkey from before | Lead into the console | The sign-in page |
| The page for a new passkey | Takes one | The sign-in page |
| The page for a new password | Takes one | The sign-in page |
| The page behind a setup link that was opened | Takes a password and a passkey | Keycloak's error page (500), and nothing is taken |
| A setup link that was opened once | Takes both | Refused (400) |
| **A setup link that nobody had opened** | Takes both | Refused (400) |
| **The same kind of link, sent from Keycloak's own administration**, which names no application | Takes both | Refused (400) |
| What was put on the account by then | Leads into the console | The sign-in page |

**The link of an invitation.** Four people were invited and had not opened their link when they were reset, two of them suspended. The link was refused every time (400), right after the reset for two of them and once the person was back for all four. In the control the same kind of link took a password and a passkey, and they led into the console.

After each reset it is still the same member of staff with the same roles from the same origin. Keycloak has one account for them, and a ceremony knows the person who comes back under that account. A second bootstrap is refused (`bootstrap_done`), and the owner whom the recovery replaced stays out.

**The only owner.** Suspending them is refused (`last_owner`). A reset is not refused. In the test a super administrator asks for it and a security administrator agrees. The owner's role stays all the time, which the test counts before the decision, between the decision and the work at Keycloak, and after it. But until they have followed the new link, nobody can act as owner. The [operations page](../../operations/control-plane-operations.md#when-an-account-or-a-link-is-in-the-wrong-hands) says what to do about that.

Local runs on 25 December 2026, on the computer described [above](#results), with software passkeys and synthetic people:

| Time (UTC) | What ran | Exit | Result |
|---|---|---|---|
| 09:16 to 09:20 | A preparation run of this file, on `aa6747e455130aecc76a1ee790b1450e0f6da9d8` with the new test not committed yet | 1 | **Failed**, in the control: 18 of 20 ways led in. It counts for nothing |
| 09:22 to 09:27 | A second one, with the test corrected | 0 | Passed: 20 of 20 in the control, none after a reset |
| 09:28 to 09:34 | **The run that counts:** the whole `live` suite at `c75e5ec72e8df01f9e017a45a008ef9782955fb5`, nothing changed in the tree | 0 | **Passed**, 51 tests, none failed or skipped |

The first run failed because of the test. It did not follow the link with which Keycloak offers to go on after "This page expired". Three ways also shared one browser: signing in there makes its other pages run out, so the test itself had closed the page for a new passkey. Each of these ways now has a browser of its own. For the page behind an opened link, the log now says where Keycloak ended, and not that the test found no form. Nothing that the test expects was relaxed.

The session that did the security review accepted these tests at `c75e5ec72e8df01f9e017a45a008ef9782955fb5` on the same day. After it this change adds documents only. Then its branch took in `main` at `5d9468f76cdbf535bcda79db328d26e8b026588d`, which brings the policy engine of Phase 5A.1. That changes nothing in `services/` or `infrastructure/identity`, so the `live` suite did not run again on this computer.

What the test does not show by itself:

- For somebody who was invited, the relay holds the next link back until the first one is over (DC-ADM-012). The test moves the time of the first message back by a day, so that the next link comes at once. Keycloak still takes the first link at that moment, unless the person is reset.
- Keycloak says `authorization_pending` also when the session behind a device code is gone. That is why the control matters most there: the same request got a token.
- When a round began, the pages and codes were at most 19 seconds old, and the sign-in that Keycloak had finished was at most 28 when it was tried. Keycloak keeps that one for a minute, its pages for five and a device code for ten. So none of them had run out by itself.
- A ceremony that goes on after a reset asks Keycloak again and again until its code is over. The test ends it after two answers.

## A customer's reset

After the review the owner decided that a reset also removes connected Google and GitHub accounts, ends every session and tells the customer, and that a test has to show that somebody else's connected account does not get back in (the owner's written decision, 24 December 2026, DEC-1D-301, recorded in coordination records not yet published). The customer now gets a new account at Keycloak ([ADR-0047](../../adr/ADR-0047-administration-entry-point.md), decision 14).

`live/providers.test.ts` plays it through with Keycloak and a simulated GitHub. Somebody has a customer's password and one code and has read their email once. They connect a GitHub account of their own and prepare everything else that Keycloak offers: open pages for a password, an authenticator app, a passkey, another address, a second factor and a Google account, links to a new password, one of them already open, a session, tokens of the command line and Keycloak's own account page. Then two members of staff agree to the reset. The test tries all of it right after the work at Keycloak, and a second set once the rightful person is back. For each way the log says whether it led in, or where it ended.

The owner also asked to compare two designs, cleaning the account and replacing it, and to take the smallest one that passes every attack. So the same test, from commit `642a050e9f9b31d95c6b49fb30f83b1b1ca47b5a`, ran unchanged on three states. Local runs on 25 December 2026, between 05:51 and 06:04 UTC, on macOS with Keycloak 26.8.4 and PostgreSQL in Docker, on synthetic accounts:

| State | Ways that led into the account | Result |
|---|---|---|
| `main` at `7f76992d0bb12a48044e54838a60dd2730121df1`, which has the reset of staff | Right after the reset six: the connected GitHub account, a page after it that asked for the app, both links to a new password, a Google account that waited to be connected, and the password that somebody had set by then. Once the person was back still one: the page behind the link that was already open. Also, a link to another address moved the account there, and an address that waited for its confirmation was offered to the rightful person, already filled in | Fails |
| Cleaning: the account stays and is closed while everything is removed from it, until a look finds nothing | Right after the reset the page behind the link that was already open took a new password, and the Google account that waited connected itself. Once the person was back, that page led in. The same for a disabled customer. The link to another address moved nothing, and the waiting address was gone | Fails |
| Replacement, the state of this pull request | None, for an active and for a disabled customer | Passes |

**The choice is replacement, because cleaning does not close the gap.** The page behind an opened link to a new password belongs to the account. Switching the account off, ending its sessions and emptying it did not end that page, and we know of no request for one account that does. When the account is deleted, the page has nothing left to act on. So replacement needs more than cleaning, but only what closes the gap: the new account, a placeholder for its address until the old one is gone, and a record of former accounts, so that a token of one never makes a new person.

What the numbers do not say by themselves:

- What this change closes: both links to a new password, the connected account and the page behind it, the Google account that waited, the link to another address and the address that waited. The open pages of a session, for a password, an app, a passkey, another account and another address, did not lead in on `main` either, because a reset already ended the sessions there. They stay closed.
- `main` refuses the reset of a disabled customer (`account_disabled`), so no attack ran there for one. The runs say nothing about `main` in that case. The other two states were tried with one. Three more subtests check things that only the replacement does, and they fail on the other two states for that reason: "a reset leaves a new account, and what happened with the former one", "another address in the last moment does not take the account over" and "an account with somebody else's address goes back to its person".
- Every way that did not lead in on `main` was ended by Keycloak or refused by AgentForge, and none by a fault of the test. One of them, a link to a new password in the second round, ended at the page that asks for the rightful person's app.
- On the replaced account the page behind the opened link ends at an error of Keycloak itself (500, "Something went wrong on our side"). Its log says why: the account of that page no longer exists, so Keycloak refuses the password and then fails while it draws the page that says so. No password was taken. A clearer page can follow later (DC-ADM-018).
- For this test the realm accepts codes of an app long before their time and has no wait between two links to a new password. Both make it easier to get in. A run uses at most 21 codes, and 40 are accepted ahead.
- The preparation runs before them count for nothing. The first one, on `main`, stopped at faults of the test and is kept as such. One of them, on this branch, found that the new account took over an address that was waiting for its confirmation. It now takes over the name and the address and nothing else.

After a reset the customer gets two messages from Keycloak when they choose "Forgot password?". The link in the first one leads to a page that asks them to confirm their address, because nobody has shown yet that it is theirs. The link in the second one confirms it and leads to the new password.

Then all suites ran, with the same Keycloak and a database of their own. The first call failed, and it is kept as it is:

| Commit, time (UTC) | Suites | Result |
|---|---|---|
| `642a050e9f9b31d95c6b49fb30f83b1b1ca47b5a`, 06:08 to 06:12 | environment, unit, integration, administration, audited, isolation, crash, outages, restore | **Failed, exit 1.** 4 of 189 administration tests failed. The other eight suites passed |
| `800356e4bd271ab4179654a14be513050bbf0a6b`, 06:17 to 06:21 | The same nine | Passed, exit 0. Environment 22, unit 9 and 89, integration 323, administration 189, no test failed or skipped. 62 governed operations with no trail entry missing. 110 operations with 567 cross-tenant cases. A backup restored, 61 tables |
| `800356e4bd271ab4179654a14be513050bbf0a6b`, 06:26 to 06:30 | identity, journeys, live, seed, postman | Passed, exit 0. Identity 24, journeys 53, live 47, seed 12, no test failed or skipped. Postman: 575 requests and 1,542 checks, none failed |

The four failures were faults of the tests, which had never run with a database before. Three read the customer's messages with the wrong key. The fourth asks for statements that a role may not run, and the check of query plans at the end was refused for the same ones. Commit `800356e4bd271ab4179654a14be513050bbf0a6b` corrects these four tests. It changes no expectation and nothing under `src/`.

The live suite repeats the attack test on `800356e4bd271ab4179654a14be513050bbf0a6b`, with the same test file as in the three runs above: no way led in and no password was taken, for an active and for a disabled customer.

After that commit there are only a merge of `main`, with conflicts in three documents, and documents. The merge leaves the gateway, the identity setup, the lockfile and the contracts of the control plane as they were tested, so these suites did not run again on it. Hosted CI runs on the last commit.

Not shown by this: real Google and GitHub accounts, other providers, and anything outside local development.

## The complete run on `main`

After the resets of staff and of customers were merged, the complete run and a clean first start ran on 25 December 2026 at commit `25e7bc0570d7f451eba12f73dffa56225415e8aa` of `main`, with nothing changed in the tree, on the computer described [above](#results).

| Time (UTC) | What ran | Exit | Result |
|---|---|---|---|
| 08:36 to 08:49 | The complete run | 0 | **Passed** in all 24 steps, with no failed and no skipped test |
| 08:59 to 09:04 | A clean first start: an empty database and a new Keycloak, the documented commands, everything stopped and started once more | 0 | **Passed** in all 25 steps |

In the complete run `environment` had 22 tests, `unit` 89 and 9 for the scripts, `integration` 323, `administration` 189, `identity` 24, `journeys` 53, `live` 47 and `seed` 12. `audited` saw 62 operations with a duty, 2,814 entries and none missing. `isolation` tried 110 operations in 567 cases, and `restore` brought back all 61 tables. The Postman collections sent 575 requests with 1,542 checks.

**What the first start does not show.** The bootstrap of the first owner is only rehearsed there, and keeps nothing. A new member of staff signs in without a role and is refused the list of staff. The example staff then get their roles directly in the local database, which the audit trail says. The real bootstrap with a passkey, and the first sign-in of somebody who was invited, are in `live/staff.test.ts`.

The first start also goes through both Postman collections like somebody who sends one request after the other and does nothing in between. **20 of the 32 workflows came to their end, and 12 did not:** 1, 5, 10, 14, 15 and 16 for customers, and 1, 2, 4, 8, 9 and 10 for staff. They need something that Postman alone cannot do, such as a browser, the answer of another person or a value that the owner decides ([which step needs what](../../../postman/README.md#workflows)). The step passes when all other workflows do, and what fails in these 12 does not count there. In the complete run a program does what is needed by hand, and all 575 requests of both collections answered as expected.

These runs do not contain what was merged after that commit, nor the [three cases that had no test](#three-cases-that-had-no-test).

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
| 3C-F14 | The first owner, once | `ceremonies.test.ts`: "the first owner is appointed once, with a token and a passkey", with "it is worth nothing to anybody else" and "shown twice at the same moment, it appoints once" in it. `test/live/staff.test.ts`: "the first owner shows a passkey at the command line, and is the owner", "the first owner is reset, as the only one and as one of two" |
| 3C-F15 | Recovery with a key from outside, a waiting period, messages and a way to stop it | `ceremonies.test.ts`: "a recovery begins only with the right signature, and only when somebody has decided how", "a lost owner is replaced after everybody was told and the waiting period is over", "any owner stops a recovery, and one that nobody completes is over", "nothing that answers requests can do what a ceremony does", "a recovery takes somebody outside of the staff who hears of it", "another key or other contacts leave a trace, and those who would hear nothing more are told". The second stage: "an owner whom nobody can ask for anything gets the operations back by a recovery of its own". `test/live/staff.test.ts`: "a recovered owner is not locked out, and the lost one is", "an owner whom a recovery appointed is reset like the first one" |
| 3C-F16 | The platform keeps an owner, also when several people act at once | `governance.test.ts`: "the platform keeps an owner, also when two of them act at the same moment", "an owner who was only invited is not the one who stays" |
| 3C-F17 | Support reads what a customer agreed to, for a while, and nothing else | `support.test.ts`: "support reads what a customer agreed to, and both trails say so", "an access for one project opens nothing else", "a ticket is worth nothing without its person, its session and its hour", "the administration cannot agree in the customer's place, whatever its code does". `test/integration/isolation.test.ts` asks each of the five addresses about another organization |
| 3C-F18 | Emergency access takes two people, is limited, and the customer hears of it | `support.test.ts`: "an emergency takes two people, and the customer hears of it at once", "an emergency opens one kind of content, for as long as was agreed and no longer", "no emergency without the owner's limit or without somebody who can agree", "a law can keep the customer from hearing of it for a while, never for good", "an access of which nobody there could be told stays open as a finding" |
| 3C-F19 | Suspending an organization and letting it back in | `customers.test.ts`: "an organization is closed at once, and two people open it again". `worker.test.ts`: "a decision about a customer arrives in their trail once" |
| 3C-F20 | Accounts of customers, and requests about their data | `customers.test.ts`: "support asks for protection, and whoever may act carries it out". `effects.test.ts`: "what the platform does to an account counts before the provider has heard of it". `provider.test.ts`: "a customer's account follows what was decided about it" |
| 3C-F21 | Settings with a history. A switch never decides about rights | `configuration.test.ts`: "a looser rule takes two people, whoever asks", "a former value comes back as a new revision and needs what any change needs". `effects.test.ts`: "no organization can be looser than the platform is now". `scripts/boundaries.mjs` refuses switches in the files that decide |
| 3C-F22 | A pause, and notices for customers | `effects.test.ts`: "a pause stops every change and leaves every way out open", "everybody who is signed in finds what the platform has to say" |
| 3C-F23 | A register of what can be stopped at once | `overview.test.ts`: "every way to stop something at once is registered, and none is undone as quickly" |
| 3C-F24 | Exports carry only what their schema names, and no secret | `audit.test.ts`: "an export takes a second person, a recent factor and lasts for a day", "an export holds what was asked for and never a secret" |
| 3C-F25 | Passkeys of staff: adding, removing, setting up again | `test/live/staff.test.ts`: "another passkey, and never without one", "somebody invited, suspended, let back in and set up again", "without a reset every way of somebody else leads in", "nothing from before a reset opens anything after it", "an invitation that nobody opened is worth nothing after a reset". `provider.test.ts`: "a factor that nobody asked for is found, told and written down", "a reset leaves nothing with which anybody could sign in", "nobody has two links that work, and none keeps back what is decided meanwhile", "a lost connection never makes a second account and never loses the link", "what somebody has when they come is theirs, and what they get later needs a reason". Without a passkey nothing opens and nothing can be added: `infrastructure/identity/test/staff.test.mjs` |
| 3C-F26 | Who has which role, what waits, and what still needs a look | `governance.test.ts`: "the review of access shows every role that counts and marks what deserves a look", "what somebody is told they can do is what they then can" |
| 3C-F27 | The state of evidence, without evidence | `overview.test.ts`: "what does not exist yet has a phase and no number", "the evidence store is as well as the customer API last found it". Without a vault the API says that none is connected. With one that stays beside the local API, the first start at `b5db479d3b5d94b5e98224f6a88e6b1f489e66fb` showed its state |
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
| Phishing-resistant sign-in, tested with a virtual authenticator | Met once the corrections of [the security review](#the-security-review) are merged | 3C-F25, N04. Before them, a first passkey needed no approval |
| No graphical interface. Nothing marked Verified without evidence | Met | The console of Phase 3E still runs on example data. The three requirements marked "Should" (F22, F26, F27) are built |
| Records updated, and the residual risks presented | Met | [Threat model](../../security/threat-model.md), [traceability](../../traceability/matrix.md), [handoff](../../planning/handoffs/2026-12-23-phase-3c-platform-administration.md). R-14, R-18 and R-21 are acknowledged for development only, and each needs a new owner decision before production (the owner's written decision, 23 December 2026, DEC-1D-256, recorded in coordination records not yet published) |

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
| How staff see the state of an evidence vault outside of a developer's computer | BLOCKED | No staging or production has one. On one computer the first start at `b5db479d3b5d94b5e98224f6a88e6b1f489e66fb` showed it with a real vault: "not connected" before there was one, "working" while it ran, and "down" within 185 s after it was stopped. An emergency access opens the organization, its teams or its projects, and no evidence |
| The platform's own audit records in the evidence vault (part of FR-ADM-009) | NOT RUN | Not built. It was moved to before staging by a written decision of the owner, 28 December 2026 (recorded in coordination records not yet published), is mandatory before staging, and only made-up data is used until then ([DC-ADM-019](../../planning/deferred-capabilities.md)) |
| Email to a real mailbox | NOT RUN | A mail provider and a staging server, see [Email](../../setup/email-configuration.md) |

What stays true even when everything works:

- With one operator, actions of class C are not available. A decision that one person made alone is one person's decision, whatever is recorded about it (R-14).
- The audit trail shows that it was changed. It cannot prevent it (R-18).
- The program that sends events and email also holds the keys with which accounts are managed at Keycloak (R-21).
