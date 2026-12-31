# Phase 5A.2 evidence, third part

What was checked for requests and votes, with which result, and what was not checked. Why it is built like this is in [ADR-0063](../../adr/ADR-0063-requests-and-votes.md), the protocol in [`exchange-v1.md`](../../../packages/contracts/policy/exchange-v1.md). The [first](README.md) and the [second part](second-part.md) have pages of their own.

**State: built, under test. Not reviewed and not merged.** No program asks yet, and outside of tests nobody is asked to agree to anything. An agreement gives no permission: that is the fourth part. All organizations, people and programs in the tests are made up.

## Results

**The run that counts has not happened yet.** This table says what has to be shown and which test does it. The results follow with the commit at which everything ran.

| What has to be shown | Where |
|---|---|
| From asking to an agreement, with a line in the audit trail for each step | `integration/approvals.test.ts` |
| Whoever asked cannot agree, whatever role they have. A person counts once | `integration/approvals.test.ts`, `integration/votes.test.ts` |
| One refusal ends a request, also after somebody has agreed | `integration/approvals.test.ts` |
| Nobody can agree to something that they were not shown | `integration/approvals.test.ts`, `unit/requests.ts` |
| Votes at the same moment, and a role or a session that is taken away meanwhile, in both orders | `integration/approvals.test.ts` |
| A request is there for whoever asked and whoever can agree, and for nobody else | `integration/approvals.test.ts` |
| What the database refuses by itself, whatever the two processes do | `integration/votes.test.ts` |
| A run that is over takes its request along | `integration/approvals.test.ts` |
| The content goes when the request is over, and the rest stays | `integration/approvals.test.ts`, `integration/mail.test.ts` |
| The rights in the older tables are the same before and after migration 0031. It gives up when a table is in use, and can be run again | `integration/migrations.test.ts` |
| What each database role can see and change, column by column | `administration/boundary.test.ts` |
| During a pause of the platform people can refuse and take back, and nothing else | `administration/effects.test.ts` |
| A backup with an open request can be restored | `integration/restore.ts` |

## Not checked

- **The runtime broker.** It does not ask yet.
- **A permission with an agreement**, and that it is used up once. The fourth part brings it.
- **Whether an approver understands what they see.** There is no page for it, and nobody has tried it.
- **More than one process for decisions.** How often a program can ask about a request is counted in one.
- **A restart of the database while requests are open.**
- **How long an answer takes.** That needs a quiet computer on its charger.
