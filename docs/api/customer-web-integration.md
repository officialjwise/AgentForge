# Connecting Forge Web to the customer API

For whoever replaces the example data in `apps/web` with the real API. It goes through the screens one by one. How the API works in general is in the [customer API guide](customer-api.md); read that first.

**State:** The API side of every Phase 3 screen is built, merged and tested on a development machine ([evidence](../evidence/phase-3c/README.md)). The web application still shows example data. Connecting it is Phase 3D-4.

## What the words in the tables mean

| Word | Meaning |
|---|---|
| **Works** | Built and tested, so it can be connected |
| **No evidence yet** | Built and tested on this side. It answers 503 `evidence.store_unavailable` until the evidence store is connected |
| **Keycloak** | A page of the identity provider does it. The application only sends the browser there |
| **Device** | Stays in the browser and needs no server |
| **Phase …** | Belongs to a later phase. Nothing to connect |
| **Open** | No phase asks for it so far. The owner has to say whether it is wanted |

Nothing that Phase 3 asks of the API for these screens is missing. Not verified yet are Google and GitHub with real accounts, and evidence from a real store.

## The web server in between

The browser only talks to the web application. Its server passes everything under `/api` on to the API and changes nothing: path, query, headers, cookies and body on the way in; status, `Location` and `Set-Cookie` on the way out. In development that is `http://localhost:3200/api/…` to `http://localhost:3001/api/…`.

The API knows the application by `WEB_ORIGIN`, `http://localhost:3200` unless set. A request that changes something needs that value in its `Origin` header, which a browser sends by itself.

A rewrite in `next.config.ts` does this. In Next.js 16.5.0 it follows no redirects and hands cookies on. Four things to know about it:

| What it does | What that means |
|---|---|
| It adds no `X-Forwarded-For` | The API counts requests without a session per address, 60 a minute. Without the header all visitors count as one. This does not matter in development. Elsewhere the proxy in front has to set the header and drop what the visitor sent, and the API needs `TRUST_PROXY=loopback`. That setting is safe only if nothing but the web server can reach the API's port |
| When the API does not answer within 30 seconds, or is not running, the browser gets a 500 in plain text | Do not assume that every error is a problem document. Show the usual error state without a code |
| A production build fixes its target | Use a route handler instead if one build has to serve several environments |
| It passes on whatever it gets | `/api` is the only prefix it may cover. The addresses of the administration never go through this application |

Rules for the application itself:

- **Open the sign-in as a page.** Use a link or `location.assign` for `/api/v1/auth/login`, not `fetch` and not a form. The application's own rule `form-action 'self'` stops a form whose answer leads to another host.
- **Keep the `csrf_token` in memory.** It comes from `GET /auth/session` and changes with every sign-in and second factor. Never store it.
- **Let the browser send changes itself.** Cookie, `Origin` and token then come from where they belong. A page that is rendered on the server may read, and passes the visitor's `Cookie` header on.
- **Cache nothing.** Every answer says `no-store`. What a person may see can change between two requests.
- **Expect 401 `auth.step_up_required` at any change.** Owners, administrators, security and billing administrators need a second factor somewhere in the session before they change anything, and before they read cases, evidence or the audit trail. So does somebody in their personal workspace. An organization can ask it of everybody, for everything. Open the sign-in with `acr=mfa`, then send the same request again with the same `Idempotency-Key`.
- **Decide by `code` and `reason`, never by a text.** Show the `correlation_id` with an error.

Start both with:

```bash
pnpm setup:dev      # once
pnpm db:seed        # example data
pnpm backend:dev    # API on 3001

# In a second terminal: the application on 3200, connected to that API
AF_WEB_API_ORIGIN=http://localhost:3001 pnpm --filter @agentforge/web dev:integrated
```

`pnpm --filter @agentforge/web dev` shows the preview with example data and asks no API.

