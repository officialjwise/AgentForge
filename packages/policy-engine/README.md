# @agentforge/policy-engine

Judges one exact call of an agent by reviewed rules: it may happen now, somebody has to agree first, or it
is denied. It also gives the call the fingerprint to which an agreement is bound.

**Status: in progress (Phase 5A.1), a library only.** Nothing uses it yet, so it enforces nothing. It has
no database, no API, no network and no clock. Storing decisions, asking people and carrying calls out come
with 5A.2 to 5A.4. The contracts are drafts. Decisions: [ADR-0049](../../docs/adr/ADR-0049-policy-rules-and-evaluation.md)
(rules) and [ADR-0050](../../docs/adr/ADR-0050-canonical-form-and-fingerprint-of-a-call.md) (fingerprint).

## How it is used

```ts
import standard from "@agentforge/contracts/policy/bundles/platform-default.v1.json" with { type: "json" };
import { binding, evaluate, loadBundle, pinTool, prepare } from "@agentforge/policy-engine";

const rules = loadBundle(standard); // refuses a bundle that could hide a mistake
const tool = pinTool({ server_id, server_version, tool_name, risk, paths, input_schema });
const call = prepare(facts); // checks everything, and nobody can change it afterwards
const decision = evaluate(call, rules, rulesOfTheOrganization);
if (!("refused" in call)) binding(call).hash; // what somebody agrees to
```

- **Facts come from your own records**, never from what a client or a model says: the organization and its
  state, the person, the mode of the run, the resources, the environment, the budget. If you do not know
  one, say `"unknown"`. Do not guess.
- **Give the tool `call.arguments`**, never the original text. Only that was judged.
- **An effect that you do not know, or an obligation that you cannot fulfil, means no.**
- `prepare` gives back `{ refused, at }` when something is wrong. `evaluate` denies such a call, so it can
  be recorded like every other one. Neither ever contains a value.

## The facts

| Fact | Values |
|---|---|
| Action | `tool.invoke`, `run.create` (counts as `process_exec`) |
| Subject | `user`, `agent` (acts for the person who started its run), `service` |
| Mode | `ask`, `plan`, `edit`, `agent`, `autonomous`, `security`, `forensics` |
| Risk of the tool, given by an administrator | `read_only`, `workspace_write`, `process_exec`, `external_side_effect`, `destructive`, `credential_use`, `evidence_read` |
| What the arguments say about files | `named`: these files. `below`: also everything below them. `none`. `unknown` |
| Resource | `workspace`, `repository` (with its branch), `database`, `case`, `external` |
| Environment | `development`, `test`, `staging`, `production`, `none`, `unknown` |
| Budget | `within`, `exhausted`, `not_tracked`, `unknown` |

A mode is a ceiling that no rule can lift. Ask, Plan and Security permit reading, Edit also writing files,
and Agent everything but evidence. Forensics permits reading evidence and asking for a copy of it. Autonomous
permits nothing yet. The scanners of Security come with Phase 8.

An argument that is a path has `"format": "workspace-path"` in the schema of the tool. That is how the
engine finds it. A tool that lists or searches below a folder leaves protected files out by itself and is
registered as `named`. If it does not, it is `below`, and the default rules deny it.

One call names at most 500 files, with 64 KiB of paths together. A call with more is refused.

## The default rules

[`platform-default.v1.json`](../contracts/policy/bundles/platform-default.v1.json). Everything that no
rule opens is denied. Where several rules apply, the strictest value of each counts.

