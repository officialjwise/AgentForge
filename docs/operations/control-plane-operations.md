# Running the control plane

For whoever runs the customer API, the administration API and the relay. It says how the first owner is made, how a lost owner is replaced, and what to do when something was given up or does not fit. [Backing up and restoring](control-plane-restore.md) has a page of its own.

**Status, 2026-12-24:** everything here runs and is tested on a developer's machine. There is no staging or production environment. Three things stay open until an owner decides them: where the anchors of the audit trail are kept ([OD-07](../srs/SRS-AF-001.md#14-open-owner-decisions)), who holds the recovery key and who is told about a recovery (OD-18), and the production values of the three periods (OD-17 to OD-19).

## What runs

| Program | Started with | Database role | Who reaches it |
|---|---|---|---|
| Customer API | `node dist/main.js` | `af_app` | Customers, through the web application or a token |
| Administration API | `node dist/admin/main.js` | `af_admin` | Staff only, through the console. Keep it off the public network |
| Relay | `node dist/outbox/relay.main.js` | `af_relay` | Nobody: it has no port |
| Decisions about steps | `node dist/policy/main.js` | `af_policy` | Programs of the platform, on the same machine. **Nothing asks it yet** ([ADR-0062](../adr/ADR-0062-entry-point-for-programs.md)) |
| Commands for migrations, ceremonies, rules and programs | `node dist/db/migrate.js up`, `node dist/admin/ceremony.main.js`, `node dist/policy/owner.main.js` | `af_owner` | Whoever has access to the deployment |

- `pnpm backend:dev` starts the first three on a developer's machine. The fourth has to be started by hand.
- **After every release, activate its rules:** `node dist/policy/owner.main.js rules`. `pnpm setup:dev` and `pnpm db:migrate` do it on a developer's machine. Without rules the process for decisions does not count as ready. Nothing goes back to older rules, and changed rules need a new version.
- A program that asks about steps is added with `node dist/policy/owner.main.js program add` and its public key, and ended with `program end`. A permission that it already has lasts for 60 seconds at most.
- **Migration 0030 gives up after one second** if one of nine tables is in use, and changes nothing then. Run it again when less is going on. The database role `af_policy_hold` has to be there before it. `pnpm services:start` makes it, also for a volume from before. Migration 0031 gives up in the same way.
- The customer API and the process for decisions share `APPROVAL_SECRET`, and neither starts without it. `pnpm setup:dev` adds it to an existing `.env`.
- Each program gets only its own settings and refuses to start when one is missing. [The list of settings](../setup/environment-variables.md) says which program reads what. The password of `af_owner` and the recovery settings belong to no program that keeps running.
- The relay does everything that can wait: events, emails, copies into the customers' audit trails, the anchors, the comparisons, the work at the identity provider and, where a vault is connected, telling it what each case may look at. It needs the event stream, the mail server and the administration address of Keycloak. Several can run at the same time.
- **Stop every customer API and every relay before migration 0028.** Those of the release before it would go on asking the evidence vault and could not write down its answers any more. When the migration has run, start those of the new release. This matters only where a vault is connected.
- Each program says twice a minute that it runs. The console lists the programs and their queues ("See what runs"). One that was not heard of for 90 seconds is shown as down.

## The first owner

It works once in the life of a platform. There is no such page in the console, and no request can do it.

1. An administrator of Keycloak creates the owner's account in the staff realm, with the address and the name and without a password. Then they send the owner a link: **Credential Reset** on the account's **Credentials** tab, with the steps "Verify Email", "Update Password" and "Webauthn Register", good for the four hours that Keycloak proposes. The owner opens it in that time, chooses a password and adds a passkey. An account without a passkey opens nothing, whoever knows its password.
2. Somebody with access to the deployment prepares a token for this one person. `--person` is the address of the account from step 1:

   ```bash
   pnpm admin:bootstrap prepare --person <address of the owner> --reason "First owner of the platform"
   ```

   `--roles` adds roles that a sole founder needs, for example `--roles super_administrator`. In a deployment the command is `node dist/admin/ceremony.main.js bootstrap prepare …`.
3. The owner completes it before the token expires. The command asks for the token, then shows an address and a code. The owner opens the address in any browser and uses the passkey. Whoever signs in with another address is refused (`person_mismatch`), and the token still works for the owner.

   ```bash
   pnpm admin:bootstrap complete
   ```

**The code belongs to the command in front of you.** Never enter one that somebody sends you: they would get your proof of who you are. It opens nothing at the administration API. Together with access to the deployment it could finish a ceremony in your name. The same goes for the codes of a recovery.

`--dry-run` tries either step and changes nothing. Preparing a second token makes the first one worthless. The result stays on the list of what another person has to review. A sole founder cannot review it, so it waits for the next owner.

