# ADR-0049: The rules of the policy engine and how it decides

| Field | Value |
|---|---|
| Status | Proposed |
| Date | 2026-12-24; items 9 and 12 and the follow-ups changed on 2026-12-30 with Phase 5A.2 |
| Deciders | Daniel Amoako Kodua (product owner, J-Wise Tech Solutions); proposed by the Phase 5A.1 Claude Code session |
| Finalize in | Phase 5A gate review. The default rules again in 5B, 5C and 6E, when the first tools exist |
| Related | [ADR-0050](ADR-0050-canonical-form-and-fingerprint-of-a-call.md) (fingerprint of a call); [ADR-0042](ADR-0042-organizations-roles-and-permission-matrix.md) (permission matrix); [ADR-0061](ADR-0061-decisions-approvals-and-permissions.md) (approvals and permissions); [ADR-0048](ADR-0048-personal-workspaces.md); [prompt 05a](../../prompts/05a-policy-approval-mcp-gateway.md) (5A-F01 to F05, 5A-N01); FR-POL-001, FR-POL-004 |

## Context

An agent proposes to do something: read a file, push a branch, deploy. Something that is not a model has to say whether this may happen now (FR-POL-001). The permission matrix of ADR-0042 answers another question: whether a person may do this kind of thing at all. It knows neither the exact call nor the risk of a tool.

Phase 5A.1 is the first part of the answer: a library. The 5A.1 entry exception was approved by the owner on 24 December 2026 (DEC-1D-268, recorded in coordination records not yet published). Nothing calls the library yet, so it enforces nothing. Storing decisions, asking people and carrying calls out come with 5A.2 to 5A.4.

## Decision

1. **A pure function.** `evaluate(call, platform, tenant)` in [`packages/policy-engine`](../../packages/policy-engine/README.md) reads no database, no network, no clock and no chance. The same call and the same rules always give the same decision. A time limit is something the decision asks for. Whoever carries the call out checks it.

2. **An evaluator of our own.** The conditions are a short closed list, and a decision has three values: `allow`, `require_approval`, `deny`. A rule cannot hold a program, an expression or a regular expression. No new dependency.

3. **Rules are JSON with a schema.** They stand in [`packages/contracts/policy`](../../packages/contracts/policy/bundle.v1.schema.json). The example in the prompt is YAML, but nothing here reads YAML and every other contract is JSON. Each rule has an ID and a sentence that says why it exists. Whoever has to agree to something reads that sentence.

4. **No rule means no, and a denial always wins.** Every resource of a call needs a rule of the platform that opens it. If several rules apply, the strictest value of each obligation counts. The network stays closed unless a rule of the platform opens it for every resource.

5. **What nobody knows counts against the call.** The environment, the budget, the branch or the files of a call can be unknown. A rule that holds back counts as soon as it may apply. A rule that opens counts only when it surely applies.

6. **An organization can only make things stricter.** The format of its rules has no `allow`. A rule of its own never opens anything, and never opens the network.

7. **A mode is a ceiling, and it stands in the code.** Ask, Plan, Edit, Agent, Security and Forensics each permit certain kinds of risk (prompt 06, section 8), and no rule goes beyond that. Security permits only reading until Phase 8 brings its scanners. Autonomous permits nothing until its grants exist. The mode comes from the server's record of the run, never from a client or a model (FR-POL-004).

8. **A bundle that could hide a mistake is refused when it is read.** For example:
   - an opening rule that does not say for which actions, subjects, modes, risks, resources and environments. Otherwise it would grow by itself with the next kind of tool;
   - `allow` for an external side effect, for anything destructive, for the use of a credential, or in staging or production;
   - `allow` because of the name of a file or a branch;
   - a rule that can never apply;
   - an approval without its roles, number of people, time limit, or whether it takes somebody else.

9. **Who has to agree.** Provisional until the owner decides at the gate of Phase 5A:

   | What | Who may agree | Somebody else? | Good for |
   |---|---|---|---|
   | External side effect outside of staging and production; change of a protected file | `project_maintainer`, `project_admin`, `org_admin`, `org_owner` | No. The person for whom the run works sees the exact call and may agree alone. **Not in force: see below** | 1 hour |
   | Everything in staging | The same | Yes | 1 hour |
   | Everything in production, everything destructive | `project_admin`, `org_admin`, `org_owner`, with a fresh second factor | Yes | 15 minutes |
   | Use of a credential | `security_admin`, `org_owner`, with a fresh second factor | Yes | 15 minutes |

   **The first row asks for less than the documents.** By 5A-F07 and [prompt 05](../../prompts/05-forgemcp-git-infrastructure.md), nobody approves their own request. Prompt 06 (section 8) rules out self-approval in Agent mode, FR-LIF-012 counts the person of a run as a requester, and the example in prompt 05a wants somebody else for every external side effect. The reason to depart from this is somebody who works alone, for example in a personal workspace: they could never push a branch or install a package. They see the exact call, and agree to that one only.

   The row covers two cases. An agent asks, and the person of its run agrees. Or a person calls the tool, and agrees to their own call. **In the second case nobody else looks at all.** The rules permit it, so no test refuses it. Taking `user` out of these rules would make it worse: a person's change to a protected file would then need no agreement, because `write_workspace` allows it.

   **In force since 30 December 2026, until the owner decides: nobody agrees to their own request, whatever a rule says.** A bundle with `separation_of_duties: false` is refused, the default rules say `true` everywhere, and the engine puts it into every decision that asks for an agreement. So the third column is "Yes" in every row. Whoever works alone can do nothing that needs an agreement.

   Where two of these apply, both have to hold. An auditor, a program or an agent never agrees to anything. In a personal workspace nobody else is there, so what needs somebody else is denied, and the reason says so.

