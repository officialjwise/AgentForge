# What really ran: AgentForge staff API

Written by `pnpm postman:test --write`. Every later run fails when its result differs from this page. The requests go to both APIs and the relay as they run outside of tests, with a database and a broker of their own. A program fills in the pages of the identity provider in place of a person.

| Operations | Administration API | Support access |
| --- | --- | --- |
| In the contract | 74 | 5 |
| Succeeded against the running programs | 70 | 5 |
| Succeeded there, after a sign-in on the pages of the identity provider | 1 | 0 |
| Succeeded there, about something that only this run opens | 0 | 0 |
| Succeeded with the synthetic evidence store only | 0 | 0 |
| Only refused, as asked | 3 | 0 |
| Not run, because something outside is missing | 0 | 0 |
| Not run | 0 | 0 |

## What lies outside

| What | In this run |
| --- | --- |
| Identity provider | The local Keycloak with the development realms. |
| Passkeys | Not used. The synthetic staff have an authenticator app, so the API runs with `STAFF_FACTOR=second_factor`, which only a development machine may do. `services/api-gateway/test/live/staff.test.ts` signs in with a passkey in software. |
| The longest emergency access | The platform's owner decides it, and without a decision nobody gets emergency access. This run uses a value of its own that nobody has decided. |
| Evidence store | No real store is connected yet, and *See whether evidence is kept* says so. |
| Email | Goes to the local inbox and nowhere else. |
| The customers | A program does their part at the customer API: they agree to workflow 9. |
| Postman and Newman | Not used. `postman/run.mjs` sends the requests and runs their scripts. It has the part of `pm` that the collections use and fails at anything else. |

## Administration API

A refusal is a documented failure that a request asked for and got, with the exact status and code.