## Recovering a lost owner

A recovery begins with a signature that is made away from the platform. Everybody is told, it can be stopped, and it takes effect after a waiting period. One recovery gives one thing to one person:

| Outcome | When | What the person gets |
|---|---|---|
| `owner` | No owner can sign in any more | The role Platform Owner. `--replaces` also suspends the lost account |
| `operations` | There is an owner, and nobody who could propose an appointment | The role Super Administrator, for as long as an elevated role may last at most |
| `single_operator` | An action takes two people because there were two once, and there are not now | This owner may decide alone again about such actions of class B |

**Before you need it.** Create the key pair on a machine that has nothing to do with the platform, and keep the file there:

```bash
pnpm admin:recovery key <file>
```

It prints the public half as `RECOVERY_ANCHOR=…`. That line, the addresses of the people who are told (`RECOVERY_CONTACTS`) and the waiting period (`RECOVERY_WAIT_MINUTES`) are settings of the ceremonies. While one of them is missing, every recovery is refused. Who keeps the key is written down outside this repository.

- **The contacts.** At least one has to be somebody who does not belong to the staff and never did. Otherwise a recovery is refused (`contacts_are_staff`), because whoever has taken over the accounts of the staff could keep it from everybody else.
- **After every change of the key or the contacts** run this command once:

  ```bash
  pnpm admin:recovery status
  ```

  The platform remembers the last key and the last contacts that a command was given. When they differ, the audit trail gets an entry (`owner_decision.adopt`, without any address), and the staff and the former contacts get an email. New contacts get none, so tell them yourself. Every other command of a recovery compares as well. Running this one right away means that the email comes when you expect it, and that one which nobody expects is a warning.

**When you need it.**

1. The holder of the key signs a request, away from the platform. `--issuer` is the address of the staff realm.

   ```bash
   pnpm admin:recovery sign --key <file> --issuer <address> --outcome owner \
     --person <address of the new owner> --reason "<what happened>" > request.txt
   ```

2. The person named in it begins the recovery. They sign in with a passkey. Somebody who has none yet gets an account and a link in the same way as the first owner.

   ```bash
   pnpm admin:recovery request request.txt
   ```

   If the platform knows this person already, their new passkey is reported as `factor_unknown`, because the link did not come from the platform. Somebody else closes that finding with a note about the link.

3. All staff who have ever signed in and every registered contact get an email. An owner can stop the recovery in the console, and anybody with access to the deployment with `pnpm admin:recovery cancel --reason "<why>"`. `pnpm admin:recovery status` says how far it is.
4. After the waiting period, the same person completes it. If nobody does so in time, it lapses and needs a new signature.

   ```bash
   pnpm admin:recovery complete
   ```

**What it does not do.** It gives no access to customers' data. It never gives two roles at once. If the account that `--replaces` suspends had support access, that ends and stands in the customer's audit trail, but the customer gets no email about it. The super administrator whom it appoints cannot approve their own proposals, also not as an owner, and actions of class C still take a second person. A request for `operations` counts only when it was signed after the last recovery of an owner was completed, so two signatures made together do not work. The date in a request is the signer's own statement: whoever holds the key could write a later one.

