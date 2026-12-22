# Staff action inventory for the 3C administration API

**For:** Session 2 (Phase 3B and 3C), from the Phase 3E staff console. **Status:** input to 3C's design, not a contract. 3C owns the administration API, its OpenAPI document, its error codes and its decisions; where 3C decides differently, 3C is right and this inventory follows. Nothing here is implemented on a server. The console's preview simulates these outcomes in the browser only.

**Sources:** the permission matrix in `docs/security/platform-administration.md` section 6, transcribed in `src/domain/matrix.ts` and checked cell by cell by `tests/unit/matrix.test.ts`; the decision rules in `src/domain/decide.ts`; the preview actions in `src/preview/store.ts`. `tests/unit/staff-actions.test.ts` checks that every matrix row appears below with its class.

## Boundaries (DEC-1D-160, DEC-1D-161)

These decisions are recorded in coordination records not yet published.

- **Sessions:** 3B builds the web-session module once, with the realm as a parameter, and ships the customer instance. 3C mounts the staff instance on the administration entry point, with its own staff realm, issuer, origin, cookie, session store and token audience. 3E-4 integrates the console with that instance. Customer and staff identity, cookies, audiences and SDKs never mix, and a customer login is never reused for staff.
- **Step-up:** 3B provides the mechanism: re-authentication with `acr_values` and `max_age`, with `auth_time` and `acr` recorded in the session, a new session ID after step-up, and the RFC 9470 challenge. 3C decides and enforces which actions need fresh MFA, its window and its level, which is phishing-resistant for production staff (ADR-0017). It checks this on every class A, B and C call and answers `401` with code `auth.step_up_required`. The console only reacts: it signs in with the requested values and retries. It never decides by itself.
- **Retry without duplication:** every mutating call carries an `Idempotency-Key` that the console makes once per user intent. The automatic retry after step-up, and any network retry, sends the same key and the same body. The server returns the original result for a repeated key, and refuses the same key with a different body. A business operation never runs twice.
- **Browser storage:** non-sensitive interface preferences may stay in `localStorage`. Authentication and session material never does.
- **No content:** no staff role has standing access to tenant content, conversations, private evidence or secret values. Delegated access (row 27) and break-glass (row 28) are the only routes, and neither is a content viewer in 3E.

## Common request and response shape (proposed)

- **Request:** `POST` for every mutation, with a JSON body, `Idempotency-Key` (required), a `reason` where the class needs one, and `expected_revision` where the target is versioned. Reads are `GET` with cursor pagination.
- **Success:** `200` or `201` with:

  ```json
  {
    "outcome": "executed" | "proposed" | "held" | "refused",
    "code": "allowed" | "single_operator_cooling_off",
    "message": "...",
    "approval_id": "...",
    "audit_id": "...",
    "revision": 1,
    "state": "..."
  }
  ```

  - `outcome` `executed` is for a class A or routine action. `proposed` is for class B or C: the result is an approval record awaiting another person. `held` is class B in single-operator mode, during the owner-set cooling-off period, which has no default until OD-17 is decided.
  - `approval_id` is present for a proposal.
  - `audit_id` is always present, because every decision, allowed or denied, is audited.
- **Refusal:** an RFC 9457 problem document with a stable `code`, the same codes the console uses:

  | Code | Status | Meaning |
  |---|---|---|
  | `auth.step_up_required` | 401 | Fresh MFA needed |
  | `role_not_permitted` | 403 | No role holds the verb |
  | `self_approval_prohibited`, `self_grant_prohibited`, `action_prohibited` | 403 | Class D |
  | `independent_approver_unavailable` | 403 | Class C with no independent approver |
  | `role_conflict` | 403 | Incompatible roles |
  | `principal_inactive` | 403 | The principal is not active |
  | `consent_missing`, `consent_expired`, `consent_denied` | 403 | Row 27 consent |
  | `stale_revision` | 409 | The value changed since editing began |
  | `invalid_value`, `reason_required` | 422 | Invalid input |
  | `not_in_matrix` | 403 | No matrix row defines the action |
  | `governed_activation_only` | 409 | Only governed activation of a reviewed version |
  | `secret_never_readable` | 403 | Secrets are write or rotate only |
  | `protected_control` | 409 | No setting can disable it |
  | `owner_decision_pending` | 409 | Open owner decision OD-17, OD-18, OD-19, OD-21 or OD-33 |

  Every refusal is audited as an attempt.
