# Asking whether a step may happen, version 1

**Status:** draft (Phase 5A.2). Nothing answers these questions yet. The service that does comes with the next parts of Phase 5A.2, and the runtime broker keeps its development decisions until it can ask that service. Why it is built this way: [ADR-0061](../../../docs/adr/ADR-0061-decisions-approvals-and-permissions.md).

A **program** is a part of AgentForge, for example the runtime broker. A **person** is somebody who signed in. An **agreement** means that a person has said yes to one exact call. A **permission** is what a program needs to act: for one step, once, for 60 seconds at most.

| File | What it is |
|---|---|
| [`actions.v1.json`](actions.v1.json) | What can be judged, what the runtime calls it, and what belongs to it |
| [`question.v1.schema.json`](question.v1.schema.json) | What a program asks |
| [`answer.v1.schema.json`](answer.v1.schema.json) | What it is told |
| [`permission.v1.schema.json`](permission.v1.schema.json) | The one answer that lets it act |
| [`asked.v1.schema.json`](asked.v1.schema.json) | The record that a person asked for a step |
| [`approval-request.v1.schema.json`](approval-request.v1.schema.json) | What somebody is asked to agree to, and what they are shown |
| [`ends.v1.json`](ends.v1.json) | How long each of these is good |
| [`refusals.v1.json`](refusals.v1.json) | Why there is no decision or no permission, and what helps |
| [`decision.v1.schema.json`](decision.v1.schema.json) | What the engine says about a call. The service keeps it; a program gets its ID and its reasons |

Shared cases: [`answers.v1.json`](../fixtures/policy/answers.v1.json), [`approval.v1.json`](../fixtures/policy/approval.v1.json) and [`binding.v1.json`](../fixtures/policy/binding.v1.json). Every reader passes them, whatever language it is written in.

## 1. The two questions

**"May this be?"** uses up nothing, and its answer is never enough to act. It brings the content of the step. If somebody has to agree and the run has its name, this question opens the request.

**"Now"** comes right before the step. It brings no content, only its hash. Everything is judged again, with the rules, roles and states of this moment. If somebody had to agree, the agreement is used up. The answer can be a permission.

| Outcome | To "may this be?" | To "now" | May the program act? |
|---|---|---|---|
| `allowed` | yes | never | No |
| `needs_approval` | yes | never | No |
| `denied` | yes | yes | No |
| `refused` | yes | yes | No |
| `permission` | never | yes | **Yes, this step, once** |

"Now" never opens a request. Without an agreement that covers the step, its answer is `refused` with one of the codes that begin with `approval_`.

## 2. What a program says, and what it cannot say

A program says what it is about to do, from its own records. It cannot say who asked for it, in which mode it is judged, which role somebody has, or in which state an organization is. A question that tries to is refused, because the schema has no such member.

- **Who asks** is the program that signed in to the service, never a member of the question.
- **The mode** comes from `actions.v1.json` until a record of the server names another one: `agent` for a run, because only that mode lets a program start, and `edit` for the other steps. Nobody chooses it.
- **The environment** is the one that the person named when they asked. Its class comes from the records of the project.
- **The state** of the organization, of the person and their roles comes from the database, at the moment of the question.
- Run, project, workspace and person have to belong to the organization. If one of them does not, the answer is `not_found`, the same as for something that does not exist, and the same as for an action that this program cannot ask about.

The hash of the runtime is made of a tag and a content (agentforge-jcs-1, [ADR-0024](../../../docs/adr/ADR-0024-evidence-canonicalization-hashing-and-merkle.md)). The service makes it again out of the content that it was given, with the tag from `actions.v1.json`. So nobody can be shown one specification while another one is carried out.

## 3. Who asked for the step

| Who | When it counts |
|---|---|
| A person (`user`) | The question names a record that the customer API wrote when this person asked, for exactly this step |
| An agent (`agent`) | The server's own record names the run as the run of an agent. There are none before Phase 6 |
| A program (`service`) | It acts for nobody and has an identity of its own (`svc_…`) |
| Nobody knows | Everything else. No rule opens anything for it, and no rule can name it |

`principal_type` in a permission says who asked **for this very step**, not what kind of ID the principal has. An agent that acts for `usr_…` is `agent`, although the principal is a person. The service takes it from the authenticated identity and its own records, never from the question.

The record that a person asked holds a fingerprint (`asked_hash`). It covers every part of the call: organization, project, person, kind of who asked, action, way of starting, specification, resources with their branch and whether it is protected, environment, the attempt before, and the run and the attempt if they existed when the person asked. "Now" makes the fingerprint of what is about to happen and compares. One changed part means that the person asked for something else.

