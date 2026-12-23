# Local development

How to run the AgentForge backend on your own machine: the customer API, the relay that delivers events and emails, PostgreSQL, NATS, Keycloak and a mail catcher.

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
pnpm backend:dev    # customer API and relay; Ctrl+C stops both
```

When <http://localhost:3001/readyz> answers `{"status":"ok"}`, everything works.

The first run downloads the container images, so it takes a few minutes. You can run each command again at any time. It adds what is missing and keeps everything else.

## Commands

| Command | What it does |
|---|---|
| `pnpm services:start` | Starts the containers. Needed after Docker or the machine was restarted |
| `pnpm services:stop` | Stops them and keeps all data |
| `pnpm services:status` | Shows their state and memory use |
| `pnpm backend:dev` | Builds and runs the API and the relay. Start it again after changing code |
| `pnpm db:migrate` | Applies new database migrations |
| `pnpm db:seed` | Adds the example organizations. Existing data stays |
| `pnpm env:check` | Says which settings are missing or wrong, and which optional parts are ready |
| `pnpm backend:test` | Runs all backend tests on a database of their own |

The next sections introduce the commands that start with `identity:` and `mail:`.

## Addresses

| What | Address |
|---|---|
| Customer API | <http://localhost:3001> |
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
| `pnpm identity:check` | Lists every setting in Keycloak that differs from the files |
| `pnpm identity:verify-restart` | Restarts Keycloak, then replaces its container, and checks that settings, pages and sign-ins are the same. Then it lets a start fail and checks that the next one works. Keycloak is away for some seconds, and the inbox is empty afterwards |
| `pnpm identity:provision --force` | Applies the files even if they did not change, which undoes changes made in the console |
| `pnpm identity:start`, `identity:stop`, `identity:restart`, `identity:status` | Control Keycloak, its database and the mail catcher alone |

The look of the sign-in pages is described in the [theme guide](../../infrastructure/identity/themes/README.md).

## Emails

All messages end up in the [local inbox](http://localhost:58025). Keycloak sends its own at once. Messages from AgentForge itself, such as an invitation, need the relay that `pnpm backend:dev` runs.

The inbox keeps the newest 500 messages and forgets them when it restarts. It accepts only `.test` addresses and those in `DEV_MAIL_ADDRESSES`.

`pnpm mail:gallery` sends one example of every message AgentForge knows. More is in [Email](email-configuration.md).

## Tests

```bash
pnpm backend:test                     # everything
pnpm backend:test unit integration    # only some suites
```

The suites are `environment`, `unit`, `integration`, `isolation`, `crash`, `outages`, `identity`, `journeys`, `live`, `seed` and `restore`. The command creates its own PostgreSQL and NATS and removes them at the end, so your data is never touched. `--keep` leaves them running for a closer look.

`journeys`, `live` and `seed` also use the local Keycloak. For `live`, port 3001 has to be free, so stop `pnpm backend:dev` first.

## Your data

| What | Where |
|---|---|
| Passwords and keys of the backend | `.env` |
| Passwords and keys of Keycloak, and the example accounts | `~/.agentforge/identity/` |
| Organizations, events and queued emails | Docker volumes `agentforge-dev_postgres_data` and `agentforge-dev_nats_data` |
| Accounts in Keycloak | Docker volume `agentforge-identity_identity_data` |

Git ignores `.env`, and the other places are outside the repository. Stopping or restarting anything keeps all of this.

To start over with an empty backend, delete its data for good and set it up again:

```bash
docker compose -p agentforge-dev down --volumes
pnpm setup:dev
```

If you want a new Keycloak as well, also run `docker compose -p agentforge-identity down --volumes` before `pnpm setup:dev`. Never remove Keycloak's data alone. It creates the accounts anew, and AgentForge would take them for different people who happen to have the same addresses.

## A second checkout

Two checkouts can keep separate databases. Do this in the second one before its first start:

1. Copy `.env.example` to `.env`.
2. Change `PG_PORT` and `NATS_PORT` to free ports.
3. Add a line `COMPOSE_PROJECT_NAME=agentforge-second`.
4. Run `pnpm setup:dev`.

Both use the same Keycloak, with the sign-in pages of the checkout that started it last. Only one API can run at a time, because Keycloak sends its sign-out notices to port 3001.

## When something does not work

| What you see | What to do |
|---|---|
| `Docker is not running` | Start Docker and run the command again. |
| `port is already allocated` or `address already in use` | Another program or checkout uses the port. Stop it, or choose another port: in `.env` for PostgreSQL, NATS and the API, and [in the shell](environment-variables.md#local-services) for Keycloak and the inbox. |
| `Invalid configuration for …` | Run `pnpm setup:dev` if the value is missing. Otherwise look the name up in [Environment variables](environment-variables.md). |
| `PostgreSQL refuses PG_OWNER_PASSWORD` | The database was created with other passwords, usually by another checkout or an older `.env`. Use that `.env`, or start over as described above. |
| The password is right, but the sign-in page says it isn't | Keycloak locks an account for a minute after five wrong passwords, or after two wrong codes in quick succession. It does not say so, because that would help an attacker. Wait a minute. |
| An email does not arrive | Check that `pnpm backend:dev` is running and that the address ends in `.test`. |
| After signing in, the browser cannot open `localhost:3200` | That is the web application's address. Start the backend as shown in [Sign in with a browser](#sign-in-with-a-browser). |

On Linux, Keycloak runs in a container that cannot reach an API on the loopback address, so its sign-out notices do not arrive. AgentForge then notices a sign-out at Keycloak within 30 seconds.