10. **Files are judged by name, and in doubt against the call.** A rule that holds back ignores upper and lower case and looks through other spellings of the same characters, because on a Mac or on Windows these can be the same file. An exception has to be spelled exactly. Nobody can tell which files a program touches. The sandbox (4C) holds it, not these rules.

11. **Every decision names what it comes from**: the rules, whether each surely applies, the hash of each bundle and the version of the evaluator.

12. **The work for one decision has a limit.** A call names at most 500 files with 64 KiB of paths together. The bundle of an organization has at most 500 rules, and its globs hold at most 300 names and stars together. More than that is refused, when the bundle is read or when the call is prepared. Each of these limits, and those for one path, one branch and one glob, holds for the text as it is written and as it is compared, because one character can stand for up to 18 others. The work of comparing is counted as well, before it is done, for the rules of the platform and for those of an organization apart. Beyond its count, a decision is a denial with the reason `too_much_work`. The [README of the package](../../packages/policy-engine/README.md#the-limits) lists all limits.

The default rules, one by one, stand in the [README of the package](../../packages/policy-engine/README.md#the-default-rules).

## Alternatives considered

| Alternative | Why not chosen |
|---|---|
| Cedar | It knows only permit and forbid, so approvals and obligations would have to be built around it. A rule that ends in an error is skipped, also one that forbids. Here an unknown value counts against the call |
| Open Policy Agent | A language and a runtime of its own for a short, closed list of conditions |
| Rules in YAML, as in the prompt's example | One more parser with its own surprises. JSON has a schema, and the hash is defined for it |
| Extending the authorization decision of 3B | It answers another question and other code already relies on it. This one has a contract of its own, `decision.v1` |
| Letting an organization loosen a rule | A mistake or a stolen administrator account would open what the platform keeps closed |
| Asking somebody else for every external side effect, as the documents say | Whoever works alone could never push a branch. For the owner to decide (item 9) |

## Consequences

### Positive

- The rules can be read, reviewed and compared as data. A test checks them against the documents for every combination of facts.
- A stricter environment or a smaller mode never allows more. Tests show this for the default rules, and for made-up ones that knowing less never helps.
- By the default rules, 95 of 100 decisions take far less than the 5 ms of 5A-N01, also for a call that names 500 files. The [evidence page](../evidence/phase-5a1/README.md) has the numbers. (Added on 2026-12-30: this was measured with ordinary names. 16 names of files with 4,070 dots each took 11.5 ms at the time.)

### Negative and risks

- Nothing is enforced until 5A.2 to 5A.4 and the runtime of Phase 4 use these decisions.
- The facts are only as good as whoever states them. The caller has to read them from its own records.
- A tool that goes below a folder, for example a search, is denied unless it leaves protected files out by itself and says so when it is registered.
- That a harmless name leads to a protected file through a link is the business of the workspace (4A), not of these rules.
- In a personal workspace nobody can agree to anything destructive, not even to deleting a folder.
- A credential in staging or production needs an `org_owner`, because that is the only role in both lists.
- Rules of an organization and names of files that were made to be slow still take about 0.1 s for one decision, and twice as long on a busy computer. Nobody can store such rules before 5A.2. (Added on 2026-12-30: the 0.1 s were too low. Rules with characters that stand for several others took 1.2 s when we looked again. [PR #127](https://github.com/officialjwise/AgentForge/pull/127) limits the work, item 12.)
- Some normal files of a project can hold a password or a token, so the rules treat them as files with secrets: `.npmrc`, `.yarnrc.yml`, `gradle.properties`, `nuget.config`, `pip.conf` and `auth.json`, which can also be a translation. An agent can neither read nor change them. Builds still use them.
- The lists of protected files and of files with secrets are provisional. Prompt 05c leaves the final list to the owner.

## Follow-ups

- 5A.2 ([ADR-0061](ADR-0061-decisions-approvals-and-permissions.md)): store decisions and approvals, and judge again right before a call is carried out. Whether an approval is there (5A-F03) is looked up at that moment, so it is not a fact that a rule can use. Before an organization can store rules of its own, make sure that they cannot slow down the decisions of others: beside the count of item 12, the service gives each organization, each person and all of them together a share of the time.
- 5C: two requirements of prompt 05c need a tool that is cut to fit. Deleting more than one file or a folder needs approval (5C-F08), but the rules cannot count, so that is a tool of its own with the risk `destructive`. One write may have 8 MiB (5C-F07), but arguments have at most 256 KiB (5A-F14), so larger contents come by reference, with their digest in the arguments.
- 5C: look at both lists of files again. Decide whether a person can open a normal project file that is closed because it may hold a password.
- 5B and 5C: register the first tools. Reading a database in production, merging into a protected branch and asking for a copy of evidence stay closed until their phases open them.
- 6E: rules for fetching from the internet. `credential_use` in a browser is denied by default there (6E-F08) and needs approval here. One of the two has to change.
- A check in CI that the version of a bundle grows with its content.

## Owner decisions pending

- Who may agree to what, and for how long (item 9), at the Phase 5A gate. Above all, whether anybody may agree alone. Proposed: nobody agrees to a call of their own, and the person of a run may agree alone to what its agent asks for outside of staging and production.
- The lists of protected files and of files with secrets, at the latest with 5C.

## References

- [Prompt 05a](../../prompts/05a-policy-approval-mcp-gateway.md), [prompt 06](../../prompts/06-forgecore-ai-agents.md) section 8, [threat model](../security/threat-model.md) TB-05 and TB-06
- Cedar: [policy syntax](https://docs.cedarpolicy.com/policies/syntax-policy.html), [authorization](https://docs.cedarpolicy.com/auth/authorization.html)
