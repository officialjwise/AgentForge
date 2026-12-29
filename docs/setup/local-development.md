# Local development

How to run the AgentForge backend on your own machine: the customer API, the administration API for our own staff, the relay that delivers events and emails, PostgreSQL, NATS, Keycloak and a mail catcher.

You need no account with Google, GitHub, a cloud or a payment provider. Every service listens on this machine only, and no email leaves it.

## What you need

- Node.js 22. `nvm use` reads the version from `.nvmrc`.
- pnpm. `corepack enable` provides the version this repository uses.
- Docker, running, with at least 2 GB of memory. The five containers used about 1 GB on 22 December 2026.

This is developed on macOS with Apple silicon. CI runs the same commands on Ubuntu.

## First start

From the repository root:

```bash
pnpm setup:dev      # packages, passwords, containers and database
pnpm db:seed        # two example organizations (optional)
pnpm backend:dev    # both APIs and the relay; Ctrl+C stops all three
```

When <http://localhost:3001/readyz> answers `{"status":"ok"}`, everything works.

The first run downloads the container images, so it takes a few minutes. You can run each command again at any time. It adds what is missing and keeps everything else.

## Commands

| Command | What it does |
|---|---|
| `pnpm services:start` | Starts the containers. Needed after Docker or the machine was restarted |
| `pnpm services:stop` | Stops them and keeps all data |
| `pnpm services:status` | Shows their state and memory use |
| `pnpm backend:dev` | Builds and runs both APIs and the relay. Start it again after changing code |
| `pnpm db:migrate` | Applies new database migrations |
| `pnpm db:seed` | Adds the example organizations. Existing data stays |
| `pnpm db:seed staff` | Gives the example staff their roles, see [The administration API](#the-administration-api) |
| `pnpm evidence:vault` | Shows, makes, starts, stops or removes [an evidence vault](#an-evidence-vault) for your machine |
| `pnpm env:check` | Says which settings are missing or wrong, and which optional parts are ready |
| `pnpm backend:test` | Runs all backend tests on a database of their own |
| `pnpm postman:sign-in` | Prepares the [Postman collection](../../postman/README.md) for customers: signs the example accounts in and writes a private environment file. `pnpm postman:sign-in staff` does the same for the staff |
| `pnpm postman:test` | Runs both Postman collections against a backend of its own, and the tests that go with them |

The next sections introduce the commands that start with `identity:` and `mail:`.

## Addresses

| What | Address |
|---|---|
| Customer API | <http://localhost:3001> |
| Administration API | <http://127.0.0.1:3002> |
| Every email that was sent | <http://localhost:58025> |
| Keycloak administration console | <http://localhost:58080/admin/> |
| Issuer for customers | `http://localhost:58080/realms/agentforge-customer` |
| Issuer for staff | `http://localhost:58080/realms/agentforge-staff` |
| Discovery document | The issuer, followed by `/.well-known/openid-configuration` |
| PostgreSQL | `127.0.0.1:55432` |
| NATS | `127.0.0.1:54222` |

`pnpm identity:info` prints the Keycloak addresses and client IDs. All ports can be changed, see [Environment variables](environment-variables.md).

## Example accounts

Setup creates ten customers and eleven staff members. They are made up, have `.test` addresses, and each has a random password that exists on your machine only. The six people of Northwind Labs have one role each, so you can see what every role may do. Olivia Owner also has a personal workspace with a case in it.

```bash
pnpm identity:users                                            # everyone, with their role
pnpm identity:credentials olivia.owner@northwind.test --copy   # password to the clipboard
pnpm identity:otp olivia.owner@northwind.test                  # current authenticator code
```

People marked "second factor" are asked for a code after the password. A code works once and changes every 30 seconds.

## Sign in with a browser

The customer web application is not connected to the API yet. Until it is, let the API receive the browser itself:

```bash
WEB_ORIGIN=http://localhost:3001 pnpm backend:dev
```

- Register: <http://localhost:3001/api/v1/auth/login?return=/livez&prompt=create>
- Sign in: <http://localhost:3001/api/v1/auth/login?return=/livez>

Both lead to the AgentForge sign-in pages and end on a page that says `{"status":"ok"}`. You are signed in from then on:

- <http://localhost:3001/api/v1/auth/session> shows who you are.
- <http://localhost:3001/api/v1/me/organizations> lists your organizations.

This was tested in Chromium. Safari may refuse the session cookie, because it is marked secure and this address has no HTTPS.

## The administration API

AgentForge's own staff use it. It has a realm, a session and a database user of its own, and `pnpm backend:dev` starts it as well. The staff console does not use it yet.

The example staff have accounts and no roles, because a role is always given by somebody. There are two ways to change that, and each database can go only one of them:

- `pnpm db:seed staff` gives all eleven their roles. The two owners and the super administrator get theirs directly in your local database, which no program of the platform can do. The others are appointed as in real life: the super administrator asks and an owner agrees. It writes only into a database that `pnpm services:start` has marked as a local one.
- You make the first owner yourself, like the first owner of a real platform. From then on everything takes a role that somebody has.

For the second way the owner needs a passkey, and only a link adds somebody's first one. This sends it:

```bash
pnpm identity:setup-link petra.owner@staff.agentforge.test
```

Open the link in the [local inbox](http://localhost:58025) with a browser that can keep a passkey, and add one. Then there are two commands:

```bash
pnpm admin:bootstrap prepare --person petra.owner@staff.agentforge.test --reason "Owner of my development machine" --roles super_administrator
pnpm admin:bootstrap complete
```

The second one asks for the token that the first one printed. Then it shows an address and a code. Open the address in the same browser and sign in as `petra.owner@staff.agentforge.test`, with the password, an authenticator code and the passkey. All of this works once for each database. Add `--dry-run` to try it and change nothing. [Running the control plane](../operations/control-plane-operations.md#the-first-owner) explains what happens.

To look at the API in a browser, let it receive the browser itself:

```bash
ADMIN_ORIGIN=http://127.0.0.1:3002 pnpm backend:dev
```

- Sign in: <http://127.0.0.1:3002/admin/v1/auth/login?return=/livez>
- <http://127.0.0.1:3002/admin/v1/me> shows who you are, your roles and what they allow.

Use `127.0.0.1` and not `localhost`. A browser sends the cookies of a host to all of its ports, so staff and customers never share one, and the API refuses to start if they do.

On a developer's machine an authenticator app is enough to sign in: for the API because of `STAFF_FACTOR=second_factor`, and for Keycloak because setup applies the staff realm with that exception. Everywhere else both ask for a passkey or a security key. The commands above always do.

## Keycloak

Keycloak knows who people are: addresses, passwords and second factors. What someone may do in AgentForge is stored and decided by AgentForge. Changing a role or a group in Keycloak therefore changes nothing in AgentForge.

Your user name in the administration console is `agentforge-admin`. This copies the password:

```bash
pnpm identity:credentials admin --copy
```

The settings of both realms come from `infrastructure/identity/customer-realm.json` and `staff-realm.json`:

| Command | What it does |
|---|---|
| `pnpm identity:provision` | Applies the files if they changed. Accounts and sessions stay |
| `pnpm identity:check` | Lists every setting in Keycloak that differs from the files, and every application that they do not name |
| `pnpm identity:verify-restart` | Restarts Keycloak, then replaces its container, and checks that settings, pages and sign-ins are the same. Then it lets a start fail and checks that the next one works. Keycloak is away for some seconds, and the inbox is empty afterwards |
| `pnpm identity:provision --force` | Applies the files even if they did not change, which undoes changes made in the console. An application that somebody added stays until they remove it |
| `pnpm identity:setup-link <address>` | Sends an example member of staff the link that adds a passkey |
| `pnpm identity:start`, `identity:stop`, `identity:restart`, `identity:status` | Control Keycloak, its database and the mail catcher alone |

The look of the sign-in pages is described in the [theme guide](../../infrastructure/identity/themes/README.md).

## Emails

All messages end up in the [local inbox](http://localhost:58025). Keycloak sends its own at once. Messages from AgentForge itself, such as an invitation, need the relay that `pnpm backend:dev` runs.

The inbox keeps the newest 500 messages and forgets them when it restarts. It accepts only `.test` addresses and those in `DEV_MAIL_ADDRESSES`.

`pnpm mail:gallery` sends one example of every message AgentForge knows. More is in [Email](email-configuration.md).

## An evidence vault

Without a vault the API works, and every request for evidence is refused. You can have one on your machine, with made-up records only. Its programs are native, so build them once. [DEVELOPMENT.md](../../DEVELOPMENT.md) says what that needs.

```bash
cmake --preset release
cmake --build --preset release --parallel 2 --target forge_evidence forge_accessd forge_dev_pki forge_ingest_test_client

pnpm db:seed                  # the vault is filled for the example organizations
pnpm evidence:vault start
pnpm backend:dev              # again, if it was running: it reads its settings when it starts
```

The first start makes the vault with 60 records of `example-build-server` for Northwind Labs and 60 of `example-own-machine` for Olivia's personal workspace. The two example cases name these sources. It makes two test keys, one for the API and one for the relay, and writes the `EVIDENCE_` settings into `.env`. Settings that name another vault are never replaced.

| Command | What it does |
|---|---|
| `pnpm evidence:vault start` | Makes the vault if there is none, and starts it. What is there already stays as it is. It checks first that this is the vault it made, with made-up data, those two services and exactly its own sources |
| `pnpm evidence:vault status` | Shows whether it runs, and what it holds |
| `pnpm evidence:vault add <organization> <source>` | Adds 60 made-up records of another source. The organization goes by its `slug`, and it can be one that the vault does not know yet. Then add it before you open a case in it |
| `pnpm evidence:vault stop` | Stops it and keeps everything |
| `pnpm evidence:vault remove` | Shows what would be removed. With `--yes` it stops the vault and removes it for good. The two keys stay |

`pnpm services:start` and `pnpm services:stop` include the vault once you have one. After a restart of your machine it does not start by itself. While it is stopped, the API refuses every request for evidence, as it does without one.

After its first start the relay tells the vault about each case. Until the vault has confirmed the scope of a case, nothing is shown for it. A personal workspace also waits until every source that its case names is confirmed as its own. If you add a missing source later, start `pnpm backend:dev` again and the relay asks at once. Otherwise it asks within a day.

**A new organization: add it to the vault first, then open a case in it.** The vault knows the organizations of the example data and those that you have added. When a case is opened in another one, the relay stops that case and logs `security.evidence_scope_differs`, although nothing is wrong. The case then shows no evidence, also after the organization was added. The way out is to add the organization and then let the case go on by hand, [as the operations page says](../operations/control-plane-operations.md#cases-on-which-the-evidence-vault-disagrees). This is a known issue (DC-EVD-044 in the [register](../planning/deferred-capabilities.md)).

## Tests

```bash
pnpm backend:test                     # everything
pnpm backend:test unit integration    # only some suites
```

The suites are `environment`, `unit`, `integration`, `administration`, `audited`, `isolation`, `crash`, `outages`, `identity`, `journeys`, `live`, `seed`, `postman` and `restore`. The command creates its own PostgreSQL and NATS and removes them at the end, so your data is never touched. `--keep` leaves them running for a closer look.

`audited` runs after `administration`. It fails when a staff operation was never seen to leave an entry in the audit trail.

`journeys`, `live`, `seed` and `postman` also use the local Keycloak. For `live`, the ports 3001 and 3002 have to be free, so stop `pnpm backend:dev` first. It also stops Keycloak for about half a minute, to see what the APIs do without it.

`kept` and `joint` run only when you name them, because they need the programs of the [evidence vault](#an-evidence-vault).

`kept` makes a vault of its own in the same way, reads from it, stops and starts everything, reads the same record again and removes the vault. The one that you keep is not touched.

`joint` asks the process of a real evidence vault, `forge-accessd`, which has to be made for this run, with made-up data and two test keys, and removed afterwards. The suite stops, freezes and kills that process and changes stored data behind its back, so never point it at a vault that you want to keep. The variables that it needs begin with `VAULT_` and are described in [Environment variables](environment-variables.md).

## Your data

| What | Where |
|---|---|
| Passwords and keys of the backend | `.env` |
| Passwords and keys of Keycloak, and the example accounts | `~/.agentforge/identity/` |
| The owner's values for development, if you have them | `~/.agentforge/decisions.env`, see [Owner decisions](environment-variables.md#owner-decisions) |
| Organizations, events and queued emails | Docker volumes `agentforge-dev_postgres_data` and `agentforge-dev_nats_data` |
| Anchors of the administration's audit trail | `~/.agentforge/anchors/`, one file for each database |
| The evidence vault, if you made one | `~/.agentforge/vault/agentforge-dev/`, one for each database. Its two keys are in `~/.agentforge/evidence/` |
| Accounts in Keycloak | Docker volume `agentforge-identity_identity_data` |

Git ignores `.env`, and the other places are outside the repository. Stopping or restarting anything keeps all of this.

To start over with an empty backend, delete its data for good and set it up again:

```bash
pnpm evidence:vault remove --yes
docker compose -p agentforge-dev down --volumes
rm -f ~/.agentforge/anchors/agentforge-dev.jsonl
pnpm setup:dev
```

The first line matters if you have a vault: it knows the organizations of the old database, and the new ones get other IDs. The third line belongs to the second. The anchors prove that nobody replaced the audit trail, so the administration would report the new, empty one as a finding.

If you want a new Keycloak as well, also run `docker compose -p agentforge-identity down --volumes` before `pnpm setup:dev`. Never remove Keycloak's data alone. It creates the accounts anew, and AgentForge would take them for different people who happen to have the same addresses.

## A second checkout

Two checkouts can keep separate databases. Do this in the second one before its first start:

1. Copy `.env.example` to `.env`.
2. Change `PG_PORT` and `NATS_PORT` to free ports.
3. Add a line `COMPOSE_PROJECT_NAME=agentforge-second`.
4. Run `pnpm setup:dev`.

Both use the same Keycloak, with the sign-in pages of the checkout that started it last. Only one of them can run its APIs at a time, because Keycloak sends its sign-out notices to the ports 3001 and 3002.

## When something does not work

| What you see | What to do |
|---|---|
| `Docker is not running` | Start Docker and run the command again. |
| `port is already allocated` or `address already in use` | Another program or checkout uses the port. Stop it, or choose another port: in `.env` for PostgreSQL, NATS and the API, and [in the shell](environment-variables.md#local-services) for Keycloak and the inbox. |
| `Invalid configuration for …` | Run `pnpm setup:dev` if the value is missing. Otherwise look the name up in [Environment variables](environment-variables.md). |
| `PostgreSQL refuses PG_OWNER_PASSWORD` | The database was created with other passwords, usually by another checkout or an older `.env`. Use that `.env`, or start over as described above. |
| The password is right, but the sign-in page says it isn't | Keycloak locks an account for a minute after five wrong passwords, or after two wrong codes in quick succession. It does not say so, because that would help an attacker. Wait a minute. |
| Every request for evidence is refused | `pnpm evidence:vault status` says whether there is a vault, whether it runs and whether the API knows it. Start `pnpm backend:dev` again after its first start. |
| `The vault in … is not used` | It is not as `pnpm evidence:vault` made it. The message says what is different. Remove it and make a new one, unless you want to find out why. |
| An email does not arrive | Check that `pnpm backend:dev` is running and that the address ends in `.test`. |
| After signing in, the browser cannot open `localhost:3200` | That is the web application's address. Start the backend as shown in [Sign in with a browser](#sign-in-with-a-browser). |

On Linux, Keycloak runs in a container that cannot reach an API on the loopback address, so its sign-out notices do not arrive. AgentForge then notices a sign-out at Keycloak within 30 seconds.
