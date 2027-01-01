# Changelog

All notable changes to AgentForge are recorded here. Entries describe what was actually
delivered and verified, never what is planned. Dates are ISO 8601. Versions follow SemVer once
releasable artifacts exist; until then entries are grouped by phase.

## [Unreleased]

### Status after the third part of Phase 5A.2

- The roadmap has a row for Phase 5A.2, and the status documents name its third part and the staff pages of the staff
  console. Row I-05 of the threat model says more exactly what its tests show. Texts only, apart from one list in the
  check of the roadmap. Nothing is accepted.

### Phase 5A.2, third part: asking somebody else, and votes

- **Nobody is asked yet.** No program uses it, and outside of tests every step that needs an agreement is still refused.
  An agreement gives no permission either: that is the next part.
- A person asks for a step in the customer API. The record of that is good for five minutes at most, and never longer than
  their browser session.
- If the rules want an agreement, the process that answers programs opens a request. People agree, refuse with a reason or
  take it back in the customer API. Whoever asked can never agree. One person counts once, and one refusal ends the request.
- An approver sees the whole step and its content. Both are held against the fingerprints first. If something differs,
  nobody can agree.
- The content is stored encrypted and deleted when the request is over. The request, the votes and the reasons stay.
- Only those who asked and those who can agree see a request.
- A run that is over takes its open request along. A program can ask how its request stands, every five seconds at most.
- A no to a step without an attempt no longer uses up the record that the person asked. A question with bytes that are no
  UTF-8 is refused.
- Seven new operations in the customer API and eight new permissions (matrix version `authz-2026.4`). Auditors can read
  the list, but only requests that concern them.
- **Run `pnpm setup:dev` once after an update.** It adds `APPROVAL_SECRET` to an existing `.env`. The customer API and the
  process for decisions do not start without it. Database migration `0031_requests_and_votes.sql`. Decision record:
  ADR-0063, Proposed.

### Phase 3E-4, fourth slice: the staff in the staff console, reads only

- `/staff` lists the members of staff with their roles and searches by name or address when asked.
  `/staff/{id}` shows the roles and until when they count, former roles, the account and the ways to
  confirm. Nothing can be changed there yet.
- A Security Administrator can open these pages, because the API lets them read the staff.
- On small screens the entries of the menu start at the left again, and its close button is beside the
  name. The rules of the narrow icon bar no longer reach the menu.

### Status after the third slice of Phase 4B and the second part of Phase 5A.2

- Two open points of the runtime are registered: DC-RUN-004, core dumps of commands are not prevented, and
  DC-RUN-005, the files of a workspace can be used after a settlement although the worker may still recognize
  the process and cannot follow it.
- The status documents name what is merged of 4B, 5A.2 and the staff console. Texts only; nothing is accepted.

### Phase 5A.2, second part: a process that answers whether a step may happen

- **Nothing asks it yet.** The runtime goes on with the decisions that it has, until its own part follows.
- A process of its own with a database role of its own. It answers programs of the platform and nobody else. Each program
  signs every question with its key.
- It finds out by itself who asked, in which session, with which role and for which environment. The question only names
  the record that a person asked. That record is good for five minutes and for one step, and it is over when the person
  signs out or somebody ends the session.
- A permission is good for one step, once, for 60 seconds at most. Whoever takes a role away or ends a session at the same
  moment waits until the answer is on record, or the answer already counts the change.
- Settling a run or opening a folder always needs a second factor of whoever asks, also when a rule wants somebody else to
  agree.
- Where somebody would have to agree, the answer is no for now: requests come with the next part. So is every step that puts
  much at stake, because nobody has decided yet what counts as written evidence.
- Organizations take turns, and each organization and each person has a share of the time for decisions.
- The rules of a release become active with a command. `pnpm setup:dev` and `pnpm db:migrate` run it.
- `pnpm setup:dev` adds the password `PG_POLICY_PASSWORD` to an existing `.env`. Database migration
  `0030_decisions_about_steps.sql`. Decision record: ADR-0062, Proposed.

### ws 8.23.4 for rendering the explainer videos

- `ws` 8.23.1 becomes 8.23.4. Version 8.23.2 is the first that fixes GHSA-rx28-c24h-x234 (memory that is
  never freed) and GHSA-w7p6-25gg-jppr (a frame that stops the program), both high and published on
  2026-12-30. Only `@remotion/renderer` in `apps/explainer` uses `ws`, when a video is rendered. The API,
  the web applications, the sensor and the runtime do not use it.
- The override now covers every version from 8.0.0 up to, but not including, 8.23.2. The earlier one
  stopped at 8.23.0. `pnpm audit --audit-level high` finds nothing.
- No video was rendered again with the new version.

### What a command may see and leave behind (Phase 4B, third slice)

- A run can hand a script to a shell. Its decision needs a mark of its own for that, and a known shell is refused as a plain
  program, also through a link. A copy of a shell under another name is not recognized.
- A run can be given up to 1 MiB of input. Script, shell and the hash of the input belong to what is approved. The input is
  deleted when no attempt can need it any more. It is no place for secrets.
- Refused are `HOME`, `XDG_CONFIG_HOME`, and the variables that Git, shells and the loaders of the system read. Variables of
  other programs, such as `NODE_OPTIONS`, are not refused. They belong to what is approved.
- Registered values, private keys and the formats of keys that ADR-0060 lists are replaced by `[redacted]` before output is
  stored. This does not find every secret, so output is still shown in `dev` and `test` only.
- The end of a run also has processor time, memory and byte counts. The start names the program and its hash.
  `run.process.started` is now version 1.1 with the class C3, and `run.process.exited` version 1.2.
- Database migration `0006_run_inputs.sql`. Decision record: ADR-0060, Proposed.

### Phase 3E-4, third slice: reviews in the staff console

- `/approvals/reviews` lists what was done at once or by one person alone, for somebody else to look at
  afterwards, and what has been reviewed. Approvals leads there when the API lets the person read it.
- Whoever the API allows records a result, in order or something remains to be done, with a note. One
  press sends one review. Without a confirmation the console says that it cannot tell whether it counts.
- A request that happens by itself after a waiting time no longer names a time until which it can be
  decided.
- After an attempt that failed or got no answer, the dialogs of reviews and approvals no longer explain
  what the button does, because that could be read as what has happened.

### Database connections that break

- A database connection that breaks ends only the transaction that used it. The caller gets `502` with
  `dependency.unavailable`, and the log says `db.connection_lost`.
- The database allows a transaction to be idle for at least four times `TIMEOUT_MS`, whatever `SHUTDOWN_MS` says. With the
  built-in values nothing changes.

### Phase 5A.2, first part: what a program asks, and when it may act

- **Nothing uses this yet.** It is the contract for the parts that follow, and the engine still enforces nothing.
- The policy engine judges every step of the runtime: starting and resuming a run, settling one, creating a workspace and
  opening a folder. A rule can tell a program, a shell and a terminal apart. No default rule opens the last two.
- Nobody agrees to their own request, whatever a rule says. In a personal workspace, what needs an agreement is denied.
- If nobody has a record of who asked, nothing is opened. Only a person can settle a run or open a folder.
- Contracts for the two questions of a program, for the permission, for the record that a person asked and for the request
  for an approval. Cases that every program passes that reads an answer.
- The fingerprint of a call also covers its project, who asked (a person or an agent), and how a program is started.
- The work for one decision is counted and limited, apart for the rules of the platform and of an organization. Limits hold
  before and after characters are folded.
- The default rules are version 2, the evaluator is version 2. Decision record: ADR-0061, Proposed.

### A private way to report vulnerabilities

- Vulnerabilities can be reported privately through GitHub's form for this repository. `SECURITY.md`
  names it and no longer says that the channel is to be confirmed.

### A person can close a run that nobody can explain (Phase 4B, second slice)

- If the worker of a run has lost its records, or its machine is gone, the outcome stays unknown and the workspace blocked.
  An authorized person can now close such a run with a statement and a reason: `SettleRun`, or `runtimectl runs settle`.
- The run never counts as successful, stopped or finished, and a later result changes nothing.
- The decision has to name the person and say that this person asked for it. An agent or a service cannot do it. Until Phase
  5A.2 decisions are files on the development machine, so whoever writes them can write this too.
- A connected worker is asked first. If the same worker still has the process later, the process is ended and the workspace
  goes on hold. Nothing new starts in the workspace before this worker was asked.
- If the worker has lost its records or cannot recognize the process, only the statement of the person counts.
- Database migration `0005_run_settlements.sql`. Decision record: ADR-0059, Proposed.

### minimatch 11.0.25 for the lint tools

- `minimatch` 11.0.10 becomes 11.0.25, the first version that fixes GHSA-p9q2-3w37-w9wr (slow
  compiling of a pattern). Only ESLint and its Next.js configuration use it, as development tools of
  the web apps. No running service or web page contains it.
- Only `pnpm-lock.yaml` changes, with the two packages that this version needs: `brace-expansion`
  5.1.6 and `@isaacs/nonrecursive-glob-match` 1.1.13. The versions 3.1.5 and 5.1.9 of `minimatch`,
  which other tools use, are not affected and stay as they are.

### Commands that survive a crash of their worker (Phase 4B, first slice)

- Each run of the local backend now has a small supervisor process. It keeps the time limit, the output and the result, also
  while the worker is gone. The default time limit is 10 minutes and no longer one hour.
- A program starts only after the worker has recorded its process, so a crash in between leaves no doubt.
- If the same worker is back within 15 minutes with a result that matches its records, the run shows that result, marked as
  recovered. The events still show that the outcome was unknown first.
- `runtimectl runs output` reads the output of a run while it goes on. It needs the permission
  `runtime.output.read`. The output is limited in size and **not redacted**, so this works in `dev` and `test` only.
- A stop ends the whole process group, and on Linux also what has left the group.
- **Nothing is isolated.** A program still has every right of the user who runs the worker. On macOS a child that has left the
  process group is not found, and the cleanup report says so. Only made-up test work may run.
- Database migration `0004_recovered_results.sql`. Decision record: ADR-0054, Proposed.

### Phase 3E-4, second slice: approvals in the staff console

- `/approvals` lists the requests that the API shows to this person: to decide, their own, or all. A
  failed read is never shown as an empty list, and more rows are read only when somebody asks.
- `/approvals/{id}` shows what would change, who asked and why. Approve, Reject and Withdraw appear
  exactly as the API allows them for this person.
- One press sends one decision, and nothing is repeated by itself. Without a confirmation the console
  says that it cannot tell whether the decision counts; sending the same one again counts once.
- An approved request is called done only when the API says that it was carried out.
- `src/lib/admin-mutation.ts`, which nothing used, is gone: it repeated a request by itself.

### Public website: the header menus stay open when clicked

- Pointing at Product or Developers in the header opens its menu. The click that often follows closed
  it again. Now that click keeps it open, and the next one closes it. The keyboard, Escape and the return
  of focus work as before.
- Moving quickly from one of these menus to the other no longer closes the second one.
- The menu test waits until the page's scripts run before its first click.

### Clearer words for an approval, and a test for the planned company sign-in

- The administration API describes approving a request more exactly. The decision and the change are made
  together. Work at the identity provider follows in the background, and the request becomes `executed` when
  that is done. The behaviour is the same as before.
- A new test shows that the application can read a planned company sign-in and can never write one. No
  company can sign in through its own provider yet.

### A shorter README, and one source for the status of each phase

- The README is about a third of its former length: what AgentForge is, what works today and what does not yet,
  screenshots with made-up data, the roadmap, the architecture, how to run it, security, and the licence.
  The longer descriptions moved to `docs/product/overview.md` and `docs/architecture/stack-and-layout.md`.
- `docs/planning/phase-status.json` holds the status of each phase. `node scripts/phase-status.mjs --write`
  writes the README's roadmap and the meaning of each status from it, and CI fails when the README, `ROADMAP.md`, `prompts/PHASE-INDEX.md` or
  the acceptance table of `current.md` disagree with it.
- Corrected: Phase 1D-P has started, the repository is public as a recorded exception, and Phase 5A.1, Forge Web and
  the staff console have their present status.

### The Phase 3 exit gate, a new run (2026-12-29)

- Every tested item passed on `b5db479d`: all backend suites, a first start in a fresh clone with a vault that stays
  beside the local API, the API with the real process of the evidence vault, and the speed measurements.
  All of it with made-up data on one computer. The run before it, on `d0333daa`, had not passed: a client lost
  the answer to a body that was too large (DC-API-001). After the correction everything was run again.
- [The report](docs/planning/handoffs/2026-12-29-phase-3-gate.md) names each item with its test, and what was
  not run.
- The owner accepted the report, and the gate is closed since 29 December 2026, for development with made-up data
  only. Phase 4B may begin. The owner acknowledged the residual risks for the same use, and decides again
  before staging, production or real customers. What is due before staging stays due.
- The owner also accepted 11 ADRs for development only: 0018, 0035, 0042 to 0048, 0052 and 0057. Some
  come back to the owner later, as their status says.

### The answer to a body that is too large arrives

- Both APIs refuse a body above 1 MiB with 413 and end the connection. A client that was still sending
  could see only the closed connection. The API now reads the rest first and throws it away, up to
  8 MiB, for up to 5 seconds and for up to 32 connections at once. The refusal itself is the same, and
  nothing of the body is kept. Beyond these limits a client can still lose the answer (DC-API-001).

### An evidence vault for development, and whose the sources of a case are

- `pnpm evidence:vault start` makes an evidence vault on a developer's machine and connects the customer
  API and the relay to it. It holds made-up records only, keeps them between restarts and opens no
  network port. `status`, `stop`, `add` and `remove` go with it. Nothing outside of a workstation can
  have a vault yet.
- Once the vault has confirmed the scope of a case, the relay asks it which of the sources belong to the
  organization. A personal workspace shows evidence when every source of the case is its own. Before, it
  showed none in any case. Migration 0029 keeps the answers, and the database accepts no other word for a
  source. In all other organizations nothing changes.
- **`scope_confirmed` of the customer API means more in a personal workspace.** Its form is the same. It is
  `true` only when the vault has confirmed the sources as well, so a client that shows "not confirmed yet"
  for `false` needs no change.
- A case that is opened before its organization was added to the vault waits. The relay asks again once a day,
  when it starts and after each change of the scope of the case. It logs `evidence.organization_not_enrolled`.
  Before, the relay took this for a disagreement, and a person had to let the case go on (DC-EVD-044).

### The vault confirms the sources of a case (evidence access 1.1)

- A new operation of the access contract, `case_scope.confirm_sources`: for each source of a
  registered case scope the vault says whether a collector of this organization was ever enrolled
  with it. Suspended, revoked and replaced enrollments count
  ([ADR-0057](docs/adr/ADR-0057-confirming-the-sources-of-a-case.md)).