**When the account of an owner is in the wrong hands.** Whoever has it can stop every recovery, and can keep one from beginning by suspending the person it is for. If there is another owner, suspend the account in the console, and no recovery is needed. [These steps](#when-an-account-or-a-link-is-in-the-wrong-hands) let the person back in. The console never suspends the last owner. In that case, take the account away at the identity provider first:

1. In Keycloak, in the staff realm, switch the account off.
2. Wait for six minutes. An access token lives for five minutes, and an answer about it is kept for half a minute, so after that the account can change nothing here any more. A support access that it has open can still read until the staff session counts as idle, 15 minutes at most.
3. Begin the recovery with `--replaces` and the address of the account. If the person it is for was suspended meanwhile, the command says so (`account_disabled`). Name somebody else, for example somebody who is new to the platform.

**What still depends on email.** A recovery takes effect at the end of its waiting period even if no message about it was delivered. The audit trail and the console show it from the beginning, but then nobody was told. So look for `mail.retried` and `mail.failed` with the template `staff.recovery` in the log of the relay during every waiting period, and call at least one contact. This has to change before staging: [DC-ADM-011](../planning/deferred-capabilities.md#33-platform-administration-dc-adm).

**When it is refused**, the command says why and names a code, and the attempt is in the audit trail. After a new key was put in place, a recovery that the former key began can no longer be completed: cancel it and start again.

## The anchors of the audit trail

Once a minute the relay appends the newest digest of the platform's audit trail to the file in `AUDIT_ANCHOR_FILE`. Whoever can change the database cannot change that file, as long as it is really somewhere else. Without this setting nothing is anchored. The relay says so in its log (`anchors.off`), and the check of the trail in the console shows no anchor.

- Keep the file where only the relay can append to it, and copy it to another place regularly. On a developer's machine it lies next to the database, which proves nothing against somebody who controls that machine.
- Never edit, shorten or replace the file. When its last line does not agree with the trail, the relay writes no further line, because that would confirm the wrong trail.
- Entries that are newer than the last anchor have no protection from outside. That is up to a minute, or longer while the file cannot be written.
- Each line confirms the line before it. So the digest in the last line is compared with the trail, but its time is confirmed only by the next line.

To check an export without the database, for example on another machine:

```bash
pnpm audit:verify <export.json> --anchors <copy of the file>
```

It answers `WHOLE` with exit code 0, or names every entry that does not fit, with exit code 1.

## Findings

The relay compares the trails, the anchors and the accounts, and reports what does not fit. A finding is an error line `platform.finding` in its log, and it is on the list of findings in the console. Four kinds stay open until somebody has looked at them and closed them with a note. That is always somebody else than the person whom the finding is about (`own_action`):

| Finding | What it means | What to do |
|---|---|---|
| `chain_broken` | An entry of the platform's audit trail was changed or is gone | Treat it as an attack on the database until you know better. Save the database and the file with the anchors, then compare with an earlier backup |
| `anchor_differs` | The file says something else than the trail (`other_digest`, `entry_gone`), or lines of the file are missing (`lines_lost`) | The same. After a restore from a backup it is expected, see below |
| `record_missing` | A customer's audit trail lacks what the platform did to that customer: it was never written there, or it is gone | Look the entry up in the platform's trail and tell the customer. Nothing adds it later |
| `factor_unknown` | A member of staff has an authenticator app, or a passkey that nothing explains: no link from the platform, and no visit from the console by somebody who had a passkey already. Each link and each visit explains one passkey | Ask the person, by phone. If it is not theirs, suspend them at once and [follow these steps](#when-an-account-or-a-link-is-in-the-wrong-hands). A link that an administrator sent from Keycloak also leads here |

One kind closes by itself or with a note:

| Finding | What it means | What to do |
|---|---|---|
| `customer_not_told` | There was an emergency access to a customer's content, and nobody who answers for that organization could be told: none of them has a confirmed address, or each got too many messages within the hour | Call the customer, then close it with a note. The platform tries again every ten minutes, and closes the finding once a message is on its way |

Three kinds close by themselves when the work is done:

| Finding | What it means | What to do |
|---|---|---|
| `anchor_overdue` | The file cannot be written or read. The problem is named, for example `EACCES` or `unreadable` | Repair the access. Do not create a new file in its place |
| `record_overdue` | A copy into a customer's trail is late by ten minutes or eight attempts | Look at the relay's log. It goes on trying |
| `provider_work_failed` | Work at the identity provider is late or was given up. See the next section | Depends on the code |

## Work at the identity provider

A decision about an account counts in AgentForge at once: somebody who is suspended is out with the next request, also while Keycloak does not answer. The relay then makes Keycloak say the same. It keeps trying while Keycloak is away, and does the work of one person in the order in which it was decided.

Work that cannot succeed is given up. The audit trail has an entry with the outcome `failed` and a code:

| Code | What it means | What to do |
|---|---|---|
| `account_in_use` | The invited address belongs to an account that can already sign in | Find out whose it is. If it belongs to the person, they sign in to the console once and get the role there. Otherwise invite another address. Take the role away from the invitation in both cases. After a reset it means that somebody else has an account with the person's address. Look at it in Keycloak and delete it if it is not theirs, then decide again |
| `account_off` | Somebody switched the account off in Keycloak by hand | Find out why. Switch it on there, then decide again in the console |
| `absent` | The account is gone in Keycloak | Find out who deleted it. A member of staff gets a new one when their ways to sign in are reset. A customer has no way back to their former person yet: whoever registers again is somebody new |
| `address_changed` | Somebody who is reset has another address in Keycloak than in AgentForge. The account stays closed there | For a customer, [make sure of the address](#a-customers-account), then decide again. For a member of staff, find out who changed it and put the address that the console shows back on the account in Keycloak, then decide again. If they really have a new address, suspend them and invite the new one |
| `approval_void` | The approval behind it does not cover this work | Look at the approval. Nothing in the product leads here, so somebody may have changed the database |
| `taken` | Keycloak refuses the address, and nobody has it there. Or the account belongs to another member of staff here. Or somebody registered with the address of a customer while they were reset | Look at both accounts in Keycloak. For a customer, [go on here](#a-customers-account) |
| `declined_…` | Keycloak refused the request with this status | Look at the log of the relay and of Keycloak, then decide again |

An approval whose work failed stays approved and is never carried out later by itself. Decide again when the cause is gone. If it fails again, look at the newest entry in the audit trail: the finding keeps the code of the first failure until the work has succeeded.

A link lets in a passkey, so a second one waits until the first is over. The audit trail says what became of a link that did not go out at once:

| Outcome and code | What it means |
|---|---|
| `held`, `link_open` | An earlier link to this person can still be open. The new one goes out by itself when that is over, at the latest four hours and a quarter after the earlier one went out. Until then the approval that asked for it stays `approved`. If somebody else may have the earlier link, [do not wait for this](#when-an-account-or-a-link-is-in-the-wrong-hands) |
| `cancelled`, `link_waiting` | An earlier decision asked for a link as well, and that one goes out |
| `cancelled`, `has_passkey` | The person has a passkey. They add another one in the console |
| `cancelled`, `superseded` | Somebody was suspended or came back since. The later decision has work of its own |

Good to know:

- After a timeout, or when the relay stops right after a link went out, an invited person can get the same email twice. There is one account all the same. Whichever link they use, a second passkey would be reported as `factor_unknown`.
- A link to set up an account sets a password first and then adds a passkey. Somebody who stops in between has an account that opens nothing yet. The same link works again until it is four hours old, and asks for a password once more. After that they need a new one: reset their ways to sign in.
- Whoever lost the email with the link has to wait for the next one: reset their ways to sign in, and it goes out when the first one is over.
- Send links from the console and not from Keycloak. The platform does not know of the others, so it reports the passkey that comes from them. The first owner is the exception: with their first sign-in the platform takes over what the account has already.
- Whoever signs in without a passkey reads that they have to add one first, and nothing on the way offers to do it. After three attempts Keycloak takes no more of them for five minutes, also with the right password. The link works all the same, and the first sign-in after it waits until the five minutes are over.
- From the decision about a reset until the relay has done its work, nobody can sign in to the console as that person. If the work fails, that ends, and what is still open at Keycloak works again. Suspend the person before you look for the cause. A customer's account stays closed in that case.
- A member of staff who is reset gets a new account at Keycloak, and the one from before is deleted. The audit trail names both (`former_account`, `new_account`), because Keycloak's own events know only the account.
- Resetting the ways to sign in also removes the password. A member of staff gets a link by email. [A customer](#a-customers-account) gets a new account at Keycloak as well and chooses "Forgot password?" on the sign-in page.
- A passkey that somebody removes in the console works at Keycloak until the relay has done its work.
- The two clients for this work (`OIDC_OPERATOR_KEY`, `STAFF_OIDC_OPERATOR_KEY`) can manage accounts in their realm. Only the relay holds their keys.

### When an account or a link is in the wrong hands

Somebody of the staff has a passkey that is not theirs, or somebody else may have read the email with their link. Take these steps:

1. Suspend the person in the console. That counts at once.
2. Reset their ways to sign in while they are suspended. A second person has to agree. The person gets a new account at Keycloak, which stays closed, and the one from before is deleted. Every password, passkey, session and link of it ends with it, and so does a page of Keycloak that somebody still has open.
3. Make sure that nobody else can read the person's email, because the next link goes there. Then reinstate them. The platform sends the link by itself.

Reinstating somebody without the reset gives them back the account as it was, with whatever somebody else has added to it. The same is true when the reset failed: look at the code in the audit trail and decide it again first ([DC-ADM-016](../planning/deferred-capabilities.md#33-platform-administration-dc-adm)).

**The only owner can be reset, although they cannot be suspended.** A super administrator or a security administrator asks for it, and another security administrator agrees, so two other members of staff can do it without the owner. The platform keeps its owner, and the link goes to the owner's own address. But nobody can act as owner until they have followed it. So talk to the owner first, and make sure that they can read their email now. With a second owner there is always somebody who can act. If the account of the only owner is in the wrong hands, take [the way over Keycloak and a recovery](#recovering-a-lost-owner).

If an earlier link went out in the last four hours and a quarter, the new one waits until that time is over, although the earlier one opens nothing any more. Meanwhile another reset is refused (`already_requested`).

What would make the wait for the new link shorter is in the register: [DC-ADM-012](../planning/deferred-capabilities.md#33-platform-administration-dc-adm).

### A customer's account

The reset ends every way to sign in as this person, also for somebody else who was in their account. They get a new account at Keycloak, with their name and address and nothing else. The one from before is deleted, and with it the password, the second factors, the connected Google and GitHub accounts, every session and every page or link that was still open. In AgentForge they stay the same person with the same organizations. From the decision until this work is done, nobody can sign in to the account.

The reset undoes nothing that somebody else did as this person before it, such as new service identities, invitations and roles. The organization's own audit trail shows that, and the console does not. Ask somebody who answers for the organization to go through it and to undo what is not theirs.

The customer gets an email. They choose "Forgot password?" on the sign-in page and connect their accounts again afterwards. Keycloak sends them two messages for that: the first link leads to a page that asks them to confirm their address, and the link in the second one leads to the new password. Both go to the address on their account, so look at the address in the console before you ask for the reset:

- **It is theirs, and nobody else reads their email.** Reset them. A disabled account can be reset too, and it stays disabled.
- **Somebody has changed it.** Disable the account, then reset it. When the request is `executed`, put the right email address on the account in Keycloak, in the customers' realm, and check it there again. Then enable the account in the console. The new address stands in the console once the customer has signed in.
- **It is theirs, but somebody else reads their email.** Disable the account, reset it, and enable it only when that is over.

If the reset fails, the account stays closed, also when somebody enables it in the console. Decide again when the cause is gone:

- `address_changed`: somebody put another address on the account in Keycloak, and nobody has signed in with it since. Put the address that the console shows back on the account in Keycloak, then decide again. If the address in the console is wrong as well, disable the account first and go on as above.
- `taken`: somebody registered with the customer's address while the reset was carried out. Look at that account in Keycloak. If it is not the customer's, delete it there, then decide again.

What happened before can still be looked up. The audit trail names both accounts at Keycloak (`former_account`, `new_account`) and what was connected (`connected_accounts`). Keycloak keeps the events of the deleted account for seven days, in the customers' realm under the ID of the former account. They say, for example, which GitHub account was connected and when.

Disable customers in the console and not in Keycloak. A reset switches the new account on unless the console says that the customer is disabled.

## The evidence vault

The customer API asks the vault once a minute how it is and writes down what it said. The console shows that as the service "Evidence store". Without a vault it says "not connected". So far only a developer's machine can have one, with made-up data ([how to make it](../setup/local-development.md#an-evidence-vault)). This is what the other words mean:

| State | Note | What to do |
|---|---|---|
| Working | | |
| Degraded | It has not verified every organization lately, or it refuses one | Nothing is read for these organizations. **If the log of the customer API has `evidence.vault_refuses`, somebody has to look now**: [see below](#an-organization-that-the-vault-refuses). Without that line the vault still has to verify them, and nobody has to do anything if it was only just started. The vault's own state names them: `forge-accessd status --socket PATH`, on the machine where the vault runs |
| Degraded | It does not take what the customer API has to tell it | The vault was started for reads only. Evidence is read. Start it with statements as well, or releases whose end nobody knows stay open in its ledger |
| Down | It does not answer, it is not the one that was set up, it gives itself more time than the customer API waits, or it serves nobody | Look at the log of the customer API: `evidence.vault_unfit` says which of these. `no_answer`: look whether the vault runs. `it_is_verifying`: it was started a short time ago and serves nobody until it has verified everything, so wait. If this stays, it could not begin: look at `problem` in its own state. `it_serves_nobody`: it refuses every organization, and its own state says why. Do what is said [below](#an-organization-that-the-vault-refuses). `another_vault`: compare its name with `EVIDENCE_VAULT_ID`. `its_limit_is_not_shorter`: start the vault with a time limit below 8 seconds, and do not make the API wait longer |
| Down | Nobody has looked at it in the last two and a half minutes, or the customer API is down | The customer API is what has to be looked at |
| Down | Nobody can tell. The tables do not fit this release | The console runs before its migration, and "Database" says so too. Apply the migrations |

- Until about three minutes after the vault stopped, the console can still say "Working". A read fails at once.
- `unanswered_last_day` counts the questions about evidence that failed at the vault, that found it too busy, or whose end nobody knows. It goes on counting while the vault is down. A refusal by the vault is an answer and does not count.
- The vault takes one question of an organization at a time, and another one waits for a second at most. So a customer who asks many things at once makes the number grow as well, although the vault is well.
- When several customer APIs run, each writes into the same row, and the last one counts. They have to use the same vault.

### An organization that the vault refuses

The vault looks after what it holds while it runs. When it finds something wrong with one organization, it serves this one nothing more and goes on serving the others. The customer API then sends no read for it, notes each request as failed with `vault_refuses_organization`, and logs `evidence.vault_refuses` each time it looks, which is at least once a minute. `forge-accessd status --socket PATH` names the organization with the state `refusing`, and the reason under `problem`:

- **`lock_timeout`**: another program holds the files of this organization. The vault tries again by itself every few seconds. Look for that program only if this stays.
- **`io_error`**: something could not be read, or a stored file is missing. The vault verifies the organization again by itself after a minute, and serves it if that passes. Look at the disk and at the reason if this stays longer than a few minutes. A stored file that stays missing is lost evidence and not only a matter of the disk. Treat that like a changed log, as described in the next point.
- **Anything else, for example `log_changed`**: the files are not what the vault has verified. Treat it like a changed audit trail until you know the cause: save the files of the vault as they are, and compare them with an earlier backup. **Restarting the vault is not the answer.** It then verifies everything again, but it cannot tell you what was changed, or by whom. The restart comes last. The vault never serves this organization again by itself, so restart it when the cause is known and the files are right. It serves the organization only if the full verification passes.

Once the vault says `ready` for the organization again, reads go on within about a minute. The customer API does not have to be started again.

Before 28 December 2026 the customer API looked only at the time of the last verification, and the vault goes on giving that time for an organization that it refuses. So the API went on asking for it, and the console said "Working". The vault refused each of these requests, so nothing was released.

## Events and emails that were given up

**Events.** The relay tries an event ten times (`RELAY_ATTEMPTS`), then sets it aside and logs `relay.dead_lettered`. The console shows how many there are. An event set aside stays in the database with its number of attempts and its last error, and it does not hold up the others. Nothing sends it again by itself, and there is no command for it yet. Once the cause is gone, the administrator of the database looks at what is there and releases it by its ID:

```sql
SELECT id, tenant_id, event->>'event_type' AS type, attempts, last_error_code, dead_lettered_at
  FROM control.outbox_events WHERE dead_lettered_at IS NOT NULL AND published_at IS NULL
 ORDER BY dead_lettered_at;

UPDATE control.outbox_events SET dead_lettered_at=NULL, attempts=0, available_at=now()
 WHERE id='<ID>' AND dead_lettered_at IS NOT NULL AND published_at IS NULL;
```

An event that went out in the meantime is not released again. Write down who released which events, when and why: this statement leaves no entry in an audit trail. The event keeps its ID, and consumers ignore an ID that they know. `EVENT_INVALID` means that the event itself does not match its published form. Sending it again does not help, so report it.

**Emails.** An email is tried up to 100 times until it is too late for it. Then it is marked as failed and its content is deleted, so nobody can send it later. The log line `mail.failed` names the kind of message and the reason. Repeat what caused it, for example send the invitation again.

`mail.staff_limit` says that a member of staff already got 30 messages of the same kind within an hour, so another one was not sent. Messages about requests that wait for their own requester, about roles and ways to sign in, and about recoveries are always sent.

## Cases on which the evidence vault disagrees

So far a vault is connected only in tests and on a developer's machine, so this happens nowhere else.

The vault keeps its own copy of what each case may look at, and the relay compares both sides once a day and when it starts. When they disagree, the case stops: nobody sees evidence for it, nothing more is sent to the vault, and the relay logs `security.evidence_scope_differs`. Treat it like a changed audit trail until you know the cause. This shows the stopped cases with what the vault last said about them:

```sql
SELECT v.tenant_id, v.case_id, v.vault_id, v.stopped_at, v.stopped_code, a.request_id,
       r.revision, r.digest, a.held_version, a.held_digest, a.conflict_id, a.custody_id
  FROM control.vault_cases v
  LEFT JOIN LATERAL (SELECT * FROM control.vault_case_answers
        WHERE case_id=v.case_id AND result='differs' ORDER BY answered_at DESC LIMIT 1) a ON true
  LEFT JOIN control.vault_case_requests r USING (request_id)
 WHERE v.stopped_at IS NOT NULL ORDER BY v.stopped_at;
```

`revision` and `digest` are what the control plane had, `held_version` and `held_digest` what the vault has. The vault's ledger has the same request under `request_id`.

| Code | What it means | What to look at |
|---|---|---|
| `vault_ahead`, `scope_stale` | The vault knows a revision that does not exist here | Was the control plane restored from a backup? Then its newest changes are missing here |
| `vault_behind`, `case_not_registered`, `scope_version_unregistered` | The vault no longer has what it had confirmed | Was the vault restored or made anew under the same name? For `case_not_registered`, see below the table as well |
| `scope_digest_differs`, `scope_conflict` | Both sides have the same revision with different content | Somebody changed one of them outside the application |
| `scope_revoked` | The vault has revoked the case for good | The control plane never does that. Find out who did. The case stays closed |
| `not_found` | The vault has this case for another organization | This cannot happen by itself. Do not let it go on |

**An organization that the vault does not know yet** stops nothing. The relay logs `evidence.organization_not_enrolled` with the case, no evidence is shown for it, and the relay asks again once a day, when it starts, and after each change of the scope of the case. Was the organization added to this vault before? Then look at `pnpm evidence:vault status` first, because the vault may have lost it. If not, enroll a source of the organization, on a developer's machine with `pnpm evidence:vault add <organization> <source>`.

An older relay stopped such a case with `case_not_registered`, and it stays stopped. A vault that has lost its records gives the same code, and that is a real alarm. This shows the cases for which nothing points to a loss: the last question was a registration, and no earlier answer of this vault shows that it knew the organization or that records were not intact. The question about `pnpm evidence:vault status` comes first here as well.

```sql
SELECT v.tenant_id, v.case_id, v.stopped_at
  FROM control.vault_cases v
 WHERE v.stopped_code='case_not_registered'
   AND 'case_scope.register'=(SELECT r.operation FROM control.vault_case_requests r
        WHERE r.case_id=v.case_id AND r.vault_id=v.vault_id ORDER BY r.asked_at DESC LIMIT 1)
   AND NOT EXISTS (SELECT 1 FROM control.vault_case_answers a
        WHERE a.tenant_id=v.tenant_id AND a.vault_id=v.vault_id
          AND (a.result='confirmed' OR (a.result='differs' AND a.code<>'case_not_registered')
               OR (a.result='failed' AND a.code='vault_unverified')));
```

Let a case in this list go on with the statement below. Treat every other stopped case as an alarm, and go by the table.

When the cause is clear and one side was put right, the administrator of the database lets the case go on. The relay then sends every revision again, beginning with the first. The vault confirms those that it has, and refuses again whatever contradicts it, so this cannot overwrite anything there:

```sql
UPDATE control.vault_cases SET stopped_at=NULL, stopped_code=NULL, tries=0, due_at=now()
 WHERE case_id='<ID>' AND stopped_at IS NOT NULL;
```

Write down who let which case go on, when and why: this statement leaves no entry in an audit trail.

**A case that has not stopped and still shows no evidence.** Its newest scope is not confirmed yet, and the relay goes on trying. Each try is on record before the vault is asked, and its answer afterwards. This shows the tries that brought no confirmation, also those that the vault was too busy to record itself:

```sql
SELECT r.asked_at, a.answered_at, request_id, r.operation, r.try, r.revision, a.result, a.code, a.custody_id
  FROM control.vault_case_requests r LEFT JOIN control.vault_case_answers a USING (request_id)
 WHERE r.case_id='<ID>' AND a.result IS DISTINCT FROM 'confirmed'
 ORDER BY r.asked_at DESC LIMIT 20;
```

`lock_timeout` means that the vault was busy or is still verifying itself, `vault_unverified` that it cannot show that its records are intact and serves this organization nothing. With `call_ended`, `call_stopped` and `answer_unusable` nobody knows how far the vault came. The next try finds out. A try without a result is one during which the relay was stopped, one whose answer it could not write down because the database was away, or one that is still under way. The log line `evidence.vault_call` of that try may still have the code. A number that is missing under `try` belongs to a try that the relay could not prepare: nothing was asked, and it logs `evidence.scope_not_prepared` with the case and the place in the program. That is a mistake in the program or in the database, not at the vault. The case waits longer each time, and the others go on. While the vault does not listen at all, nothing is tried and nothing is written.

**A personal workspace that shows no evidence although its scope is confirmed.** The vault has not confirmed that every source of the case belongs to this workspace. The relay logs `evidence.sources_not_enrolled` with the case and the number of missing sources, never their names. This shows them:

```sql
SELECT r.case_id, r.revision, r.asked_at, a.result, a.code, a.sources_missing
  FROM control.vault_case_requests r LEFT JOIN control.vault_case_answers a USING (request_id)
 WHERE r.operation='case_scope.confirm_sources' AND r.case_id='<ID>'
 ORDER BY r.asked_at DESC LIMIT 20;
```

Either the owner of the workspace has mistyped the name of a source, or the source was never enrolled at the vault for this workspace. In a personal workspace nobody can change the scope of a case ([ADR-0048](../adr/ADR-0048-personal-workspaces.md)). After a mistyped name, open another case with the right one. The relay asks again once a day and when it starts. In other organizations a missing source changes nothing.

- **`evidence.sources_not_supported`**: the vault is older than this question. No workspace shows evidence until the vault is replaced by a newer release. The relay asks once a day.
- **`security.evidence_source_lost`**: the vault had confirmed a source for a case of this organization and does not any more. The vault never takes a source back by itself, so treat it like a changed audit trail until you know the cause: was the vault restored from an older copy? The log line names the case that was asked about. It does not stop; in a personal workspace it shows nothing until all of its sources are confirmed. Cases that were confirmed before stay readable, and the relay asks about them again only when their scope changes. So look at the other cases of this organization yourself.

**Releases whose end nobody knows.** The customer API tells the vault about each of them, in at most three tries. This shows the tries that did not reach their goal:

```sql
SELECT r.asked_at, r.access_id, r.attempt, r.try, r.statement_id, r.vault_id, s.result, s.code
  FROM control.vault_statement_requests r LEFT JOIN control.vault_statements s USING (request_id)
 WHERE s.request_id IS NULL OR s.code IS NOT NULL
 ORDER BY r.asked_at DESC LIMIT 20;
```

`unsent` means that the vault certainly heard nothing, and the code says why. With `vault_unreachable` and `vault_busy` the number of the try comes again. Without a result nobody knows how the try ended. After the third try the API gives up, and the vault closes the release in its own ledger.

## Addresses that AgentForge uses itself

The web app has pages of its own under `/account`, `/api` and `/auth`, and under `projects/new` in every organization. So no organization and no project can take these addresses. [One file](../../packages/contracts/addresses/reserved.v1.json) lists them for the API and for the web app. A request for one gets 409 `resource.conflict` with the reason `address_reserved`.

An organization or project from before this rule keeps its address. Nothing renames or locks it. Its people can use the API as before, but the web app cannot open it, because its own page is there. This shows whether there are any, and changes nothing:

```sql
SELECT 'organization' AS kind, id, slug FROM control.organizations
 WHERE slug IN ('account', 'api', 'auth')
UNION ALL
SELECT 'project', id, slug FROM control.projects WHERE slug = 'new';
```

Somebody who may change it gives it another address with `updateOrganization` or `updateProject`. After that the old address is refused for them too. Run the statement again before an address is added to the list.

## After a restore

The page about [restoring](control-plane-restore.md#after-restoring-an-older-state) says what else to do. For the administration:

1. Before the relay starts, move the file with the anchors to a safe place and keep it. It is the only proof of the entries that are missing now. The relay begins a new file and reports `anchor_differs` with `lines_lost` once. With the former file in place it would report `entry_gone` and anchor nothing.
2. Look at the staff: roles, suspensions and removed ways to sign in from after the backup are gone. Do again what is missing, starting with suspensions.
3. Look at open support access, and end what should have ended.
4. Where a vault is connected, expect cases that [stop](#cases-on-which-the-evidence-vault-disagrees) with `vault_ahead`: the vault still has the scopes from after the backup. First make the same changes here again, in the same order, then let the cases go on. Where the content differs, the vault answers `scope_conflict`.
5. Write down who restored what, when and why, and close the finding with that note.

## What is tested

- The bootstrap and a recovery with software passkeys against the real Keycloak, each for somebody who begins with nothing but a link, and an invitation. Then staff sign-in, a change that asks for the passkey again, and signing out (`test/live/staff.test.ts`).
- What a staff password opens without a passkey, alone or with a code from an app, against the realm as its file says: nothing (`infrastructure/identity/test/staff.test.mjs`).
- Both APIs while Keycloak is stopped and after it is back (`test/live/outage.test.ts`).
- Both ceremonies with a software passkey against a test provider, with every refusal, two at the same time, a second attempt with the same request, a crash in between, another key and other contacts (`test/administration/ceremonies.test.ts`).
- The work at the identity provider against a test provider: order, timeouts, two relays, lost answers, a provider that is away or was restored, approvals that were withdrawn, a second link that waits, and which passkeys count as explained (`provider.test.ts`).
- An emergency access of which nobody could be told, and the message that follows later (`support.test.ts`).
- Changed, removed and cut entries, a file that was changed, shortened or cannot be written, and a crash at every step of copying a record (`worker.test.ts`).
- Verification of an export without the database (`programs.test.ts`).
- What the console says about the evidence vault in each state, and that nothing is read for an organization that it refuses, with a made-up vault (`test/integration/vault.test.ts`, `test/administration/overview.test.ts`).
- An event that is set aside while the event stream is stopped, and released with the statement above (`test/integration/failure.ts`).
- Every kind of disagreement with a made-up evidence vault, and going on after it, and a source that is missing or was lost (`test/integration/scopes.test.ts`).
- Whether a step may happen: who asks, for what, once, and what happens when a role is taken away or a session ends meanwhile (`test/integration/steps.test.ts`).
- Reading evidence and registering scopes with the real vault process, in a suite that somebody has to start by name, with a vault made for it (`test/joint`).

Not tested: more than one machine, a file for the anchors on another system, and a recovery by real people with a real key.