| Rule | What it says |
|---|---|
| `read_workspace` | Reading files and the repository is allowed |
| `write_workspace` | Writing files and committing on a branch of one's own is allowed in Edit and Agent |
| `run_declared_target` | Builds and tests, and starting or resuming a run with a program, are allowed in Agent, without network |
| `create_workspace` | Creating an empty workspace in a project is allowed in Edit and Agent |
| `open_folder` | A person may open a folder on their own computer for local work, with a fresh second factor. An agent may not |
| `settle_run` | A person may state what became of a run that nobody can determine, with a fresh second factor. An agent may not |
| `read_database` | Reading a database for development or tests is allowed, with personal data masked |
| `read_evidence` | Reading the evidence of a case is allowed in Forensics. Access to the case is checked elsewhere as well |
| `change_outside` | A push, a pull request or a message: somebody else has to agree |
| `install_dependencies` | Installing packages: the same |
| `protected_files` | Changing the build pipeline, lockfiles, or files that steer tools and reviews: the same |
| `staging` | Everything in staging: the same |
| `production` | Everything in production: an administrator who is somebody else has to agree, with a fresh second factor |
| `change_environment` | A deployment reaches the destinations that the tool declares. `staging` or `production` applies too |
| `destructive` | Deleting or overwriting for good: like production |
| `credential_use` | Using a credential: a security administrator or the owner has to agree |
| `evidence_never_changed` | Denied: changing or deleting evidence |
| `database_never_changed` | Denied: changing a database |
| `fetch_from_outside` | Denied: fetching from the internet, until 6E brings the tools and rules for it |
| `git_internals` | Denied: touching files inside `.git` |
| `secret_files` | Denied: reading or writing files that often hold secrets, for example `.env` and `.npmrc`. `.env.example` is fine |
| `protected_branches` | Denied: changing a protected branch directly |
| `budget_exhausted` | Denied: everything, once the budget of the run is used up |
| `production_database` | Denied: opening a production database |

**Nobody agrees to what they asked for themselves.** No bundle can say otherwise: it is refused when it is
loaded, and the engine puts the obligation into every decision by itself. In a personal workspace nobody else is
there, so what needs somebody's agreement is denied. This is the stricter reading of the documents, and it holds
until the owner decides otherwise ([ADR-0049](../../docs/adr/ADR-0049-policy-rules-and-evaluation.md), item 9).

What the engine finds by itself: `invalid_call`, `unknown_action`, `tenant_suspended`, `tenant_mismatch`,
`mode_does_not_permit`, `person_needed` (only a person can ask for this, in Edit), `no_matching_rule`,
`no_possible_approver`, `personal_workspace` (somebody else would have to agree, and nobody else is there),
`too_much_work` (see below).

A reason with `"certain": false` means that something about the call is unknown, and with one of its
possible values the rule applies.

## Changing the rules

1. Change the bundle and raise its `version`. The hash of the content is in every decision.
2. An opening rule names its actions, subjects, modes, risks, resources and environments. `loadBundle`
   refuses the bundle otherwise, and also in the other cases of ADR-0049, item 8.
3. Change [`test/rules.test.ts`](test/rules.test.ts) as well. It holds what the documents say, written
   independently of the rules, and an example for each rule and each file on the lists.
4. Somebody who did not write the change reviews it.

An organization's own bundle has `"scope": "tenant"` and its `tenant_id`. It can deny, ask for approval
and add obligations. It can never open anything. Its globs hold at most 300 names and stars together (the
platform's 1,000), because each of them is compared with every file of a call.

## What it does not do

- It does not know whether the person may do this at all. That is the permission matrix, and both have to
  say yes.
- It judges names of files. That a name does not lead somewhere else through a link is checked by the
  workspace.
- It cannot know which files a program touches. The sandbox holds the program.
- It does not count files. Deleting several files at once is a tool of its own with the risk `destructive`, so
  that somebody has to agree.
- It does not look for secrets or orders to the model inside of texts.

## Commands

```bash
pnpm --filter @agentforge/policy-engine test
THOROUGH=10 pnpm --filter @agentforge/policy-engine test   # ten times as many made-up calls and rules, new ones each time
pnpm --filter @agentforge/policy-engine typecheck
pnpm --filter @agentforge/policy-engine measure   # how long a decision takes (5A-N01)
```

The ordinary run always tries the same made-up cases, so it never fails by chance, and it finds nothing new in
unchanged code either. Run the thorough one before a change of the engine or of the rules is merged. When it
fails, it names the seed that repeats the failure.
