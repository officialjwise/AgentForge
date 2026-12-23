# ADR-0017: Platform identity, roles and privileged access

| Field | Value |
|---|---|
| Status | Accepted (2026-12-08, DEC-PAM-38) within the scope stated under "Acceptance scope". Durations, the class B list, authenticator policy, recovery custody, the legal-delay procedure and financial thresholds stay open (OD-17 to OD-19, OD-21) |
| Implementation | 2026-12-23: Phase 3C builds it for local development, with synthetic staff and test keys only ([ADR-0047](ADR-0047-administration-entry-point.md)). Actions that belong to later phases are in the matrix, and no operation carries them out yet |
| Approval basis | The owner's final approval of the planning amendment, 2026-12-08, recorded as DEC-PAM-38 in [decisions.md](../planning/decisions.md), after a review that mapped every numbered decision to DEC-PAM-01 to DEC-PAM-24 (REC-PAM-09) |
| Date | 2026-12-08 |
| Deciders | Daniel Amoako Kodua (product owner, J-Wise Tech Solutions); proposed by the platform administration and managed execution planning session |
| Finalize in | Phase 3C |
| Related | CLAUDE.md sections 3, 8 and 9; [ADR-0016](ADR-0016-administration-surface-and-api-boundary.md); [ADR-0007](ADR-0007-evidence-semantics-and-integrity.md); SRS FR-IDN-009, FR-ADM-002 to FR-ADM-015, FR-ADM-029, FR-ADM-030, NFR-ADM-003, NFR-ADM-005, CON-019, ASM-015; [platform administration](../security/platform-administration.md); threat model TH-14 to TH-18, R-14, R-18; [decisions.md](../planning/decisions.md) DEC-PAM-04 to DEC-PAM-08 |

## Context

Phase 3B defines tenant roles and service identities. Nothing defined the people who operate the platform. Three facts shape the design:

- Platform staff need to act across tenants without being able to read what tenants own. The product's claim is evidence an investigator can trust; an operator who can read or alter it silently defeats that claim.
- The company currently has a single operator. Dual control cannot be honoured literally, and pretending otherwise would be dishonest. Removing the controls instead would leave nothing to grow into.
- The first owner must come from somewhere, and a lost authenticator must not lock the platform for ever; yet a bootstrap or recovery path is exactly what an attacker looks for.

## Decision

1. **A third principal kind.** A platform principal authenticates in a staff-only realm and holds no tenant membership by default. Platform is a third scope in the grant model, beside tenant and service. A customer token is never accepted by the administration API, and a staff token is never accepted by a customer API. A person who is both customer and staff has two accounts.
2. **Nine roles.** Platform Owner, Super Administrator, Infrastructure Administrator, Security Administrator, Finance Administrator, AI Operations Administrator, Release Manager, Customer Support Agent and Platform Auditor. The reconciled permission matrix is in the [platform administration record](../security/platform-administration.md), section 6; it is deny by default and every cell not shown as allowed is denied.
3. **Ownership is governance, not access.** Platform Owner is business governance authority: the final approver of grants, broadening changes, prices and plans, and the holder of bootstrap and recovery. It gives no access to tenant content, evidence or secrets and no operational permission. A founder may hold several roles where the separation-of-duty rules allow it, each granted explicitly and recorded; nothing follows implicitly from ownership.
4. **No standing access to tenant content, evidence or secrets, for any role.** Enforced by database privileges, typed operator ports, application authorization, network isolation and audit together ([ADR-0016](ADR-0016-administration-surface-and-api-boundary.md)).
5. **Every mutating action has one label.** `routine`, or exactly one of four classes:
   - **A, immediate protective:** only reduces capability or exposure (disable a model or provider, stop new managed admission, lower a spending limit, quarantine, suspend for abuse or security). Executes at once with a reason and a complete audit record, and is reviewed afterwards.
   - **B, eligible for delayed single-operator approval:** needs a second approver; where only one operator exists it may proceed with a mandatory reason, a cooling-off period of an owner-approved, configurable duration (OD-17), out-of-band notification, cancellation during the period and retrospective review, and is recorded as single-operator.
   - **C, genuinely independent approval:** high-risk privilege expansion, customer MFA reset, break-glass access to tenant content, broadening changes, high-risk financial adjustments. Unavailable when no independent approver exists. It never falls back to self-approval.
   - **D, prohibited:** self-elevation, reading a secret, modifying or deleting evidence, disabling or rewriting audit, general database access, bypassing tenant isolation, an internal execution bypass. Refused in every configuration.
