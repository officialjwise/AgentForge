# Phase 5A.2 evidence

What was checked for decisions, approvals and permissions, with which result, and what was not checked. Why it is built like this is in [ADR-0061](../../adr/ADR-0061-decisions-approvals-and-permissions.md), and the protocol in [`exchange-v1.md`](../../../packages/contracts/policy/exchange-v1.md).

**State on 2026-12-30: the first of five parts.** It has contracts, their fixed cases, and the pure functions of the [policy engine](../../../packages/policy-engine/README.md). There is no database, no service and no vote in it, and nothing uses it yet. So it stops nobody and gives nobody a permission. All organizations, people and programs in the tests are made up. The owner has not accepted it.

| Part | What it brings | State |
|---|---|---|
| First | Contracts, fingerprints, limits for the work of one decision | This page |
| Second | The database, the entry point for programs, decisions, a permission where nobody has to agree | Written, not tried against a database ([page](second-part.md)) |
| Third | Requests for an approval, votes, and how a request ends | Not begun |
| Fourth | A permission with an agreement, which is used up once | Not begun |
| Fifth | The runtime broker asks this service | Not begun. It waits for the rest of Phase 4B |

## Results

**There is no result that counts yet.** The run that counts comes on the last commit of the code, after its reviews: types, the engine's tests, the same with ten times as many made-up cases, the contracts, all planted mistakes together, the lint of all packages, the tests of the API, and hosted CI. This page gets its numbers from that run.

During development, on 2026-12-30 at commit `0cd73947dc4b280def2d3cef0f4fce2a0a43ccd9`, 166 tests of the engine and 890 of the contracts passed on a MacBook, while other work ran on the same computer.

| Requirement | What this part shows | Where | What is missing |
|---|---|---|---|
| 5A-F06, 5A-N02: the fingerprint of a call | It also covers the project, who asked and how a program is started. 21 fixed cases, worked out by a program that shares no code with the engine | `binding.test.ts`, `binding.v1.json` | Nothing in this part |
| 5A-F07: what an approval consists of | The request has a fingerprint of its own. Changing any part of it changes the fingerprint. Nobody can write a rule that lets people agree to their own request | `approval.test.ts`, `bundle.test.ts` | Votes, roles and the end of a request need the database |
| 5A-F08: a permission for one step, once, for 60 seconds | What it has to contain, and that a reader refuses it for anything else: 77 fixed cases, 12 of which let the program act, and 8 texts as they could come over the line, one of which does | `reader.test.ts`, `answers.v1.json` | That it is given and used up only once |
| 5A-F09: the runtime | The names of its steps and the way it makes its hash are compared with its source | `packages/contracts/test/policy.test.ts` | The broker does not ask yet |
| 5A-N03: replay | An answer that is for another question, program, organization, project, person, thing, run or attempt, or that is over, lets nobody act | `reader.test.ts` | The same against the service |
| 5A-N04: 50 at the same time | Not in this part | | Everything |

## Mistakes planted in the code

In a copy, one check at a time was taken out or turned around, and the tests of that part ran. There are 98 mistakes. Ten of them came with the corrections after the reviews and have not been planted yet. During development the tests noticed 85 of the other 88, in several rounds. For the last three there is a test by now, and they have not been planted again yet.

It was not so at first. In the first round 13 of them went unnoticed, and one could not be planted because the text around it had changed:

| What no test noticed | Now |
|---|---|
| An external side effect, a deletion, the use of a credential, staging, production and an unknown environment no longer counted as putting much at stake. No bundle can simply allow any of these, so no decision showed it | The function is tested by itself |
| A person could settle a run in the mode of agents | Tested in both steps that need a person |
| A rule that says nothing about shells held back programs only. The default rules open no shell, so the answer was still no | Tested with rules that open all three |
| The folded form of a branch was made again for each glob | A test in which folding fails while a decision is made |
| Two kinds of work were not counted | The count is compared for a short and a long text |
| A glob that is too long as it is written, and short enough once it is folded | Tested with letters that fold to one |
| A reader looked for a permission instead of the outcome. The schema refuses every other outcome that has one, so nothing got through | Planted together with a reader that skips the schema, and noticed |

One change cannot be noticed and was left out: a reader that does not compare the action. Another action always has other members as well, and those are compared. The program that plants the mistakes is not part of the repository.

## What the reviews found

Two sessions that did not write this part read it on 2026-12-30, at commit `46e76ba470d7fb0514161e36eaaa9978d1bc1c51`: one for security, and the one that builds the runtime broker. Neither found anything critical or high. They read it and ran nothing. What they found is corrected in the commits after that one:

| What they found | Weight | Now |
|---|---|---|
| If an answer got lost and the same question came again, the program could have counted 60 seconds once more | Medium | The seconds are worked out again for every answer, from the same end. Below one second the answer is a refusal |
| The record that a person asked did not say which environment they named, so the service could not have made the call again | Medium | It does. The text says that this choice protects nothing by itself |
| What was worked out about a name stayed with the call, so a second decision about the same call cost less and could have ended in another way | Low | It lasts for one decision. A test judges one call several times |
| A reader took a clock that says nothing for one that is in time | Low | A time that is not written as the contract writes it is a no |
| Only the default rules asked for a fresh second factor before a run is settled or a folder is opened | Low | The engine asks for it by itself |
| `uniqueItems` together with `prefixItems` could overlook two equal objects | Low | Refused when the tool is registered |
| The order of the locks left out the roles, and did not say how a role of the database locks what it cannot change | Low | Both are in the text. The next parts build it |
| Nothing compared how a program starts with what its content says | From the discussion | The engine compares it, and refuses |
| It was not said what the approver, the broker and the backend do when a run is over, when somebody signs out, or when an automation asks | Open points | Settled in `exchange-v1.md` |

## Changed on purpose

These tests asked for something else before:

- A bundle with `separation_of_duties: false` was accepted and is refused now.
- The schema of a tool may have 500 parts and not 2,000, and `uniqueItems` is permitted for lists of simple values only, and not together with `prefixItems`.
- A rule could limit the output to 0 bytes. Now it is at least 1, as in the runtime.
- The codes `approval_contradicts` and `needs_somebody_else` do not exist any more. What they described cannot happen.
- Every fingerprint has another value, because three members were added. Nothing had stored one.

## Not checked

- **How long a decision takes (5A-N01).** Not run. The computer was not on its charger, and a measurement on battery says nothing. A test holds the usual calls below 5 ms and the slowest that were found below 100 ms of computing time. It does not replace the measurement.
- **Everything that needs a database**: that an agreement is used up once, that a role that is taken away stops a permission, the order of the locks, and what happens after a crash.
- **A reader in Go.** The cases are there for it, and the broker gets one with the fifth part.
- **Whether an approver understands what they see.** The page for it does not exist.
- **The turn of each organization.** That many decisions of one organization do not delay those of others is up to the service, which comes with the second part.
