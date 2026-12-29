# Connecting the staff console to the administration API

For whoever replaces the example data in `apps/admin` with the real API. Roles, classes and rules are in [Platform administration](../security/platform-administration.md), and how both APIs work in general is in the [conventions](conventions.md). This page answers the console's two inventories, of its [screens](../../apps/admin/docs/3e-4-integration-inventory.md) and of its [actions](../../apps/admin/docs/staff-action-inventory.md).

**State:** The API side of every screen that belongs to Phase 3C is built, merged and tested on a development machine ([evidence](../evidence/phase-3c/README.md)). The console shows "not available yet" on every route, or example data in its preview. Connecting it is Phase 3E-4.

## What the words in the tables mean

| Word | Meaning |
|---|---|
| **Works** | Built and tested, so it can be connected |
| **Command** | Happens in a terminal with access to the deployment. The console only shows how it stands |
| **Phase …** | Belongs to a later phase. The page says so and shows no number |
| **Never** | Nobody can do it, whatever their role |

## The web server in between

The browser only talks to the console, at `http://127.0.0.1:3302`. The console's server passes two prefixes on and changes nothing in them:

| Prefix | Goes to | What it is |
|---|---|---|
| `/admin/v1` | `http://127.0.0.1:3002` | The administration API |
| `/support/v1` | `http://127.0.0.1:3001` | Five addresses with which support reads what a customer has agreed to. They belong to the customer API |

No other address of the customer API may be reachable through the console.

