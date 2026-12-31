# Asking whether a step may happen, version 1

**Status:** draft (Phase 5A.2). A process of the control plane answers these questions ([ADR-0062](../../../docs/adr/ADR-0062-entry-point-for-programs.md)). It opens no request yet, so nothing to which somebody has to agree gets a permission. No program asks it yet either: the runtime broker keeps its development decisions until its own part of Phase 5A.2. Why it is built this way: [ADR-0061](../../../docs/adr/ADR-0061-decisions-approvals-and-permissions.md).

A **program** is a part of AgentForge, for example the runtime broker. A **person** is somebody who signed in. An **agreement** means that a person has said yes to one exact call. A **permission** is what a program needs to act: for one step, once, for 60 seconds at most.

| File | What it is |
|---|---|
| [`actions.v1.json`](actions.v1.json) | What can be judged, what the runtime calls it, and what belongs to it |
| [`question.v1.schema.json`](question.v1.schema.json) | What a program asks |
| [`answer.v1.schema.json`](answer.v1.schema.json) | What it is told |
| [`permission.v1.schema.json`](permission.v1.schema.json) | The one answer that lets it act |
| [`asked.v1.schema.json`](asked.v1.schema.json) | The record that a person asked for a step |
| [`askers.v1.json`](askers.v1.json) | Which roles let a person ask for a step |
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

**How a question is sent.** `POST /policy/v1/questions`, on this machine only, with `Content-Type: application/json`. The body is the canonical text of the question (RFC 8785), at most 512 KiB. A longer body gets `413`, and one with another content type gets `415`. Another spelling of it is refused, so that two readers never read two questions.

The program signs each question with its own key (Ed25519). It sends `Authorization: Bearer` with a JWT that has:

| Part | Value |
|---|---|
| `alg`, `typ` | `EdDSA`, `agentforge-program+jwt` |
| `iss` | The ID of the program (`svc_…`) |
| `aud` | `forge-policy` |
| `iat` | Now. After 60 seconds it is too old |
| `body` | `sha256:` and the hash of the exact bytes of the body, in lowercase hex |

A program that is unknown or has ended, a wrong signature, another audience, an old token and a changed body all get the same `401`. The same signed question can be sent again within its time, because it gets the same answer (section 7).

**Every answer to a question has the status 200, also a no.** Any other status is no answer, and the program does not act. A text that is no question at all gets `422`, and one that names its `question_id` gets `refused` with `question_invalid`.

| Status | What helps |
|---|---|
| `413`, `415`, `422` | Nothing. The same text gets the same status again |
| `401` | Signing the same text again, if the token was too old. Otherwise nothing |
| `429` | Waiting as long as `Retry-After` says, or a minute if it is missing. Then the same question again |
| `5xx`, or nothing came back | The same question again, signed again if the token is too old by then |

`429` comes from a limit on requests in a minute, one for the whole process and one for each program. **It has no shares for organizations**, unlike the time for decisions (`too_many_questions`). So a program that asks for many organizations limits by itself how much it asks for each of them.

"Now" never opens a request. Without an agreement that covers the step, its answer is `refused` with one of the codes that begin with `approval_`.

## 2. What a program says, and what it cannot say

A program says what it is about to do, from its own records. It cannot say who asked for it, in which mode it is judged, which role somebody has, or in which state an organization is. A question that tries to is refused, because the schema has no such member.

- **Which program asks** is the one that signed in to the service, never a member of the question.
- **For whom** (`principal_id`) is only compared. The program often knows it only from whoever called it. The service holds it against the person in the record that `asked_id` names, or against the program itself if the program acts for nobody. If they differ, the answer is `asked_differs`.
- **The mode** comes from `actions.v1.json` until a record of the server names another one: `agent` for a run, because only that mode lets a program start, and `edit` for the other steps. Nobody chooses it.
- **The environment** stands in the record that a person asked, and the service takes its class from the records of the project. An environment that this project does not have is `not_found`. The person chooses which one they name, and that decides whether somebody has to agree. **So the choice by itself protects nothing.** What has to keep a run away from staging or production is that it gets no credential for it and no way through the network, and the network is open until Phase 4C closes it. Without such a record the environment is unknown.
- **The repository and its branch** are in no record of the service yet. So the call for a step of the runtime names the workspace, the project or the folder only, and no rule about branches applies to it.
- **The state** of the organization, of the person and their roles comes from the database, at the moment of the question.
- Run, project, workspace and person have to belong to the organization. If one of them does not, the answer is `not_found`, the same as for something that does not exist, and the same as for an action that this program cannot ask about.

The hash of the runtime is made of a tag and a content (agentforge-jcs-1, [ADR-0024](../../../docs/adr/ADR-0024-evidence-canonicalization-hashing-and-merkle.md)). The service makes it again out of the content that it was given, with the tag from `actions.v1.json`. So nobody can be shown one specification while another one is carried out. It also compares `starts` with the content: `command.mode`, or a program if the content says nothing about it. So nobody reads "program" above a script. The customer API does both as well before it writes down what a person asked for.

