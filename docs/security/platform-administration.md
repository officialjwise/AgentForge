# Platform administration: roles, action classes and privileged access

| Field | Value |
|---|---|
| Version | 1.0 |
| Status | Planning record, approved by the owner on 2026-12-08 as a planning record only (DEC-PAM-02 to DEC-PAM-08, DEC-PAM-18, DEC-PAM-37, DEC-PAM-39); nothing described here is implemented. ADR-0016 and ADR-0017 are Accepted; ADR-0018 is Proposed. Durations are owner-approved, configurable values to be finalized before production activation, and every item in section 12 is an open owner decision |
| Date | 2026-12-08 |
| Owner | Daniel Amoako Kodua (product owner), J-Wise Tech Solutions |
| Requirements | [SRS-AF-001](../srs/SRS-AF-001.md) section 10.35 (FR-ADM-001 to FR-ADM-030), NFR-ADM-001 to NFR-ADM-006, FR-IDN-009, FR-COM-013, CON-019, ASM-015 |
| Decisions | [ADR-0016](../adr/ADR-0016-administration-surface-and-api-boundary.md), [ADR-0017](../adr/ADR-0017-platform-identity-roles-and-privileged-access.md), [ADR-0018](../adr/ADR-0018-platform-configuration-and-versioned-activation.md) |
| Related | [threat model](threat-model.md) (TH-14 to TH-19, R-14, R-18), [trust domains](../architecture/trust-domains.md), [module map](../architecture/module-map.md), prompts [3C](../../prompts/03c-platform-administration-foundation.md) and [11C](../../prompts/11c-platform-administration-console.md) |

This document is the design record behind the platform administration requirements. It defines who J-Wise staff are to the platform, what each role may do, which actions need whose approval, and how staff reach customer data, which by default they cannot. The permission matrix in section 6 becomes a versioned data file in Phase 3C; until then this table is the reviewed source. Custody arrangements for recovery material are deliberately not recorded here: they are approved separately before production implementation (OD-18).

## 1. Three kinds of principal

| Kind | Examples | Scope of authority | Defined in |
|---|---|---|---|
| Customer principal | `org_owner`, `org_admin`, `security_admin`, `billing_admin`, `auditor`, `member`; project and case roles | One tenant, granted by that tenant | Phase 3B, unchanged |
| Service identity | Collector, worker, relay, deployment role, evidence writer | One function in one environment, short-lived | Phases 3A, 4D, 9A, unchanged |
| Platform principal | The nine roles in section 3 | The platform, granted by J-Wise only | Phase 3C |

Rules:

1. A platform principal authenticates in a staff-only identity realm with its own OIDC client, sessions and token audience (FR-ADM-002). A customer token is never accepted by the administration API and a staff token is never accepted by a customer API.
2. A platform principal holds no tenant membership by default. Platform is a third scope in the grant model, not a privileged tenant (FR-IDN-009).
3. A person who is both a customer and a member of staff has two separate accounts.
4. The rule in the trust-domains document is unchanged: no identity that can deploy or administer the platform can modify or delete evidence.

## 2. What staff can see

Access is described with the SRS data classes (section 12.1), with one refinement inside C2.

| Data | Class | Standing access for platform roles |
|---|---|---|
| Aggregates with no tenant identity (fleet utilization, error rates, totals) | C1 | Every role |
| Tenant operational metadata (identifiers, plan, seat count, run states, durations, resource usage, billing state) | C2 | Only the roles the matrix lists, per row |
| Tenant content (source code, prompts and outputs, conversations, artifacts, terminal output, traces, workspace files) | C2, C3 where unredacted | **None.** Delegated access (section 9) or independently approved break-glass (section 10) only |
| Evidence and case data | C3 | **None at platform scope.** Tenant case roles only |
| Secrets (provider keys, signing keys, customer credentials) | C4 | **None.** Write or rotate only, never read |

Platform Owner is a business governance role. It is not an exception to this table (CON-019, DEC-PAM-08).

Enforcement is layered so that one missed check cannot expose every tenant (FR-ADM-008, FR-ADM-018, NFR-ADM-001, NFR-ADM-006):

