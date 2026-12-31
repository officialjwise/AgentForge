# What really ran: AgentForge customer API

Written by `pnpm postman:test --write`. Every later run fails when its result differs from this page. The requests go to both APIs and the relay as they run outside of tests, with a database and a broker of their own. A program fills in the pages of the identity provider in place of a person.

| Operations | Customer API |
| --- | --- |
| In the contract | 112 |
| Succeeded against the running programs | 99 |
| Succeeded there, after a sign-in on the pages of the identity provider | 1 |
| Succeeded there, about something that only this run opens | 4 |
| Succeeded with the synthetic evidence store only | 7 |
| Only refused, as asked | 1 |
| Not run, because something outside is missing | 0 |
| Not run | 0 |

## What lies outside

| What | In this run |
| --- | --- |
| Evidence store | The run has no real store, so every operation that needs one answers 503. The workflows show that. *Read and verify evidence* then runs with the synthetic store of the tests, which says nothing about a real one. |
| Identity provider | The local Keycloak with the development realms. |
| Google and GitHub | Not used. `services/api-gateway/test/live/providers.test.ts` signs in with simulated ones. |
| Email | Goes to the local inbox and nowhere else. |
| The platform's staff | A program does their part at the administration API, for workflow 16. |
| The program that asks about a step | The run asks as one, for workflow 17. For that it runs the application for decisions inside itself, with a stand-in that says that the records of a step can be written as evidence. Outside of tests nothing says that, so there no request opens. |
| Postman and Newman | Not used. `postman/run.mjs` sends the requests and runs their scripts. It has the part of `pm` that the collections use and fails at anything else. |

## Customer API

A refusal is a documented failure that a request asked for and got, with the exact status and code.

