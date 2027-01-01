# Backing up and restoring the control plane database

For whoever runs the control plane and its database. It says how to save and restore the database on your own machine, what a restore brings back that you may not want, and what has been tested. [Running the control plane](control-plane-operations.md) covers everything else.

**Status, 2026-12-23:** restoring is tested on a small local database with every run of the backend suites. There is no production database, and no backup runs by itself. Where production backups are kept, for how long and under which key is not decided ([OD-07, OD-08 and OD-09](../srs/SRS-AF-001.md#14-open-owner-decisions)). How much data may be lost and how long a restore may take is set after measurements in Phase 13 (NFR-ENT-001).

## What a backup is

- It holds the whole database `agentforge`: customer data, the staff and their decisions, both kinds of audit trail, and secrets in sealed form. Treat the file like the database itself: keep it outside the repository and readable for you alone.
- Only the administrator of the PostgreSQL server can make one. Row-level security holds back every other role, the owner of the tables included.
- The keys are not in it. `SESSION_SECRET` opens the stored browser sessions and the credentials for managing service identities. `MAIL_SECRET` opens emails that are still waiting. `STAFF_SESSION_SECRET` and `STAFF_MAIL_SECRET` do the same for the staff. Keep all four, separately from the backup. Without them the data is still there, but everybody signs in again, waiting emails fail with `content_unreadable`, and clients of service identities have to be removed in Keycloak by hand. `APPROVAL_SECRET` need not be kept: what it seals is over after five minutes.
- Keycloak has a database of its own. The event stream, the evidence vault and the file with the anchors of the audit trail are separate too. None of them is in this backup.

## On your own machine

Save:

```bash
umask 077
docker compose --env-file .env -f infrastructure/docker/compose.dev.yaml exec -T postgres \
  pg_dump -U postgres --format=custom agentforge > ~/agentforge.dump
```

Restore into a new database. The former one stays as it is until you delete its volume.

1. Stop `pnpm backend:dev`, then run `pnpm services:stop`.
2. In `.env`, set a new project name: `COMPOSE_PROJECT_NAME=agentforge-restored`. Add the line if there is none yet. Give `AUDIT_ANCHOR_FILE` another file name as well, because the present file belongs to the former database. Leave the passwords and keys as they are.
3. Run `pnpm services:start`. This creates an empty database with the same roles.
4. Restore, all or nothing:

   ```bash
   docker compose --env-file .env -f infrastructure/docker/compose.dev.yaml exec -T postgres \
     pg_restore -U postgres --dbname=agentforge --exit-on-error --single-transaction < ~/agentforge.dump
   ```

5. Run `pnpm db:migrate`. It brings an older backup to the present version and creates the event stream.
6. Start `pnpm backend:dev` and open `http://localhost:3001/readyz`. It answers `ok` once everything fits together.

To go back, run `pnpm services:stop`, put both former names back or remove the line you added, and run `pnpm services:start`.

## After restoring an older state

Everything since the backup is gone from the database. Other systems still know it. Go through this list before people use the restored system.

| What | What happens | What to do |
|---|---|---|
| Members, roles, access to projects and cases | Access that was taken away after the backup is back | Take it away again. The event stream still names each case for 14 days by default, as `membership.revoked` and `role.revoked`. There is no tool yet that lists them |
| Browser sessions that ended after the backup | Keycloak knows they ended, so they stay ended | Nothing, unless Keycloak was restored too |
| Command-line sessions that were ended in AgentForge | They work again until Keycloak ends them | End them in Keycloak: Sessions, sign out |
| Service identities | A credential that was replaced or disabled after the backup no longer exists in Keycloak, so the program cannot sign in | Rotate or disable the identity again |
| What people asked for, and their votes | A request that was open at the time of the backup is open again. A refusal from after the backup is missing, and something that was used up is not used up any more. All of it is over five minutes after the person asked | Start the process for decisions only when the backup is older than five minutes |
| Emails and events that were waiting | They go out again. An email keeps its Message-ID, an event keeps its ID | Nothing. Consumers have to ignore an event ID they know |
| The order of events | Numbers per subject start again where the backup was, so consumers see numbers they already had | No consumer exists yet. The first one has to settle this |
| Requests sent again with the same `Idempotency-Key` | A request from after the backup runs again | Nothing. Its effects are gone as well |
| The audit trails | They verify, but the entries after the backup are missing. For the platform's own trail the file with the anchors shows it. For the trails of customers nothing outside does | Write down who restored what, when and why. Put the file with the anchors aside before the relay starts, see [After a restore](control-plane-operations.md#after-a-restore) |
| Staff | Roles, suspensions and removed ways to sign in are as they were at the time of the backup, and so is support access | Suspend again whom it concerns before the administration API starts to serve anybody. See the same section |
| Evidence | The vault's own custody records still hold every release. The records of access in this database are older | Compare both once the vault is connected. Until then no evidence is released. Cases whose scope changed after the backup [stop](control-plane-operations.md#cases-on-which-the-evidence-vault-disagrees) by themselves |

## What is tested

`pnpm backend:test restore` runs the drill on a disposable database, also in CI:

1. It fills every table of customers and of the administration, makes a backup, and deletes the server together with its volume.
2. A new server gets the backup. The API must not take the empty server for a working one.
3. The restored database has to equal the backup in every row, rule, right and index.
4. The API process that ran all along goes on: the same browser is still signed in, a repeated request gets its first answer, new entries continue the audit chain, and the waiting email and events go out.
5. Someone who signed out after the backup stays signed out, also for an API process that starts later.
6. The administration goes on as well. The file with the anchors is ahead of the restored trail, so the relay reports it and anchors nothing until the file was put aside.

`test/integration/migrations.test.ts` covers the way forward: a database from Phase 3A keeps everything it holds when it moves to the present version, a migration that fails halfway changes nothing, and a program refuses a database that is newer than itself. There are no migrations backwards. A mistake is corrected by a further migration.

Not tested: a large database, restoring to a chosen moment, a backup from another PostgreSQL version, and backups made by a cloud provider.