6. **Single-operator mode is a temporary compensating control.** It is not equivalent to dual control and is reported as such. It applies to class B only. It ends for good when a second eligible approver exists and is **not** restored automatically if the number of approvers later falls; restoring it requires the governed recovery procedure. Reversal of a protective action is never class A.
7. **One-time bootstrap.** The first Platform Owner is created by a ceremony that can run once, is recorded in the audit chain and declares an initial set of operational roles. That declared set is the only way a sole founder obtains operational roles; it is a recorded exception to the no-self-grant rule, not a silent one. No unrestricted master credential exists after bootstrap.
8. **Governed recovery.** Recovery uses a trust anchor held outside the application and outside the cloud account it recovers. A recovery request starts a waiting period of an owner-approved, configurable duration (OD-18) with out-of-band notification and can be cancelled during it. Recovery can restore an owner grant or single-operator mode; it cannot read tenant data. The custody arrangement is approved by the owner before production (OD-18) and is not described in this repository.

   **Amendment, 2026-12-23**, on the owner's written decision, 2026-12-23 (DEC-1D-187, recorded in coordination records not yet published). An owner alone can leave the platform stuck: in the permission matrix an owner approves appointments, and only a Super Administrator proposes them (row 7). Recovery can therefore also restore the Super Administrator role for one person, under these rules:

   - It is a procedure of its own, never a part of the owner's recovery. It takes its own signed request, waiting period, notification and chance to cancel, and it ends with one grant for one identity. The request counts only when it was signed after the last owner recovery was completed. The time of signing is the key holder's own statement: the rule stops two roles from being restored by one decision, and it does not protect against a dishonest key holder.
   - It is refused unless an active owner exists and no eligible member of staff can propose an appointment. Both are checked at the request and again at the end of the wait.
   - Super Administrator is the smallest grant that ends this state, because no other role may propose an appointment. No other role can be asked for. The rules about roles that one person may not hold together stay in force, and the restored role ends after the longest time allowed for elevated roles.
   - The person may be the only active owner. The grant is still recorded as the exception `recovery` and creates no dual control: nobody approves their own request in any role, class C stays refused without a second person, and single-operator mode is not restored with it. It gives no access to tenant content.
9. **Two invariants hold through bootstrap and recovery.** Nobody changes their own grants through the API, and at least one active Platform Owner grant exists.
10. **Delegated access for support.** Support reads tenant content only under a consent grant issued by the tenant: purpose, resource scope, expiry, revocable at any time, read-only. The tenant-data path serves the request under the staff principal's own identity and validates consent, scope and expiry on every request. No customer credential is issued to staff and no customer is impersonated.
11. **Break-glass.** Access to tenant content without consent is a class C grant on the same delegated-access path: narrowly scoped, time-limited to an owner-approved, configurable maximum duration (OD-19), never renewed automatically, and notified to the customer at once unless a documented legal obligation requires delay; a delay has an expiry, an authorized justification and a later review. It never gives general database access, unrestricted credentials, evidence modification or unscoped content. Emergency containment of infrastructure is a different thing (class A) and gives no data access.
12. **Authentication.** Production staff roles require phishing-resistant multi-factor authentication. Authenticator enrollment, replacement and recovery are controlled, notified and audited. No hardware purchase is decided here (OD-17).
13. **Audit.** Every administrative decision, allowed or denied, is appended to a hash-chained platform audit trail. The chain alone does not prevent a privileged insider from rewriting or truncating history; it is therefore anchored periodically outside the administration plane, and the limit is recorded as residual risk R-18. An action that concerns a tenant reaches that tenant's own audit trail through a transactional outbox, an idempotent consumer and a reconciler, not a distributed transaction.

## Acceptance scope

Accepted by the owner on 2026-12-08 (DEC-PAM-38). Each numbered decision is within a decision the owner had already made:

| Decision | Owner decision |
|---|---|
| 1 | DEC-PAM-02 (staff-only realm, separate sessions and token audience) and DEC-PAM-08 (no customer credential for staff) |
| 2, 3 | DEC-PAM-04 (nine roles, reconciled matrix, ownership as governance authority) |
| 4, 10 | DEC-PAM-08 (no standing access; consent-based, scoped, expiring, revocable delegated access validated at the point of access) |
| 5, 6, 12 | DEC-PAM-05 (action classes, single-operator mode as a temporary compensating control that never returns automatically, phishing-resistant authentication) |
| 7, 8, 9 | DEC-PAM-06 (one-time bootstrap, governed recovery, explicit exceptions, the no-self-grant and last-owner invariants, no master credential) |
| 11 | DEC-PAM-07 (break-glass) |
| 13 | Restates the owner's mandatory correction on audit integrity (DEC-PAM-30) and the auditing named in DEC-PAM-08; it adds nothing to them. The owner confirmed this scope judgement on 2026-12-08 (DEC-1D-02) |