| Operation | Route | Result | Refusals shown |
| --- | --- | --- | --- |
| `live` | `GET /livez` | Succeeded against the running programs | – |
| `health` | `GET /healthz` | Succeeded against the running programs | – |
| `ready` | `GET /readyz` | Succeeded against the running programs | – |
| `startSignIn` | `GET /api/v1/auth/login` | Succeeded against the running programs | – |
| `finishSignIn` | `GET /api/v1/auth/callback` | Succeeded there, after a sign-in on the pages of the identity provider | – |
| `listSignInMethods` | `GET /api/v1/auth/providers` | Succeeded against the running programs | – |
| `getSession` | `GET /api/v1/auth/session` | Succeeded against the running programs | `auth.session_revoked`, `auth.unauthenticated` |
| `receiveLogout` | `POST /api/v1/auth/backchannel-logout` | Only refused, as asked | `request.malformed` |
| `signOut` | `POST /api/v1/sessions/current/revoke` | Succeeded against the running programs | – |
| `getMe` | `GET /api/v1/me` | Succeeded against the running programs | – |
| `updateMe` | `PATCH /api/v1/me` | Succeeded against the running programs | `auth.csrf_invalid`, `precondition.failed`, `precondition.required`, `request.validation_failed` |
| `listMySessions` | `GET /api/v1/me/sessions` | Succeeded against the running programs | – |
| `endMySession` | `DELETE /api/v1/me/sessions/{session_id}` | Succeeded against the running programs | `resource.conflict` |
| `endOtherSessions` | `POST /api/v1/me/sessions/revoke-others` | Succeeded against the running programs | – |
| `listTenants` | `GET /api/v1/tenants` | Succeeded against the running programs | – |
| `createTenant` | `POST /api/v1/tenants` | Succeeded against the running programs | `auth.forbidden` |
| `getTenant` | `GET /api/v1/tenants/{tenant_id}` | Succeeded against the running programs | `resource.not_found` |
| `listMyOrganizations` | `GET /api/v1/me/organizations` | Succeeded against the running programs | `request.validation_failed` |
| `createOrganization` | `POST /api/v1/orgs` | Succeeded against the running programs | `idempotency.key_reused`, `precondition.required`, `request.too_large`, `request.unsupported_media_type`, `request.validation_failed`, `resource.conflict` |
| `ensurePersonalWorkspace` | `PUT /api/v1/me/personal-workspace` | Succeeded against the running programs | – |
| `getOrganization` | `GET /api/v1/orgs/{org_id}` | Succeeded against the running programs | `auth.unauthenticated`, `resource.not_found` |
| `updateOrganization` | `PATCH /api/v1/orgs/{org_id}` | Succeeded against the running programs | `precondition.failed` |
| `convertOrganization` | `POST /api/v1/orgs/{org_id}/convert` | Succeeded against the running programs | – |
| `listMembers` | `GET /api/v1/orgs/{org_id}/members` | Succeeded against the running programs | – |
| `getMember` | `GET /api/v1/orgs/{org_id}/members/{user_id}` | Succeeded against the running programs | – |
| `updateMember` | `PATCH /api/v1/orgs/{org_id}/members/{user_id}` | Succeeded against the running programs | `policy.self_elevation` |
| `removeMember` | `DELETE /api/v1/orgs/{org_id}/members/{user_id}` | Succeeded against the running programs | – |
| `leaveOrganization` | `POST /api/v1/orgs/{org_id}/leave` | Succeeded against the running programs | `policy.denied` |
| `listTeams` | `GET /api/v1/orgs/{org_id}/teams` | Succeeded against the running programs | `auth.forbidden` |
| `createTeam` | `POST /api/v1/orgs/{org_id}/teams` | Succeeded against the running programs | `resource.conflict` |
| `getTeam` | `GET /api/v1/orgs/{org_id}/teams/{team_id}` | Succeeded against the running programs | `resource.not_found` |
| `updateTeam` | `PATCH /api/v1/orgs/{org_id}/teams/{team_id}` | Succeeded against the running programs | – |
| `deleteTeam` | `DELETE /api/v1/orgs/{org_id}/teams/{team_id}` | Succeeded against the running programs | `auth.forbidden` |
| `listTeamMembers` | `GET /api/v1/orgs/{org_id}/teams/{team_id}/members` | Succeeded against the running programs | – |
| `addTeamMember` | `PUT /api/v1/orgs/{org_id}/teams/{team_id}/members/{user_id}` | Succeeded against the running programs | – |
| `removeTeamMember` | `DELETE /api/v1/orgs/{org_id}/teams/{team_id}/members/{user_id}` | Succeeded against the running programs | – |
| `listInvitations` | `GET /api/v1/orgs/{org_id}/invitations` | Succeeded against the running programs | – |
| `createInvitation` | `POST /api/v1/orgs/{org_id}/invitations` | Succeeded against the running programs | `auth.forbidden`, `policy.denied`, `policy.self_elevation`, `resource.conflict` |
| `resendInvitation` | `POST /api/v1/orgs/{org_id}/invitations/{invitation_id}/resend` | Succeeded against the running programs | `rate_limit.exceeded` |
| `revokeInvitation` | `DELETE /api/v1/orgs/{org_id}/invitations/{invitation_id}` | Succeeded against the running programs | – |
| `lookupInvitation` | `POST /api/v1/invitations/lookup` | Succeeded against the running programs | `resource.not_found` |
| `pendingInvitation` | `GET /api/v1/invitations/pending` | Succeeded against the running programs | – |
| `listMyInvitations` | `GET /api/v1/me/invitations` | Succeeded against the running programs | – |
| `acceptInvitation` | `POST /api/v1/invitations/accept` | Succeeded against the running programs | `resource.not_found` |
| `declineInvitation` | `POST /api/v1/invitations/decline` | Succeeded against the running programs | – |
| `listProjects` | `GET /api/v1/orgs/{org_id}/projects` | Succeeded against the running programs | `auth.unauthenticated` |
| `createProject` | `POST /api/v1/orgs/{org_id}/projects` | Succeeded against the running programs | – |
| `getProject` | `GET /api/v1/orgs/{org_id}/projects/{project_id}` | Succeeded against the running programs | `resource.not_found` |
| `updateProject` | `PATCH /api/v1/orgs/{org_id}/projects/{project_id}` | Succeeded against the running programs | `auth.forbidden` |
| `archiveProject` | `POST /api/v1/orgs/{org_id}/projects/{project_id}/archive` | Succeeded against the running programs | – |
| `restoreProject` | `POST /api/v1/orgs/{org_id}/projects/{project_id}/restore` | Succeeded against the running programs | – |
| `listProjectMembers` | `GET /api/v1/orgs/{org_id}/projects/{project_id}/members` | Succeeded against the running programs | – |
| `setProjectMember` | `PUT /api/v1/orgs/{org_id}/projects/{project_id}/members/{user_id}` | Succeeded against the running programs | – |
| `removeProjectMember` | `DELETE /api/v1/orgs/{org_id}/projects/{project_id}/members/{user_id}` | Succeeded against the running programs | – |
| `listEnvironments` | `GET /api/v1/orgs/{org_id}/projects/{project_id}/environments` | Succeeded against the running programs | – |
| `createEnvironment` | `POST /api/v1/orgs/{org_id}/projects/{project_id}/environments` | Succeeded against the running programs | `resource.conflict` |
| `updateEnvironment` | `PATCH /api/v1/orgs/{org_id}/projects/{project_id}/environments/{environment_id}` | Succeeded against the running programs | – |
| `deleteEnvironment` | `DELETE /api/v1/orgs/{org_id}/projects/{project_id}/environments/{environment_id}` | Succeeded against the running programs | – |
| `listServiceIdentities` | `GET /api/v1/orgs/{org_id}/service-identities` | Succeeded against the running programs | – |
| `createServiceIdentity` | `POST /api/v1/orgs/{org_id}/service-identities` | Succeeded against the running programs | – |
| `getServiceIdentity` | `GET /api/v1/orgs/{org_id}/service-identities/{service_identity_id}` | Succeeded against the running programs | – |
| `updateServiceIdentity` | `PATCH /api/v1/orgs/{org_id}/service-identities/{service_identity_id}` | Succeeded against the running programs | – |
| `rotateServiceIdentity` | `POST /api/v1/orgs/{org_id}/service-identities/{service_identity_id}/rotate` | Succeeded against the running programs | – |
| `disableServiceIdentity` | `POST /api/v1/orgs/{org_id}/service-identities/{service_identity_id}/disable` | Succeeded against the running programs | – |
| `listSettings` | `GET /api/v1/orgs/{org_id}/settings` | Succeeded against the running programs | – |
| `changeSetting` | `PUT /api/v1/orgs/{org_id}/settings/{setting_key}` | Succeeded against the running programs | `policy.denied` |
| `listSettingChanges` | `GET /api/v1/orgs/{org_id}/settings/{setting_key}/revisions` | Succeeded against the running programs | – |
| `getEntitlements` | `GET /api/v1/orgs/{org_id}/entitlements` | Succeeded against the running programs | – |
| `listAuditEvents` | `GET /api/v1/orgs/{org_id}/audit-events` | Succeeded against the running programs | `auth.forbidden`, `auth.step_up_required` |
| `verifyAuditEvents` | `GET /api/v1/orgs/{org_id}/audit-events/verification` | Succeeded against the running programs | – |
| `listOrganizationSupportAccess` | `GET /api/v1/orgs/{org_id}/support-access` | Succeeded against the running programs | – |
| `grantSupportAccess` | `POST /api/v1/orgs/{org_id}/support-access/{grant_id}/grant` | Succeeded against the running programs | `auth.forbidden`, `resource.not_found` |
| `declineSupportAccess` | `POST /api/v1/orgs/{org_id}/support-access/{grant_id}/decline` | Succeeded against the running programs | `resource.conflict` |
| `revokeSupportAccess` | `POST /api/v1/orgs/{org_id}/support-access/{grant_id}/revoke` | Succeeded against the running programs | – |
| `listNotices` | `GET /api/v1/notices` | Succeeded against the running programs | – |
| `createCase` | `POST /api/v1/orgs/{org_id}/cases` | Succeeded against the running programs | `auth.forbidden`, `request.validation_failed` |
| `listCases` | `GET /api/v1/orgs/{org_id}/cases` | Succeeded against the running programs | – |
| `getCase` | `GET /api/v1/orgs/{org_id}/cases/{case_id}` | Succeeded against the running programs | `resource.not_found` |
| `updateCase` | `PATCH /api/v1/orgs/{org_id}/cases/{case_id}` | Succeeded against the running programs | – |
| `closeCase` | `POST /api/v1/orgs/{org_id}/cases/{case_id}/close` | Succeeded against the running programs | `auth.forbidden` |
| `reopenCase` | `POST /api/v1/orgs/{org_id}/cases/{case_id}/reopen` | Succeeded against the running programs | – |
| `changeCaseScope` | `PUT /api/v1/orgs/{org_id}/cases/{case_id}/scope` | Succeeded against the running programs | `precondition.failed` |
| `listCaseScopeRevisions` | `GET /api/v1/orgs/{org_id}/cases/{case_id}/scope/revisions` | Succeeded against the running programs | – |
| `listCaseMembers` | `GET /api/v1/orgs/{org_id}/cases/{case_id}/members` | Succeeded against the running programs | – |
| `setCaseMember` | `PUT /api/v1/orgs/{org_id}/cases/{case_id}/members/{user_id}` | Succeeded against the running programs | `policy.self_elevation` |
| `removeCaseMember` | `DELETE /api/v1/orgs/{org_id}/cases/{case_id}/members/{user_id}` | Succeeded against the running programs | – |
| `listEvidence` | `GET /api/v1/orgs/{org_id}/cases/{case_id}/evidence` | Succeeded with the synthetic evidence store only | `evidence.store_unavailable`, `resource.conflict`, `resource.not_found` |
| `getEvidence` | `GET /api/v1/orgs/{org_id}/cases/{case_id}/evidence/{evidence_id}` | Succeeded with the synthetic evidence store only | `evidence.store_unavailable`, `resource.not_found` |
| `getRawEvidence` | `GET /api/v1/orgs/{org_id}/cases/{case_id}/evidence/{evidence_id}/raw` | Succeeded with the synthetic evidence store only | `auth.forbidden`, `evidence.store_unavailable` |
| `listTimeline` | `GET /api/v1/orgs/{org_id}/cases/{case_id}/timeline` | Succeeded with the synthetic evidence store only | `evidence.store_unavailable` |
| `listCustody` | `GET /api/v1/orgs/{org_id}/cases/{case_id}/custody` | Succeeded with the synthetic evidence store only | `evidence.store_unavailable` |
| `requestVerification` | `POST /api/v1/orgs/{org_id}/cases/{case_id}/verifications` | Succeeded with the synthetic evidence store only | `evidence.store_unavailable` |
| `listVerifications` | `GET /api/v1/orgs/{org_id}/cases/{case_id}/verifications` | Succeeded against the running programs | – |
| `getVerification` | `GET /api/v1/orgs/{org_id}/cases/{case_id}/verifications/{verification_id}` | Succeeded with the synthetic evidence store only | – |
| `requestExport` | `POST /api/v1/orgs/{org_id}/cases/{case_id}/exports` | Succeeded against the running programs | `resource.conflict` |
| `listExports` | `GET /api/v1/orgs/{org_id}/cases/{case_id}/exports` | Succeeded against the running programs | – |
| `getExport` | `GET /api/v1/orgs/{org_id}/cases/{case_id}/exports/{export_id}` | Succeeded against the running programs | – |
| `approveExport` | `POST /api/v1/orgs/{org_id}/cases/{case_id}/exports/{export_id}/approve` | Succeeded against the running programs | `auth.forbidden`, `policy.separation_of_duties` |
| `rejectExport` | `POST /api/v1/orgs/{org_id}/cases/{case_id}/exports/{export_id}/reject` | Succeeded against the running programs | `resource.conflict` |
| `cancelExport` | `POST /api/v1/orgs/{org_id}/cases/{case_id}/exports/{export_id}/cancel` | Succeeded against the running programs | – |
| `listHistoricalCases` | `GET /api/v1/orgs/{org_id}/historical-cases` | Succeeded against the running programs | – |
| `requestCaseHandover` | `POST /api/v1/orgs/{org_id}/historical-cases/{case_id}/handovers` | Succeeded against the running programs | – |
| `requestCaseRecovery` | `POST /api/v1/orgs/{org_id}/historical-cases/{case_id}/recovery` | Succeeded against the running programs | `policy.denied` |
| `approveCaseHandover` | `POST /api/v1/orgs/{org_id}/historical-cases/{case_id}/handovers/{handover_id}/approve` | Succeeded against the running programs | `auth.forbidden` |
| `rejectCaseHandover` | `POST /api/v1/orgs/{org_id}/historical-cases/{case_id}/handovers/{handover_id}/reject` | Succeeded against the running programs | – |
| `askForStep` | `POST /api/v1/orgs/{org_id}/projects/{project_id}/asked-steps` | Succeeded against the running programs | `request.validation_failed` |
| `askForFolder` | `POST /api/v1/orgs/{org_id}/asked-steps` | Succeeded against the running programs | `auth.forbidden` |
| `listStepApprovals` | `GET /api/v1/orgs/{org_id}/approvals` | Succeeded against the running programs | – |
| `getStepApproval` | `GET /api/v1/orgs/{org_id}/approvals/{approval_id}` | Succeeded there, about something that only this run opens | `resource.not_found` |
| `agreeToStep` | `POST /api/v1/orgs/{org_id}/approvals/{approval_id}/agree` | Succeeded there, about something that only this run opens | `policy.separation_of_duties`, `resource.conflict` |
| `refuseStep` | `POST /api/v1/orgs/{org_id}/approvals/{approval_id}/refuse` | Succeeded there, about something that only this run opens | – |
| `withdrawApproval` | `POST /api/v1/orgs/{org_id}/approvals/{approval_id}/withdraw` | Succeeded there, about something that only this run opens | – |