| Layer | Control |
|---|---|
| Network | The administration entry point listens on a private interface; the console is reached through a private or identity-aware access mechanism, never an IP allowlist alone (OD-20) |
| Process | The administration API and the customer API are separate processes with distinct identities, secrets and network policies; compromise of the customer API gives no administration capability |
| Token | Staff audience only; rejected everywhere else |
| Policy | Deny-by-default matrix evaluated on every request, with conditions |
| Module boundary | Operator ports return aggregate or operational-metadata types only; content types cannot be imported by administration modules |
| Database | The administration process connects with a role that has no privilege on content, evidence or secret tables and cannot bypass row-level security |
| Audit | Every decision, allowed or denied, is recorded (section 11) |

## 3. Role catalogue

| Role | Purpose | Deliberately cannot |
|---|---|---|
| Platform Owner | Business governance: final approver of grants, broadening changes, prices and plans; holder of bootstrap and recovery | Perform operational actions without the corresponding role; read tenant content, evidence or secrets; approve their own request |
| Super Administrator | Staff accounts, role proposals, general configuration | Grant a role to themselves; approve their own request; make financial adjustments; touch evidence |
| Infrastructure Administrator | Fleet, pools, capacity, maintenance, operational incidents | Change billing or security policy; reach the evidence account; read tenant content |
| Security Administrator | Platform policy defaults, tool-registry approval, detections, abuse handling, security incidents | Change capacity or billing; approve their own break-glass; write evidence |
| Finance Administrator | Plans, entitlements, refunds, credits, reconciliation, cost and margin | Change roles or model routing; read tenant content |
| AI Operations Administrator | Activation and rollout of reviewed model, routing and agent versions; evaluations | Read provider keys; edit a prompt or manifest in place; widen an agent's permissions without Security approval |
| Release Manager | Release metadata, channels, rollouts, revocation | Read signing keys; promote to a stable channel without approval |
| Customer Support Agent | Tickets, diagnostics, customer-requested actions | Read tenant content without a live consent grant; change a plan or issue a refund |
| Platform Auditor | Read-only review of the audit trail, grants and approvals | Change anything; hold a mutating role at the same time |

A founder may hold several explicitly granted roles where the separation-of-duty rules allow it (DEC-PAM-04). Nothing is granted implicitly through ownership. Break-glass and on-call are time-bound grants of a capability, not roles.

## 4. Action classes

Every mutating administration action carries exactly one label (FR-ADM-007).

| Label | Meaning | Who decides | With a single operator |
|---|---|---|---|
| `routine` | Within one role's own authority; needs no approval. Never used for a grant, a broadening of policy or limits, a financial adjustment, a release promotion, access to tenant content or the reversal of a containment | The acting role | Executes |
| **A — immediate protective** | Only reduces capability or exposure: disable a model, provider or agent version; stop new managed admission; lower a spending or capacity limit; cordon a pool; quarantine a workspace; suspend an organization for abuse or security; disable a user; revoke sessions; revoke a release; tighten a policy default; turn maintenance mode on | The acting role, at once, with a reason; reviewed afterwards | Executes at once with a complete audit record |
| **B — eligible for delayed single-operator approval** | Needs a second approver, but may proceed under governed single-operator mode: eligible staff appointments, stable release promotion, reversal of most protective actions, non-broadening activations, ceilings and plan definitions within approved budgets | Proposer and a different approver | Self-approved only with a reason, a cooling-off period of an owner-approved, configurable duration (OD-17; finalized before production activation), out-of-band notification, cancellation during the period and retrospective review; recorded as single-operator |
| **C — genuinely independent approval** | High-risk privilege expansion; customer MFA reset; break-glass access to tenant content; broadening a policy default; activating a provider that changes where data flows; an agent version that widens permissions; high-risk financial adjustments | Proposer and a genuinely independent second person | **Unavailable.** Never falls back to self-approval |
| **D — prohibited** | Self-elevation; self-approval presented as independent; reading a secret; modifying or deleting evidence; disabling or rewriting audit; general database access; standing access to tenant content; bypassing tenant isolation; an internal execution bypass | Nobody | Refused in every configuration |

Rules for single-operator mode (DEC-PAM-05):

- It is a temporary compensating control and is not equivalent to dual control (ASM-015, residual risk R-14).
- It applies to class B only. No exception bypasses tenant isolation, evidence protection, credential confidentiality or a legal constraint.
- It ends permanently for an action class when a second eligible approver exists. If the number of approvers later falls, it is **not** restored automatically: class B actions are refused until the governed recovery procedure (section 8) restores it.
- Reversing a protective action is never class A. Restoring the normal, already approved state (ending maintenance mode, removing a cordon, resuming admission) is `routine`; re-enabling something that was disabled for cause, reinstating an organization, raising a limit and releasing a quarantine are class B.
- Production staff roles require phishing-resistant multi-factor authentication (NFR-ADM-005). Enrollment, replacement and recovery of an authenticator are controlled and notified (FR-ADM-030). No hardware purchase is decided here (OD-17).