| Operation | Route | Result | Refusals shown |
| --- | --- | --- | --- |
| `live` | `GET /livez` | Succeeded against the running programs | – |
| `health` | `GET /healthz` | Succeeded against the running programs | – |
| `ready` | `GET /readyz` | Succeeded against the running programs | – |
| `startStaffSignIn` | `GET /admin/v1/auth/login` | Succeeded against the running programs | – |
| `finishStaffSignIn` | `GET /admin/v1/auth/callback` | Succeeded there, after a sign-in on the pages of the identity provider | – |
| `getStaffSession` | `GET /admin/v1/auth/session` | Succeeded against the running programs | `auth.session_revoked` |
| `receiveStaffLogout` | `POST /admin/v1/auth/backchannel-logout` | Only refused, as asked | `request.malformed` |
| `signOutStaff` | `POST /admin/v1/sessions/current/revoke` | Succeeded against the running programs | `auth.csrf_invalid` |
| `getStaffMe` | `GET /admin/v1/me` | Succeeded against the running programs | `auth.unauthenticated` |
| `listMyStaffSessions` | `GET /admin/v1/me/sessions` | Succeeded against the running programs | – |
| `endMyStaffSession` | `DELETE /admin/v1/me/sessions/{session_id}` | Succeeded against the running programs | `resource.conflict` |
| `listStaff` | `GET /admin/v1/staff` | Succeeded against the running programs | `auth.forbidden` |
| `inviteStaff` | `POST /admin/v1/staff/invitations` | Succeeded against the running programs | – |
| `getStaffMember` | `GET /admin/v1/staff/{staff_id}` | Succeeded against the running programs | – |
| `grantStaffRole` | `POST /admin/v1/staff/{staff_id}/grants` | Succeeded against the running programs | `policy.denied`, `policy.self_elevation`, `resource.conflict` |
| `revokeStaffRole` | `POST /admin/v1/staff/{staff_id}/grants/{grant_id}/revoke` | Succeeded against the running programs | – |
| `suspendStaff` | `POST /admin/v1/staff/{staff_id}/suspend` | Succeeded against the running programs | `auth.forbidden` |
| `reinstateStaff` | `POST /admin/v1/staff/{staff_id}/reinstate` | Succeeded against the running programs | – |
| `revokeStaffSessions` | `POST /admin/v1/staff/{staff_id}/sessions/revoke` | Succeeded against the running programs | – |
| `resetStaffAuthenticators` | `POST /admin/v1/staff/{staff_id}/authenticators/reset` | Succeeded against the running programs | – |
| `listMyAuthenticators` | `GET /admin/v1/me/authenticators` | Succeeded against the running programs | – |
| `removeMyAuthenticator` | `DELETE /admin/v1/me/authenticators/{authenticator_id}` | Succeeded against the running programs | `resource.not_found` |
| `listApprovals` | `GET /admin/v1/approvals` | Succeeded against the running programs | – |
| `getApproval` | `GET /admin/v1/approvals/{approval_id}` | Succeeded against the running programs | – |
| `approve` | `POST /admin/v1/approvals/{approval_id}/approve` | Succeeded against the running programs | `auth.forbidden`, `policy.separation_of_duties`, `resource.conflict`, `resource.not_found` |
| `reject` | `POST /admin/v1/approvals/{approval_id}/reject` | Succeeded against the running programs | – |
| `cancel` | `POST /admin/v1/approvals/{approval_id}/cancel` | Succeeded against the running programs | – |
| `listReviews` | `GET /admin/v1/reviews` | Succeeded against the running programs | – |
| `completeReview` | `POST /admin/v1/reviews/{review_id}/complete` | Succeeded against the running programs | `policy.separation_of_duties` |
| `listStaffAccess` | `GET /admin/v1/access-review` | Succeeded against the running programs | – |
| `listCustomerOrganizations` | `GET /admin/v1/organizations` | Succeeded against the running programs | – |
| `getCustomerOrganization` | `GET /admin/v1/organizations/{org_id}` | Succeeded against the running programs | – |
| `getOrganizationDiagnostics` | `GET /admin/v1/organizations/{org_id}/diagnostics` | Succeeded against the running programs | – |
| `suspendOrganization` | `POST /admin/v1/organizations/{org_id}/suspend` | Succeeded against the running programs | `auth.forbidden`, `resource.conflict` |
| `reinstateOrganization` | `POST /admin/v1/organizations/{org_id}/reinstate` | Succeeded against the running programs | – |
| `listCustomerUsers` | `GET /admin/v1/users` | Succeeded against the running programs | – |
| `getCustomerUser` | `GET /admin/v1/users/{user_id}` | Succeeded against the running programs | – |
| `disableUser` | `POST /admin/v1/users/{user_id}/disable` | Succeeded against the running programs | – |
| `reinstateUser` | `POST /admin/v1/users/{user_id}/reinstate` | Succeeded against the running programs | – |
| `revokeUserSessions` | `POST /admin/v1/users/{user_id}/sessions/revoke` | Succeeded against the running programs | – |
| `resetUserMfa` | `POST /admin/v1/users/{user_id}/mfa/reset` | Succeeded against the running programs | `resource.conflict` |
| `listDataRequests` | `GET /admin/v1/data-requests` | Succeeded against the running programs | – |
| `openDataRequest` | `POST /admin/v1/data-requests` | Succeeded against the running programs | – |
| `listPlatformSettings` | `GET /admin/v1/configuration` | Succeeded against the running programs | `auth.forbidden` |
| `comparePlatformConfiguration` | `GET /admin/v1/configuration/comparison` | Succeeded against the running programs | – |
| `getPlatformSetting` | `GET /admin/v1/configuration/{setting_key}` | Succeeded against the running programs | – |
| `listPlatformSettingRevisions` | `GET /admin/v1/configuration/{setting_key}/revisions` | Succeeded against the running programs | – |
| `previewPlatformSetting` | `POST /admin/v1/configuration/{setting_key}/preview` | Succeeded against the running programs | – |
| `changePlatformSetting` | `POST /admin/v1/configuration/{setting_key}/change` | Succeeded against the running programs | `precondition.failed`, `precondition.required`, `request.validation_failed`, `resource.conflict` |
| `rollBackPlatformSetting` | `POST /admin/v1/configuration/{setting_key}/rollback` | Succeeded against the running programs | – |
| `listPlatformNotices` | `GET /admin/v1/notices` | Succeeded against the running programs | – |
| `publishPlatformNotice` | `POST /admin/v1/notices` | Succeeded against the running programs | `auth.step_up_required`, `idempotency.key_reused` |
| `withdrawPlatformNotice` | `POST /admin/v1/notices/{notice_id}/withdraw` | Succeeded against the running programs | `auth.csrf_invalid`, `request.too_large`, `request.unsupported_media_type` |
| `listPlatformAuditEntries` | `GET /admin/v1/audit/entries` | Succeeded against the running programs | – |
| `getPlatformAuditEntry` | `GET /admin/v1/audit/entries/{audit_id}` | Succeeded against the running programs | – |
| `verifyPlatformAuditTrail` | `GET /admin/v1/audit/verification` | Succeeded against the running programs | `auth.forbidden` |
| `requestPlatformAuditExport` | `POST /admin/v1/audit/exports` | Succeeded against the running programs | – |
| `listPlatformAuditExports` | `GET /admin/v1/audit/exports` | Succeeded against the running programs | – |
| `downloadPlatformAuditExport` | `GET /admin/v1/audit/exports/{export_id}` | Succeeded against the running programs | `auth.forbidden` |
| `listPlatformFindings` | `GET /admin/v1/audit/findings` | Succeeded against the running programs | – |
| `closePlatformFinding` | `POST /admin/v1/audit/findings/{finding_id}/close` | Only refused, as asked | `resource.not_found` |
| `listSupportAccess` | `GET /admin/v1/support/access` | Succeeded against the running programs | – |
| `requestSupportAccess` | `POST /admin/v1/support/access` | Succeeded against the running programs | `resource.conflict`, `tenant.suspended` |
| `getSupportAccess` | `GET /admin/v1/support/access/{grant_id}` | Succeeded against the running programs | – |
| `issueSupportTicket` | `POST /admin/v1/support/access/{grant_id}/tickets` | Succeeded against the running programs | `approval.invalid` |
| `endSupportAccess` | `POST /admin/v1/support/access/{grant_id}/end` | Succeeded against the running programs | – |
| `requestEmergencyAccess` | `POST /admin/v1/support/emergency-access` | Succeeded against the running programs | – |
| `getPlatformOverview` | `GET /admin/v1/overview` | Succeeded against the running programs | `auth.unauthenticated` |
| `listPlatformServices` | `GET /admin/v1/services` | Succeeded against the running programs | `auth.forbidden` |
| `listProtectiveControls` | `GET /admin/v1/protective-controls` | Succeeded against the running programs | – |
| `getEvidenceHealth` | `GET /admin/v1/evidence-health` | Succeeded against the running programs | – |
| `getGovernanceReadiness` | `GET /admin/v1/governance/readiness` | Succeeded against the running programs | – |
| `listRecoveries` | `GET /admin/v1/recoveries` | Succeeded against the running programs | – |
| `cancelRecovery` | `POST /admin/v1/recoveries/{recovery_id}/cancel` | Only refused, as asked | `resource.not_found` |

