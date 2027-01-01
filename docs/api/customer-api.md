# Customer API

For people who write a client: the web application, the command line, an extension or a test.

**State:** 112 operations work on a development machine. Nothing is deployed, so there is no public address. The questions about evidence are complete on this side and answer 503 until an evidence store is connected.

The [OpenAPI document](../../packages/contracts/openapi/control-plane.v1.json) describes every operation: input, answer, errors and the permission it needs. This page explains what a description of single operations cannot show. General rules, such as paging and errors, are in the [conventions](conventions.md). Whoever connects the web application finds each of its screens in [Connecting Forge Web](customer-web-integration.md).

## Start

Follow [Local development](../setup/local-development.md). The API is then at `http://localhost:3001`.

TypeScript code uses the generated client, `controlPlane` from `@agentforge/sdk-typescript`. It knows every path, body and answer.

## Signing in

### A browser

The API does the whole sign-in. A web application only sends the browser there and reads who came back.

1. Open `/api/v1/auth/login?return=/projects` as a page, not with `fetch`. Add `prompt=create` for the registration or `provider=google` for one provider. `GET /api/v1/auth/providers` says what is offered.
2. The browser comes back to `return` with a session cookie. If something went wrong, it comes back to `/auth/sign-in` with an `error`: `cancelled`, `expired`, `unavailable`, `account_disabled` or `failed`. A tab that finishes late, after somebody has signed in elsewhere in the same browser, simply comes back to `/`.
3. `GET /api/v1/auth/session` says who is signed in and gives the `csrf_token`. Send it as `X-CSRF-Token` with every request that changes something.
4. `POST /api/v1/sessions/current/revoke` signs out.

The web application and the API have to share an origin, because the cookie belongs to one. In development and in production, the web server passes `/api` on to the API.

The same address handles everything a person can do with their account at the identity provider: `action=update_password`, `add_authenticator`, `add_passkey`, `replace_recovery_codes`, `update_email`, `update_profile`, `link_google` and `link_github`. Offer these only to somebody who is signed in. The browser returns with `action_status`.

### The command line

It is a public client, `forge-cli`, of the identity provider. It uses the device flow or a browser on the same machine, and sends the access token as `Authorization: Bearer`. The issuer is the only address it has to know; the rest is in the provider's discovery document.

### A program

An administrator creates a [service identity](../adr/ADR-0044-service-identities.md). The answer has the issuer and a `client_id`. The program gets tokens with the client credentials grant. It can do only what is in `allowed_actions`.

## When the API asks for more

| Answer | What the client does |
|---|---|
| 401 `auth.unauthenticated` or `auth.session_revoked` | Sign in again |
| 401 `auth.step_up_required` | Open the sign-in with `acr=mfa`, then repeat the request. With the reason `sign_in_again`, use `prompt=login` instead |
| 403 `auth.csrf_invalid` | Read the session again and repeat once |
| 403 `entitlement.required` or `entitlement.limit_reached` | Say that the plan does not include it, or that its seats are used up |
| 403 `policy.denied` with the reason `feature_off` | Say that this is switched off for everybody at the moment. It concerns new organizations and new personal workspaces |
| 403 `tenant.suspended` | Say that the organization is suspended and that its owners have a message about it |
| 404 | Treat it as "does not exist". It can also mean "not for you", and the API never says which |
| 412 | Somebody else changed it. Read it again and show the difference |
| 429 | Wait for the seconds in `Retry-After` |
| 503 `service.unavailable` with the reason `maintenance` | Say that changes are paused and that reading works. Try again after `Retry-After`; `GET /notices` says what is going on |
| 503 `evidence.store_unavailable` | Say that evidence cannot be read now. Never show an empty list |

Show or hide buttons by the `permissions` in the answer about an organization, a project or a case. They are the names from `x-agentforge-action`. The API decides again when the request comes.

## Subjects

### Organizations and people

- Anybody with a confirmed address can create an organization, up to 20. They become its owner.
- `GET /me/organizations` is the list to start from. There is no `GET /orgs`.
- People join by invitation. The link in the email leads to `/auth/invitation#token=…`. The part after `#` never reaches a server; the page sends it with `POST /invitations/lookup`, shows what comes back and then accepts or declines.
- An invitation counts for one address. If the person is not signed in yet, the API remembers it during the sign-in, and `GET /invitations/pending` returns it afterwards.
- An organization has at least one owner. An owner can give every role. An administrator can give `org_admin`, `auditor` and `member`.

### Personal workspaces

A personal workspace is an organization that one person governs alone. `governance` in the answer about an organization is `personal` or `managed`.

- `PUT /me/personal-workspace` returns the caller's workspace and creates it the first time. It takes no body, and asking again changes nothing. After a conversion it creates a new, empty one. Everything else works under `/orgs/{org_id}` as usual.
- Without a confirmed address the answer is 403 with the reason `email_unverified`. The reason `personal_workspace_exists` (409) means that another account with this address already has one.
- Nobody can be invited or added. These requests answer 403 `policy.denied` with the reason `personal_workspace`, and the permissions are missing from the list, so the buttons are not shown either.
- The owner is a member of each case they open there, with the role `case_personal`. They can read evidence metadata, ask for verifications and ask for exports. They cannot read raw evidence, and nobody can approve their export: `approver_available` is false. Say so before somebody asks for one.
- `POST /orgs/{org_id}/convert` turns it into a managed organization. This cannot be undone. Say before the button is pressed: the cases from this time will close, also for the owner, and opening one takes two people.
- After the conversion nobody can export evidence from this organization, from no case. Asking and approving answer 409 with the reason `historical_evidence`. This ends when the evidence store can leave out records from the personal time. Say this as well before the button is pressed.
- Somebody who wants to keep their history to themselves does not convert. They create a new organization and keep the workspace.