## 5. Separation-of-duty rules

| Rule | Enforced by |
|---|---|
| Proposer and approver are different people | Existing `approver_not_requester` condition; class C additionally requires that no single-operator fallback exists |
| Nobody changes their own grants through the API | Existing `no_self_elevation` condition and a database constraint; the only exceptions are the bootstrap ceremony and governed recovery, each recorded as such (FR-ADM-005) |
| Platform Auditor excludes every mutating role | Grant-time constraint; never waived |
| Finance Administrator and Super Administrator are not held together | Grant-time constraint; may be declared in the bootstrap role set while a single operator exists, recorded as an exception and listed for review |
| A stable release promotion is approved by someone other than the Release Manager who proposed it | Approval record |
| No platform role carries an evidence-writer, evidence-reader or deployment identity | Separate accounts and identities ([trust domains](../architecture/trust-domains.md)) |
| At least one active Platform Owner grant exists | Database constraint checked under a lock |
| A time-bound grant lapses without anyone acting | Expiry evaluated at decision time (FR-ADM-006) |

## 6. Permission matrix

Legend: **R** read · **W** change within own authority (`routine`) · **X** execute a protective action (class A) · **P** propose (class B or C, see the Class column) · **A** approve another person's proposal · **K** only with a live consent grant · **rot** write or rotate without reading · **own** own records only · **—** no access. Every cell not shown as allowed is denied. Every W, X, P and A requires step-up authentication.