- **Approvals:**
  - `POST /admin/v1/approvals/{id}:approve` and `:reject` (each with a reason), and `:cancel` by the proposer.
  - The server refuses self-approval (row 9), a class C approval without an independent approver, and an approver whose roles lack `A` on the row.
  - Approving executes the change, except a break-glass approval, which issues no grant while OD-19 has no value.

## Actions by matrix row

Verbs: `R` read, `W` write (routine), `X` execute (class A), `P` propose, `A` approve, `K` act under consent, `rot` rotate, `own` own records only. Roles: Owner, Super, Infra, Security, Finance, AI Ops, Release, Support, Auditor. "Step-up" means fresh MFA, which 3C enforces. "Console" names the entry point in the preview; "none yet" means the matrix defines the action but the console has no control for it.

| Row | Class | Action | Initiate | Approve | Reason | Step-up | Console | Proposed operation | Transition and audit event |
|---|---|---|---|---|---|---|---|---|---|
| 1 | read | Platform overview | all roles R | | | | Overview dashboards | `GET /admin/v1/overview` | read audit |
| 2 | read | Organization and user directory | Owner, Super, Security, Finance, Support, Auditor R | | | | Organizations | `GET /admin/v1/organizations` | read audit |
| 3 | A | Suspend an organization | Super, Security X | | yes | yes | Organizations row action "Suspend" | `POST /admin/v1/organizations/{id}:suspend` | active → suspended; `org.suspended` |
| 4 | B | Reinstate an organization | Super, Security P | Owner, Security A | yes | yes | "Propose reinstatement" | `POST /admin/v1/organizations/{id}:reinstate` | suspended → proposal → active on approval; `org.reinstate.proposed`, `approval.approved`, `org.reinstated` |
| 5 | A | Disable a user, revoke sessions | Super, Security X; Support P | | yes | yes | Support "Route requested action" (Support proposes) | `POST /admin/v1/organizations/{org}/users/{id}:disable` | active → disabled, sessions revoked; `user.disabled` |
| 6 | C | Reset a customer user's MFA enrollment | Super, Security P | Owner, Security A (independent) | yes | yes | none yet | `POST /admin/v1/organizations/{org}/users/{id}:reset-mfa` | proposal → reset on independent approval; never self-approved |
| 7 | B | Appoint staff to a role not in row 8 | Super P | Owner A | yes | yes | Staff and roles, "Propose role" | `POST /admin/v1/staff/{id}/role-grants` | proposal → granted; `staff.role.proposed`, `staff.role.granted` |
| 8 | C | Grant Owner, Super or Security; widen authority | Super P | Owner A (independent) | yes | yes | Staff and roles, "Propose role" | same as row 7 | as row 7; class C |
| 9 | D | Grant to oneself; approve one's own proposal | none | | | | refused in every view | (refused by every endpoint) | refused; `*.attempted` |
| 10 | C | Activate a provider that changes data flows | AI Ops P | Owner, Security A | yes | yes | none yet | `POST /admin/v1/ai/providers/{id}:activate` | proposal → active |
| 11 | B | Activate, stage or roll back a model or routing version | AI Ops P | Security A | yes | yes | AI operations rollout steps | `POST /admin/v1/ai/routing/{id}/rollouts` | staged → active, or rolled back; `ai.rollout.proposed` |
| 12 | A | Disable a model, provider or agent version | Security, AI Ops X | | yes | yes | AI operations "Disable" | `POST /admin/v1/ai/models/{id}:disable` | enabled → disabled |
| 13 | B | Re-enable one disabled for cause | AI Ops P | Security A | yes | yes | none yet | `POST /admin/v1/ai/models/{id}:enable` | proposal → enabled |
| 14 | A | Rotate a provider credential | Security, AI Ops rot | | yes | yes | Configuration secret "Rotate" | `POST /admin/v1/secrets/{key}:rotate` | new version; the value is never returned |
| 15 | B | Activate or roll back an agent manifest that does not widen permissions | AI Ops P | Security A | yes | yes | none yet | `POST /admin/v1/agents/manifests/{id}:activate` | proposal → active |
| 16 | C | Activate an agent manifest that widens permissions | AI Ops P | Owner, Security A | yes | yes | none yet | same | class C |
| 17 | A | Cordon or drain a pool; scale in | Infra, Security X | | yes | yes | Infrastructure row action "Cordon" | `POST /admin/v1/infrastructure/pools/{id}:cordon` | ready → cordoned |
| 18 | routine | Scale within ceilings; remove a cordon | Infra W | | | | "Remove cordon" | `POST …/pools/{id}:uncordon` | cordoned → ready |
| 19 | A | Lower a capacity ceiling or spending limit | Infra, Finance X | | yes | yes | Configuration (tighten) | `POST /admin/v1/config/{key}/revisions` | new active revision |
| 20 | B | Raise a ceiling or spending limit | Infra, Finance P | Owner, Finance A | yes | yes | Configuration (broaden) | same | proposal → active revision |
| 21 | A | Stop new managed admission | Infra, Security, Finance X | | yes | yes | Configuration `managed.admission.enabled` | same | enabled → stopped |
| 22 | routine | Resume managed admission | Infra, Security W | | | | same key | same | stopped → enabled |
| 23 | B | Define or change a compute profile | Infra P | Owner, Finance A | yes | yes | none yet | `POST /admin/v1/compute-profiles` | proposal → active |
| 24 | read | Run and workspace metadata | Infra, Security, Support R | | | | none yet | `GET /admin/v1/runs` | read audit |
| 25 | A | Cancel or quarantine a run or workspace | Infra, Security X; Support K | | yes | yes | none yet | `POST /admin/v1/runs/{id}:quarantine` | running → quarantined |
| 26 | B | Release a workspace from quarantine | Security P, A (another person) | | yes | yes | none yet | `POST /admin/v1/workspaces/{id}:release` | quarantined → released |
| 27 | consent | Read tenant content through delegated access | Support K | tenant consent | purpose | yes | Support "Request consent"; no content viewer | `POST /admin/v1/support/tickets/{id}/consent-requests` | requested → granted, denied, expired or revoked by the tenant |
| 28 | C | Break-glass access to tenant content | Security P | Owner, Security A (independent) | justification | yes | Delegated access "Request break-glass" | `POST /admin/v1/break-glass` | proposal → approved → no grant while OD-19 has no value; customer notified |
| 29 | D | Evidence and case data | none | | | | not shown | (none) | refused |
| 30 | read | Evidence vault health and custody metadata | Owner, Infra, Security, Auditor R | | | | Security | `GET /admin/v1/evidence/health` | metadata only |
| 31 | B | Plans, quotas and entitlement definitions | Finance P | Owner A | yes | yes | Finance plan proposal; no price is ever set (prices are an owner and legal decision) | `POST /admin/v1/plans/{id}/revisions` | proposal → active revision |
| 32 | B | Assign a pre-commercial entitlement or limit | Super, Finance P | Owner A | yes | yes | none yet | `POST /admin/v1/organizations/{id}/entitlements` | proposal → assigned |
| 33 | B or C | Refund, credit or entitlement override | Finance, Support P | Owner A | yes | yes | Finance "Propose adjustment" | `POST /admin/v1/finance/adjustments` | proposal → executed; class C above the OD-21 threshold, which has no value yet, so high-risk adjustments are held |
| 34 | read | Cost ledger and margin | Owner, Finance, Infra and AI Ops (own domain), Auditor R | | | | Finance | `GET /admin/v1/finance/ledger` | read audit |
| 35 | A | Tighten a platform policy default | Security X | | yes | yes | Configuration (tighten) | `POST /admin/v1/config/{key}/revisions` | new active revision |
| 36 | C | Broaden a platform policy default | Security P | Owner A (independent) | yes | yes | Configuration (broaden) | same | proposal → active revision |
| 37 | B | Approve a tool-registry pin; re-approve a drifted tool | Security P | Owner, Security A | yes | yes | Approvals | `POST /admin/v1/tools/{id}/pins` | proposal → pinned |
| 38 | routine | Security incidents and abuse cases | Security W | | | | Security "Acknowledge" | `POST /admin/v1/security/events/{id}:acknowledge` | open → acknowledged |
| 39 | routine | Release metadata and pre-release channels | Release W | | | | Releases | `POST /admin/v1/releases` | draft → pre-release |
| 40 | B | Promote a release to stable | Release P | Owner A | yes | yes | Releases "Promote" | `POST /admin/v1/releases/{id}:promote` | proposal → stable |
| 41 | A | Revoke a release | Security, Release X | | yes | yes | Releases "Revoke" | `POST /admin/v1/releases/{id}:revoke` | published → revoked |
| 42 | D to read | Signing keys | Security rot only | | yes | yes | not shown | `POST /admin/v1/signing-keys/{id}:rotate` | rotated; never readable |
| 43 | routine | Feature flag not security-sensitive | Super, Infra, Security, AI Ops, Release W | | | | Configuration flag | `POST /admin/v1/config/{key}/revisions` | new active revision |
| 44 | B | Feature flag marked security-sensitive | Super, Infra, AI Ops, Release P | Security A | yes | yes | Configuration flag | same | proposal → active revision |
| 45 | A | Maintenance mode on | Infra, Security X | | yes | yes | Infrastructure "Maintenance mode" | `POST /admin/v1/maintenance` | off → on |
| 46 | routine | Maintenance off; announcements; status incidents | Super, Infra, Security W; Support P | | | | Infrastructure incidents | `POST /admin/v1/maintenance/{id}:end`, `POST /admin/v1/incidents/{id}:transition` | on → off; investigating → mitigated → resolved |
| 47 | routine | Support tickets and redacted diagnostics | Support W | | | | Support | `POST /admin/v1/support/tickets/{id}:transition` | open ↔ resolved |
| 48 | B | Data export and deletion requests | Support P | Owner, Security A | yes | yes | none yet | `POST /admin/v1/organizations/{id}/data-requests` | proposal → executed |
| 49 | read | Platform audit trail | Owner, Security, Auditor R; others own | | | | Audit trail | `GET /admin/v1/audit` with search and detail | read audit |
| 50 | B | Audit export | Auditor P | Owner, Security A | yes | yes | none yet | `POST /admin/v1/audit/exports` | proposal → export |
| 51 | ceremony | Owner bootstrap; governed recovery | Owner (sections 7 and 8) | | | | walkthroughs only | 3C defines | outside the console's ordinary flows |
| 52 | D | Read a secret; modify or delete evidence; disable audit; general database access; execution bypass | none | | | | refused | (none) | refused |

Configuration changes take their row from the key: `security.policy.*` is rows 35 and 36, spending limits rows 19 and 20, `managed.admission.enabled` rows 21 and 22, and flags rows 43 and 44. A key with no row (OD-33) stays read-only. Values that are open owner decisions (OD-17, OD-18, OD-19, OD-21) cannot be set and answer `owner_decision_pending`.

## What 3E-4 checks against the real API

- Staff sign-in through the staff session instance, with a different origin, cookie and audience from the customer app; a customer session is refused.
- One approved class B action end to end: propose, a different person approves, it executes, and it is audited.
- Self-approval refused (row 9); class C refused without an independent approver; break-glass issues no grant while OD-19 has no value.
- `401 auth.step_up_required` followed by staff re-authentication and an automatic retry with the same `Idempotency-Key`, which executes once. A repeated key returns the first result.
- Expired session: the console sends the user to sign in again and does not repeat the action without the user.
- Wrong-realm and wrong-audience tokens refused.
- Every refusal code above rendered from the server's problem document, not from the preview's rules.
- The audit chain verified through the API.
- The preview store and fixtures replaced by the API client; the integrated build still contains no fixture value.