After the conversion, the page for these cases needs four operations. Show it when `case.handover.read` is in the permissions of the organization.

| Step | Operation | Who |
|---|---|---|
| See which cases are closed | `GET /orgs/{org_id}/historical-cases` | The former owner, owners, security administrators |
| Ask to open one | `POST …/{case_id}/handovers` with a lead and a reason | The former owner |
| Ask in their place | `POST …/{case_id}/recovery` | An owner, once the former owner is gone. Before that: 403 with the reason `personal_owner_present` |
| Decide within 7 days | `POST …/{case_id}/handovers/{handover_id}/approve` or `/reject` | A security administrator who neither asked nor will lead the case |

Asking and deciding need a second factor from the last 15 minutes. `title` and `scope` are null for people who do not need them.

### Projects

- A project is open to the organization, or private. A private one is visible to its members and to owners, administrators, security administrators and auditors.
- Environments have a class: development, test, staging or production. A production environment can be changed only by an owner, an administrator or a project administrator, with a recent second factor.
- Projects are archived, not deleted. Restoring one needs room in the plan like creating one, so it can answer `entitlement.limit_reached`. The same holds for reopening a case.

### Settings, plan and audit trail

- Each of the five settings has a maximum from the platform. An organization can only be stricter. `null` removes its own value. The platform's staff can lower the maximum, so read it from the answer and never write it into a screen.
- The plan shows limits and use, and never a price. Prices, invoices and payment come with Phase 14.
- The audit trail is read newest first. `GET …/audit-events/verification` recomputes the chain in steps and says whether something was changed.
- An entry whose `actor.type` is `platform` is something that AgentForge's staff did here, such as a suspension or reading for support. `actor.name` is given only where support asked for access under that name.

### Support access and notices

AgentForge's staff cannot see what belongs to an organization. If support needs to look at something, it asks, and the organization decides.

- `GET /orgs/{org_id}/support-access` lists the requests with the person who asked, the purpose, what they want to see and for how long. `project` is null when they ask about the whole organization: its settings, its teams and all of its projects, private ones included. They never see cases, evidence, members or secrets, and they can change nothing.
- An owner or a security administrator decides with `POST …/{grant_id}/grant` or `/decline`, and ends it at any time with `/revoke`. All three need a second factor from the last 15 minutes. `can` says which of them work now.
- A request that nobody answers lapses at `lapses_at`.
- `kind: emergency` means that nobody was asked: two people at AgentForge decided, for a reason that could not wait. `resource` says which kind of content it opens. Only the platform can end it. Show it prominently.
- Whatever support reads stands in the audit trail as `support.read`.
- **Before this feature is switched on anywhere, the web application needs a screen for it.** The message about a request leads to the organization's start page. As long as there is no screen, the platform's switch for support access stays off.

`GET /notices` returns what the platform has to say to everybody: planned maintenance, an incident or an announcement. `changes_paused` is true while changes are refused. Signing in and out, ending sessions and ending support access keep working during that time.

### Cases and evidence

- An owner or a security administrator opens a case with a purpose and at least one evidence source. Source identifiers are typed in; there is no list of them.
- Opening a case does not make somebody a member. A security administrator or a lead of the case adds people, never themselves. An owner who opened a case gets 404 for it until somebody adds them.
- `scope_confirmed` says whether the evidence store has accepted the current scope. In a personal workspace it also says that the store has found every source of the scope among those of this workspace. Until then nothing can be read.
- A question about evidence can take up to nine seconds, and then ends with 503 `evidence.store_unavailable`. Never repeat it by yourself: each one is an access of its own on record. Let the person ask again.
- Evidence records arrive with their provenance, coverage and uncertainty. Show those as well: a gap is information.
- `withheld` on a page of evidence says how many records are left out because they may be from the time of a personal workspace. Show the number if it is not 0.
- A new case with `awaiting_handover: true` looks back into that time. It is closed from the start and appears among the historical cases.
- An export is asked for by one person and approved by another, who needs a second factor from the last 15 minutes. The bundle itself does not exist yet. `approver_available: false` means that nobody could approve it now.
- [ADR-0045](../adr/ADR-0045-cases-and-access-to-evidence.md) explains why it works this way.

## What does not exist yet

| Missing | Comes with |
|---|---|
| Evidence itself, timelines, checked integrity, export bundles | Phases 2B and 2C, connected afterwards |
| Personal preferences on the server, such as theme or notifications | Not planned yet |
| Sending the confirmation email again through this API | Keycloak's own page does it |
| Listing or disconnecting Google and GitHub through this API | Keycloak's account page does it |
| Notes, findings and assignments in a case | Phase 8 |
| Runs, repositories, deployments, budgets | Phases 4 to 9 |
| Prices, payment, invoices | Phase 14 |

## Changing the API

Published operations stay compatible; CI checks it. [The gateway's guide](../../services/api-gateway/README.md) shows how to add one. How the first version was built is in the [Phase 3A notes](phase-3a.md).