The record belongs to the first run and attempt that ask with it, and to no second one. "Now" uses it up. It covers the start of a run, and nothing that a tool does inside that run.

Settling a run and opening a folder can be asked for by a person only, in the mode `edit`, with a second factor that was just used.

## 4. Runs

1. The broker asks "may this be?" before there is a run. The answer cannot be a permission, and no request is opened, because nobody can agree to a run without a name.
2. It stores the run and the attempt.
3. If somebody has to agree, it asks again, now with both IDs. The request shows a run that exists.
4. The attempt waits for the request to be answered, and then for a free place. The run stays `accepted`. The runtime will say with a field of its own whether it waits for a person or for a place; that comes with the broker's part.
5. When a place is kept for it, the broker asks "now".
6. With the permission it checks everything of its own once more and stores the start.

A run that is resumed goes the same way. It is a new attempt, with a record that a person asked, a request and ends of its own. The question names the attempt before, because the specification does not contain it. The broker compares it with the newest attempt under the lock of the run.

In the words of the runtime a question about resuming is about the run. Here its `resource` is the workspace, and the run stands in `run_id`.

## 5. Ends

| What | Good for |
|---|---|
| The record that a person asked | 5 minutes, always |
| A request, for agreeing and for using the agreement | What the rule says, and never longer than the record |
| A permission | 60 seconds, and never longer than the two above |

**An end is fixed when it is written, and nothing moves it later.** No waiting does, no agreement, no restart and no second question. The latest start of an attempt is the earliest of these ends.

A run may wait for a free place for 10 minutes at most, if somebody sets that. This makes nothing last longer: today the record ends first.

It is checked again where it counts, after the locks and by the clock of the database: when the service gives the permission and when the broker stores the start. The backend looks once more right before the program begins. It has a clock of its own, so it gets both `expires_at` and `seconds_left`. **Whichever of the two is over first counts.** `seconds_left` is counted from the moment before the question was sent.

If it is over, nothing is started, and the run is refused with a code of its own: `policy.permission_ended`, "The permission ended while the run was waiting. Nothing was started. Ask again." The runtime adds this code to its list when it asks this service. Asking again is a new record, a new run and a new agreement.

## 6. Agreeing

A vote names the fingerprint of the request (`approval-request.v1`). That fingerprint covers the call, what was shown, who may agree, how many, who counts as having asked, the end and a number made by chance. So a vote is about exactly this and about nothing else.

- **Nobody agrees to their own request, whatever a rule says.** As having asked count the person of the run, the person behind an agent, whoever made the call, and both persons after a handoff. These are persons and not memberships.
- One person counts once towards the number that is needed.
- A program or an agent cannot vote.
- The approver sees the call, its content, and the sentence of each rule that asks for the agreement. The input of a run is not shown, only its length and its hash, and a note says so. Another note says that nobody has checked what the program does: an interpreter can do everything that a shell can.
- What is shown is kept encrypted while the request is open, and deleted when it ends. Its hash stays.
- A request ends in exactly one way: used, refused, taken back, over, cancelled with its run, or outdated. An end is never changed again.

## 7. "Now", in one transaction

1. Lock, in the order below.
2. Read the time from the database, after the locks.
3. Make the call again from what is about to happen, and compare its fingerprint, and the one of what the person asked for.
4. Judge it again.
5. Check the request: agreed, not over, the same organization, enough votes, each from somebody who still has the role, none from anybody who counts as having asked.
6. Use up the request and the record that a person asked, each with one statement that names its state, its end, its organization and its fingerprint again. Exactly one row has to change.
7. Write the permission and the entry in the audit trail, and commit. Only then answer.

**The order of the locks**, for everything that touches a request: the request; the record that a person asked; the tenant; the organization; the project and its environment; the persons, sorted by ID; the row that says which rules are active. All but the first two are locked for reading only. The role of the database for programs can change none of those rows.

**The same question again** gets the same answer, but only from the same program, for the same organization and with the same content, and only for 60 seconds. The same ID with anything else is refused and logged. If an answer got lost on its way, the program asks again with the same ID and does not act before it has the answer.

If the service cannot be reached, or cannot write its own records, nothing is allowed. If a step puts much at stake (`high_risk` in the decision) and its records cannot be written as evidence, it is refused as well.

## 8. What every reader does

1. It acts on the outcome `permission` only. Any other one, also one that it does not know, is a no.
2. It refuses a permission with a member, a value or an obligation that it does not know. It never leaves one out in silence.
3. It compares every member of the step with its question, and `program_id` with itself.
4. It holds each obligation against what the backend has shown that it enforces, never against what the run asks for. `max_output_bytes` counts both outputs together, and if the run has a limit of its own, the smaller one counts.
5. It checks both ends.
6. It uses the permission for one step, and writes down which one it was.