A content has at most 256 KiB in its canonical form, in which a quotation mark or the end of a line takes two characters. The runtime takes up to 256 KiB before that, so it can accept a run that is refused here, with `content_too_large`.

## 3. Who asked for the step

| Who | When it counts |
|---|---|
| A person (`user`) | The question names a record that the customer API wrote when this person asked, for exactly this step |
| An agent (`agent`) | The server's own record names the run as the run of an agent. There are none before Phase 6 |
| A program (`service`) | It asks for itself: `principal_id` is the program that signed in, and the server's list of programs says that it may act for nobody. The broker may not |
| Nobody knows | Everything else. No rule opens anything for it, and no rule can name it |

`principal_type` in a permission says who asked **for this very step**, not what kind of ID the principal has. An agent that acts for `usr_…` is `agent`, although the principal is a person. The service takes it from the authenticated identity and its own records, never from the question.

An automation that has a run started through the broker is none of these yet. The program that signed in is the broker, and it cannot vouch for others. So nobody knows who asked, and the run is denied. Automations need a record of their own, like the one of a person; that comes with them (Phase 10).

The record that a person asked holds a fingerprint (`asked_hash`). It covers every part of the call: organization, project, person, kind of who asked, action, way of starting, specification, the thing it is about, environment, the attempt before, and the run and the attempt if they existed when the person asked. "Now" makes the fingerprint of what is about to happen and compares. One changed part means that the person asked for something else.

The record belongs to the first run and attempt that ask with it, and to no second one. A permission uses it up. It covers the start of a run, and nothing that a tool does inside that run. **It ends with the session in which the person asked**: whoever signs out, or whose session somebody ends, has taken back what they asked for, unless it is used up already. The answer is then `asked_ended`. Section 5 says what does not count as ending it yet.

**A step without an attempt** (`workspace.create`, `folder.open`) has nothing to which the record could belong but the question itself. So the first "now" that fits what the person asked for keeps it, also if the answer is a no in the end. After `later` another question gets `asked_used`, and the person has to ask once more. That is stricter than it has to be, and it changes before anybody can be asked to agree: then only a permission will take the record.

Settling a run and opening a folder can be asked for by a person only, in the mode `edit`, with a second factor that was just used. No rule can leave the second factor out. A rule that asks for an agreement cannot move it either: then both whoever asks and whoever agrees need one.

The person needs a role that lets them ask for the step, in the organization or in its project ([`askers.v1.json`](askers.v1.json)). The service looks it up for every question. Without one the answer is `person_not_permitted`. Somebody who does not belong to the organization at all gets `not_found`.

## 4. Runs

1. The broker asks "may this be?" before there is a run. The answer cannot be a permission, and no request is opened, because nobody can agree to a run without a name.
2. It stores the run and the attempt.
3. If somebody has to agree, it asks again, now with both IDs. The request shows a run that exists.
4. The attempt waits for the request to be answered, and then for a free place. The run stays `accepted`. The runtime will say with a field of its own whether it waits for a person or for a place; that comes with the broker's part.
5. When a place is free, it stores that the place is kept for this attempt, together with the ID of the question that it is about to send. Then it asks "now", and holds none of its own locks while it waits for the answer. **The ID is stored before the question is sent**, or a broker that crashed in between could not ask the same question again.
6. With the permission it locks, checks everything of its own once more and stores the start. A kept place has an end, and it is given back after a refusal or a crash.

A run that is resumed goes the same way. It is a new attempt, with a record that a person asked, a request and ends of its own. The question names the attempt before, because the specification does not contain it. The broker compares it with the newest attempt under the lock of the run.

Every permission has an ID of its own, also when the same person asks for the same thing again. So the broker recognizes a step that comes twice by its `asked_id` and not by the permission. A program that acts for nobody has none and brings a key of its own.

For settling a run, the broker first asks the worker what it knows and then asks "now", right before it stores the statement. If more has become known by then, it refuses, and the record that the person asked is used up all the same. The person looks again and decides again.

**When a run is over before its request is answered**, because it was cancelled or refused, the broker tells the service, which ends the request. That message comes with the requests. It can end a request and never open one or agree to it. If it gets lost, the request ends by itself, at most 5 minutes after the person asked. Until then somebody can still agree to it. Nothing starts from that, because nobody asks "now" for a run that is over.

In the words of the runtime a question about resuming is about the run. Here its `resource` is the workspace, and the run stands in `run_id`.

## 5. Ends

| What | Good for |
|---|---|
| The record that a person asked | 5 minutes, always. It is over at once when the person signs out or somebody ends the session |
| A request, for agreeing and for using the agreement | What the rule says, and never longer than the record |
| A permission | 60 seconds, and never longer than the two above |

**An end is fixed when it is written, and nothing moves it later.** No waiting does, no agreement, no restart and no second question. The latest start of an attempt is the earliest of these ends.

**A browser session that runs out does not end the record yet.** It can run out because nobody used it for too long, or because its longest time is over. This service sees neither, so the record can outlast such a session, by less than 5 minutes. That is settled where the customer API writes the record, before anything relies on it.

