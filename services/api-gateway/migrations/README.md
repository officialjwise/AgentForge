Add sequential immutable SQL files with lock impact, purpose and forward fix. A transaction advisory lock serializes runners. Status and readiness reject unknown, missing or changed history. Review ALTERs on live tables for timeouts before adopting in any later environment. Never rewrite a deployed digest. Reset drops only the local schemas `control`, `platform` and `policy` with NODE_ENV=test and CONFIRM_RESET=disposable-agentforge. No automated reset. Keep both volumes for diagnosis.

A file that is on `main` never changes: databases have recorded its digest, and `pnpm contracts:check` compares it. There are no migrations backwards. `test/integration/migrations.test.ts` moves a database from Phase 3A forward with its data, and shows that a migration that fails halfway changes nothing. [Backing up and restoring](../../../docs/operations/control-plane-restore.md) is tested as well.

Every table has a data class from [section 12.1 of the SRS](../../../docs/srs/SRS-AF-001.md#121-classification-scheme), written as a comment in the database, for example `C3. Title, description and state of a case.` A column that holds a secret has its own: `C4, encrypted.` or `C4, hash.`. A migration that adds a table adds its class. `test/integration/data-classes.test.ts` fails when one is missing, when a table with customer data lacks row-level security, and when a process can read a secret it does not need.

## Which older tables a migration locks

A header should name the locks of its file. Many do not name all of them, and some are wrong, so this table does. `pnpm db:migrate` runs all files that are still missing in one transaction, so each lock lasts until the last of them has finished. An empty database has nobody who waits.

**A new migration names in its header every older table on which somebody waits, and its author compares that with `pg_locks` in the open transaction before the merge.** Only `0030` and `0031` have a test for it.

- **Everybody waits** who reads or writes a table while a column, a constraint or a row-level security policy is added, changed or removed, or an index is removed (`ACCESS EXCLUSIVE`). The same holds when a foreign key **to** the table is removed, also when it goes with a column of the other table.
- **Writers wait** and readers go on while an index is built (`SHARE`), or a trigger or a foreign key to the table is added (`SHARE ROW EXCLUSIVE`).

| File | Everybody waits | Writers wait | What the header says |
|---|---|---|---|
| `0003` |  | `tenants` | Names them |
| `0005` | `tenants`, `users` |  | Does not name them. It speaks of two policies on `tenants`; one of them is on `users` |
| `0006` |  | `organizations`, `tenants`, `users` | **Wrong:** "New tables only" |
| `0007` | `audit_events`, `idempotency_keys`, `outbox_events`, `web_sessions` | `tenants`, `users` | Does not name them |
| `0008` |  | `tenants`, `users` | **Wrong:** "New table only" |
| `0009` | `auth_sessions` |  | Does not name it |
| `0010` | `service_identities` |  | Does not name it |
| `0011` |  | `audit_events`, `organizations`, `users` | Names `audit_events` only |
| `0012` | `organizations`, `users` | `invitations` | Names them |
| `0013` | `auth_sessions`, `mail_messages`, `outbox_events`, `web_sessions` |  | Names them |
| `0015` | `cases`, `case_scopes`, `evidence_access_records`, `invitations`, `role_grants` | `evidence_access_outcomes`, `organizations`, `users` | Names `role_grants` only, and says that only writers wait |
| `0016` |  | `tenants` | **Wrong:** "so nothing waits" |
| `0017` | `account_events`, `audit_events`, `auth_sessions`, `event_sequences`, `mail_messages`, `organizations`, `outbox_events`, `personal_workspaces`, `role_grants`, `tenant_entitlements`, `tenants`, `users`, `web_sessions`, `platform.approvals`, `platform.users` |  | **Wrong:** one constraint and two indexes on older tables, and "Everything else is new" |
| `0018` | `projects`, `platform.web_sessions` | `organizations`, `users`, `platform.approvals`, `platform.users` | **Wrong:** "New tables only" |
| `0019` | `mail_messages`, `support_grants`, `platform.approvals`, `platform.audit_events`, `platform.auth_sessions`, `platform.evidence_submissions`, `platform.owner_decisions`, `platform.provider_jobs`, `platform.reviews`, `platform.role_grants`, `platform.setting_revisions`, `platform.single_operator_ends`, `platform.trail_records`, `platform.users`, `platform.web_sessions` |  | **Wrong:** "New tables only" |
| `0020` | `mail_messages`, `outbox_events`, `support_reads`, `platform.trail_records` |  | Names its two indexes, and not its policies on all four tables |
| `0021` | `evidence_export_requests` |  | Does not name it |
| `0022` | `support_grants` | `platform.role_grants` | Does not name them |
| `0023` | `mail_messages`, `support_grants`, `platform.authenticators`, `platform.bootstrap_tokens`, `platform.findings`, `platform.provider_jobs` | `platform.audit_events` | Names the constraints that it replaces, and nothing else |
| `0024` | `users` |  | Does not name it |
| `0025` | `evidence_access_outcomes`, `evidence_access_records` |  | Names them |
| `0026` | `evidence_access_outcomes` |  | Names its index, and not the policy, which makes everybody wait |
| `0027` | `cases`, `case_scopes` |  | Names them |
| `0028` | `case_scopes`, `vault_case_answers`, `vault_statements` | `evidence_access_records` | Names `vault_case_answers` and `vault_statements` only |
| `0029` | `cases`, `vault_case_answers`, `vault_case_requests` |  | Names them |
| `0030` | `audit_events`, `auth_sessions`, `organizations`, `personal_workspaces`, `project_environments`, `projects`, `role_grants`, `tenants`, `users` |  | Names them. Gives up after one second if one of them is in use |
| `0031` | `policy.asked`, `policy.questions` | `projects`, `tenants`, `users`, `policy.decisions`, `policy.programs` | Names them. Gives up after one second if one of them is in use |

Tables without a schema are in `control`. `0001`, `0002`, `0004` and `0014` lock no older table in this way.

The table was compared with the database on 28 December 2026, at `84d45dfc`: each file ran in a transaction of its own on an empty PostgreSQL 17 database, and `pg_locks` was read before the commit. `0030` and `0031` came later and have a test that makes the same comparison. The comparison corrected one row, `0028`. It removes the column `revision` of `vault_case_answers`, and with it a foreign key to `case_scopes`, so everybody waits for `case_scopes` and not only writers. `pg_locks` shows which locks are taken, and not how long anybody waits on a full table. All of these files have run on development machines and in CI only, with small tables.