- The answer belongs to one version of the scope and releases no evidence. A source of another
  organization is answered like one that nobody has.
- `forge-accessd` and `forge-evidence access` serve it. The files of a vault do not change, and a
  vault that exists already answers for its earlier enrollments too.
- Request and response schemas 1.1. No document of version 1.0 changes, and a vault of version 1.0
  refuses the operation as unsupported.
- For development with made-up data only. What ran is in the
  [evidence record](docs/evidence/phase-2b/README.md#19-confirming-the-sources-of-a-case).

### Status pages: what is accepted for development only (2026-12-28)

- [One table](docs/planning/current.md#accepted-for-development-only) says for 2A, 2B, 3A, 3B, 3C and 4A
  when each was accepted, for which commit, and what is missing. The other status pages point to it.
  Several of them still said that 2A, 2B, 3A, 3B and 4A were not accepted.
- The acceptance is for development with made-up data. It covers neither staging nor production, and it
  does not pass the gate of Phase 2 or of Phase 3.

### Phase 3D-4: the customer app passes on plain addresses only

- The server of `apps/web` passes on a path under `/api` only when each part of it is plain: letters,
  digits, `_`, `-`, `~` and single dots inside. An encoded slash, an encoded dot or a backslash is not
  found here and reaches no API. Every address of the customer contract still passes.

### Phase 3E-4, first slice: staff sign-in in the staff console

- The integrated build of `apps/admin` asks the administration API who is signed in. Without a
  session it offers the staff sign-in and leads back to the same page. Without an answer it says that
  the console cannot be reached, and does not call the person signed out.
- With a session it draws the console with the person's name, roles and the pages those roles list.
  No page reads its data yet. Each says whether its service is not connected or not built, and shows
  no figure and no control.
- Signing out ends the session with one request, then opens the identity provider's page when the API
  names one. If nothing confirms it, the console says that the person may still be signed in.
- `/auth/sign-in` explains why a sign-in failed, and `/auth/signed-out` works without a session.
- The console's server passes on `/admin/v1` and nothing else, and only paths of plain segments: no
  encoded slash or dot reaches the API. `pnpm build` stops without `AF_ADMIN_API_ORIGIN`. The
  fixture preview passes on nothing.
- The sign-in pages no longer promise a passkey at every sign-in: the staff realm also accepts a code
  from an authenticator app.

### The limits of Phases 3A and 3B, measured on main (2026-12-28)

- Speed, start and memory of the customer API are within their limits, also for a list of evidence from the
  real vault process, which only a test reads so far. At rest the API needs about 40 % more memory than on
  2026-12-21. The results and what they do not show are on the pages of
  [3A](docs/evidence/phase-3a/acceptance.md#measured-on-main-2026-12-28) and
  [3B](docs/evidence/phase-3b/README.md#measurements).
- [A table](services/api-gateway/migrations/README.md#which-older-tables-a-migration-locks) names the older
  tables that each migration locks. The headers of 19 files do not name all of them, or are wrong about them.

### Phase 3D-4, twentieth slice: clearer questions about cases

- Changing somebody's role to lead, or from lead to another role, is asked first. On some systems one
  arrow key on the role list already chooses, and it was sent at once. The other roles still apply at
  once, and adding a person still has its own button. Cancel puts the focus back on the control that
  asked.
- The questions in a case's list of people, removing somebody too, have the full width of the row. On
  a phone they were a narrow column, and words and a button stuck out of the box.
- The dialogs that ask for a handover, approve one or reject one show the case's title and its ID.
  Without a title from the API they say so and show the ID.

### Every question to the vault is on record before it is asked (2026-12-28)

- The relay writes down each question about the scope of a case before the vault hears of it, and the answer
  afterwards, also when a comparison finds nothing new. The customer API does the same when it tells the vault
  that nobody knows how a release ended. Before, a try was lost when the process was stopped, or its database
  was away, before the answer was written down.
- A try without an end says that nobody knows how it ended. One that never reached the vault says so, with the
  reason. What cannot be written down is not asked.
- Migration 0028 adds two tables and gives every older try its row. Stop the customer API and the relay before
  it runs: those of the former release cannot write down an answer afterwards. **No real vault is connected.**
- Corrected: when the vault refused an organization, the API went on asking for it and the staff console showed
  the vault as working. Only the time of the last verification counted, and the vault keeps giving that. The API
  now reads only for organizations that the vault calls ready. The vault refused every such request, so nothing
  was released.

### Phase 2C, second part: the provenance graph and the timeline (in progress)

- `native/provenance-engine` makes a graph and a timeline from the records of a checked bundle
  ([ADR-0055](docs/adr/ADR-0055-provenance-graph-and-timeline.md)). Each relation says how far it is
  established and by which records. Closeness in time never makes one. The timeline says which order is
  proven and marks what is not.
- `forge-evidence-verify graph` and `timeline` write the two documents after the same checks as `verify`,
  with the verdict as their exit status. Contracts: `provenance-graph.v1` and `timeline.v1`.
- The first test run found a fault in the graph, which is corrected. All native tests pass on macOS arm64 and, in the hosted jobs, on Linux x86-64: [the evidence record](docs/evidence/phase-2c/README.md), sections 5 and 7.

### The vault hears what each case may look at (2026-12-26)

- The relay tells the evidence vault every revision of the scope of a case, in order, with a key of its own.
  Until the vault has confirmed the newest one, no evidence is read for the case. **No real vault is
  connected**; this is tested against a made-up one.
- Both sides are compared once a day and when the relay starts. When they disagree, the case stops and the
  log has `security.evidence_scope_differs`. Nothing is repaired by itself: the
  [operations page](docs/operations/control-plane-operations.md#cases-on-which-the-evidence-vault-disagrees)
  says how a person goes on.
- Each try that the vault refused, or whose end nobody knows, stays on record with its number and its code,
  also when the vault has no record of it. A try is lost when the relay is stopped, or its database is away,
  before that is written down. Until that is closed, only a throwaway vault of a test may be connected.
- A case for which the relay cannot prepare a request waits, longer each time, and holds up no other one. The
  log has `evidence.scope_not_prepared`.
- Two new settings, `EVIDENCE_RELAY_SERVICE_ID` and `EVIDENCE_RELAY_KEY_FILE`; the relay now reads the
  other `EVIDENCE_*` settings of the vault too. Migration 0027.

### Phase 2B: a vault process that stays open

- `forge-accessd` opens a development vault once, verifies it in full and then answers signed
  access requests over a local socket. The command `forge-evidence access` reads every log of the
  tenant for each request, and that time grows with the vault. How fast the new process is has not
  been measured yet.
- It serves the seven operations of the access contract and nothing else, with the same checks and
  the same custody records as the command. It has no network address and serves one local user.
- It refuses when it cannot show that the files are still the ones it verified.
- The time limit of `forge-evidence access` now covers the opening of the vault as well, and the
  custody record of a late answer says whether the answer had left.
- `forge-ingestd` no longer waits for the log of refusals without a tenant. Up to 256 such refusals
  wait in memory, and a program that is killed loses them.
- For development with made-up data only. A real loss of power is not demonstrated. The
  [evidence record](docs/evidence/phase-2b/README.md#18-the-vault-process-that-stays-open-forge-accessd)
  has every run, also the ones that failed and what has not run.

### Phase 3D-4, nineteenth slice: opening, closing and changing a case

- `/{org}/investigations/new` opens a case with a title, a purpose, its evidence sources and an
  optional period. Opening one does not put a person in it, so somebody who cannot read the case
  afterwards is told that it is open and who adds people. The menu links Investigations for those who
  may open a case, too.
- A case can be closed with a reason. Its scope can be changed with a reason, against the revision
  that was read; after somebody else's change the page reads the newer scope and keeps the person's
  own edits. A limit to single records is kept and said, since the page cannot change it yet.
- People can be added to a case, given another role and removed. Nobody can add themselves or change
  their own role. Removing the last lead says what follows.
- Each control appears only when the case's own permissions allow it. Changing the scope or the
  people asks for a second factor before anything is typed, unless one is recent.
- Not in the app yet: choosing sources from a list, limiting a case to single records, renaming a
  case and the history of its scope.

### Phase 3D-4, eighteenth slice: old cases from a personal workspace

- Investigations also lists the cases that reach back into the time when the organization was
  somebody's personal workspace, for those the API lets read them. They are closed to everybody.
- The person whose workspace it was can ask to open one, with a lead and a reason. An owner can ask
  once that person has left; before, the refusal says why.
- A security administrator who neither asked nor would lead the case can approve or reject.
- A title is shown only when the API gives it. The page says when nobody can approve.

### Phase 2C, first parts: the offline verifier, the alteration suite and signing in the collector (2026-12-26)

- `forge-evidence-verify` reads one export bundle and one trust file and says `pass`, `fail` or
  `incomplete`. It opens no connection, reads no clock, uses no model and does not link the vault
  ([ADR-0053](docs/adr/ADR-0053-offline-verifier-and-trust-file.md)). On an untouched export of the
  development vault it passes only with `--allow-warnings`.
- The trust file (`trust.v1`) says which keys the reader trusts, the expected tenant, any pinned
  checkpoints and, where the reader knows it, the hash of the expected export. The registry of reason
  codes has 17 more codes at its end, 66 in all; ADR-0025 gives the new number.
- A suite of 55 cases, with the expected verdict and reasons of each. Three cases are listed as not
  detected: a vault that signs changed statements of its own in both of its ledgers, and two ways in
  which the holder of the export key alone leaves the newest records off. These two are found when the
  trust file names the expected export.
- The collector can sign evidence batches with a key of its own and write them as files. Sending them
  signed over the network is blocked until a transport version carries a signature.
- Tested on macOS arm64, and on Linux x86-64 in the hosted jobs. The end-to-end run in the lab is not
  part of this. What ran and what did not: [the evidence record](docs/evidence/phase-2c/README.md).

### Phase 3D-4, seventeenth slice: Investigations in the live app

- `/{org}/investigations` lists the cases a person may read, from the API, with their own role in
  each. It was "Not available yet" before. The sidebar links it for people who may read a case.
- A case shows its scope (purpose, evidence sources, period, records) and the people in it. A case
  that does not exist and one the person may not read give the same answer.
- A closed case can be reopened by those the API allows, with a reason. A second factor and a plan
  without room are explained.
- Evidence, the timeline and custody still wait for the evidence vault. The page says so, says that
  this does not mean there is none, and sends no request for them.
- Opening, renaming and closing a case, changing its scope and its people are not in the app yet.

### Phase 3D-4, sixteenth slice: leaving an organization in the live app

- Settings → Account's Leave now says "You left <name>" once the server has agreed. Before, the row
  only disappeared. An owner has to invite the person again for them to return.
- Leaving the organization whose page is open behind the Settings dialog goes to the organization
  choice, because that page can no longer be read.
- The leave action is now tested: the question before anything is sent, the request, the last
  owner's refusal and the personal workspace, which has no Leave.

### The file of an approved export belongs to the Phase 2C gate

- Prompts 03, 04 and 02c and the register (DC-EVD-035) say that the file of an approved evidence
  export is checked at the Phase 2C gate, because it needs that phase's export primitive and offline
  verifier. Asking for an export and the approval by a different person stay in the Phase 3 gate.
- Nothing changes in the API: it makes no export file, and a test shows it. Documents only.

### The staff can see how the evidence vault is (2026-12-26)

- `getEvidenceHealth` and the list of services now say whether the evidence vault is `working`,
  `degraded` or `down`, instead of `not_connected` in every case. Two new members in the answer:
  how many organizations nobody has verified lately, and how many questions about evidence got no
  answer in the last 24 hours. No organization, case or person is named.
- **No real vault is connected**, and without one the answer is `not_connected` as before. Tested with
  a made-up vault. Migration 0026.

### Phase 3D-4, fifteenth slice: pages that are not available yet, in the live app

- The preview has workspace pages at seventeen addresses that no service provides yet: tasks,
  conversations, agents, artifacts, plugins, repositories, code changes, reviews, tests,
  environments, findings, investigations, evidence, timeline, deployments, logs and monitoring. In
  the live app each now opens in the organization's frame with "Not available yet". The page says
  what it will show and what has to be connected first, and links to Projects. It has no sample
  rows and no control that would do nothing.
- Evidence, investigations and timeline wait for the evidence vault's connection. Until then they
  show nothing from the vault, not even an empty list. Environments points to each project's own
  environments, which work now.
- Records below these addresses (a task, an evidence item) and any other address stay not found.
  The sidebar still links only the pages that work.

### Phase 3D-4, fourteenth slice: Recent activity in the live app

- `/{org}/activity` shows the organization's audit trail, newest first, to a role with
  `audit.read`: owners, admins, security admins and auditors. The sidebar links it only for them;
  others see a refusal, and nothing is read.
- Filters by type (the part of an action before the dot) and outcome, as the contract takes them,
  with cursor paging. Each row says who acted and what, or what was refused and why. An action
  the app does not know is shown by its name, and a missing name is said plainly.
- Each entry's own record (target, decision, correlation, hash and details) opens in place. Rows
  link nowhere, because most of what they name has no page yet.
- "Is the chain consistent?" asks the server to recompute the hash chain and shows its answer:
  consistent, with the head to note for a later check; not consistent at an entry; or consistent so
  far, with an offer to go on. The page says what this shows and what it does not: a consistent
  chain shows that no entry was changed without changing every later one, and whether the trail as
  a whole was replaced can be seen only against a head noted earlier.
- "Check from a head you noted" sends a noted entry number and hash as `after` and `after_hash`. If
  the server refuses that head at its own number, the page says the head is not in the trail.
  Otherwise it says the head still has the same hash and the entries after it follow from it.
  Nothing is kept in the browser.
- The preview's free-text search, project filter and task, review, test, deployment and finding
  types are not drawn: the API has no text search, and those have no service yet.

### Phase 3D-4, thirteenth slice: Settings → API Access in the live app

- On an organization's page, Settings → API Access opens with `service_identity.read` and lists
  the organization's service identities: kind, client ID, credential, when it was issued, its
  actions and its status.
- With `service_identity.manage`, a new key gets a name, a kind and its actions, exactly the
  contract's lists. It has either a client secret or the program's own public key (EC P-256), and a
  pasted private key is refused before anything is sent. The answer is shown once: the secret is
  kept only in the panel's memory until it is dismissed. A repeated request says the secret was
  already shown, and a key-based identity never has one.
- Rotating a credential and disabling an identity each ask first. A rotation shows the new client ID
  once, and a disabled identity stays listed. The key policy has no source on the server, so it is
  not drawn.

### Phase 3D-4, twelfth slice: Settings → Usage in the live app

- On an organization's page, Settings → Usage opens with `entitlement.read`. It shows what
  `GET /api/v1/orgs/{org_id}/entitlements` sends, in the approved groups: This period for metered
  items (there are none yet), Included in your plan for seats, projects, service identities and
  cases, and Breakdown, marked Planned.
- Only a measured count is written as a number. Unknown or unavailable usage never reads as zero,
  and an unknown limit never reads as none or unlimited. A count over its limit is said. There are
  no sample figures and no amounts.

### Phase 3D-4, eleventh slice: Settings → General in the live app

- On an organization's page, Settings → General opens with `setting.read`. It shows the
  organization's settings from `GET /api/v1/orgs/{org_id}/settings` in the approved groups:
  Organization defaults (invitation expiry) and Security policy (who needs a second factor, the
  longest session, idle sign-out, and how long a second factor counts as fresh).
- Limits, units, defaults, descriptions, who may change each setting and whether it is locked come
  from the server's items. A key the app has no words for is still shown, by its key.
- One Save sends each changed setting with `PUT …/settings/{key}` against that setting's own
  revision. A value outside the server's limits is not sent. A value looser than the platform allows
  (`exceeds_restriction`) is reported beside its setting. Another administrator's save (412) offers
  the latest values. A security change that needs a recent second factor offers that sign-in, and
  the change is not sent. "Use inherited value" goes back to the platform's value.
- The workspace type and the Always on list are not drawn in the live app, and Settings search
  leaves them out.

### Phase 4A: the runtime broker, its worker and two backends (2026-12-25)

- `services/sandbox-manager`, the first Go code of the platform: a broker that starts, stops, resumes and
  cleans up runs in workspaces, a worker that carries them out, and `runtimectl` for trying it by hand. The
  broker stores every step before it acts. After a crash or a lost connection it asks the worker what
  happened, and it never starts a program a second time to find out.
- **Nothing is isolated yet.** The local backend starts ordinary programs with the rights of the user. It
  takes trusted, synthetic work only, somebody has to name it, and the broker refuses every environment but
  `dev` and `test`. Containers come with Phase 4C.
- `packages/protobuf` and `packages/contracts/runtime`: the contracts between broker, worker and callers, and
  the formats of the runtime events. One suite of tests is put to every backend.
- A run whose program nobody can reach after a crash is shown as unknown and needing attention, never as
  stopped or finished, and its workspace is blocked. A time limit that also works then, and a way for a
  person to settle such a run, are required for Phase 4B.
- Two corrections after the merge: a run no longer starts when its decision ends while the broker waits for
  the database, and a run that has waited for a long time no longer fails at the first short break of the
  connection to its backend.
- It is merged and not accepted. It does not run against the shared development database and NATS yet, and
  it was not run on ARM64 Linux. [Results and limits](docs/planning/handoffs/2026-12-24-phase-4a-backend-contract.md),
  [ADR-0051](docs/adr/ADR-0051-runtime-rpc-and-module-layout.md) (Proposed).

### Traceability of Phase 2A: vetted cryptography and named tests (2026-12-26)

- Records only. The row of NFR-SEC-002 names the Phase 2A code, the tests of the key and signature rules and
  a dependency review: OpenSSL is the only cryptographic library in `native/evidence-integrity`, with no
  hand-written primitive. Its Phase 2A part is In progress; keys in production come later.
- The rows of FR-FOR-001, NFR-FOR-001 and FR-EVD-004 name their tests.
- FR-PRV-001 stays Planned and says what exists for evidence: a raw reference needs authorization, and
  the development vault always writes null. The platform-wide default was not part of Phase 2A.
- The coverage table counts the 2A rows by status: 4 Implemented, 7 In progress, 2 Planned.

### The API's side of the vault connection (2026-12-25)

- The customer API can ask an evidence vault: one signed request, one answer, and nothing is shown
  without the vault's custody record and the API's own record of the outcome. **No real vault is
  connected.** It is tested against a made-up one, and by default the settings name none.
- A vault that is slow, busy, stopped or not verified for more than 26 hours ends in the same clear
  refusal, 503 `evidence.store_unavailable`. A call is ended after 8 seconds and never repeated.
- When nobody knows how a release ended, the record says so, and a job tells the vault.
- `pnpm evidence:keys` makes the keys for a workstation. Six new settings, `EVIDENCE_*`; with those of
  staging or production the API refuses to start when they name a vault. Migration 0025.
  [ADR-0052](docs/adr/ADR-0052-reading-evidence-through-the-vault.md) has the decisions and what is
  still missing.

### Two more tests of the evidence vault, and the records of Phase 2A (2026-12-25)

- Tests only. A value that stands in for "unknown" is refused when evidence arrives, and a source cannot put
  a reference to raw evidence into a record of the vault.
- The records of Phase 2A said that nothing checks this at ingestion yet. They now say what Phase 2B does.
- The register entries DC-EVD-010, 012, 014 and 015 say the same. The custody of production keys (OD-07), and
  with it DC-ADM-005, is due before production instead of before the 2A gate; it does not block development.

### Phase 3D-4, tenth slice: the workspace frame and Projects in the live app

- Every page under `/{org}` shares the workspace frame of the approved design: the sidebar and the
  top bar stay while the pages change. The sidebar has Projects, the organization's active projects
  and the account menu; the other entries arrive with the services behind them.
- `/{org}` is the start page: the organization's status, the platform's notices, then its projects
  or the first steps. Connecting a repository and describing a task are marked Planned.
- `/{org}/projects` lists the projects the person can see, with search and status through the API
  and further pages on request. `/{org}/projects/new` creates one, private by default, with one
  `Idempotency-Key` per body; a taken or reserved address is said at its field.
- `/{org}/projects/{address}` is a project: its details, changes with `If-Match`, archive and
  restore, the people with a project role and the environments, each following the project's own
  `permissions`. A project somebody may not see shows the same page as one that does not exist.
  An archived project is read-only. Environment health, address and region say "not available
  yet", never sample values. Repositories, tasks, changes, tests and deployments are marked Planned.
- Project addresses are in the links, as in the server's e-mails; `new` is reserved for the form.
- The reserved addresses are the contract's list, the same one the API checks. The account menu's
  "Switch organization" leaves out an organization at such an address, which can't open here; the
  page for choosing one lists it with a note.

### Three more cases of a staff reset (2026-12-25)

- Tests only. `live/staff.test.ts` now also covers a setup link that nobody had opened before the
  reset, a reset of the first owner and of an owner whom a recovery appointed, and a sign-in with a
  device code. It tries 20 ways of somebody else, first without a reset, where every one has to lead
  in, and then after a reset, where none did.
- The [evidence of Phase 3C](docs/evidence/phase-3c/README.md#the-complete-run-on-main) has the
  complete run and the clean first start on `main` with both resets.

### Phase 5A.1: the policy engine, a library that nothing calls yet (2026-12-25)

- `@agentforge/policy-engine` judges one exact call of an agent by reviewed rules: it may happen, somebody
  has to agree first, or it is denied. It reads no database, no network and no clock. **It enforces nothing
  yet**: storing decisions, asking people and carrying calls out come with 5A.2 to 5A.4.
- `packages/contracts/policy`: the format of a bundle of rules, the format of a decision and the
  platform's 21 default rules, all drafts. No rule means no, a denial always wins, and an organization can
  only make things stricter.
- Each call gets a fingerprint (SHA-256 over canonical JSON) to which an approval will be bound. Test
  vectors stand beside the contract.
- Who may agree to what, and the lists of protected files and of files with secrets, are provisional until
  the owner decides. For a push, an installation or a protected file, a person may agree alone, which is less
  than the approved documents ask for ([ADR-0049](docs/adr/ADR-0049-policy-rules-and-evaluation.md)). New dependency for
  tests only: fast-check 5.0.1 (MIT).
- A test of the library failed by chance in about one of five runs. It now tries the same made-up calls
  every time, and new ones with `THOROUGH` above 1. The
  [evidence page](docs/evidence/phase-5a1/README.md#a-test-that-could-fail-by-chance) has the numbers.
- Its speed tests failed twice on a busy hosted computer. They now count the time in which a processor worked
  for them, with the same limits. `pnpm measure` still goes by the clock. The
  [evidence page](docs/evidence/phase-5a1/README.md#a-speed-test-that-failed-on-a-busy-computer) says what
  they find and what they do not.

### Addresses that AgentForge uses itself (2026-12-24)

- The API refuses `account`, `api` and `auth` as the address of an organization and `new` as the
  address of a project, with 409 `resource.conflict` and the new reason `address_reserved`. The web
  app has pages of its own there.
- The list is [one file in the contracts](packages/contracts/addresses/reserved.v1.json).
- An organization or project that already has such an address keeps it. The
  [operations page](docs/operations/control-plane-operations.md#addresses-that-agentforge-uses-itself)
  says how to find one. No migration.
- The web app reads the same file, so its own checks and the API's agree. It shows
  `address_reserved` at the address field ("This address is reserved"), apart from an address that
  is taken. An organization that already has such an address is listed in the chooser without a
  link, with a note that it can't open here until it has a new one. The root no longer opens it
  as the last organization.

### Phase 3D-4, ninth slice: People, teams, in the live app

- People › Teams lists the organization's teams from `GET /api/v1/orgs/{org_id}/teams`, with their
  member counts and further pages by cursor. A team groups members and gives no rights of its own.
  With `team.manage`, a name and an optional description create one (`POST`, with an
  `Idempotency-Key` kept only while the API says the same request may be tried again); a taken
  name is shown at its field.
- A team's page lists its members. With `team.manage` a member can be removed, and one chosen from
  the organization's members added (`PUT`, which changes nothing when repeated). The choice reads
  at most five pages of 100 members and says so when there are more. Renaming and deleting a team
  are not offered yet.
- Without `team.read` the group says the role doesn't include teams. Nothing in People is shown as
  Planned any more.

### Phase 3D-4, eighth slice: People, invitations, in the live app

- People › Invitations lists the organization's invitations from
  `GET /api/v1/orgs/{org_id}/invitations`, the pending ones or all of them, with further pages by
  cursor. Each shows the address, role, who invited, when a pending one expires as the API gives
  it, its status and what the API knows of the email (queued, sent, not delivered). A failed read
  shows the API's refusal, never an empty list.
- With `invitation.manage`, an address and a role send an invitation (`POST`, with an
  `Idempotency-Key` kept only while the API says the same request may be tried again). Resend, on a
  pending or expired invitation, issues a new link and the former one stops working; Revoke asks
  first. The API sends every email and decides seats, members and duplicates; the page says what it
  answered.
- Without `invitation.read` the group says the role doesn't include invitations.

### Phase 3D-4, seventh slice: People, members, in the live app

- On an organization's page, Settings sits in that organization once the membership is read and
  the organization is active. Its sections open from the membership's `permissions`, as the API
  lists them, never from a role name: People needs `member.read`. Sections the live app does not
  have yet say so. Everywhere else the dialog keeps the person's own sections.
- People lists the members from `GET /api/v1/orgs/{org_id}/members`: search by name or address
  (after typing pauses, or on Enter), a role filter, and further pages by cursor. A failed read
  shows the API's refusal, never an empty list. Teams and invitations are planned there.
- A member's page shows when they joined, their teams and their role. With `member.manage`, the
  role can be changed after a confirmation, against the revision read (`If-Match`), and the member
  removed. The API's refusals are shown as it gives them: the last owner, a role above one's own,
  a second factor first. One's own role can't be changed here, and leaving is in Account.
- The role descriptions are written from the permission matrix, and a unit test holds them to it.
- The organization page links to People when the membership may read members.
- `SearchBox`, `FilterSelect` and `NoResults` move to `components/workspace/controls.tsx`, which
  imports no preview code, and are re-exported unchanged.

### Resetting a customer leaves nothing of the former account (2026-12-24)

- A customer who is reset gets a new account at Keycloak with their name and address. The one from
  before is deleted, and with it the password, the second factors, the connected Google and GitHub
  accounts, every session and every open page or link. In AgentForge they stay the same person.
- Nobody can sign in to the account from the decision until the work is done, also if it fails
  halfway. If somebody put another address on the account in the meantime, the work stops and says
  so (`address_changed`).
- The customer gets an email that says what was removed and how to come back. "Forgot password?"
  then takes two messages, because nobody has confirmed the address of the new account yet.
- An address that somebody asked for before the reset and did not confirm is not taken over to the
  new account. Keycloak would have offered it at the next sign-in.
- Somebody who is reinstated while a reset is not done, or after it failed, is no longer told that
  they can sign in.
- A disabled customer can be reset and stays disabled. Before, that was refused
  (`account_disabled`).
- Migration 0024. With it the staff console's API can also read since when a customer's sign-ins
  count, so that no later decision opens an account that a reset has closed. The contracts have no
  new operation, field or error code.
- The [operations page](docs/operations/control-plane-operations.md#a-customers-account) says what to
  do when the address on the account is not the customer's any more.

### Phase 3D-4: dot segments and odd separators in a return address

- A return address after sign-in is refused when a segment of its path is `.` or `..`, with `%2e`
  counted as a dot in any letter case, as a browser reads them. A browser resolves such a path
  before it asks for the page, so `/x/../auth/sign-in` was the sign-in page and could loop sign-in.
  Dots inside a segment, and in the query, are not affected.
- It is also refused when its path has an encoded slash or backslash (`%2f`, `%5c`, any case) or a
  double slash, which no workspace path needs and a server or browser may read as a separator. The
  query keeps its own encoding.
- The tests cover encoded dots and slashes, backslashes, double slashes, full addresses to other
  sites and other schemes.

### Phase 2B: the development evidence vault (not accepted, for synthetic data only)

`native/forge-forensics` stores evidence on one development machine. Its limits come first in its
[README](native/forge-forensics/README.md); results and what was not tested are in
[the Phase 2B evidence record](docs/evidence/phase-2b/README.md).

- **Storage.** Append-only chained logs, objects named by their hash, signed checkpoints with local
  anchors, and recovery after a stop at any file operation. Nothing is acknowledged before it is
  flushed.
- **Ingestion.** `forge-ingestd` takes batches of transport 1.0 over TLS 1.3 on loopback;
  `forge-evidence ingest` takes signed batches from files. Every refusal has a reason and a record.
- **Custody and access.** Cases with scope versions, holds, retention that never deletes by itself,
  disposition with a tombstone, and queries and signed access requests that release nothing without a
  custody record.
  The time limit of an access call counts from the receipt of the request, so it includes the time to
  open the tenant's logs. `forge-evidence access --time-limit-seconds` sets it, from 1 to 30 seconds;
  another value is refused and never adjusted. The wait for a lock ends with the limit.
- **Export.** Signed bundles of a case, redacted by default, that verify with the Phase 2A library.
  The defaults are approved for controlled development only. The custody records in a bundle are not
  redacted.
- **Contract.** `export-manifest` 1.1: a full export names each batch whose original it withholds
  (`batch_ids`, optional). Version 1.0 only counted them, and its snapshot is unchanged. A manifest
  that names withheld batches needs a 1.1 reader: the released 1.0 schema does not pass it.
  `export-manifest` 1.2, after the independent review: a manifest says which parts of the bundle no
  redaction touched (`not_redacted`: the custody records and the manifest's own names) and which
  minor version it was written to (`schema_minor`). Both are optional, the snapshots of 1.0 and 1.1
  are unchanged, and their vectors keep their bytes. The vault writes both into every manifest, so a
  bundle written from now on needs a 1.2 reader; the released 1.0 and 1.1 schemas do not pass it.
  `forge-evidence export` warns at every export that these parts are not redacted. For development
  with synthetic data only.
- **After the independent review (2026-12-24).** The ingestion service no longer waits 5 seconds for
  the lock of a tenant that another program holds: a batch or a HELLO waits a quarter of a second
  and is then told to come back, and the upkeep between batches tries once. Before, one held lock
  kept the collectors of every tenant waiting. A tenant whose lock is held while the service starts
  is no longer blocked until the next start: it is opened by its next batch or the next round of
  upkeep. ADR-0040 was corrected in three places: what a late access call leaves on record, which
  reader a 1.1 manifest needs, and that registering a new case reads the custody ledger of every
  tenant. `forge-ingestd` refuses to serve a vault that was made with `--process-crash-only` unless
  it is started with `--serve-process-crash-only`: such a vault does not flush against a loss of
  power, and a collector deletes what the service calls durable. A hold keeps every batch it
  protects when its case is narrowed, closed or revoked; a test now shows it. The service's log
  says once that a vault or a tenant is full, and once that it is over: a collector is only told
  `storage_unavailable`. A session no longer waits for ever when a job of the writer ends by an
  exception: it ends with an error, and the collector sends the batch again.
- **After the second check (2026-12-25).** A session no longer waits for ever for the answer to its
  HELLO when that job of the writer ends by an exception: it ends with an error, and the collector
  comes back. A program that starts gives the lock of the log of refusals without a tenant back
  before it opens the tenants. Tests now hold what a tenant gets that is opened after the start:
  recovery, the flushes before an answer, and closing when its files are damaged.
- **Tools.** `forge-evidence` with 22 commands, a synthetic test client, a benchmark and a fuzz harness.
- **Kill test.** `native/forge-forensics/tests/kill/kill_points.py` ends the real ingestion service with
  SIGKILL at seeded random points and follows every answered batch in the ledger file. It shows what
  survives the kill of a process, not a loss of power.
- **Tests after deliberate mistakes.** 83 chosen mistakes were put into ingestion, the object store,
  the logs, recovery, placement and the service, one at a time in a throwaway copy. The suite did not
  notice 2 in a first pass and 16 in the whole campaign. Fifteen tests were added, for all but one of
  these; none showed a defect of the product. The test file system can now leave a file usable after
  a failed flush, as a real disk does.
- **Measured on one Mac, no capacity claim.** With the full flush the vault stored 1,500 to 2,000
  records per second in batches of 100, at 100, 1,000 and 10,000 batches. The time to open a tenant
  grows in step with its batches: 0.2 s, 1.8 s and 18 s, and a query takes twice as long. A vault with
  the default quota of 2 GiB holds about 6,100 such batches; then it refuses and removes nothing.
- `forge-ingestd` answers only in the published meaning of transport 1.0. Three wider answers exist
  behind an option, for compatibility tests only (ADR-0040, section 14).
- The sensor's TLS layer can name the key of a peer's certificate, which the vault compares with the
  enrolled one.

### A reset of a member of staff (2026-12-24)

- Whoever is reset gets a new account at Keycloak, and the one from before is deleted. Before, the
  account stayed, and a page of Keycloak that was still open could add something to it afterwards.
  Roles and history stay with the person, and the audit trail names both accounts.
- Nobody can sign in as this person between the decision and the work at Keycloak.
- It works for somebody who is suspended as well. They get their link when they are reinstated.
- A setup link explains a new passkey only once somebody has followed it. Any other new passkey is
  reported, and the person gets an email.
- Work at Keycloak that failed can be decided again. The console refused that before.
- No migration, and no change to a request or an answer.

### Phase 3D-4, sixth slice: the invitation link in the live app

- `/auth/invitation` is the page an invitation's email links to (`#token=…`). The token is read
  from the fragment, removed from the address bar at once, kept in memory for the page load and
  sent once, in the body of `POST /api/v1/invitations/lookup`. Every link that can't be used shows
  the same state, without a reason.
- Signed out, the page offers "Sign in to accept" and creating an account. The API remembers the
  invitation in a short-lived cookie, and the root opens `/auth/invitation` again when
  `GET /api/v1/invitations/pending` finds it, so the person returns to it after signing in.
- Signed in, it says when the invitation is for another address or the person is already a
  member, asks for a confirmed address, and accepts or declines by the invitation's ID. Accepting
  remembers the organization and opens it.

### Corrections after the security review of the platform administration (2026-12-24)

An independent review of Phase 3C named fourteen points. They and what became of each are in the
[evidence](docs/evidence/phase-3c/README.md#the-security-review). In short:

- Staff: only a link adds a first passkey, and without a passkey a password opens nothing. Keycloak's
  own applications are switched off for them, and they cannot change the name that a customer sees.
  A second link waits until the first one is over, and a passkey that no link and no visit from the
  console explains is reported.
- First owner: the setup token is for one named person (`pnpm admin:bootstrap prepare --person`).
- Recovery: one contact at least is somebody outside of the staff. Another key or other contacts are
  written down, and the staff and the former contacts get an email.
- Support: a ticket ends with an idle session. The database compares an emergency access with every
  part of its approval, and a customer whom no message can reach is a finding.
- Nobody closes a finding about themselves, and a warning gets through however many messages were
  sent before it.
- The administration's contract has one more kind of finding, `customer_not_told`. The customers'
  contract did not change. Migration 0023, two more emails.
- After updating, run `pnpm setup:dev` once. Setup tokens for a first owner that were not used yet
  are worthless afterwards. For a first passkey on your machine there is
  `pnpm identity:setup-link <address>`; an authenticator app is still enough to sign in there.
- Required before staging: a recovery waits until somebody was told
  ([DC-ADM-011](docs/planning/deferred-capabilities.md#33-platform-administration-dc-adm)).
- The reviewer read the corrections as well and found all fourteen points closed. What was found on
  the way waits for a follow-up (DC-ADM-012 to DC-ADM-015). Until then the
  [operations page](docs/operations/control-plane-operations.md#when-an-account-or-a-link-is-in-the-wrong-hands)
  says what to do when an account or a setup link is in the wrong hands.

Beyond the review: Keycloak's account page says what to do when somebody disconnects their only way
to sign in, and Keycloak's applications for administrators are off in the customers' realm as well.
The results of the owner's second try with Google and GitHub are in the
[record of Phase 3B](docs/evidence/phase-3b/README.md#trying-google-and-github-for-real).

### Phase 3D-4, fifth slice: choosing and creating an organization in the live app

- `/auth/select-organization` lists the person's organizations from `GET /api/v1/me/organizations`
  and the invitations addressed to them, with Accept and Decline. Opening one remembers it with
  `PATCH /api/v1/me` (`last_organization_id`); that is a convenience, so the organization opens
  even if remembering fails. The personal workspace is created with
  `PUT /api/v1/me/personal-workspace` only when the person presses the button, and only from a
  confirmed address.
- `/auth/create-organization` creates one with `POST /api/v1/orgs` and an `Idempotency-Key` that is
  kept while the same name and address are sent again. A taken address is shown at its field; the
  addresses `auth`, `api` and `account` are refused before sending, because the app's own routes
  use them and the API does not refuse them yet
  ([DC-WEB-007](apps/web/docs/reserved-org-addresses.md)).
- `/{org}` is a first start page for an organization the person belongs to: its name, their role,
  the platform's notices (`GET /api/v1/notices`), "changes are paused", and a suspended or
  scheduled deletion state. An organization that does not exist and one of somebody else's show
  the same "Organization not found". Projects, people and the organization's settings are shown as
  Planned.
- The root opens the organization chosen last, or the choice. Signed-in pages carry Settings and
  signing out in their footer.
- The isolation test expects the preview's one-segment organization addresses to open the live
  organization page, with no sample text; deeper preview addresses stay not found.

### Phase 3D-4, fourth slice: the person's own Settings in the live app

- Signed in, the live root opens Settings (`?settings=`) with the person's own sections. Account:
  the profile from `GET /api/v1/me`, saved with `PATCH /api/v1/me` against the revision read
  (`If-Match`), the identity provider's changes (name, address, password) as links to
  `/api/v1/auth/login?action=…`, the organizations from `GET /api/v1/me/organizations` with Leave,
  and the invitations addressed to the person with Accept and Decline. Security & login: the second
  factor's actions and the sessions, with Revoke and Sign out everywhere else. Appearance: the four
  device preferences. Notifications is shown as Planned.
- A refusal shows what the API means: an ended session opens the session-expired page, a step-up
  offers the sign-in the server asks for, a list that can't be read never shows as empty.
- The Settings dialog's frame, sections, search and layout pieces are shared with the preview
  without its sample data. A unit test walks the live app's imports and fails if any reaches
  `src/preview`, `src/fixtures` or `src/data/preview`.
- An account action name inherited by every object (`?action=toString`) no longer makes the dialog
  throw.

### Phase 3D-4: the auth check of the return rule

- A return address after sign-in is refused when it is an auth page in any letter case, as
  `/api` already was, and no longer when it only starts with those letters: `/authors` is an
  organization's address and now comes back after sign-in.

### Phase 3D-4, third slice: sign-in and session in the live app

- The live app (a build without the sample preview) has its own sign-in, create account, signed-out,
  session-expired and access-denied pages (`*.live.tsx`). They show only the sign-in methods
  `GET /api/v1/auth/providers` names, as links to `/api/v1/auth/login`; credentials are entered only
  at the identity provider. The API's `?error=` words have their own messages.
- The root reads `GET /api/v1/auth/session`: signed out, it opens the sign-in page; signed in, it
  says who is signed in and offers signing out (`POST /api/v1/sessions/current/revoke`, then the
  identity provider's sign-out address when the API gives one). No organization data is shown yet.
- `build:integrated` now stops without `AF_WEB_API_ORIGIN`. The isolation test builds with an origin
  where nothing listens and checks the live pages for sample text as well.
- The signed-out layout, provider marks and return-address rule moved out of the preview's code,
  unchanged.

### Phase 3D-4, second slice: the browser's API client (no screen connected yet)

- `apps/web/src/api`: one client for the control-plane API through the `/api` proxy. Every change
  carries the session's CSRF token, which is kept in memory only; reads carry none. Nothing is
  cached and no redirect is followed.
- After 403 `auth.csrf_invalid` the client reads the session again and repeats the request once,
  with the same `Idempotency-Key`.
- An answer that is not a problem document, such as the proxy's plain-text 500, or no answer at all,
  shows the usual error state with no code. A bare 429 shows "wait".

### Status lines in CLAUDE.md, the evidence items of the Phase 3 gate, and the status matrix (2026-12-24)

- `CLAUDE.md`: the header status now says implementation is in progress and points to
  `docs/planning/implementation-status.md` and `docs/planning/current.md` for what is merged. The
  note in section 9A now says what has merged since the amendment (the 3C foundation, API only, and
  the first console screens as a preview on example data; neither accepted). No rule changed.
- Prompts 03 and 04: evidence timelines and verification reports belong to the 2C gate. They
  neither pass nor block the Phase 3 gate; its evidence part still needs 2B.
- `docs/planning/current.md`: the status matrix records the owner's decisions of 2026-12-24: 4A
  started, the review commit of the vault PR named, the 5A.1 entry exception approved, the 3D-4 order.

### Both APIs in Postman, example staff, and a guide for each web application (2026-12-24; PR #51, merge `c4b5c58`)

- Two generated Postman collections, one for customers and one for the platform's staff: a request
  for each of the 184 registered operations (178 endpoints and three health checks at each of the
  two APIs) and 32 workflows. The environment templates for local work, tests, staging and
  production hold no secret, and the production templates send nothing.
- `pnpm postman:test` runs both against an empty database and the running programs, then compares
  the registered routes with the contracts and the collections. 173 operations succeed there, 7 only
  with the synthetic evidence store, and 4 can only be refused. The Postman app and Newman were not
  run; a program of ours sends the requests. Hosted CI runs `pnpm postman:check` and the suite.
- `pnpm db:seed staff` gives the synthetic staff their roles in a local database.
- Guides for connecting [Forge Web](docs/api/customer-web-integration.md) and the
  [staff console](docs/api/staff-console-integration.md). No screen is connected by this change.
- The preview line of the e-mail about a recovery was reworded, and GitHub's sign-in button has the
  same border as Google's.

### Phase 3D-4, first slice: the same-origin API proxy, no screen connected yet (2026-12-24; PR #49, merge `51afb16`)

- `apps/web` can pass every request under `/api` on to the control-plane API named by the
  server-side `AF_WEB_API_ORIGIN`. The proxy exists only in a build without the sample preview;
  a preview build ignores the variable. Only an origin is accepted (plain http only for a loopback
  host), and an invalid value stops the build.
- `pnpm --filter @agentforge/web dev:integrated` runs the development server as the live app, with no
  preview route, on port 3200. `dev` stays the sample preview.
- `apps/web` depends on `@agentforge/sdk-typescript`; nothing uses it yet. No screen, session,
  CSRF or Content-Security-Policy change is part of this slice.

### Notification catalogue: EM-033 to EM-100 in the registry, as designs, not sent (2026-12-24; PR #47, merge `fddf3a1`)

- The e-mail registry (`packages/email/src/catalogue.v1.json`, version 1.1.0) now lists the 68 designed
  messages for billing, agent runs, code and tests, deployments, security and forensics, and summaries
  with status `design_only`. Nothing sends them, queues them or renders them: no template or example
  was added, and the runtime ignores the status.
- Where no approved document names the sending service, the owner is `undecided` (billing and
  summaries). Previews name no amount and no time limit. Each entry says which phase it waits for.
- `packages/notification-design/catalogue.v1.json` keeps the design fields; a test keeps its shared
  fields equal to the registry's.

### Three tests that failed now and then (2026-12-24; PR #50, merge `095fe42`)

- Two mistakes in tests: a helper collided with PostgreSQL's automatic statistics job (deadlock
  40P01), and a deliberate change to an audit digest could write the digit already there. The
  audit trail's own check had no gap.
- One weakness of Keycloak: it created a client of its own on the first sign-out in a new realm, and
  concurrent first sign-outs failed. The staff realm now brings that client, with every way of
  signing in to it switched off.
- New tests, with simulated providers, for signing out after Google or GitHub and for a sign-in that
  began on Keycloak's own account page.

### Corrections after the merge of Phase 3C (2026-12-23; PR #48, merge `67097ab`)

- Four minor findings of the security review: a change that names no required rights never runs on a
  right to look (no published operation was affected); a second open request for the same thing is
  refused, for an invitation of staff, an export of the audit trail, a notice or an emergency access;
  the staff session list shows only sessions that are still valid; and the database also checks the
  approvals for emergency access and role grants (migration `0022`).
- Two findings of the first start in a new clone: the very first staff sign-in on a new realm is no
  longer refused, and Ctrl+C ends the local programs without a false error.
- The cross-tenant check reads every customer-facing contract, so the five operations of the support
  contract are covered: 110 operations, 567 cross-tenant attempts, none without a test.
- **Phase 3 exit gate, run again on `67097ab`:** local complete run 26 of 26 steps and first start in
  a new clone 22 of 22, no test failed or skipped. Items 1 to 5 and 7 passed; items 6 and 8 stay
  Blocked by the evidence part (2B), and item 9 is partly done. The gate as a whole is not passed,
  and Phase 3 is not accepted.

### Phase 3D design work on preview data (2026-12-23; PR #42, merge `d2fb32c`)

Merged, not formally accepted. The owner gave visual acceptance of the design that the review gallery
shows; live 3D-4 integration is not authorized, and nothing here connects to a backend.

- Notifications (design draft): the catalogue v1 (EM-001 to EM-100), e-mail design tokens, the inbox
  Updates view and categories, and a development-only review gallery in `packages/notification-design`.
- Personal workspaces and old cases, states S1 to S10, plugins and connectors (connectors with no
  backend are labelled planned), and a sign-in design for connecting GitHub or Google.
- `packages/ui` Dialog acts only on its own `close` event, so closing a nested dialog no longer closes
  the outer one (regression test included).

### Phase 3C: platform administration foundation, API only (2026-12-23; PR #45, merge `8bb78c7`)

Merged, not formally accepted. The staff side of the control plane: its own entry point, realm,
database role and contract, with no graphical interface.

- Nine platform roles and one matrix that decides every staff request; action classes A to D with
  approvals, cooling-off and the end of single-operator mode; a fresh second factor for every change.
- One-time bootstrap of the first owner and a recovery signed outside the platform.
- Consent-based support access and emergency access, each scoped, expiring and recorded in the
  customer's trail; no standing access to customer content.
- Versioned platform configuration, notices and maintenance, and a hash-chained administrative audit
  trail with anchors.
- Results and limits: [the Phase 3C evidence record](docs/evidence/phase-3c/README.md).
- **Phase 3 exit gate** run on `8bb78c7`: hosted CI 17 of 17, local complete run 26 of 26 steps
  exit 0. Not passed: the five operations of the support contract have no per-operation
  cross-tenant test yet, and the evidence part is Blocked until the evidence vault (2B) is merged.
  The support operations are covered since PR #48; see the entry above.

### Phase 2B foundation: contracts and pure rules of the evidence vault (not a completed phase)

- **ADR-0040** is accepted for the development implementation of the evidence vault, under the
  conditions it lists. Acceptance for production is separate.
- **Transport codec in its own library.** `native/event-processing` holds the frame and message codec
  that the sensor and the later ingestion service share. Transport 1.0 is unchanged: same messages,
  fields, limits and vectors.
- **Access interface.** Schemas, registries and golden vectors for the signed access request and its
  seven operations, with case scopes and scope registration, in C++ and TypeScript.
- **Chained logs.** Schemas, registries and golden vectors for the evidence ledger, the custody ledger,
  the rejection log and the registry log, each with its own domain tags, and entries whose body an
  excerpt can leave out without breaking the chain.
- **Export bundle.** Manifest and proof schemas, the ledger excerpts and their rules.
- Three fuzz harnesses with replayed corpora. Results and limits are in
  [the Phase 2B evidence record](docs/evidence/phase-2b/README.md).

### Phase 2A: evidence envelope and integrity library (2026-12-22; PR #21, merge `cdbef49`)

A C++20 library, `native/evidence-integrity`, and versioned contracts for evidence that a source
signs and an investigator can check offline. A development baseline, not finally accepted. ADR-0024,
ADR-0025 and ADR-0026 are Proposed.

- **Canonical form and hashing:** the profile `agentforge-jcs-1` (RFC 8785 with stricter input and
  limits), SHA-256 with one framed tag per object type, and Merkle trees of the RFC 9162 shape
  (ADR-0024).
- **Signatures and keys:** Ed25519 through OpenSSL, key IDs bound to the algorithm, key records
  with purpose and owner, and verification policy v1 for submission and historical checks, with
  rotation, retirement and revocation (ADR-0025). Test keys only; production keys, key custody and
  the outside anchor are decided before production.
- **Envelope, chains and checkpoints:** evidence envelope schema 1.0, source records, per-stream
  record chains, signed batch manifests, signed checkpoints, a local development anchor that is
  never independent, and reports that say what a gap can and cannot mean (ADR-0026). The clock
  fields are provisional.
- **Checks:** golden and negative vectors, the same bytes from C++ on macOS and Linux and from a
  TypeScript cross-check, fuzz targets, property and security tests. Threats G-01 to G-09 are in
  section 10K of the threat model. The record of what ran, lab step 32 (FAIL) included, is
  `docs/evidence/phase-2a/README.md`.

### Phase 2A corrections: placeholder values, raw references, correlation examples (2026-12-23)

Four requirements that the merged Phase 2A met only in part (FR-EVD-001, FR-EVD-005, FR-EVD-006,
FR-EVD-007). The published contracts do not change: envelope schema 1.0 and its snapshot are
byte-identical, and earlier signed records read and verify as before.

- `check_envelope_values` in `native/evidence-integrity`: a receiver refuses values that stand in
  for "unknown" (a clock zero, an all-zero ID, the word `unknown`) and a raw reference without
  authorized raw capture. Values that can be true, such as a wrong but running clock, are accepted.
  The rules and a compatibility assessment are in ADR-0026 section 1A. Nothing calls the check at
  ingestion yet: ingestion is Phase 2B.
- Golden envelopes with every correlation field populated and with the workload only, and a list of
  refused and accepted values. The TypeScript tests check them with a second implementation.
- The field list in the API conventions matches the envelope schema, and a test keeps it so.

Phase 2A is accepted as a development baseline for Phase 2B, not finally accepted. FR-FOR-002 and
FR-EVD-002 stay open until ingestion exists.

### Fixed: receiver heartbeat timing (2026-12-22)

The receiver session took its send time after writing a frame, so a collector that acted on the
frame before the session's thread ran again could push the next heartbeat back by up to the time
it took. This failed `Session.SendsHeartbeatsWhileIdleAndTimesOutASilentCollector` once under ASan
on the post-merge run of `04d3580` (run 51098485735). The send time is now taken before the
write, so heartbeats can only come early. A new test,
`Session.TheSendTimeIsTakenBeforeTheFrameIsWritten`, advances the clock inside the write and fails
on the old code every time. The sender takes its send time the same way; it has not failed and is
not changed here.

### CI: clang-tidy in two shards (DC-VAL-008)

`native-lint` runs as a two-job matrix, *Native lint (clang-tidy 18, shard 1 of 2)* and *shard 2
of 2*. Each compile-database source goes to exactly one shard, so together they lint the same
sources (176 on 2026-12-22, 88 per shard) with the same checks and the same 30-minute timeout as
the single job did. The single job took 23.6 minutes of clang-tidy on 2026-12-22 and was cancelled
at the timeout on another run that day; the shards took 11.7 and 15.9 minutes on PR #23 (merged as
`04d3580`). The hosted check list grows from 15 jobs to 16. DC-VAL-008 is recorded in coordination
records not yet published.

### Phase 3A: API foundation and persistence (2026-12-22; PR #18, merge `6760995`)

Delivered in `services/api-gateway` and `infrastructure/docker`, with the generated TypeScript SDK and the
Phase 3A contracts. Merged after 14 of 14 CI jobs passed on the exact head `89f659c` (run 51052294185).
ADR-0027, ADR-0028 and ADR-0029 are Accepted. The owner decisions that approved the validation
evidence are recorded in coordination records not yet published. Requirement dispositions, commands
and tested revisions are in [the 3A acceptance record](docs/evidence/phase-3a/acceptance.md). Integration
with 3B identity has not started: the standalone process denies tenant actions until then.

Added

- A versioned REST surface under `/api/v1`, with strict input validation, problem+json errors with
  stable codes, server-issued request IDs and trace context, signed expiring cursors, idempotency keys
  with replay and conflict handling, and the `/healthz`, `/livez` and `/readyz` endpoints.
- PostgreSQL migrations with separate owner and application roles, forced row security, an
  append-only per-tenant hash-chained record, a transactional outbox with a NATS JetStream relay,
  a deduplicating inbox and a dead-letter transition.
- A local development stack (PostgreSQL and NATS, plus an optional separate pgAdmin compose file),
  with credentials generated into an ignored `.env`.

Fixed

- **NATS failed to start on `main` after the merge** (run 51058319755, control-plane job). Generated
  hexadecimal credentials such as `12e4…` were parsed as numbers in the NATS configuration. This happened
  intermittently, for about one value set in five. Compose now passes the credentials in quotes, and a
  deterministic test (`infrastructure/docker/nats-config.test.mjs`) checks fixed values of the failing
  shapes against the pinned server, with an unquoted control (PR #19, merge `06e379d`, after 14 of
  14 jobs on its head `4023be0`, run 51059914565).

### Phase 3D: customer web workspace (preview; 2026-12-22)

A design preview of the customer workspace in `apps/web`, on the shared design system in
`packages/ui`. Every screen runs on synthetic fixtures in the browser tab, behind clearly labelled
preview states. There is no live backend, sign-in, session, payment or e-mail delivery: nothing
talks to the control plane, signs anyone in, stores a credential or moves money. ADR-0030 and
ADR-0039 are Proposed. Phase 3D is not formally accepted; visual acceptance is the owner's.

Added

- The workspace shell: a collapsible sidebar with five primary entries (New task, Search,
  Projects, Agents, More), a More overlay for the other areas, an organization switcher, the
  account menu, the Inbox drawer and dark, light and system themes with two densities.
- Work screens on sample data: projects, tasks and the task composer, agents, repositories, code
  changes, reviews, tests, environments, findings, investigations, evidence, timeline,
  deployments, operations, activity and members, each with its empty, loading, error and
  not-permitted states.
- A Settings dialog with search, deep links and an unsaved-changes guard, over a typed settings
  registry; Usage shows zero, unknown, unavailable, unlimited, not configured and not included
  as different states, and never draws a missing measurement as zero.
- Sign-in and account journeys drawn against the identity contract (sign-in methods from
  discovery, sign-up when registration is open, second step, recovery, invitations by link
  fragment with one state for every unusable link). The sign-in hand-off to a provider is
  simulated and labelled as such.
- Voice input for the composer and search, which starts only on an explicit press and never
  turns the microphone on by itself; the shipped headers do not yet allow the microphone.
- A command palette (⌘K or Ctrl K) over pages, settings and actions.
- Two builds: a fixture preview (`build:preview`, port 3201) and an integrated build
  (`build:integrated`, port 3202) that leaves the preview out; an `isolation` Playwright project
  checks that no preview text reaches the integrated build.
- `apps/web/docs/3d4-route-action-ledger.md`: what each screen will need from the server in 3D-4.

Verification at `51f9dc8` (the merge of `main` in `3f79bb8`, then the Prettier formatting of the
3D files and the build-folder ignore entry; local macOS, Chromium only):

- apps/web: lint, typecheck, 181 unit tests, the preview and integrated builds, 374 Playwright
  tests on the desktop and mobile projects with one worker (370 passed, 4 skipped as not applying
  to that viewport, 0 failed) and 3 isolation tests, all exit 0.
- packages/ui: typecheck and 81 unit tests, exit 0. apps/website: lint, typecheck, 45 unit tests
  and its build, exit 0, before the formatting commit; its 273 Playwright tests last ran on the
  branch before the merge. Neither the merge nor the formatting changed a file the website uses
  (it imports only the `packages/ui` tokens).
- `pnpm format:check` with the apps/web build folders present, exit 0.
- A manual keyboard walk of the shell, the command palette, the Settings dialog and sign-in, a
  200% zoom check and a reduced-motion check.
- Hosted CI runs lint, typecheck and unit tests for apps/web and packages/ui through `pnpm -r`. It
  does not run the apps/web builds, its Playwright projects or the isolation project; those run
  locally only.

Outstanding: 3D-4, the integration with the live control plane and identity, is separately
assigned and has not started in this change.

Known limitations

- The Content-Security-Policy keeps `'unsafe-inline'` in `script-src`; nonces come with 3D-4 or
  the shared web foundation.
- `Permissions-Policy` sends `microphone=()`, so voice input cannot reach the microphone in these
  builds; it needs `microphone=(self)` before voice ships.
- The integrated build's server source maps (not served; `.map` requests return 404) still contain
  the fixture label's default text; client bundles contain none.
- The command palette lets Tab pass once to the browser at the end of its cycle, while the
  Settings dialog wraps.
- After the command palette has been used, closing Settings with Escape sometimes returns focus to
  the task composer instead of the account menu (1 of 4 keyboard walks at `51f9dc8`). The automated
  focus-return tests pass; the fix is a follow-up.
- The accessibility walk is keyboard in Chromium plus visual inspection. No screen reader,
  forced colours, Firefox, WebKit, touch or speech input was tested.

Follow-up 1 (after the merge; still fixtures only)

- The sign-up page says once that registration isn't open, when the server reports it closed.
- Settings → Security & login lists sessions as the account session the identity API describes: a
  device (or "Unknown device"), the apps signed in through it in words ("with Forge CLI") rather
  than client identifiers, whether a second factor was used, and when it was signed in and last
  active. No network address or location is shown.
- The 3D-4 ledger gains entries for organizations, sign-in, sessions and profile, service
  identities, settings, usage, audit, cases and evidence. They follow the 3B OpenAPI draft, which
  is not merged and may change.
- The Settings search lists its real dependency (`ctx.can`) instead of a lint override that the
  formatting had detached, so `apps/web` lints with no warnings.

Verified locally (macOS, Chromium) on the branch before this entry: lint with 0 warnings,
typecheck, 188 unit tests, the preview build, 374 Playwright tests on the desktop and mobile
projects with one worker (370 passed, 4 skipped, 0 failed), and a targeted browser check of the
sign-up note and the session rows at 390 and 1440 px (48 of 48 passed), all exit 0.

### Phase 3E: staff Platform Administration Console (preview; 2026-12-22)

A design preview of the staff console in `apps/admin`, on the shared design system in
`packages/ui`. Every screen runs on synthetic fixtures in the browser tab, labelled "Isolated
fixture preview". There is no live backend, staff sign-in, session or administrative action:
nothing talks to the control plane or the staff identity realm, and a decision shown in the
preview is simulated. The integrated build leaves the preview out and replaces the screens with
empty, temporary integration boundaries until 3E-4; it is not a working administration console.
ADR-0036 is Proposed. Phase 3E is not formally accepted; visual acceptance is the owner's.

Added

- The console shell: sidebar, command palette, Settings, dark, light and system themes, and a
  preview-only persona selector for the nine platform roles that grants no authority and is not
  in the integrated build.
- Screens on synthetic data: a dashboard for each platform role, approvals with the action
  classes, staff and roles, organizations, configuration proposals, audit, delegated access and
  break-glass, recovery, releases, support with the consent flow, infrastructure, security,
  finance (plans without prices) and AI operations, each with empty, loading, error and
  not-permitted states, and staff sign-in walkthroughs that collect no credential.
- A per-request Content-Security-Policy nonce (`script-src 'self' 'nonce-…' 'strict-dynamic'`),
  `Cache-Control: private, no-store`, and no browser source maps.
- Two builds: a fixture preview (`build:preview`, port 3301) and an integrated build (`build`,
  port 3302), with a bundle scan and Playwright checks that no preview text, fixture value or
  source map reaches the integrated build.
- `apps/admin/docs/staff-action-inventory.md` (the permission matrix and per-screen actions) and
  `apps/admin/docs/3e-4-integration-inventory.md` (what each screen needs from 3C, in the order
  3C.1, 3C.2, 3C.3, 3C.4, then the overview).
- Root `.prettierignore` gains `apps/admin/.next-*/`. Regenerating the lockfile with a third
  Next.js importer collapsed the website's eslint-config-next peer variant onto the shared one;
  no package version changed.

Verification at `bf23dd3` (the 54 local commits rebuilt onto `main` `6c66cd3`, the
reconciliation commit and the adoption of Session 4's shared `Dialog` and layout fixes; local
macOS, Chromium only; details in `docs/evidence/phase-3e/README.md`):

- apps/admin: frozen install, lint, typecheck and 151 unit tests (pricing, CSP, focus wrap,
  isolation and the inventory checks); the preview build and 170 Playwright tests on the desktop
  and mobile projects with one worker (168 passed, 2 skipped as not applying to that viewport, 0
  failed); the integrated build and its 38 tests (CSP nonces, no preview text, source maps not
  served); the bundle scan (0 hits in client output); the private gallery (75 screenshots, charts
  aligned), all exit 0 except the bundle scan's accepted server source-map hits.
- apps/website: lint, typecheck, 45 unit tests and its build, exit 0; the built output is
  identical to a build on `main`. apps/web: lint, exit 0.
- `pnpm format:check` with the console's build folders present, `pnpm audit`, the licence
  policy and gitleaks over the branch's commits, exit 0.
- Hosted CI runs lint, typecheck and unit tests for apps/admin through `pnpm -r`. It does not
  run the console builds, its Playwright projects or the gallery; those run locally only.

Outstanding: 3E-4, the integration with the 3C platform administration API and the staff
identity realm, has not started in this change.

Known limitations

- The integrated build's stand-ins are temporary integration boundaries, not live
  administration; no server enforcement is shown by any test here, and browser simulation is not
  evidence of it.
- `style-src` keeps `'unsafe-inline'`.
- The server keeps its own source maps (not served; `.map` requests return 404). They contain a
  Next.js comment and the `packages/ui` fixture label's default text; client bundles contain
  none.
- Chromium only; no screen reader, forced colours, Firefox, WebKit or touch input was tested.

### Phase 1D: ForgeSensor transport, spool and delivery (in progress; PR #17)

*Update, 2026-12-22.* PR #17 was squash-merged as `ca951cc` on 2026-12-20, after 13 of 13 CI jobs
passed on its exact head `876608a` (run 50629016399). The live delivery runs that this entry lists as
still to come were carried out before the merge, and are recorded in
[the Phase 1D evidence](docs/evidence/phase-1d/README.md), sections 10 to 21. The text below stays as it
was written.

From branch `feat/forgesensor-transport-spool`. Built and tested on macOS, on Linux x86-64 in CI
(GCC 13, Clang 18, ASan and UBSan, TSan, 60 s fuzz smoke per harness) and over loopback TLS with
real processes. **No live run with delivery yet:** the live kernel source has not sent events
through the spool and the sender, and the restart, receiver-outage and spool-full lab runs are
still to come. FR-SEN-011 and FR-SEN-012 are In progress. Owner decisions: DEC-1D-01 to
DEC-1D-24 (the Phase 1D boundary decisions of 2026-12-17 are DEC-1D-13 to DEC-1D-24). ADR-0023 decisions 1, 2 and 12 are approved (the framed TLS 1.3 protocol, OpenSSL
3.5.10 from vcpkg, one process); the record as a whole stays Proposed until the Phase 1D boundary
review. Rings of 1 and 4 MiB are approved for measurement only.

Added

- Contracts: transport protocol v1.0 (HELLO, HELLO_ACK, BATCH, ACK, HEARTBEAT, ERROR; schemas,
  fixtures and `packages/contracts/transport/sensor-transport-v1.md`), lifecycle event 1.0,
  workload registry 1.0, health 1.3 (spool and transport state, loss by stage), process event
  1.2, file and network event 1.1, sensor configuration 1.2 (lifecycle events, heartbeats,
  workload registry) and 1.3 (`spool` and `delivery`, opt-in). All additive.
- Workload attribution: the workload registry and `CgroupWorkloadResolver` (cgroup ID or path,
  resolution method and confidence; `unknown` when not attributable).
- Lifecycle events (`sensor_start`, `config_loaded`, `hook_status_change`, `loss_marker`,
  `heartbeat`, `sensor_stop`) as sequenced stream events, and the binary digest, kernel release
  and architecture in health.
- `agentforge::sensor_transport`: framing, protocol v1 codec, batcher, backoff, stream tracker;
  `agentforge::sensor_spool`: the encrypted durable spool (AES-256-GCM per record under a
  per-segment key, commit state, quarantine, budget with counted drop episodes);
  `agentforge::sensor_tls`: TLS 1.3 with mutual authentication and `forge-dev-pki`;
  `agentforge::sensor_sender`; `agentforge::sensor_receiver` and `forge-sensor-test-receiver`
  (loopback development receiver, not an ingestion endpoint); `agentforge::sensor_delivery`
  (the opt-in delivery output); `agentforge::sensor_collector` (the one-process composition) and
  `forge-sensor-mock-collector`.
- `forge_sensor_smoke --delivery-config FILE [--drain-timeout-s N]`: the Linux loader's delivery
  mode. Compiled in CI; not yet run in the lab.
- `forge-sensor-receiver-export`: a read-only export of what the test receiver's log holds for
  one collector (data events, lifecycle records, and a report with the streams, batches and loss
  markers).
- Lab harness delivery runs, prepared and not yet run in the lab: `--delivery` in
  `run-exec-exit-smoke.sh` (smoke, signal, restart; `--receiver-outage`; `--spool-full`) and in
  `run-file-net.sh`, sharing `tests/lab/delivery-lib.sh` (run PKI, receiver, configuration 1.3,
  export, reconciliation with `delivery-check.jq`, cleanup). `forge_sensor_lab_check` judges a
  delivered run with `--lifecycle`, `--workload-id`, `--export-report` and `--expect-loss spool`
  (every loss the spool's, marked and counted exactly). The mock collector gained `--hold-ms`.
  Runbook: `docs/operations/linux-validation.md` section 11.9.
- Tests: 793 portable tests on macOS at `c303dc5`; the loopback tests over TLS; the process-level
  crash test (the receiver killed between storing a batch and acknowledging it; the collector
  killed with SIGKILL); the harness library test (`forge_sensor_lab_delivery_lib_test`, scenarios
  A to G with the mock collector in the loader's place); fuzz harnesses `frame_decoder`,
  `protocol_message` and `spool_segment`.
- Evidence (`docs/evidence/phase-1d/README.md`): the baseline capacity sweep at `422ac47`,
  preserved as evidence of its defective search; the corrected sweep at `60fb75a` with an
  independent validation of all 27 steps; the lab checks at `8f9ac00` (488 of 488 tests, ASan and
  UBSan, TSan, fuzz replay and 60 s campaigns, microbenchmarks).
- Phase 1D boundary decisions (2026-12-17), implemented on the branch and not verified:
  - a per-run 128-bit `stream_nonce` in the stream identity (DC-SEN-034): HELLO and BATCH carry
    it, spool segment format 2.0, receiver state and export version 2;
  - a bounded loss ledger that replays unmarked spool loss as markers (P-1), checksummed and bound
    to the spool key ID, not authenticated (wording corrected on 2026-12-18, DEC-1D-66);
  - whole quarantined segments bounded by `max_quarantine_bytes` (P-2);
  - the stop drain and seal before `sensor_stop`, and a 16 KiB spool terminal reserve
    (DC-SEN-036); no `sensor_stop` when the drain misses its deadline (`stop_drain_timeout`);
  - tests that acknowledged coverage survives a receiver crash and never exceeds what was
    submitted (DC-SEN-027, conditionally approved).
- Records: the configuration 1.3 defaults review, the post-integration capacity evaluation
  methodology, research traceability, the Dependabot `semver` review, evidence sections 5 to 8
  (lab checks at `6821463`; the build failure the lab caught at `917a130`, fixed in `6f1995e`;
  the checks at `6f1995e` and a ThreadSanitizer report on concurrent first use of OpenSSL's
  generator, fixed in `3046495` by one draw in `Receiver::create`; the final candidate `f26a472`,
  all lab checks passed and 13 of 13 CI jobs), the Phase 1D readiness report and the boundary
  handoff.
- Live delivery runs at `a5898c1`, whose lab build is byte-identical to the one checked at
  `f26a472` (evidence section 9): run 1, `smoke --delivery`, passed and was accepted by the owner
  within its scope (DEC-1D-25); run 2, `signal --delivery`, passed (evidence sections 10 and 11).
  Independent session-end and workload checks (`session-end-check.jq`,
  `workload-detail-check.jq`) cover what the harness does not judge; the harness correction
  follows the six runs (DEC-1D-26).
- Live delivery runs 3 to 6 at `a5898c1` (evidence sections 12 to 15): run 3 `restart`, run 4
  receiver outage, run 5 spool full (its original FAIL preserved; two false negatives of the
  harness, DC-SEN-039), run 6 `file-net`. Runs 1 to 6 are accepted by the owner within their
  demonstrated scopes (DEC-1D-25, DEC-1D-39, DEC-1D-45, DEC-1D-54, DEC-1D-61); run 4 does not
  establish power-loss durability, operating-system crash resilience or recovery of every
  possible backlog.
- Pre-merge engineering (2026-12-18, local commits, not pushed and not run in CI): the corrected
  harness (session-end checks per scenario profile, the test receiver's per-session records,
  decimal 64-bit summary counters for DC-SEN-038); scenario C1, a persisted backlog recovered
  after a collector kill, with the mapping of its 6 spool records to sequences 1 to 44
  (DC-SEN-037); the lab check's complete `signal` set and its killed mode (DC-SEN-043); a
  scenario ledger that makes every scenario runner prove each scenario began and ended
  (`scenario-ledger.sh`, `run-with-ledger.sh`); the revalidation of the six preserved runs, their
  originals unchanged; and a fix found by the lab, the revalidation test now passing in a clean
  checkout where the local-only loader logs are absent (`fc23fa2`).
- Lab checks without privileges (evidence section 18.6): at `77b715e` 868 of 869 (the clean
  checkout defect above), at `fc23fa2` 869 of 869 with Linux, ASan and UBSan, TSan and fuzz
  replay builds; no sanitizer reports. The targeted `restart --delivery` live run at `fc23fa2` is
  required before the merge and has not run.
- The targeted `restart --delivery` live run at `fc23fa2` (2026-12-19, executed by the owner;
  evidence section 19): killed exit 137, restarted exit 0, lab check killed mode 39 passed and 0
  failed, delivery checks 39 PASS, independent checks 11 of 11 and 8 of 8, clean detach. Accepted
  within its scope (DEC-1D-72). It did not exercise a live backlog replay. Not pushed: a clean
  publication candidate on `a5898c1` is proposed for the owner's approval (DEC-1D-75).
- The clean publication candidate `publish/phase-1d` (2026-12-19, DEC-1D-78 to DEC-1D-85; evidence
  section 20), built locally from `a5898c1` and not pushed: the code of `fc23fa2`, the test gating
  of the private-evidence tests (`forge_sensor_lab_revalidate_preserved_runs_test` and
  `forge_sensor_lab_delivery_health_run5_test` read `AGENTFORGE_PRIVATE_EVIDENCE` and are Skipped
  without it; their public counterparts run on synthetic runs generated at test time;
  `check-ctest-skips.py` accepts exactly those two skips in CI; a strict local mode fails on any
  missing or altered original), the public evidence subset under option A, and the public records.
  Mac: 849 of 851 passed with the 2 approved skips, 851 of 851 in strict private mode. Lab: after
  an unattended toolchain upgrade the recorded `fc23fa2` artifacts can no longer be reproduced;
  under one toolchain the candidate and `fc23fa2` build identically. The lab tests of the
  candidate are not run.
- Planning records, not implementation: Phase 1D-P, performance engineering and capacity
  optimization, approved as a workstream (DEC-1D-27, DEC-1D-28), with its plan, a repository-only
  Windows compatibility assessment (DEC-1D-29) and a Google Cloud validation proposal
  (DEC-1D-30). Nothing is provisioned and no dependency rule is changed.
- ADR-0023 with its implementation record; the spool review
  (`docs/security/reviews/forgesensor-spool-1d.md`, findings S-1 to S-8, proposals P-1 to P-3 for
  the owner); threat model 1.1 section 10F; register 0.11 with DC-SEN-024 to DC-SEN-036.

Known limitations, not resolved

- **Delivery capacity (DC-SEN-023, open).** The highest lossless rates observed in the corrected
  sweep (Debug build, one run per step, a loaded host) are 2,499 opens per second at 256 KiB
  JSON, 8,749 at 1 MiB JSON, 6,874 at 4 MiB JSON and 4,999 at 256 KiB pretty. They are not an
  operating capacity; the post-integration capacity test (method for the owner's approval) is
  still to run. No ring, queue, collection or loss default changed.
- **Shared state directory.** The stream nonce (DC-SEN-034) makes a restored state directory
  harmless; two collector processes sharing one state directory are still not prevented.
- **Quarantine bound against segment size.** With the proposed defaults (1 MiB bound, 4 MiB
  segments) a damaged full segment stops the collector from starting; for the owner's decision.
- **Crash window (DC-SEN-035).** Events in memory when the collector is killed are lost without
  a marker; the loss is visible, its size is not.
- No ACK timeout (DC-SEN-028); no revocation checking (DC-SEN-030); development key custody only.

### Owner decisions at the start of Phase 1D (2026-12-08)

Documentation only. Nothing is implemented.

Changed

- Milestone DF-1 (controlled internal dogfooding) is optional and blocks no phase, phase gate,
  pilot or commercial release (DEC-1D-03). SRS-AF-001 version 0.9: FR-ENT-006 is kept and its
  priority changes from Must to Could; 383 requirements, none added or removed. Register 0.7
  updates DC-ENT-001; CLAUDE.md section 9A and the Phase 6 row, the roadmaps, prompt 06,
  PHASE-INDEX and the matrix say the same.
- The two scope judgements of the ADR-0016 and ADR-0017 acceptance review are confirmed
  (DEC-1D-02); Phase 1D is authorized (DEC-1D-01); Claude Code continues under the existing model
  strategy (DEC-1D-04).

### Requirements amendment: platform administration and managed cloud execution (2026-12-08; PR #14, merge `aa60b71`)

From branch `docs/platform-admin-managed-cloud-amendment`. Documentation only: nothing is
implemented, provisioned or purchased, and every new requirement is Planned. Daniel approved the
direction for planning and requirements on 2026-12-08 (DEC-PAM-01 to DEC-PAM-36) and gave his final
approval of the amended records the same day (DEC-PAM-37 to DEC-PAM-44).

Added

- SRS-AF-001 version 0.8: areas ADM (FR-ADM-001 to FR-ADM-030, NFR-ADM-001 to NFR-ADM-006) and
  MEX (FR-MEX-001 to FR-MEX-031, NFR-MEX-001 to NFR-MEX-007), and FR-IDN-009, FR-RUN-009,
  NFR-RUN-002, FR-OBS-004, FR-ENT-006 and FR-COM-012 to FR-COM-014; constraints CON-019 to
  CON-022; open decisions OD-17 to OD-34. 383 requirements in total (316 functional, 67
  non-functional); 82 are new.
- `docs/security/platform-administration.md` (nine platform roles, permission matrix, action
  classes A to D, bootstrap and recovery, delegated support access, break-glass) and
  `docs/architecture/managed-execution.md` (one ephemeral VM per active run, admission and
  reservations, execution correctness without an exactly-once claim, worker enrollment,
  workspaces and previews, six-dimension coverage reporting).
- ADR-0016 to ADR-0022. ADR-0016, ADR-0017 and ADR-0019 are Accepted (DEC-PAM-38); ADR-0018,
  ADR-0020, ADR-0021 and ADR-0022 stay Proposed. Threat model 1.0: actors T-A13 to T-A15, boundaries TB-13
  to TB-15, threats TH-14 to TH-30, residual risks R-14 to R-19.
- Prompts 3C (platform administration foundation, API only, inside the Phase 3 gate), 9C
  (managed cloud execution, a separately gated extension of Phase 9) and 11C (Platform
  Administration Console, `apps/admin`); milestone DF-1 (controlled internal dogfooding) in the
  Phase 6 overview.
- 82 Planned rows in the traceability matrix and 27 entries in the deferred capabilities
  register (50 in total).

Changed

- Prompts 03, 04a, 04c, 04d, 05a, 06, 06a, 06b, 07b, 08a, 09, 10a, 11, 13, 14b, 14c and 14d, the
  phase index, the prompts README, the model strategy and the session protocol, each with only
  the items the amendment needs. Phase 13 milestone M9 becomes hardening and verification of the
  administration plane built in 3C and 11C. FR-ENT-005 keeps managed cloud as a required
  deployment model and counts it as supported only when the 9C gate is Verified.
- CLAUDE.md section 9A and the architecture, roadmap, planning and commerce records.
- The cooling-off, recovery waiting and break-glass durations are owner-approved, configurable
  values finalized before production activation (DEC-PAM-39; OD-17 to OD-19).
- A broken anchor in `docs/planning/roadmap.md` (the Phase 0B gate checklist) now points to the
  implementation status and the Phase 0B evidence record.

Not changed

- No code, contract, test, CI workflow or evidence record. Phase 1C acceptance, its evidence and
  its limitations are untouched. Phase 1D and Phase 1E are not started.
- No existing requirement identifier was removed or renumbered.

### Phase 1C: ForgeSensor file and network metadata (2026-12-08; PR #11, merge `eb0289d`; owner-accepted as Verified within the lab scope, DEC-1C-30)

File open, unlink and rename metadata and outbound TCP connection metadata for allowlisted
cgroups, with a path redaction policy and a coverage report. Built and tested without privileges
on macOS and in the lab (GCC 13, Clang 18, ASan and UBSan). The owner approved the hooks, fields
and privileges on 2026-12-08 (ADR-0015 accepted, DEC-1C-25).

Live validation (owner-operated, `agentforge-lab`, `6.8.0-155-generic` `aarch64`, commit
`d85dfbe`; `docs/evidence/phase-1c/README.md`)

- Five automated runs PASS: `file-net` twice (87 of 87 checks each: every synthetic file and TCP
  operation with its metadata and errno, socket-map attribution, zero events from the control
  workload, no planted marker in any output, all reconciliation identities), `file-net-overflow`
  (426 records lost, all counted), `file-net-timing` (indicative: 748, 796 and 892 ns per open
  and close pair without the sensor, out of scope and in scope), and the Phase 1B `smoke`
  regression (38 of 38). Effective capabilities exactly `cap_perfmon`, `cap_bpf`; clean detach
  after every run.
- The owner's three-terminal demonstration PASS: process-to-file and process-to-network
  correlation, failed operations (`ENOENT`, refused connection), redaction and policy drop, no
  `Authorization` value or file content in any output, out-of-scope negative test, counted loss,
  clean detach.
- **Known limitation, not resolved (DC-SEN-023):** bursts of file calls overrun the default
  256 KiB ring buffer on the 2 vCPU guest (91 % of records lost in the timing run, 36 900 in the
  demonstration). Every loss is counted and reconciled: loss accounting works, lossless
  collection at burst rates does not, and the sustainable rate is not measured. Investigation
  written into prompts 01d and 01e.
- Parser regression tests on the 2 × 25 captured live kernel records (`0b745c1`).

Governance and planning (owner decisions of 2026-12-08)

- The deferred capabilities register (`docs/planning/deferred-capabilities.md`, version 0.3, 22
  entries; version 0.4 adds DC-SEN-023 at the closeout) and its mandatory review at every phase boundary are approved for the whole project
  (DEC-1C-26).
- Phase 1E, extended file and network telemetry, is scheduled after Phase 1D (DEC-1C-27): 1E-1
  TCP accept, UDP connect and connect result metadata; 1E-2 architecture and ADRs for descriptor
  tracking and resolved file identity; 1E-3 file read and write metadata, conditional. SRS 0.7
  adds FR-SEN-029 to FR-SEN-032; prompt `prompts/01e-extended-file-network-telemetry.md`. Not
  started; Phase 2A does not depend on it.
- The repository is temporarily public by owner decision because GitHub Actions refused jobs of
  the private repository for a billing reason (DEC-OPS-06,
  `docs/security/repository-visibility-exception.md`). AgentForge stays proprietary; no license
  is granted.

Added

- Contracts: file event 1.0, network event 1.0 and redaction policy 1.0; health 1.2
  (`kernel_groups`, `coverage`, `dropped_by_policy`), capability report 1.1 (`coverage`,
  `hook_groups`, `redaction_policy_version`) and sensor configuration 1.1 (`collection`, inline
  `redaction_policy`), all additive. The process event contract stays at 1.1.
- Wire record types 16 to 18 and 32 to 34 in the ranges version 1 reserved, with parser, fuzz
  corpus and golden output; `FileNetNormalizer`, address scope classification, errno and open
  flag names, the path redaction policy (`verbatim`, `prefix_only`, `drop_event`; never a hash)
  and the coverage report with the list of what is never observed.
- `native/forge-sensor/ebpf/af_file.bpf.c` (`tp_btf/sys_enter`, `tp_btf/sys_exit`: `openat`,
  `openat2`, `unlinkat`, `renameat`, `renameat2`, and the legacy calls on x86-64) and
  `af_net.bpf.c` (`tp_btf/inet_sock_set_state`, attribution through a bounded socket map). Three
  BPF objects share one ring buffer, cgroup allowlist and counter block; sequence numbers come
  from one atomic per-CPU counter (`-mcpu=v3`).
- `LibbpfProcessSource` hook groups (`off`, `optional`, `required`), per-group kernel counters
  and identities, `file_open_mode` (`all`, `write_intent_only`).
- Lab: `af_lab_workload` (fixed sequence of file system calls and loopback TCP connections with
  a manifest), `forge_sensor_lab_check` modes `file-net` and `file-net-overflow`,
  `run-file-net.sh` (also `file-net-timing`), bounded raw record capture for parser regression
  fixtures (DEC-1C-06), and `prepare-file-net-demo.sh` for the owner demonstration.
- ADR-0015 (accepted on 2026-12-08); SRS 0.6 (FR-SEN-024 to FR-SEN-028, NFR-SEN-011, NFR-PRV-003); threat
  model 0.6 section 10C, 0.8 with the live results; decisions DEC-1C-01 to DEC-1C-29, REC-1C-01
  to REC-1C-08.
- `docs/planning/deferred-capabilities.md`: the register of deliberately deferred capabilities
  (22 entries), read at the start of every phase and reconciled at every phase boundary
  (CLAUDE.md section 0 item 8, SESSION-PROTOCOL 1.3, handoff template 6A, pull request
  template).

Changed

- The Phase 1B process object is recompiled with `-mcpu=v3`; its counter block gained fields
  after the Phase 1B ones, which keep their positions.
- `forge_sensor_lab_check` requires health contract 1.2 in every mode.

### Phase 1B: ForgeSensor Linux eBPF process events (2026-12-08)

The first Linux kernel adapter of ForgeSensor: process exec and exit events from BTF tracepoints,
filtered to allowlisted cgroups in the kernel, through the Phase 1A pipeline. Details, commands
and results: `docs/evidence/phase-1b/README.md` and the Phase 1B handoff.

Added

- `native/forge-sensor/ebpf/`: restricted C CO-RE programs on `tp_btf/sched_process_exec` and
  `tp_btf/sched_process_exit` (ring buffer, cgroup allowlist hash map, per-CPU counters and
  `kernel_seq`), a test-only attach probe, and the build rules that compile them with the
  generated `vmlinux.h` and generate the libbpf skeleton with bpftool.
- `native/forge-sensor/linux/`: `LibbpfProcessSource` (fails closed on any required hook, reports
  each hook, counts kernel and delivery loss, detaches through RAII), capability and clock
  helpers, the lab tool `forge_sensor_smoke` (JSON and owner-readable output) and their tests;
  `tools/forge_sensor_lab_check` checks a lab run against its expectations.
- Lab scripts: `scripts/lab/probe-ebpf-features.sh` and `native/forge-sensor/tests/lab/`
  (workload, control workload, expectations, harness with smoke, overflow, signal, kill and
  attach-failure modes). Both refuse another host and root, and print every `sudo` command
  before running it; the harness also refuses a non-interactive terminal. The probe reports
  tracing helpers as `not_probeable` with a labeled `raw_tracepoint` proxy, and `--from-file`
  classifies a saved probe output without sudo (REC-1B-07; tests in
  `scripts/tests/probe-ebpf-features.test.sh`).
- Contracts: capability report 1.0 (pinned snapshot); health 1.1 with optional `kernel_counters`.
- ADR-0014 (privilege model: `CAP_BPF` and `CAP_PERFMON` through `sudo setpriv`, BTF
  tracepoints); threat model 0.5 section 10B; the ADR-0007 sequence addendum accepted
  (DEC-1B-01); decisions DEC-1B-01 to DEC-1B-13, REC-1B-01 to REC-1B-07.
- Evidence: `docs/evidence/phase-1b/` (run records with checksums, owner demonstration
  transcript).
- CI job `native-ebpf-compile` (x86-64, non-privileged): generates `vmlinux.h` from the runner
  kernel, builds the BPF objects and the loader with Clang 18 and `-Werror`, runs the non-live
  tests and clang-tidy on the Linux layer.

Changed

- `THIRD_PARTY_NOTICES.md`: libbpf (BSD-2-Clause elected), libelf (LGPL-3.0-or-later, dynamic
  only), zlib, bpftool and the provisional `Dual BSD/GPL` declaration of the BPF programs
  (DEC-1B-02, DEC-1B-03; OD-06 stays open).
- `native-lint` lints the Linux layer through `native-ebpf-compile`; ShellCheck covers the lab
  scripts.
- Phase index: 0B and 1A Verified (owner-accepted, DEC-1B-05).
- Support matrix (`environment-matrix.md` 3.2, ADR-0008): Linux `aarch64` kernel
  `6.8.0-155-generic` validated for the process hooks; x86-64 compile-only, live BLOCKED.

Verified (2026-12-08, `agentforge-lab`, Ubuntu 24.04.5, `aarch64`, `6.8.0-155-generic`)

- Six automated live runs at `8e0857a`, privileged steps typed by the owner: smoke, overflow,
  SIGTERM, SIGKILL, optional and required attach failure all PASS; counters reconcile; no
  `af_` program, map or link left after any run.
- Owner-operated two-terminal demonstration at `070ffd5`: 18 live events for 9 processes, zero
  loss and gaps, clean detach (DEC-1B-13).
- Builds: lab GCC 13, Clang 18 and ASan/UBSan 193 of 193; CI x86-64 compile-only 193 of 193;
  Mac portable 177 of 177.
- Not verified: x86-64 live (BLOCKED, OD-05).

### Website back-port: Film V2 (2026-12-07)

Film V2, built and released in the deployment mirror `officialjwise/AgentForge-Web`, is brought
back into this repository from the mirror's authoritative revision `b89f042`. Details, commands
and results: `docs/planning/handoffs/2026-12-07-website-film-v2-backport.md`.

Added

- `apps/explainer`: the Remotion 4.0.548 source of the product film (scenes, components, render,
  audio and narration scripts, narration clips, storyboard and reproduction README), with the
  corrected title animation and the Modern Tech Pulse score.
- Homepage film section, player, captions and the web encodes in
  `apps/website/public/media/explainer/`; the product routes `deploy`, `integrations` and
  `projects`; deferred loading of the homepage demos (`DeferredDemos.tsx`); their tests.
- The mirror's handoff records, imported to `docs/planning/handoffs/website/`.
- SRS-AF-001 0.5: FR-LIF-013, FR-WAP-005 and FR-WAP-006 (owner-approved, DEC-WEB-02), all Planned;
  prompts 07d and 11a (revision 1.2) name them with their acceptance criteria.
- Owner approval of Film V2 recorded (DEC-WEB-04); the integrated media match `b89f042`.
- License policy exceptions for the film's toolchain (owner-approved, DEC-WEB-01) and a
  fail-closed `declared` list in the license check for packages without SPDX metadata
  (REC-WEB-01).

Changed

- `pnpm-workspace.yaml`: security override `ws` 8.23.1 (GHSA-37g9-w4hg-h9qr); `pnpm-lock.yaml`
  regenerated.
- `.prettierignore` and `THIRD_PARTY_NOTICES.md` merged by hand: the film's entries were added and
  every native-dependency entry was kept.

### Repository migration and stack consolidation (2026-12-07)

The repository moved from `J-Wise-Tech-Solutions/AgentForge` to `officialjwise/AgentForge` (private;
J-Wise Tech Solutions remains the product owner). Hosted CI runs again. Run IDs, heads and merge
commits: `docs/planning/handoffs/2026-12-07-repository-migration-reconciliation.md`.

Added

- ADR-0013 (repository hosting under the owner's personal account) and decisions DEC-OPS-02 to
  DEC-OPS-05, including the temporary branch-protection exception on the GitHub Free plan
  (DEC-OPS-03) with procedural merge enforcement in SESSION-PROTOCOL section 8.3.
- The website back-port plan for Film V2 from `officialjwise/AgentForge-Web`.

Changed

- PR #3 (Phase 0B), PR #4 (SRS 0.3) and PR #5 (Phase 1A) merged into `main` with merge commits
  (`7afebdb`, `b6206a2`, `844ccf4`), each after every CI job passed on its exact head. The
  stacked-branch exception (DEC-0B-16) ended.
- Active repository references, CODEOWNERS (`@officialjwise`), planning records and the
  traceability matrix (0B and 1A rows Implemented) updated. Historical records are unchanged.

Fixed

- CI: ShellCheck 0.9.0 on the runner reports trap handlers as SC2317; the existing SC2329
  directives now name both codes (REC-MIG-01).
- CI: the vcpkg setup action no longer pipes `vcpkg version` into `head` under `pipefail`
  (REC-MIG-02).

### Phase 1A: ForgeSensor portable core (2026-12-07)

Delivered on branch `feat/forgesensor-portable-core`, stacked on the Phase 0B branch (DEC-0B-16).
Commands, commits and exit codes for every result below are in
`docs/evidence/phase-1a/README.md`. No live kernel collection exists yet; every event is
synthetic.

Added

- Wire layout v1 (`raw_event_v1.h`, shared by C and C++) and an allocation-free, bounds-checked
  parser with 14 stable rejection codes (FR-SEN-015).
- The six sensor interfaces with implementations: process normalizer (never emits the exec
  filename, argv or environment), portable and fake clocks, static workload resolver with a
  cgroup allowlist, in-memory, JSON Lines and counting sinks, recording and log health reporters
  (FR-SEN-002, FR-SEN-016, FR-SEN-017, FR-SEN-023).
- Per-stream sequencer (starts at 1, never wraps) and a bounded sequence tracker (FR-SEN-018);
  bounded queue with three overflow policies; two-thread `SensorPipeline` with drain deadline,
  restart and boot-change epochs and reconciled stage counters (FR-SEN-019); health snapshots
  with degraded reasons derived from counters (FR-SEN-020); strict sensor configuration
  (FR-SEN-021).
- `agentforge::sensor_mock`: the mock source, now a separate library, with a deterministic,
  seeded fault plan (FR-SEN-022).
- Contracts: process event 1.1 (optional `workload`, `config_version`, `time_uncertainty_ns`)
  and health 1.0, released snapshots pinned by hash, TypeScript types, a normalized golden
  stream and a degraded health fixture. 90 contract tests.
- Tests: 164 native tests (unit, property, privacy, zero-allocation, corpus replay); three
  libFuzzer harnesses with a generated seed corpus; Google Benchmark microbenchmarks behind the
  optional `benchmarks` vcpkg feature (Apache-2.0); `bench` and `fuzz` presets.
- CI jobs `native-fuzz-smoke` and `native-bench-build`, clang-tidy over the bench sources, and
  `scripts/check-native-portability.sh` (NFR-SEN-007). Not yet run on hosted CI (billing block).

Changed

- `EventSource` now delivers raw records (`start`, `poll`, `stop`, `capabilities`, `counters`)
  instead of the 0B `next()` interface; the 0B mock and its test were replaced (DEC-1A-01).

Fixed

- A lost wake-up in `SensorPipeline::wait_until_idle` found by the pipeline benchmark
  (DEC-1A-12); a GCC 13 `-Wshadow` error (REC-1A-03); an AddressSanitizer
  alloc-dealloc mismatch caused by the allocation test's partial allocator replacement, and its
  link failure under ThreadSanitizer (REC-1A-06). All three were found by lab runs, not the Mac.

### Requirements amendment: work tracking and team collaboration (2026-12-07)

On branch `docs/srs-pm-collaboration`, stacked on the Phase 0B branch (DEC-0B-16). Documentation
only: nothing is implemented, and every new requirement is Planned.

Added

- SRS-AF-001 version 0.3, from Daniel's targeted gap analysis (REC-0B-14): tracked work items
  with member or agent-role assignees (FR-LIF-007), progress derived from recorded events
  (FR-LIF-008), project and milestone progress (FR-LIF-009), discussion threads with mentions
  (FR-LIF-010), cited AI summaries and handoff notes (FR-LIF-011), run handoff (FR-LIF-012),
  GitHub and Linear issue linking (FR-AUT-006), Forge Web views and a notification center
  (FR-WAP-004), extension views (FR-EXT-004) and a rule that collaboration never widens access
  (NFR-SEC-006). Also OD-16, a retention row and an out-of-scope statement: no standalone
  project management product.
- Traceability rows for the ten requirements (274 in total) and threat model 0.3, section 6.13.

- Daniel approved the ten requirements on 2026-12-07 (DEC-0B-17). Prompts 07d, 10b, 11a and 11b
  (revision 1.1) now reference them, with only the acceptance criteria they need. OD-16 stays
  open.

Not changed

- No existing requirement, acceptance criterion, ADR or module, and no other prompt text.

### Phase 0B: engineering foundation (2026-12-07)

Delivered on branch `chore/phase-0b-engineering-foundation`. Commands, commits and exit codes for
every result below are in `docs/evidence/phase-0b/README.md`.

Added

- `packages/contracts`: the sensor process event contract v1 (draft JSON Schema), its TypeScript
  types, synthetic JSON Lines fixtures (valid, minor-version and 26 invalid cases) and the shared
  `expectations.json`. The C++ and TypeScript readers are both checked against it.
- Contract drift check (`test/contract-compat.test.ts`, NFR-EVD-001). Released versions are frozen
  snapshots with pinned canonical SHA-256 values. Within a major version, only annotations and new
  optional fields may change. 78 contract tests pass on the Mac.
- Native build foundation: root CMake project (C++20, no extensions, no named modules), presets
  `dev`, `asan`, `tsan`, `release`, `ci-linux` and `linux-integration`, vcpkg manifest at a pinned
  baseline (GoogleTest 1.18.0, nlohmann-json 3.12.0), clang-format and clang-tidy configuration,
  and VS Code recommendations, tasks and a CodeLLDB launch configuration.
- `native/forge-sensor` portable core: process event types with a PID-reuse-safe process key, the
  `EventSource` interface, a bounded fixture loader with stable error codes, and a deterministic
  `MockEventSource`. 31 GoogleTest tests.
- `scripts/verify-ebpf-env.sh`: a read-only inventory of the portable and eBPF build
  prerequisites, plus an explicit lab-only `--generate-vmlinux` mode (not run). Its tests:
  181 checks on the Mac (Bash 3.2); 180 in the lab (Bash 5.2), where shellcheck is skipped.
- `scripts/check-licenses.mjs` and `scripts/license-policy.json`: the dependency license check
  for the npm inventory and the vcpkg SPDX documents (FR-SEC-004), with 10 tests.
- CI jobs: `licenses`, `native-format`, `native-lint`, `native-linux` (GCC 13 and Clang 18,
  warnings as errors, native SBOM upload), `native-sanitizers` (ASan with UBSan, TSan),
  `native-linux-integration-compile` and `verify-ebpf-env`. A manual-dispatch `native-macos`
  workflow. Every action is pinned by commit SHA.
- Documentation: SRS 0.2, ADR-0006 to ADR-0009 Phase 0B records, threat model 0.2, support matrix,
  updated Linux validation and development guides, `native/forge-sensor/README.md`, third-party
  notices, decision records DEC-0B-01 to DEC-0B-16 and reconciliations REC-0B-01 to REC-0B-13,
  the evidence record, the 0B handoff and the Phase 1 plan.
- Owner decisions of 2026-12-07: the three license exceptions approved (DEC-0B-14), libvips with
  an LGPL review before any artifact containing it is distributed; the Phase 1 plan approved and
  1A authorized for a fresh session (DEC-0B-15); stacked pull requests, merged later with merge
  commits, while hosted CI is blocked (DEC-0B-16, temporary note in `SESSION-PROTOCOL.md` 8.1).
- Prompts: the lab source transfer, lab build environment and lab inventory updated in every
  prompt that uses the lab; prompts 01 and 01a to 01d aligned with the delivered foundation
  (files, presets, drift-check steps, license policy, Mac sanitizer block, lab commands).

Verified

- Mac (macOS 26.5.1, Apple Clang 17): `dev` and `release` presets build with 0 warnings and pass
  31 of 31 tests.
- `agentforge-lab` (Ubuntu 24.04.5, `aarch64`), commits `6a2e88a` and `5ea4878` (the last code
  commit), non-root, one build job: `ci-linux` with GCC 13.3.0 and Clang 18.1.3,
  `linux-integration`, `asan` and `tsan` pass 31 of 31 tests each, with 0 warnings and no
  sanitizer report. These are portable tests and Linux
  compile-only checks. No BPF program was built, loaded or attached.
- Mac, commit `b73bbd5` (license approvals recorded): license checker tests 10 of 10; the npm
  license check exits 0 (405 packages, 400 allowed, 5 under approved exceptions); the native
  check exits 0 (4 ports).

Fixed

- Clang configure failure with CMake 3.28: C++20 module scanning required `clang-scan-deps`,
  which the lab and the CI Clang packages lack. Module scanning is now off (DEC-0B-07).
- Broken Markdown anchors in `README.md`, `docs/planning/roadmap.md` and
  `prompts/00a-public-website-first.md`.

Not included and known limitations

- No eBPF program, kernel collection or live evidence: those start in Phase 1B. No service,
  database or credential.
- Hosted CI has not run and is BLOCKED: every GitHub Actions run so far ended in
  `startup_failure`, caused by a GitHub organization billing restriction that the owner
  confirmed (REC-0A-11, REC-0B-12). No CI result is claimed.
- Mac `asan` and `tsan` are blocked by a sanitizer runtime fault on macOS 26.5.1 (REC-0B-08).
- Any artifact that contains libvips (LGPL-3.0-or-later), such as an image built from the root
  `Dockerfile`, needs an LGPL compliance review before it is distributed (DEC-0B-14).
- The secret scan is pattern based; a dedicated scanner awaits an owner decision (AR-0B-01).

### Phase 0A: public website and repository initialization (2026-12-06)

Added

- Monorepo foundation: pnpm workspaces, Node 22, strict TypeScript, Prettier, EditorConfig,
  ignore rules and a GitHub Actions workflow for the website and design tokens.
- `packages/ui`: framework-neutral design tokens (CSS custom properties plus a typed mirror),
  WCAG contrast tests, and the provisional AgentForge mark and app icon.
- `apps/website`: the public multipage website (Next.js App Router, React, Tailwind CSS) with
  home, platform, agents, IDE, CLI, cloud, DevSecOps, forensic readiness, enterprise, pricing,
  download, docs, changelog, blog, contact, support, trust, status, legal and account entry
  pages. Every capability carries an availability label; every mock UI is labeled as a concept
  preview or illustrative demo. No downloads, accounts, checkout, forms or analytics.
- Visual enhancement pass (owner brief): a homepage story in a fixed order (what it is, why it is
  different, the Forge IDE story, agent roles, lifecycle, design studio, governance, evidence,
  surfaces, backends, security), a multi-device showcase, an animated Forge IDE demo, an agent
  roles orbit around the agent core, a design studio demo (spec, architecture, data model,
  wireframes, refined interface with a comparison slider), a pipeline terminal with Terminal,
  Tests, Logs and Evidence tabs, ForgeSensor and ForgeForensics concept previews with simulated
  data badges, micro-interactions (spotlight cards, magnetic primary actions, scroll reveals,
  animated menus) and a 16-group footer. All previews use synthetic data and local state, pause
  offscreen, have pause controls and render a complete static state under reduced motion.
- `/company` and `/docs/api` pages so that every footer link points to a real page, plus a
  branded error boundary.
- Unit tests (Vitest), end-to-end, demo, accessibility (axe, WCAG 2.2 AA tags) and screenshot
  suites (Playwright). Evidence in `docs/evidence/phase-0a/`.
- CI dependency audit (`pnpm audit --audit-level high`) in the website job.
- Engineering documentation: SRS, architecture, ADRs, threat model, traceability, planning,
  operations (including the local Linux validation lab), commerce boundaries and design brief.
- Independently executable prompts for every phase and subphase in `prompts/`, including
  `prompts/00a-public-website-first.md`.
- Planning records (`docs/planning/`), the session handoff template and the first handoff.

Changed

- `docs/api/conventions.md`: 64-bit values (sequences, epochs, nanosecond clocks, cgroup IDs) are
  decimal strings, matching the 0B and 2A prompts.
- SRS FR-WEB-026: canonical links only when an owner-approved origin is configured.

Fixed (design and accessibility review, before merge)

- Four horizontally scrolling tables are now keyboard-focusable named regions, and the axe suite
  also runs at 390 px (8 serious `scrollable-region-focusable` findings at 390 px, now 0).
- First visit follows the operating system color scheme instead of always dark.
- Escape returns focus to the control that opened a menu; the open mobile menu makes the rest of
  the page inert and locks scrolling, and closes itself at the desktop breakpoint.
- Every concept preview is a named group described by its visible label, checked on every route.
- A demo's Pause control pauses every animation inside it; decorative loops outside demos stop
  within five seconds.
- Tokens: `tokens.ts` mirrors every CSS custom property, adds breakpoints, evidence-source colors
  and reduced-motion values; tests compare whole blocks and check focus-ring and source-color
  contrast in both themes (40 token tests).
- CSP uses `form-action 'none'`; indexing needs both the indexing flag and an approved origin;
  hero actions use the required labels; footer links skip prefetch; the docs sidebar collapses
  into a disclosure below 1024 px; link-status colors corrected; unused code removed.

Not included

- No native code, services, infrastructure, model calls, billing or deployments. Those begin in
  Phase 0B and later phases after owner review.