[Local development](../setup/local-development.md#example-accounts) tells how to get the passwords and codes of the example accounts.

| Account | What it is good for |
|---|---|
| `olivia.owner`, `adam.admin`, `sara.security`, `ben.billing`, `audrey.auditor`, `max.member` | The six roles in Northwind Labs. Olivia also has a personal workspace with a case. The private project "Payroll" is invisible to Max |
| `hana.owner`, `noor.member` | Harbor Systems, a second organization. Nothing of the first may appear there |
| `ivy.invitee` | An open invitation to Northwind Labs, and no organization yet |
| `una.unverified` | An address that was never confirmed |

This was tried with Chromium. Safari has not been tried. All cookies are `Secure`, also on `http://localhost`, so test that first there.

## Signing in (`/auth/…`)

| Page | Operations | State | To know |
|---|---|---|---|
| `sign-in` | `listSignInMethods`, then `startSignIn` | Works | The browser comes back by itself; `finishSignIn` belongs to the API. A failure returns to this page with `error` = `cancelled`, `expired`, `unavailable`, `account_disabled`, `registration_closed` or `failed`, and `return` if there was one. Google and GitHub are tested with simulated providers; trying them with real accounts is [under way](../evidence/phase-3b/README.md) |
| `sign-in`, company | `listSignInMethods` | Phase 13 | `sso` is in the list and never `available`. Do not draw it |
| `sign-up` | `startSignIn` with `prompt=create` | Works | Only if `self_registration` is true |
| `verify-email` | none | Keycloak | Its page sends the message again. The application needs no such page |
| `recover`, `mfa`, `mfa-recovery` | none | Keycloak | Recovery starts on Keycloak's sign-in page. For a step-up open `startSignIn` with `acr=mfa` |
| `invitation` | `lookupInvitation`, `pendingInvitation`, `acceptInvitation`, `declineInvitation` | Works | Remove the token from the address bar, send it once, forget it. Every unusable link answers 404. 403 with `invitation_account_mismatch` or `email_unverified` says what to do instead |
| `select-organization` | `listMyOrganizations`, `updateMe` with `last_organization_id` | Works | The last choice is a convenience. It gives no right |
| `create-organization` | `createOrganization` | Works | 409 the address name is taken, 429 `quota.exceeded` after 20, 403 `policy.denied` with `feature_off`. See [personal workspaces](#screens-that-are-still-missing) for the alternative |
| `access-denied` | none | Works | For 403 `auth.forbidden`. An organization that somebody does not belong to answers 404, not 403 |
| `session-expired` | none | Works | For 401 `auth.unauthenticated` and `auth.session_revoked` |
| `signed-out` | `signOut` | Works | Clear the state, then follow `end_session_url` if it is not null. The page must work without a session |

`receiveLogout` is for Keycloak alone: it says that a session has ended there. The next request of that browser answers 401 `auth.session_revoked`.

## Account (`/account/…`)

| Part | Operations | State | To know |
|---|---|---|---|
| Profile | `getMe`, `updateMe` | Works | `display_name`, `title` and `time_zone`, with `If-Match`. The full name is Keycloak's: `startSignIn` with `action=update_profile` |
| Identity: address, password, passkeys | `startSignIn` with `action=update_email`, `update_password` or `add_passkey` | Keycloak | The browser returns with `action_status` = `completed`, `cancelled` or `failed`. Offer these only to somebody who is signed in |
| Identity: Google and GitHub | `startSignIn` with `action=link_google` or `link_github` | Keycloak | Connecting works. Which ones are connected, and disconnecting, is on Keycloak's account page only: see [Open points](#open-points) |
| Second factor | `startSignIn` with `action=add_authenticator`, `add_passkey` or `replace_recovery_codes` | Keycloak | `second_factor_at` of the session says whether one was used in this sign-in, not whether one is set up |
| Sessions | `listMySessions`, `endMySession`, `endOtherSessions` | Works | Ending needs a sign-in from the last 15 minutes: 401 `auth.step_up_required` with `sign_in_again`. The current one answers 409 `current_session` |
| Organizations | `listMyOrganizations`, `leaveOrganization` | Works | The last owner cannot leave: 403 `policy.denied` with `last_owner` |
| Invitations for you | `listMyInvitations`, `acceptInvitation`, `declineInvitation` | Works | With `invitation_id` instead of a token |
| Appearance, rows per page | none | Device | No operation keeps them. They stay in `af-web-prefs` |
| Your notifications | none | Phase 10 | |
| Your model defaults | none | Phase 6 | |

## People

| Screen | Operations | State | To know |
|---|---|---|---|
| Members | `listMembers`, `getMember`, `updateMember`, `removeMember` | Works | Search with `q`, filter with `role`. Changing a role needs `If-Match`, and a recent second factor if the role is `org_owner`, `org_admin`, `security_admin` or `billing_admin`. Refusals: 403 `policy.denied` with `last_owner`, and 403 `policy.self_elevation` for one's own role or one above it |
| Teams | `listTeams`, `createTeam`, `getTeam`, `updateTeam`, `deleteTeam`, `listTeamMembers`, `addTeamMember`, `removeTeamMember` | Works | A team gives no rights. Renaming and deleting are not drawn yet |
| Invitations | `listInvitations`, `createInvitation`, `resendInvitation`, `revokeInvitation` | Works | 403 `entitlement.limit_reached` means that the seats are used up. 409 `already_member` or `already_invited`. Sending again within a minute answers 429. `delivery` is `queued`, `sent`, `failed` or null; null means that nobody knows any more, so show nothing |

## Workspace

| Page | Operations | State | To know |
|---|---|---|---|
| Home | `getOrganization`, `listProjects`, `listNotices` | Works | `status` can be `suspended`; everything else then answers 403 `tenant.suspended`. Pins, recent items and drafts stay on the device |
| Projects | `listProjects`, `createProject`, `getProject`, `updateProject`, `archiveProject`, `restoreProject` | Works | Buttons follow the `permissions` of each project. A private project that somebody may not see is a 404 and missing from the list. `visibility` is `organization` or `private` |
| Project members | `listProjectMembers`, `setProjectMember`, `removeProjectMember` | Works | Not drawn yet. An archived project answers 409 `archived` |
| Environments | `listEnvironments`, `createEnvironment`, `updateEnvironment`, `deleteEnvironment` | Works | They are names with a class. Automatic deployment comes with Phase 9 |
| Recent activity | `listAuditEvents` | Works | Only for owners, administrators, security administrators and auditors. Each reading is an entry itself |
| Repositories, Code changes, Reviews, Tests | none | Phases 5, 5A and 6 | |
| New task, Conversations, Agents, Task history | none | Phase 6 | |
| Findings | none | Phase 8 | |
| Deployments, Logs, Monitoring | none | Phases 9 and 10 | |

## Investigations and evidence

| Screen | Operations | State | To know |
|---|---|---|---|
| Investigations | `listCases`, `getCase` | Works | The list has only cases in which the caller has a role; a security administrator sees all. For others the answer is 403, or 404 for a single case |
| Case: people and scope | `createCase`, `updateCase`, `closeCase`, `reopenCase`, `listCaseMembers`, `setCaseMember`, `removeCaseMember`, `changeCaseScope`, `listCaseScopeRevisions` | Works | Not drawn yet. `changeCaseScope` compares `If-Match` with the revision of the scope, not of the case |
| Evidence and Timeline | `listEvidence`, `getEvidence`, `getRawEvidence`, `listTimeline`, `listCustody` | No evidence yet | Show "cannot be read now", never an empty list. Raw evidence also needs a recent second factor |
| Verification | `requestVerification`, `listVerifications`, `getVerification` | No evidence yet | `verdict` can be `incomplete`. That is not a pass |
| Export | `requestExport`, `listExports`, `getExport`, `approveExport`, `rejectExport`, `cancelExport` | No evidence yet | Two people are needed, and `bundle_status` is always `unavailable` until Phase 2C |
| Notes, hypotheses, linked findings, asking for access | none | Phase 8 | Do not draw a working control |

## Settings

| Part | Operations | State | To know |
|---|---|---|---|
| Security policy | `listSettings`, `changeSetting` | Works | `auth.mfa.requirement`, `auth.session.idle_timeout`, `auth.session.absolute_lifetime`, `auth.step_up.max_age`. Owners and security administrators change them, with a recent second factor. The platform's maximum is `max` in the answer. Going beyond it answers 403 with `exceeds_restriction` |
| Invitation expiry | `listSettings`, `changeSetting` | Works | `invitation.expiry`, 1 to 7 days. The preview offers up to 30 |
| Requiring company sign-in | none | Phase 13 | |
| History of a setting | `listSettingChanges` | Works | Not drawn yet. Needs `audit.read` |
| API access | `listServiceIdentities`, `createServiceIdentity`, `getServiceIdentity`, `updateServiceIdentity`, `rotateServiceIdentity`, `disableServiceIdentity` | Works | "Revoke" is `disableServiceIdentity`; there is no delete. Rotating changes the `client_id` too. The secret is in one answer only; a repeated request gives null. Keys do not expire, so leave out the expiry field and the two settings about it |
| Usage | `getEntitlements` | Works | Draw only the items in the answer. `reading` and `limit_kind` tell apart zero, unknown and unlimited. Auditors, security administrators and members may not read it |
| Subscription, plan change, invoices, payment methods | none | Phase 14C | No price comes from this API |
| Integrations | none | Phases 5 and 10 | |
| Notification rules | none | Phase 10 | |
| Model policy | none | Phase 6 | |
| Default visibility of new projects | none | Open | |

## Screens that are still missing

These operations work, and no screen uses them yet.

| What | Operations | Why it matters |
|---|---|---|
| **Support access** | `listOrganizationSupportAccess`, `grantSupportAccess`, `declineSupportAccess`, `revokeSupportAccess` | The platform's switch for support access has to stay off until a customer can decide in the application. The email about a request leads to the start page |
| **Requests for an agreement** | `listStepApprovals`, `getStepApproval`, `agreeToStep`, `refuseStep`, `withdrawApproval`; `askForStep` and `askForFolder` write down that somebody asked | Somebody else has to agree to a step within five minutes. `you_can` says which buttons to draw. Send back the `request_hash` that was shown. If `content_status` is not `available`, nobody can agree. **No request exists yet**, because no program asks ([ADR-0063](../adr/ADR-0063-requests-and-votes.md)) |
| Notices | `listNotices` | Says that changes are paused, and what is planned. Without it people only meet refused changes |
| Personal workspace | `ensurePersonalWorkspace`, `convertOrganization` | Somebody who works alone needs no organization with roles. `governance` says which kind it is. Say what a conversion ends before the button is pressed |
| Cases from before a conversion | `listHistoricalCases`, `requestCaseHandover`, `requestCaseRecovery`, `approveCaseHandover`, `rejectCaseHandover` | Without this page they stay closed after a conversion |
| Name and address name of an organization | `updateOrganization` | |
| Checking the audit trail | `verifyAuditEvents` | |

This application does not need the three operations about tenants (`listTenants`, `createTenant`, `getTenant`). Every organization has a tenant of its own, everything is reached through `orgs`, and only a provisioning program may create a tenant by itself. The health checks (`live`, `health`, `ready`) are for operators.

## What the preview does differently

- **Roles are not rights.** The preview derives buttons from a role. Use the `permissions` of the organization, the project or the case.
- **Owners and evidence.** In the preview an owner sees investigations. In the API an owner opens a case and then has no access to it until somebody adds them.
- **A member's activity.** A plain member has no audit trail. Leave the page out of their navigation.
- **Names.** `auditor` is a role of its own. The six roles are in the [permission matrix](../../packages/contracts/authz/permission-matrix.v1.json).
- **Things that do not exist.** A key's expiry, an address or place for a session, a list of evidence sources, a resend button for the confirmation email.
- **Two states to add.** "Confirm your address first" at an invitation, and "changes are paused".

## A useful order

1. The server in between, `getSession`, signing in and out, and the two error pages.
2. `listMyOrganizations`, choosing and creating an organization, invitations.
3. Members, teams, projects, settings, usage. Each area replaces its part of `src/data`.
4. Notices and support access, so that the platform can switch the latter on.
5. Cases, with evidence shown as "cannot be read now".

`@agentforge/sdk-typescript` has the types of all of these. The [Postman collection](../../postman/README.md) shows each request with a real answer, refusals included, which helps to draw the states before the code exists.

## Open points

| Point | What is known |
|---|---|
| Showing and disconnecting Google and GitHub | Keycloak's account page does both, in Keycloak's own look. It refuses to disconnect somebody's only way to sign in, and says what to do first. An operation would need an administrative right at Keycloak in the customer API, which it does not have on purpose |
| Default visibility of new projects | Only the design of the web application mentions it. A project gets the visibility in the request, and `organization` without one |
| Preferences that follow a person to another device | Same. Today they stay on the device |
| Safari | Not tried |