### Customer API: operations without a success

| Operation | Why | The success is tested in |
| --- | --- | --- |
| `receiveLogout` | Only the identity provider can sign the notice. | `services/api-gateway/test/live/keycloak.test.ts` |

### Customer API: failures that no request shows

| Code | Why | It is tested in |
| --- | --- | --- |
| `service.unavailable` | The staff have to pause all changes first. For `ready`: a part of the deployment has to be away. | `services/api-gateway/test/administration/effects.test.ts` |
| `dependency.unavailable` | The database or the identity provider has to be away. | `services/api-gateway/test/integration/failure.ts` |
| `idempotency.in_progress` | Two requests with the same key have to arrive at the same moment. | `services/api-gateway/test/integration/control.test.ts` |
| `tenant.suspended` | The staff have to suspend the organization first. | `services/api-gateway/test/integration/isolation.test.ts` |
| `quota.exceeded` | Somebody has to own 20 organizations first, for example. | `services/api-gateway/test/integration/tenancy.test.ts` |
| `entitlement.limit_reached` | The example data stays far below the limits of its plan. | `services/api-gateway/test/integration/entitlements.test.ts` |
| `entitlement.required` | The plan of the organization has to end first. | `services/api-gateway/test/integration/entitlements.test.ts` |
| `internal.error` | Only a mistake in the program itself answers this. | `services/api-gateway/test/unit/foundation.ts` |