- **Staff use `127.0.0.1` and customers use `localhost`.** A browser sends the cookies of a host to all of its ports, so the two never share one. The administration does not start if they do.
- A sign-in comes back to the console's own address, so the first prefix has to work before anybody can sign in.
- A rewrite in Next.js has the limits that the [guide for Forge Web](customer-web-integration.md#the-web-server-in-between) lists.
- `@agentforge/sdk-administration` has a client for each prefix: `administration` and `supportAccess`. No application for customers may import it.

To have something to look at:

```bash
pnpm setup:dev         # once
pnpm backend:dev       # both APIs and the relay
pnpm db:seed staff     # gives the example staff their roles, in a second terminal
```

| Account | Role |
|---|---|
| `petra.owner`, `otto.owner` | Platform Owner |
| `sam.super` | Super Administrator |
| `selma.security`, `simon.security` | Security Administrator |
| `ines.infra`, `fiona.finance`, `aiko.aiops`, `rene.release` | Infrastructure, Finance, AI Operations, Releases |
| `sunny.support` | Customer Support Agent |
| `pavel.auditor` | Platform Auditor. Can read everything that has a right to be read, and changes nothing |

[Local development](../setup/local-development.md#the-administration-api) tells how to get their passwords and codes.

## Signing in and out

| Step | Operation | To know |
|---|---|---|
| Sign in | `startStaffSignIn` | Open `/admin/v1/auth/login?return=<path>` as a page, not with `fetch`. It always asks for a second factor. A failure leads to `/auth/sign-in` with `error` = `cancelled`, `expired`, `unavailable`, `account_disabled` or `failed`. A tab that finishes late, after somebody signed in elsewhere, leads to `/` |
| Who is here | `getStaffSession` | 401 when nobody is. It gives the `csrf_token`, which goes into `X-CSRF-Token` with every change, and says when the session ends |
| What they may do | `getStaffMe` | `roles`, and `abilities` with what each action allows: `read`, `change`, `execute`, `propose`, `approve`, `consent`, `own`. For showing and hiding controls only. The API decides again each time |
| Signed out | none | `/auth/signed-out` works without a session and leads to `/auth/sign-in`. Keycloak's own pages link to both |

**Signing out** takes three steps:

1. Send `signOutStaff` with `fetch`, never as a form. The session is over when the answer arrives.
2. Forget what is in memory, tickets of support included.
3. If `end_session_url` is not null, open it as a page. It ends the session at Keycloak too and leads back to `/auth/signed-out`. If it is null, go there directly.

No form leaves the console's origin this way, so its rule `form-action 'self'` can stay.

**The second factor again.** Every change needs one from the last minutes, except ending one's own sign-in. `step_up.fresh_until` says how long the last one counts, so the console can ask before somebody has written a reason. Otherwise the change answers 401 `auth.step_up_required`:

- Open the sign-in with the address of the current page, then send the same request again, once, with the same body and the same `Idempotency-Key`. The `csrf_token` is a new one by then.
- Signing in leaves the page, and with it everything in memory. Either sign in in a second tab and repeat the request in the first, or keep the request in `sessionStorage` until it has an answer. It holds no credential, but it can hold a name and a reason.
- After 401 `auth.unauthenticated` or `auth.session_revoked`, do not repeat anything. The person signs in and decides again.
- Outside development only a passkey or a security key counts. Keycloak refuses somebody who has none, on a page of its own that says where the first one comes from: the link in the email of an invitation or a reset. Its button leads to `/auth/sign-in`, without an `error`.

## What happens after a change

A change answers 200 with an `outcome`. Say exactly that, never more.

| `outcome` | What it means |
|---|---|
| `executed` | It has happened. With a `review_id`, somebody else has to look at it afterwards |
| `proposed` | Nothing has changed. Somebody else has to approve the request `approval_id` |
| `held` | Nothing has changed yet. It happens at `held_until` unless somebody stops it. Only while one person runs the platform alone |

- `audit_id` is always there. A refusal is an error document, never an `outcome`.
- Some approved requests wait for Keycloak: a new or returning member of staff, a user who gets back in, a reset. They stay `approved` and become `executed` seconds later. If the work fails, the request stays `approved` for good, and the same can be asked for again.
- `reason` has 12 to 500 characters and is kept in the audit trail. Say so next to the field: no secrets and no customer content.
- Every request that changes something needs an `Idempotency-Key`, except signing out, ending one's own session and trying a setting.

Take the buttons from the answers, not from rules in the console: `can` of a request and of a support access, `can_complete` of a review, `ways` of a setting, `can_execute` of a protective control, and `abilities` for the rest.

## Screens

| Route | Operations | State | To know |
|---|---|---|---|
| Shell | `getStaffSession`, `getStaffMe`, `signOutStaff` | Works | Notifications have no operation in this phase. There is no search over everything: `listStaff`, `listCustomerOrganizations` and `listCustomerUsers` take `q` |
| `/` | `getPlatformOverview`, `listPlatformServices`, `listProtectiveControls`, `listApprovals` with `view=to_decide`, `listReviews` | Works | `null` means that there is nothing to count from, not zero. Ask at most once a minute: the numbers are not newer, and each reading is an entry in the audit trail |
| `/approvals`, `/approvals/[id]` | `listApprovals`, `getApproval`, `approve`, `reject`, `cancel` | Works | Emails lead to `/approvals/{approval_id}`. Approving carries most requests out in the same moment. One that waits for Keycloak stays `approved` until that is done, or for good if it fails ([above](#what-happens-after-a-change)). 403 `approval.invalid` says why it can no longer be approved |
| `/staff` | `listStaff`, `getStaffMember`, `inviteStaff`, `grantStaffRole`, `revokeStaffRole`, `suspendStaff`, `reinstateStaff`, `revokeStaffSessions`, `resetStaffAuthenticators`, `listStaffAccess` | Works | An invitation creates the account at Keycloak, which sends the link. A second link waits until the first is over, about four hours, and goes out by itself; its approval stays `approved` until then. A role for a Super Administrator or a Security Administrator needs `expires_at`, one for an owner has none. A new role ends the person's sessions. A reset gives the person a new account at Keycloak and works for somebody who is suspended too: they get the link when they are reinstated |
| `/organizations` | `listCustomerOrganizations`, `getCustomerOrganization`, `suspendOrganization`, `reinstateOrganization`, `listCustomerUsers`, `getCustomerUser`, `disableUser`, `reinstateUser`, `revokeUserSessions`, `resetUserMfa` | Works | A user is disabled everywhere, not in one organization. `resetUserMfa` removes every way to sign in: password, second factors and connected Google and GitHub accounts. It also works for a disabled user, who stays disabled. Show the address next to the button and ask whether it is still the customer's, because their way back goes there. Projects, cases and settings of a customer are out of reach for every role |
| `/access` | `listSupportAccess`, `getSupportAccess`, `endSupportAccess`, `requestEmergencyAccess` | Works | See [Support access](#support-access) |
| `/support` | `requestSupportAccess`, `issueSupportTicket`, `getOrganizationDiagnostics`, `listDataRequests`, `openDataRequest` | Works | Support tickets of customers come with Phase 14B. Nothing carries out data requests yet, and a deletion is recorded as blocked |
| `/configuration`, `/configuration/[key]` | `listPlatformSettings`, `getPlatformSetting`, `listPlatformSettingRevisions`, `comparePlatformConfiguration`, `previewPlatformSetting`, `changePlatformSetting`, `rollBackPlatformSetting` | Works | `previewPlatformSetting` says what a value would lead to. A change needs `If-Match` with the `ETag`. `owner_decisions` are shown here and changed nowhere in the console |
| `/security` | `listPlatformFindings`, `closePlatformFinding`, `getEvidenceHealth`, the settings | Works | Findings are about the platform's own records. Nobody closes what was found about themselves: 403 `policy.separation_of_duties` with `own_action`. Security events and incidents come with Phase 8A, the tool registry with Phase 5A. Evidence says "not connected" as long as the settings name no vault |
| `/security/events/[id]` | none | Phase 8A | |
| `/audit`, `/audit/[id]` | `listPlatformAuditEntries`, `getPlatformAuditEntry`, `verifyPlatformAuditTrail`, `requestPlatformAuditExport`, `listPlatformAuditExports`, `downloadPlatformAuditExport` | Works | Most roles see only their own entries. The check goes in steps: while `complete` is false, go on from `last` |
| `/recovery` | `getGovernanceReadiness`, `listRecoveries`, `cancelRecovery` | Works | Shows whether enough people can ask and decide. The first owner and a recovery are a **Command**; nothing in the console can start one. An owner can stop a recovery here, and the email about one leads here |
| `/infrastructure` | `listPlatformSettings`, `publishPlatformNotice` | Phase 9C | Two things exist: pausing changes for customers is the setting `maintenance.customer_changes`, and a message about maintenance or an incident is a notice |
| `/finance` | none | Phases 9C and 14C | |
| `/ai-operations` | none | Phases 6A and 7B | |
| `/releases` | none | Phase 14D | |
| `/walkthroughs` | none | | Goes away: the real flows replace it |

### Screens that are still missing

| What | Operations | Why it matters |
|---|---|---|
| **One's own account** | `listMyAuthenticators`, `removeMyAuthenticator`, `startStaffSignIn` with `action=add_passkey`, `listMyStaffSessions`, `endMyStaffSession` | Keycloak's own account page is switched off for staff. Without this page nobody can add a second passkey |
| **Reviews** | `listReviews`, `completeReview` | Everything that was done at once or alone waits here for somebody else |
| Notices | `listPlatformNotices`, `publishPlatformNotice`, `withdrawPlatformNotice` | Customers see them |

`receiveStaffLogout` is for Keycloak alone, and `finishStaffSignIn` for the way back from it. The health checks (`live`, `health`, `ready`) are for operators.

## Support access

1. `requestSupportAccess` names an organization, a purpose and a number of minutes. The customer gets an email and decides in their own application, never here.
2. When `state` is `active` and `can` has `open`, `issueSupportTicket` gives a ticket. It is shown once, lasts minutes and ends with the session, also when nobody used the console for too long. Reading with the ticket does not count as using the console. Keep it in memory only.
3. The console sends it as `Authorization: Bearer <ticket>` to `/support/v1`: `getDelegatedAccess`, `getDelegatedOrganization`, `listDelegatedTeams`, `listDelegatedProjects`, `getDelegatedProject`. All of them only read.
4. Every reading stands in both audit trails. `endSupportAccess` ends the access.

401 means that the ticket is over: ask for a new one. 403 `approval.invalid` with `grant_ended` or `grant_expired` means that the access itself is over, and with `out_of_scope` that the customer did not agree to that part.

`requestEmergencyAccess` is for a case that cannot wait for the customer. Somebody else has to approve it, it opens one kind of content of one organization, and the customer is told. When no message can be sent to anybody there, the list of findings shows `customer_not_told` until somebody was told or has called them. It is refused as long as the owner of the platform has set no period for it.

The setting `feature.support_access` is on by default. Before real customers use the platform, either they have a screen to decide on or this setting is off.

## The 52 rows of the matrix

22 rows are built, 27 belong to later phases, and 3 are forbidden for everybody. No row of Phase 3C is missing.

| Rows | Operations | State |
|---|---|---|
| 1 | `getPlatformOverview`, `listPlatformServices`, `listProtectiveControls` | Works |
| 2 | `listCustomerOrganizations`, `getCustomerOrganization`, `listCustomerUsers`, `getCustomerUser` | Works |
| 3, 4 | `suspendOrganization`, `reinstateOrganization` | Works |
| 5 | `disableUser`, `reinstateUser`, `revokeUserSessions`; for staff `suspendStaff`, `revokeStaffRole`, `revokeStaffSessions` | Works |
| 6 | `resetUserMfa` | Works |
| 7, 8 | `inviteStaff`, `grantStaffRole` | Works |
| 9 | none | Never. Asking for it is refused and written down |
| 27 | `requestSupportAccess`, `issueSupportTicket` | Works |
| 28 | `requestEmergencyAccess` | Works. The period for production is an open decision of the owner |
| 29 | none | Never |
| 30 | `getEvidenceHealth` | Works, and says "not connected" as long as the settings name no evidence store. A member that is `null` or missing is not known: show it as that, never as 0 and never as an error. Why it is `degraded` or `down` stands in the `note` of `evidence_store` in `listServices` |
| 35, 36, 43, 44 | `changePlatformSetting`, `rollBackPlatformSetting` | Works. The setting and the direction decide which row it is |
| 45, 46 | The setting `maintenance.customer_changes`; `publishPlatformNotice`, `withdrawPlatformNotice` | Works |
| 47 | `getOrganizationDiagnostics` | Works. Tickets: Phase 14B |
| 48 | `openDataRequest`, `listDataRequests` | Works. Nothing carries the requests out yet |
| 49 | `listPlatformAuditEntries`, `getPlatformAuditEntry`, `verifyPlatformAuditTrail` | Works |
| 50 | `requestPlatformAuditExport`, `listPlatformAuditExports`, `downloadPlatformAuditExport` | Works |
| 51 | `getGovernanceReadiness`, `listRecoveries`, `cancelRecovery` | Command. Who keeps the key in production is an open decision of the owner |
| 52 | none | Never |
| 37 | none | Phase 5A |
| 10 to 14 | none | Phase 6A |
| 24, 25 | none | Phase 6B |
| 15, 16 | none | Phase 7B |
| 38 | none | Phase 8A |
| 19 to 23, 32 | none | Phase 9C-1 |
| 26 | none | Phase 9C-2 |
| 17, 18, 34 | none | Phase 9C-5 |
| 31, 33 | none | Phase 14C |
| 39 to 42 | none | Phase 14D |

## Proposed names and real ones

The inventories were written before the API. Where they differ, the API is right.

| Proposed | Real |
|---|---|
| `…/approvals/{id}:approve`, `:reject`, `:cancel` | `…/approvals/{approval_id}/approve`, `/reject`, `/cancel` |
| `…/staff/{id}/role-grants` | `…/staff/{staff_id}/grants` |
| `…/organizations/{id}:suspend`, `:reinstate` | `…/organizations/{org_id}/suspend`, `/reinstate` |
| `…/organizations/{org}/users/{id}:disable`, `:reset-mfa` | `…/users/{user_id}/disable`, `/mfa/reset` |
| `…/organizations/{id}/data-requests` | `…/data-requests`, with the organization or the user in the body |
| `…/config/{key}/revisions` with `expected_revision` | `…/configuration/{setting_key}/change` and `/rollback` with `If-Match` |
| `…/maintenance`, `:end` | The setting `maintenance.customer_changes` |
| `…/support/tickets/{id}/consent-requests` | `…/support/access` |
| `…/break-glass` | `…/support/emergency-access` |
| `…/audit`, `…/evidence/health` | `…/audit/entries`, `…/evidence-health` |

| Proposed code | What the API answers |
|---|---|
| `role_not_permitted` | 403 `auth.forbidden` |
| `self_approval_prohibited` | 403 `policy.separation_of_duties` with `own_request`, or `own_action` for a review or a finding |
| `self_grant_prohibited` | 403 `policy.self_elevation` with `self_grant` |
| `action_prohibited` | 403 `policy.denied` with `prohibited` |
| `independent_approver_unavailable` | 403 `policy.denied` with `no_independent_approver` |
| `role_conflict` | 403 `policy.denied` with `role_conflict` |
| `owner_decision_pending` | 403 `policy.denied` with `owner_decision_pending` |
| `principal_inactive` | 401 `auth.session_revoked` with `account_disabled` |
| `auth.session_expired` | 401 `auth.unauthenticated` or `auth.session_revoked` |
| `consent_missing`, `consent_denied` | 403 `approval.invalid` with `no_consent` |
| `consent_expired` | 403 `approval.invalid` with `grant_expired`, or `grant_ended` if somebody ended it earlier |
| `stale_revision`, 409 | 412 `precondition.failed` |
| `invalid_value`, `reason_required` | 422 `request.validation_failed`, with a pointer to the field |
| `single_operator_cooling_off` | No error: the `outcome` is `held` |
| `not_in_matrix`, `governed_activation_only`, `secret_never_readable`, `protected_control` | None. No operation exists that could be refused like that |

A request that is already open answers 409 `resource.conflict` with `already_requested`. Six of the nine roles have a longer name than in the preview; the [matrix file](../../packages/contracts/authz/platform-matrix.v1.json) has both, as `console_id`.

## What the preview does differently

- **It decides, and the console must not.** Whether a role may act, whether an approver is independent and what a value leads to all come from the API.
- **It lists who could approve a request.** The API says only whether the viewer can. `getGovernanceReadiness` counts how many people could decide each kind of action.
- **It simulates the customer's answer.** That happens in the customer's application.
- **It has pools, workers, invoices, models, releases and security events.** The API has no numbers for them. `listPlatformServices` names each with the phase that builds it.
- **It marks notifications as read.** There are none.

## A useful order

1. The server in between, the pages `/auth/sign-in` and `/auth/signed-out`, the session and the shell.
2. Approvals, reviews, staff and one's own account.
3. Organizations and users, settings, notices.
4. Audit trail, findings, overview and readiness.
5. Support access, once customers have their screen.
6. The routes of later phases, with their state from `listPlatformServices`.

The [Postman collection for staff](../../postman/README.md) has a request for every operation and workflows with the refusals, which helps to draw the states before the code exists.

## Open points

| Point | What is known |
|---|---|
| How staff reach the console outside of a development machine | An open decision of the owner. It must not be public, and a list of allowed addresses alone is not enough |
| The three periods for production | Open decisions of the owner. Without them, acting alone, recovery and emergency access are refused |
| Notifications in the console | No phase before Phase 10 asks for them. Emails exist |
| Passkeys on real devices, and Safari | Not tried. The tests use a software passkey and Chromium |