### Administration API: operations without a success

| Operation | Why | The success is tested in |
| --- | --- | --- |
| `receiveStaffLogout` | Only the identity provider can sign the notice. | `services/api-gateway/test/administration/signin.test.ts` |
| `closePlatformFinding` | A finding means that the trail or a record was damaged, and no request can do that. | `services/api-gateway/test/administration/worker.test.ts` |
| `cancelRecovery` | A recovery begins with a command on the deployment and a signed request. | `services/api-gateway/test/administration/ceremonies.test.ts` |

### Administration API: failures that no request shows

| Code | Why | It is tested in |
| --- | --- | --- |
| `service.unavailable` | A part of the deployment has to be away. Both programs use the same check. | `services/api-gateway/test/unit/http.ts` |
| `dependency.unavailable` | The database or the identity provider has to be away. | `services/api-gateway/test/live/outage.test.ts` |
| `idempotency.in_progress` | Two requests with the same key have to arrive at the same moment. | `services/api-gateway/test/integration/control.test.ts` |
| `rate_limit.exceeded` | It takes hundreds of requests within a minute. | `services/api-gateway/test/unit/http.ts` |
| `internal.error` | Only a mistake in the program itself answers this. | `services/api-gateway/test/unit/foundation.ts` |

## Support access

A refusal is a documented failure that a request asked for and got, with the exact status and code.

| Operation | Route | Result | Refusals shown |
| --- | --- | --- | --- |
| `getDelegatedAccess` | `GET /support/v1/access` | Succeeded against the running programs | `approval.invalid`, `auth.unauthenticated` |
| `getDelegatedOrganization` | `GET /support/v1/organization` | Succeeded against the running programs | – |
| `listDelegatedTeams` | `GET /support/v1/teams` | Succeeded against the running programs | `approval.invalid`, `request.malformed`, `request.validation_failed` |
| `listDelegatedProjects` | `GET /support/v1/projects` | Succeeded against the running programs | – |
| `getDelegatedProject` | `GET /support/v1/projects/{project_id}` | Succeeded against the running programs | `resource.not_found` |

### Support access: failures that no request shows

| Code | Why | It is tested in |
| --- | --- | --- |
| `auth.session_revoked` | The ticket has to run out, or the browser session has to end in which it was issued. | `services/api-gateway/test/administration/support.test.ts` |
| `dependency.unavailable` | The database or the identity provider has to be away. | `services/api-gateway/test/integration/failure.ts` |
| `tenant.suspended` | The staff have to suspend the organization first. | `services/api-gateway/test/administration/support.test.ts` |
| `rate_limit.exceeded` | It takes hundreds of requests within a minute. | `services/api-gateway/test/unit/http.ts` |
| `internal.error` | Only a mistake in the program itself answers this. | `services/api-gateway/test/unit/foundation.ts` |
