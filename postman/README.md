# AgentForge in Postman

Every HTTP operation of AgentForge as a ready request, and workflows that show how they belong together. Everything runs on your own machine with synthetic accounts.

There are two collections, because two kinds of people use two APIs:

| Collection | For | What it has |
| --- | --- | --- |
| [agentforge-customer](agentforge-customer.postman_collection.json) | Customers, and whoever builds for them | The customer API with 112 operations, 18 workflows and a set of data-driven checks |
| [agentforge-staff](agentforge-staff.postman_collection.json) | The platform's own staff | The administration API with 74 operations, the 5 reads that support has at the customer API, and 15 workflows |

A customer may get the first collection, the environments whose names start with `customer-`, and [data/](data). Do not give the staff collection or its environments to customers. Neither collection holds a secret.

| Also here | What it is |
| --- | --- |
| [environments/](environments) | For each collection a template for local development, the isolated test run, staging and production, without secrets |
| [data/](data) | Synthetic data for the data-driven checks |
| [coverage.md](coverage.md) | Which operations and workflows the collections have |
| [execution-customer.md](execution-customer.md), [execution-staff.md](execution-staff.md) | Which operations really ran, and which answers they showed |

The files are generated from the published contracts. They follow Postman's collection format 2.1, which every current version of Postman can import.

## Start with the customer API

You need the local environment from [Local development](../docs/setup/local-development.md). Once:

```bash
pnpm setup:dev
pnpm db:seed
```

Then, each time:

1. Start both APIs and leave them running: `pnpm backend:dev`
2. In a second terminal: `pnpm postman:sign-in`. It signs nine synthetic people in and prints the path of a private environment file.
3. In Postman, choose *Import* and select the collection and that private file.
4. Choose the environment *AgentForge customer, local, signed in* in the upper right corner.
5. Open *Reference > Organizations > List your organizations and what you may do in each* and send it.

Requests of the reference use olivia, who owns the example organization Northwind Labs. To act as somebody else, replace the variable in *Authorization*, for example with `{{token_max}}`. `pnpm identity:users` lists all accounts and their roles.

An access token lives for five minutes. The collection renews it by itself. After 30 minutes without a request the sign-ins end: run `pnpm postman:sign-in` again and import the file once more.

### Sign in inside Postman

You do not need the private file to sign in as a customer. The collection uses *OAuth 2.0* with an authorization code and PKCE:

1. Import the template *AgentForge customer, local*.
2. Open the collection, *Authorization*, *Get New Access Token*. Postman opens the sign-in page of the local Keycloak.
3. Sign in with a synthetic account. `pnpm identity:credentials <email>` gives you the password, `pnpm identity:otp <email>` the code of the second factor.
4. Choose *Use Token*.

There is no password grant and no test account that skips the sign-in, here as little as in the product.

Requests with a browser session (workflows 1, 2 and 18) send the session cookie and the CSRF token. They come from `pnpm postman:sign-in`, or from the developer tools of a browser that is signed in.

## Start with the administration API

Once, after the steps above:

```bash
pnpm db:seed staff
```