| # | Action | Class | Owner | Super | Infra | Security | Finance | AI Ops | Release | Support | Auditor |
|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | Platform overview (aggregates) | read | R | R | R | R | R | R | R | R | R |
| 2 | Organization and user directory (operational metadata) | read | R | R | — | R | R | — | — | R | R |
| 3 | Suspend an organization | A | — | X | — | X | — | — | — | — | R |
| 4 | Reinstate an organization | B | A | P | — | P, A | — | — | — | — | R |
| 5 | Disable a user, revoke sessions | A | — | X | — | X | — | — | — | P | R |
| 6 | Reset a customer user's MFA enrollment | C | A | P | — | P, A | — | — | — | — | R |
| 7 | Appoint staff to a role not listed in row 8 | B | A | P | — | — | — | — | — | — | R |
| 8 | Grant Platform Owner, Super Administrator or Security Administrator; widen an existing principal's authority | C | A | P | — | — | — | — | — | — | R |
| 9 | Grant to oneself; approve one's own proposal | D | — | — | — | — | — | — | — | — | — |
| 10 | Activate a provider that changes where data flows | C | A | — | — | A | — | P | — | — | R |
| 11 | Activate, stage or roll back a reviewed model or routing version | B | — | — | — | A | — | P | — | — | R |
| 12 | Disable a model, provider or agent version in an emergency | A | — | — | — | X | — | X | — | — | R |
| 13 | Re-enable a model, provider or agent version disabled for cause | B | — | — | — | A | — | P | — | — | R |
| 14 | Rotate a provider credential | A | — | — | — | rot | — | rot | — | — | R |
| 15 | Activate or roll back a reviewed agent manifest that does not widen permissions | B | — | — | — | A | — | P | — | — | R |
| 16 | Activate an agent manifest that widens permissions | C | A | — | — | A | — | P | — | — | R |
| 17 | Cordon or drain a pool; scale in | A | — | — | X | X | — | — | — | — | R |
| 18 | Scale within approved ceilings; remove a cordon | routine | — | — | W | — | — | — | — | — | R |
| 19 | Lower a capacity ceiling or spending limit | A | — | — | X | — | X | — | — | — | R |
| 20 | Raise a capacity ceiling or spending limit | B | A | — | P | — | P, A | — | — | — | R |
| 21 | Stop new managed admission, globally or for a tenant | A | — | — | X | X | X | — | — | — | R |
| 22 | Resume managed admission | routine | — | — | W | W | — | — | — | — | R |
| 23 | Define or change a compute profile | B | A | — | P | — | A | — | — | — | R |
| 24 | Run and workspace operational metadata | read | — | — | R | R | — | — | — | R | — |
| 25 | Cancel or quarantine a run or workspace | A | — | — | X | X | — | — | — | K | R |
| 26 | Release a workspace from quarantine | B | — | — | — | P, A | — | — | — | — | R |
| 27 | Read tenant content through delegated access | consent | — | — | — | — | — | — | — | K | R¹ |
| 28 | Break-glass access to tenant content | C | A | — | — | P, A | — | — | — | — | R¹ |
| 29 | Evidence and case data | D | — | — | — | — | — | — | — | — | — |
| 30 | Evidence vault health, coverage and custody metadata | read | R | — | R | R | — | — | — | — | R |
| 31 | Plans, quotas and entitlement definitions | B | A | — | — | — | P | — | — | — | R |
| 32 | Assign a pre-commercial entitlement or limit to a tenant (FR-MEX-029) | B | A | P | — | — | P | — | — | — | R |
| 33 | Refund, credit or entitlement override | B or C² | A | — | — | — | P | — | — | P | R |
| 34 | Cost ledger and margin | read | R | — | R³ | — | R | R³ | — | — | R |
| 35 | Tighten a platform policy default | A | — | — | — | X | — | — | — | — | R |
| 36 | Broaden a platform policy default | C | A | — | — | P | — | — | — | — | R |
| 37 | Approve a tool-registry pin; re-approve a drifted tool (5A-F05, 5A-F11) | B | A | — | — | P, A | — | — | — | — | R |
| 38 | Platform security incidents and abuse cases | routine | R | — | R | W | — | — | — | R | R |
| 39 | Release metadata and pre-release channels | routine | — | — | — | R | — | — | W | — | R |
| 40 | Promote a release to a stable channel | B | A | — | — | — | — | — | P | — | R |
| 41 | Revoke a release | A | — | — | — | X | — | — | X | — | R |
| 42 | Signing keys | D to read | — | — | — | rot | — | — | — | — | — |
| 43 | Feature flag not marked security-sensitive | routine | — | W | W | W | — | W | W | — | R |
| 44 | Feature flag marked security-sensitive | B | — | P | P | A | — | P | P | — | R |
| 45 | Maintenance mode on | A | — | — | X | X | — | — | — | — | R |
| 46 | Maintenance mode off; announcements and status incidents | routine | — | W | W | W | — | — | — | P | R |
| 47 | Support tickets and redacted diagnostics | routine | — | — | — | — | — | — | — | W | R |
| 48 | Data export and deletion requests | B | A | — | — | A | — | — | — | P | R |
| 49 | Platform audit trail | read | R | own | own | R | own | own | own | own | R |
| 50 | Audit export | B | A | — | — | A | — | — | — | — | P |
| 51 | Owner bootstrap; governed recovery | ceremony | section 7, 8 | — | — | — | — | — | — | — | R |
| 52 | Read a secret; modify or delete evidence; disable audit; general database access; internal execution bypass | D | — | — | — | — | — | — | — | — | — |

Notes:

1. The Auditor reads the record that the access happened, never the content.
2. Until the owner approves thresholds (OD-21), every adjustment is at least class B and high-risk adjustments are class C. Thresholds apply to single adjustments and to their aggregate per tenant and per actor over a window, so repeated small adjustments cannot avoid them (FR-COM-013).
3. Infrastructure sees infrastructure cost and AI Operations sees model cost; neither sees revenue or margin by customer.

"P, A" in one cell means the role may propose and, for another person's proposal, approve. The proposer never approves their own proposal.

## 7. Bootstrap of the first owner

Requirements: FR-ADM-010. No hard-coded privileged credential and no master account exist.

1. Migrations create the role catalogue and no principal, no grant, no password and no token.
2. A command run with deployment-level access to the environment mints a single-use bootstrap token. It refuses to run when any Platform Owner grant exists.
3. Only a hash of the token is stored, and the token expires after a short window.
4. The first owner signs in through the staff realm with a phishing-resistant factor and redeems the token. Redemption binds the Platform Owner grant to that identity.
5. The ceremony may also grant a **declared initial set of operational roles**. This is how a sole founder comes to hold operational roles without a self-grant through the API. The set is stated when the ceremony is run and recorded as a bootstrap exception.
6. The ceremony is written to the platform audit trail and submitted as evidence. The token cannot be used again.

## 8. Governed recovery

Requirements: FR-ADM-011. The same procedure restores owner access and, where needed, restores single-operator mode after approvers have been lost.