A run may wait for a free place for 10 minutes at most, if somebody sets that. This makes nothing last longer: today the record ends first.

It is checked again where it counts, after the locks and by the clock of the service's database: when the service gives the permission and when the broker stores the start. If the broker has a database on another server, it cannot ask that clock and goes by the seconds alone.

**`seconds_left` says how long the permission is still good when the answer is sent, rounded down.** It is counted from the moment before the question was sent to which this is the answer. If a program sends the same question twice, it counts each sending by itself and never takes the answer to the first one for the answer to the second one. The service works the seconds out again for every answer, from the same `expires_at`. If less than one second is left, the answer is `refused` with `permission_ended`. So a lost answer makes nothing last longer.

**Whichever of the two ends is over first counts**, `expires_at` or the seconds.

The backend looks once more right before the program begins. The broker sends it what is left at that moment, and the backend counts from when it gets that. Its own clock can only make this shorter, never longer. The time that the message itself takes is not covered by this, and neither is the smaller limit for the output, for which the message has no member. Both are settled with the broker's part, before anything relies on them.

If it is over, nothing is started, and the run is refused with a code of its own: `policy.permission_ended`, "The permission ended while the run was waiting. Nothing was started. Ask again." The runtime adds this code to its list when it asks this service. Asking again is a new record, a new run and a new agreement.

## 6. Agreeing

A vote names the fingerprint of the request (`approval-request.v1`). That fingerprint covers the call, what was shown, who may agree, how many, who counts as having asked, the end and a number made by chance. So a vote is about exactly this and about nothing else.

- **Nobody agrees to their own request, whatever a rule says.** As having asked count the person of the run, the person behind an agent, whoever made the call, and both persons after a handoff. These are persons and not memberships.
- One person counts once towards the number that is needed.
- A program or an agent cannot vote.
- The approver sees the call, its content, and the sentence of each rule that asks for the agreement. The input of a run is not shown, only its length and its hash, and a note says so. Another note says that nobody has checked what the program does: an interpreter can do everything that a shell can.
- An argument or a variable can hold a secret that nobody recognizes. So the page shows the names of the variables, and a value only when the approver opens it.
- What is shown is kept encrypted while the request is open, and deleted when it ends. Its hash stays.
- A request ends in exactly one way: used, refused, taken back, over, ended with its run, or outdated. An end is never changed again.

## 7. "Now", in one transaction

1. Lock, in the order below.
2. Read the time from the database, after the locks.
3. Make the call again from what is about to happen, and compare its fingerprint, and the one of what the person asked for.
4. Judge it again.
5. Check the request: agreed, not over, the same organization, enough votes, each from somebody who still has the role, none from anybody who counts as having asked.
6. Use up the request and the record that a person asked, each with one statement that names its state, its end, its organization and its fingerprint again. Exactly one row has to change.
7. Write the permission and the entry in the audit trail, and commit. Only then answer.

**The order of the locks**, for everything that touches a request:

1. the request;
2. the record that a person asked;
3. the tenant;
4. the organization;
5. the project and its environment;
6. the persons, sorted by ID: the one of the run and those who agreed;
7. the session in which the person asked;
8. the roles of these persons in this organization and its project, sorted by ID;
9. the row that says which rules are active.

All but the first two are locked for reading only. Whoever takes a role away through the customer API locks the organization first, so today the fourth lock already makes them wait. The eighth one is there for every other way.

**The role of the database for programs can change none of these rows, except the first two.** PostgreSQL lets nobody lock a row, not even for reading, who cannot change a column of it. So a function takes the locks and does nothing else. It has a role of its own, as which nobody can sign in, and that role cannot change a row either.

**The same question again** gets the same answer, except for `seconds_left` (section 5). It gets it only from the same program, for the same organization and with the same content, and only for 60 seconds. The same ID with anything else is refused and logged. If an answer got lost on its way, the program asks again with the same ID and does not act before it has the answer.

After these 60 seconds the same ID helps no more: the answer is `question_reused`, or `permission_ended` if there was a permission. For a run, the program can then ask with a new ID for the same attempt, because the record that the person asked belongs to the attempt. If a permission had been given, the answer to that is `asked_used`. So a second one never comes out of it.

If the service cannot be reached, or cannot write its own records, nothing is allowed. If a step puts much at stake (`high_risk` in the decision) and its records cannot be written as evidence, it is refused as well.

## 8. What every reader does

1. It reads the answer as the text that came. The service sends the canonical form (RFC 8785). A member that is there twice, its name in other letters, or anything after the end is a no.
2. It acts on the outcome `permission` only. Any other one, also one that it does not know, is a no.
3. It refuses a permission with a member, a value or an obligation that it does not know. It never leaves one out in silence.
4. It compares every member of the step with its question, and `program_id` with itself.
5. It holds each obligation against what the backend has shown that it enforces, never against what the run asks for. `max_output_bytes` counts both outputs together, and if the run has a limit of its own, the smaller one counts.
6. It checks both ends. A time that is not written as the contract writes it is a no.
7. It uses the permission for one step, and writes down which one it was.
