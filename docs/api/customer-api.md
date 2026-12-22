# Customer API

For people who write a client: the web application, the command line, an extension or a test.

**State:** 93 operations work on a development machine. Nothing is deployed, so there is no public address. The questions about evidence are complete on this side and answer 503 until an evidence store is connected.

The [OpenAPI document](../../packages/contracts/openapi/control-plane.v1.json) describes every operation: input, answer, errors and the permission it needs. This page explains what a description of single operations cannot show. General rules, such as paging and errors, are in the [conventions](conventions.md).

## Start

Follow [Local development](../setup/local-development.md). The API is then at `http://localhost:3001`.

TypeScript code uses the generated client, `controlPlane` from `@agentforge/sdk-typescript`. It knows every path, body and answer.

## Signing in

### A browser

The API does the whole sign-in. A web application only sends the browser there and reads who came back.

1. Open `/api/v1/auth/login?return=/projects` as a page, not with `fetch`. Add `prompt=create` for the registration or `provider=google` for one provider. `GET /api/v1/auth/providers` says what is offered.
2. The browser comes back to `return` with a session cookie. If something went wrong, it comes back to `/auth/sign-in` with an `error`.
3. `GET /api/v1/auth/session` says who is signed in and gives the `csrf_token`. Send it as `X-CSRF-Token` with every request that changes something.
4. `POST /api/v1/sessions/current/revoke` signs out.

The web application and the API have to share an origin, because the cookie belongs to one. In development and in production, the web server passes `/api` on to the API.

The same address handles everything a person can do with their account at the identity provider: `action=update_password`, `add_authenticator`, `add_passkey`, `replace_recovery_codes`, `update_email`, `update_profile`, `link_google` and `link_github`. The browser returns with `action_status`.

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
| 404 | Treat it as "does not exist". It can also mean "not for you", and the API never says which |
| 412 | Somebody else changed it. Read it again and show the difference |
| 429 | Wait for the seconds in `Retry-After` |
| 503 `evidence.store_unavailable` | Say that evidence cannot be read now. Never show an empty list |

Show or hide buttons by the `permissions` in the answer about an organization, a project or a case. They are the names from `x-agentforge-action`. The API decides again when the request comes.

## Subjects

### Organizations and people

- Anybody with a confirmed address can create an organization, up to 20. They become its owner.
- `GET /me/organizations` is the list to start from. There is no `GET /orgs`.
- People join by invitation. The link in the email leads to `/auth/invitation#token=…`. The part after `#` never reaches a server; the page sends it with `POST /invitations/lookup`, shows what comes back and then accepts or declines.
- An invitation counts for one address. If the person is not signed in yet, the API remembers it during the sign-in, and `GET /invitations/pending` returns it afterwards.
- An organization has at least one owner. An owner can give every role. An administrator can give `org_admin`, `auditor` and `member`.

### Projects

- A project is open to the organization, or private. A private one is visible to its members and to owners, administrators, security administrators and auditors.
- Environments have a class: development, test, staging or production. A production environment can be changed only by an owner, an administrator or a project administrator, with a recent second factor.
- Projects are archived, not deleted.

### Settings, plan and audit trail

- Each of the five settings has a maximum from the platform. An organization can only be stricter. `null` removes its own value.
- The plan shows limits and use, and never a price. Prices, invoices and payment come with Phase 14.
- The audit trail is read newest first. `GET …/audit-events/verification` recomputes the chain in steps and says whether something was changed.

### Cases and evidence

- An owner or a security administrator opens a case with a purpose and at least one evidence source. Source identifiers are typed in; there is no list of them.
- Opening a case does not make somebody a member. A security administrator or a lead of the case adds people, never themselves. An owner who opened a case gets 404 for it until somebody adds them.
- `scope_confirmed` says whether the evidence store has accepted the current scope. Until then nothing can be read.
- Evidence records arrive with their provenance, coverage and uncertainty. Show those as well: a gap is information.
- An export is asked for by one person and approved by another, who needs a second factor from the last 15 minutes. The bundle itself does not exist yet.
- [ADR-0045](../adr/ADR-0045-cases-and-access-to-evidence.md) explains why it works this way.

## What does not exist yet

| Missing | Comes with |
|---|---|
| Evidence itself, timelines, checked integrity, export bundles | Phases 2B and 2C, connected afterwards |
| Personal preferences on the server, such as theme or notifications | Not planned yet |
| Sending the confirmation email again through this API | Keycloak's own page does it |
| Disconnecting Google or GitHub through this API | Keycloak's account page does it |
| Notes, findings and assignments in a case | Phase 8 |
| Runs, repositories, deployments, budgets | Phases 4 to 9 |
| Prices, payment, invoices | Phase 14 |

## Changing the API

Published operations stay compatible; CI checks it. [The gateway's guide](../../services/api-gateway/README.md) shows how to add one. How the first version was built is in the [Phase 3A notes](phase-3a.md).