Acceptance sets no duration, authenticator product, custody arrangement, list of class B actions or financial threshold, and approves no purchase. The durations in decisions 5, 8 and 11 are owner-approved, configurable values with no built-in production default; they are finalized before production activation (DEC-PAM-39; OD-17 to OD-19). Single-operator mode is a compensating control and is not equivalent to dual control.

## Alternatives considered

| Alternative | Why not chosen |
|---|---|
| A single "admin" or "superuser" role | No least privilege, no separation of duties, and nothing to split when the team grows |
| Platform staff as members of a privileged tenant | Makes cross-tenant access a property of tenant membership; one row-level-security mistake exposes everything |
| Owner has every permission | Turns the business owner's account into the most valuable target and makes "no standing access" false |
| Suspend approval rules until the team has two people | Leaves no audit of self-approved actions and no path back to dual control; nobody can tell later which decisions were unreviewed |
| Self-approval allowed for every class while a single operator exists | High-risk actions (break-glass, MFA reset, privilege expansion) would silently lose their only control |
| Restore single-operator mode automatically when an approver leaves | Removing a colleague's account would become a way to regain sole control |
| Support impersonates the customer ("log in as") | Actions are attributed to the wrong principal, consent cannot be scoped, and a customer credential exists in staff hands |
| A permanent break-glass account with a sealed password | A standing, unscoped credential; nothing limits what it reads once opened |
| Recovery by direct database edit | Unaudited and indistinguishable from an attack |

## Consequences

### Positive

- The platform can be operated by one person today without building habits that must be unlearned later; every single-operator decision is visible for retrospective review.
- A stolen staff session cannot read tenant content, evidence or secrets, and cannot perform class C actions alone.
- Customers can see and revoke every support grant, and are told of every break-glass access.
- Phase 5A's policy-broadening approval now names a defined role (Security Administrator) and a defined approval record.

### Negative and risks

- With a single operator, class C actions are unavailable. A customer who needs an MFA reset or a break-glass investigation waits until an independent approver exists. This is intended and must be stated in support documentation.
- Class B under single-operator mode is still one person's decision; the cooling-off period gives time to notice, not a second opinion (R-14).
- The recovery anchor is a high-value secret outside the system; its loss or theft is not something the application can detect before use. The waiting period and notification are the mitigation.
- Nine roles and a 52-row matrix are a large surface to test; the matrix must be generated from one source and tested cell by cell (NFR-ADM-003 and the Phase 3C gate).
- Tenants with a break-glass or consent grant in force depend on per-request validation being correct; that path needs negative tests for expiry, scope and revocation.

## Follow-ups

- Phase 3C: realm, grant model, conditions, action labels, approval records, bootstrap ceremony, recovery procedure, delegated-access contract, audit chain and anchoring, authenticator controls.
- Phase 5A: bind the policy-broadening approval to the Security Administrator role and the 3C approval record.
- Phase 13: review whether single-operator mode is still in force before the private pilot and record the owner's acceptance of R-14 if it is.

## Owner decisions pending

- OD-17: the final cooling-off period for production (the development value was decided on 2026-12-23), the list of class B actions eligible in single-operator mode, the staff authenticator policy and any hardware.
- OD-18: recovery-anchor custody, redundant owner authenticators, offline arrangements and the final waiting period for production (the development value was decided on 2026-12-23).
- OD-19: the final break-glass duration for production (the development value was decided on 2026-12-23), the legal-delay procedure and legal review of customer notification.
- OD-21: financial approval thresholds, which decide the high-risk financial adjustments in class C.
- None for acceptance: accepted on 2026-12-08 (DEC-PAM-38).

## References

- [docs/security/platform-administration.md](../security/platform-administration.md), sections 1 to 11.
- NIST SP 800-63B (authenticator assurance and phishing resistance): https://pages.nist.gov/800-63-4/sp800-63b.html
- CLAUDE.md section 8 (threat model, separation of duties) and section 9 (enterprise readiness).