It gives the eleven synthetic members of staff their roles. An appointment takes two people who have a role already, so the two owners and the super administrator get theirs directly in your local database. Everybody else is appointed through the API. Afterwards the platform has owners, and `pnpm admin:bootstrap` refuses for good. If you want to try [the first owner](../docs/setup/local-development.md#the-administration-api) yourself, do that before.

Then, each time:

1. `pnpm backend:dev`
2. In a second terminal: `pnpm postman:sign-in staff`
3. Import the staff collection and the private file that the command names.
4. Choose the environment *AgentForge staff, local, signed in*.
5. Open *Reference > Your staff account > Read who you are and what you may do* and send it.

The administration takes a browser session and nothing else. No access token of anybody opens it, so there is no sign-in inside Postman.

Requests of the reference use pavel, the auditor, who can read everything and change nothing. To send a change, put the values of somebody who may make it into `session` and `csrf`, for example those of `session_sam` and `csrf_sam`. *Workflows > What each role can see* shows who may do what.

Every change needs a second factor from the last five minutes. After that the API answers 401 `auth.step_up_required`: run `pnpm postman:sign-in staff` again and import the file once more. The sign-ins end after 15 minutes without a request.

## Workflows

Run the folder *Workflows* of a collection from top to bottom. Every step checks the exact status, the schema of the answer and what has changed. In the customer collection workflow 4 creates an organization that the later ones use.

| What you want to see | Customers | Staff |
| --- | --- | --- |
| Registration and confirming the address | 1 | |
| Signing in, sessions, signing out | 2, 18 | 1, 15 |
| Second factor and step-up | 3 | 2 |
| Creating an organization, repeating a request safely, pages | 4 | |
| Invitations and members | 5 | |
| Teams, projects, environments | 6 | |
| Evidence in a personal workspace | 7 | |
| Evidence in a managed organization | 8 | |
| Cases and their scope | 9 | |
| Reading and verifying evidence | 10 | |
| Asking for an export, and somebody else approving it | 11 | |
| Settings and the audit trail | 12 | 6, 12 |
| Service identities | 13 | |
| Turning a personal workspace into an organization | 14 | |
| Tenants for the platform's services | 15 | |
| Support looking at content with the customer's agreement | 16 | 9 |
| Asking for a step, and somebody else agreeing to it | 17 | |
| Taking access away | 18 | 4, 7, 8 |
| What each role of the staff may see and do | | 3 |
| Appointing staff | | 4 |
| Asking for a change, deciding about it, taking it back | | 5 |
| Closing an organization, and protecting an account | | 7, 8 |
| Emergency access | | 10 |
| Notices, and a pause for changes | | 11 |
| Requests about personal data | | 13 |
| What runs, and what protects | | 14 |

Some steps need something that Postman alone cannot do. The description of each workflow says what to do by hand:

| Step | Why | By hand |
| --- | --- | --- |
| Registering and coming back from the sign-in page (customers 1; staff 1, 2) | It happens on the pages of the identity provider | Use a browser, then copy `code` and `state` |
| Sending an invitation again (customers 5) | Possible once a minute | Wait a minute |
| Evidence (customers 7, 8) | They show an API without an evidence store | If you have [an evidence vault](../docs/setup/local-development.md#an-evidence-vault), stop it first: `pnpm evidence:vault stop` |
| Evidence (customers 10) | It uses the synthetic store of the tests | Skipped. Only the automated run has that store |
| Converting a workspace (customers 14) | It cannot be undone, so no example account does it | Register somebody new and use their token |
| Creating a tenant (customers 15) | Only the provisioning service may | Set `PROVISIONER_CLIENT_ID=svc-dev-provisioner` in `.env` and start the API again |
| Support asks, the customer agrees (customers 16, staff 9) | It takes both sides | Send the other side's request from the other collection |
| A step that somebody has to agree to (customers 17) | A request opens when a program asks whether the step may be, and no program does that yet | Skipped, except for asking. Only the automated run asks as a program |
| What was approved about an account (staff 4, 8) | The relay does it at the identity provider within seconds | Send the step again after a few seconds |
| Protecting an account (staff 8) | The account loses its password | Register somebody for it and set `customer_email` |
| Emergency access (staff 10) | The platform's owner decides how long it may last | Skipped until `EMERGENCY_ACCESS_MINUTES` has a value, see [Owner decisions](../docs/setup/environment-variables.md#owner-decisions) |
| Google and GitHub | They need credentials of a real application | [Google](../docs/setup/oauth-google.md), [GitHub](../docs/setup/oauth-github.md) |

Four operations cannot succeed from a collection at all. [execution-customer.md](execution-customer.md) and [execution-staff.md](execution-staff.md) say why, and name the test that shows them.

*Data-driven checks* of the customer collection runs once for each row of a file: choose the folder, *Run*, and select [data/organizations-refused.json](data/organizations-refused.json).

## Run everything without Postman

```bash
pnpm postman:test
```

This starts an empty database and a broker, both APIs and the relay, adds the example data, signs everybody in, runs both collections, and removes everything again. For workflow 17 of the customers it also runs the application for decisions inside itself and asks it as a program would, with a stand-in that says that the records of the step can be written as evidence. Outside of tests nothing says that yet. Before the collections it runs the tests of the administration and those against the real identity provider, which cover what a collection cannot do. It ends with an error if anything differs. The local identity stack has to be running (`pnpm services:start`), and the ports 3001 and 3002 have to be free, so stop `pnpm backend:dev` first.

It also compares three lists for each program: the routes that it really serves, the operations of the contracts, and the requests of the collections. Nothing may be missing, twice or invented.

To run only the collections, or one of them:

```bash
pnpm backend:test postman
pnpm backend:test postman --staff
```

The results are in `postman/results/`, which Git ignores: `customer.json` and `staff.json` have each request with its status, duration and checks. Tokens, cookies and bodies are not in them.

The program behind it, [run.mjs](run.mjs), is our own and not Postman. It supports the part of Postman's scripting that these collections use and stops at everything else. Newman and the Postman app have not been tried. To try Newman, once it is approved as a tool:

```bash
npx newman run postman/agentforge-customer.postman_collection.json -e postman/private/customer-local.postman_environment.json --folder Reference
```

## What is not HTTP

A collection has requests and nothing else. These parts of the backend speak another language, and no request stands in for them:

| What | Contract | Tests |
| --- | --- | --- |
| Events that the relay publishes to NATS JetStream | [Event schemas](../packages/contracts/events) | `test/integration/control.test.ts`, and the suites `crash` and `outages` |
| Emails that the relay sends by SMTP | [Message catalogue](../packages/email/src/catalogue.v1.json) | `test/integration/mail.test.ts`, `test/live/mail.test.ts` |
| Commands for the first owner, the recovery of a lost one and the check of an exported trail | [Running the control plane](../docs/operations/control-plane-operations.md) | `test/administration/ceremonies.test.ts`, `test/administration/audit.test.ts` |
| The exchange with the evidence vault | [Evidence access](../packages/contracts/evidence-access/evidence-access-v1.md) | `test/integration/vault.test.ts` and `test/integration/scopes.test.ts` with a made-up vault, `infrastructure/environment/kept.test.mjs` with the real programs |
| What a program asks the process for decisions, in messages that it signs | [Questions and answers](../packages/contracts/policy/exchange-v1.md) | `test/integration/steps.test.ts`, `test/integration/approvals.test.ts` |
| Sign-in at the identity provider, by OpenID Connect | [Realm files](../infrastructure/identity) | `infrastructure/identity/test/journeys.test.mjs`, `test/live/keycloak.test.ts` |

The tests are in [services/api-gateway](../services/api-gateway) unless the path says otherwise.

## What protects you

- Requests go to `http://localhost` and `http://127.0.0.1` only. A script in each collection checks this before each request. In the staff collection it checks both addresses.
- Staging: only hosts that you list in `allowed_hosts`, only over HTTPS, and only reading requests.
- Production: nothing is sent, whatever the environment says. The template exists to document the variables.
- `pnpm postman:sign-in` writes to `postman/private/`. Git ignores the folder, and only you can read it. What is in the files opens synthetic accounts on your machine and nothing else. Do not put them into a shared Postman workspace.
- Customers and staff have a file each, with sessions of their own realm. Neither API accepts a session of the other.
- Postman synchronizes what is in the workspace of an account with its own cloud. Values of an environment stay on your machine unless you [share them](https://learning.postman.com/docs/use/send-requests/variables/share-variables). Do not share the values of the private files. The automated run needs neither Postman nor an account.

## Variables

Both collections:

| Variable | Meaning |
| --- | --- |
| `stage` | `local`, `test`, `staging` or `production`. Decides what may be sent |
| `base_url` | Address of the API. For staff: of the administration API |
| `allowed_hosts` | For staging: hosts that may be asked, separated by commas |
| `issuer` | Address of the realm at the identity provider |
| `mail_url` | The local inbox |
| `session_…`, `csrf_…` | Browser sessions: for customers max (two browsers) and ivy, for staff everybody |
| `org_id`, `project_id` and the other IDs | The example data. Templates hold well-formed IDs that do not exist |
| `etag` | The version for `If-Match`, with its quotation marks |
| `run`, `run_…` | Written by the workflows while they run |

Customers only:

| Variable | Meaning |
| --- | --- |
| `web_origin` | `WEB_ORIGIN` of the API. Requests with a session cookie name it |
| `client_id`, `redirect_uri` | For the sign-in. `forge-cli` is the public client for command lines |
| `evidence_store` | `unavailable`. Only the automated run sets `synthetic` |
| `access_token` | What the requests of the reference send |
| `token_…`, `refresh_…`, `ends_…` | Token, refresh token and end for each person: olivia, adam, sara, ben, audrey, max, ivy, hana, noor |
| `token_provisioner`, `token_pat` | For workflows 15 and 14 |

Staff only:

| Variable | Meaning |
| --- | --- |
| `support_url` | Address of the customer API, where support reads with a ticket |
| `console_origin` | `ADMIN_ORIGIN` of the administration API. Every change names it |
| `session`, `csrf` | What the requests of the reference send |
| `ticket` | What the requests in *What support can read* send. *Get a ticket for an access* answers with one |
| `customer_email` | For workflow 8: a customer's account that nobody else uses |
| `emergency_access` | Not empty if the platform's owner has decided how long emergency access may last |

## When something fails

| What you see | What to do |
| --- | --- |
| "Not sent. Choose the local environment" in the console | No environment is chosen, or an address is not on this machine |
| 401 `auth.unauthenticated` | The sign-in has ended: `pnpm postman:sign-in`, for staff `pnpm postman:sign-in staff` |
| 401 `auth.step_up_required` | The second factor is older than 15 minutes, for staff five: sign in again as above |
| 404 for an ID of a template | The IDs come with the private file |
| 429 `rate_limit.exceeded` | Wait as long as `Retry-After` says |
| `pnpm postman:sign-in` says that no API is ready | Start `pnpm backend:dev` first |
| `pnpm postman:sign-in` waits | A code of the second factor works once. It waits up to 30 seconds for the next |
| "The example data is missing" | Run the command that the message names |
| "`postman/execution-….md` is out of date" | An operation is new, or behaves differently. Look at the results. If they are right: `pnpm backend:test postman --write` |

Each run of the customers' workflows leaves an organization behind, and one person can own 20. [Local development](../docs/setup/local-development.md#your-data) says how to start over with an empty backend.

## Changing something

- Folders, bodies, notes and workflows are in [customer.mjs](customer.mjs) and [staff.mjs](staff.mjs). The rest comes from [the contracts](../packages/contracts/openapi).
- `pnpm postman:build` writes the files, `pnpm postman:check` says whether they are up to date. CI runs the check and both collections.
- An operation that no folder names, or a step that uses an operation which does not exist, stops the build.