1. It cannot be started from the console or the API.
2. It needs a request authenticated by a trust anchor held outside the application and outside the cloud account it recovers.
3. A waiting period of an owner-approved, configurable duration applies (OD-18; finalized before production activation), with out-of-band notification of every registered contact. Any existing owner can cancel.
4. Its outcome is one grant bound to one authenticated identity. It creates no unrestricted or reusable master credential.
5. It never leaves the platform without an owner and never removes the last one.
6. It is recorded like the bootstrap, as a `recovery` exception.

Open, and approved separately before production implementation (OD-18): who holds the trust anchor and where, redundant owner authenticators and offline arrangements, and the final waiting period.

## 9. Delegated support access

Requirements: FR-ADM-012. This resolves how a support agent can see tenant content when staff tokens are rejected by customer APIs and the administration process cannot read content tables.

| Aspect | Design |
|---|---|
| Grant | A consent grant created by an authorized tenant user. It names the staff purpose, the resource scope (for example one run, one workspace or one ticket's attachments) and an expiry. The tenant can revoke it at any time |
| Contract | A dedicated delegated-access contract, separate from both the customer API and the administration API. It is read-only |
| Identity | The staff principal acts under their own identity. No customer credential or token is issued and nobody is impersonated |
| Enforcement point | The tenant-data path, which already holds the privileges to read that tenant's content. It validates the grant, its scope and its expiry on **every** request |
| What the administration process can read | Still nothing in content tables |
| Record | Each read appears in the platform audit trail and in the tenant's audit trail, with the staff principal as actor and the grant as authority |
| Exports | Diagnostics bundles and exports use fixed, redacted schemas and never become a second route to content or secrets (FR-ADM-029) |

## 10. Break-glass

Requirements: FR-ADM-013, DEC-PAM-07.

| Aspect | Rule |
|---|---|
| Purpose | Access to tenant content when consent cannot be obtained in time for an incident, or under a legal obligation |
| Class | C. A genuinely independent second person approves; single-operator mode is never sufficient |
| Scope | One tenant, one resource class, one purpose |
| Duration | An owner-approved, configurable maximum (OD-19; finalized before production activation); no automatic renewal |
| Path | The delegated-access contract with a break-glass grant in place of consent. Never a database connection, never an unrestricted credential |
| Notification | The tenant is told immediately. A delay is allowed only for a documented legal obligation and then carries an expiry, an authorized justification and a later review |
| Evidence | Not reachable. Evidence is reached only through case roles and is never modified |
| Review | A mandatory post-incident review entry |

Infrastructure emergency containment is a different thing: cordoning a pool, quarantining a workspace or stopping admission are class A protective actions and give no access to customer data.

## 11. Audit and integrity

Requirements: FR-ADM-009, NFR-ADM-003.

- A platform audit trail, hash-chained like the per-tenant trail from Phase 3A, records every administration decision, allowed or denied: actor, role in effect, grant or approval reference, authentication freshness, action class, reason, target, before and after digests (never content), correlation ID and outcome.
- **A hash chain alone does not stop a party with database-level privilege from rewriting or truncating a whole history.** Chain heads are therefore anchored periodically outside the administration plane: submitted to the evidence plane, which no administration identity can modify, and included in externally verifiable checkpoints. Alteration of anything that precedes an anchored checkpoint is detectable against the anchor. Unanchored history has only the chain's own guarantee, and that limit is stated wherever the trail is described. The anchoring mechanism is part of OD-07.
- A platform action that affects a tenant also appears in that tenant's audit trail. The two trails are not written in one distributed transaction: the platform record and an outbox entry are committed together, an idempotent consumer appends the tenant record with a reference to the platform record, and a reconciliation check reports any platform record without its counterpart.
- Bootstrap, recovery, grants, break-glass and evidence-related operations are also submitted as evidence records.

## 12. Open owner decisions

| ID | Decision |
|---|---|
| OD-17 | Final cooling-off period, the list of class B actions, the staff authenticator policy, any hardware key purchase |
| OD-18 | Recovery trust-anchor custody, redundant authenticators, offline arrangements, final waiting period |
| OD-19 | Final break-glass duration, the legal-delay procedure, legal review of customer notification |
| OD-20 | The administration access mechanism and hosting of the staff identity realm |
| OD-21 | Financial approval thresholds, the aggregate window and which adjustments are high-risk |
| OD-33 | Scope of the governed configuration-proposal workflow (FR-ADM-027) |
