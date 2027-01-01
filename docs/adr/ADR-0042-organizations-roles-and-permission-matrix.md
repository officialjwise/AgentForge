# ADR-0042: Organizations, roles and one permission matrix

| Field | Value |
|---|---|
| Status | Accepted (2026-12-29) for development only |
| Approval basis | The owner's written decision, 2026-12-29 (DEC-1D-308, recorded in coordination records not yet published), after the review of the [Phase 3 gate report](../planning/handoffs/2026-12-29-phase-3-gate.md#132-the-adrs-of-section-9). It covers this record as it was on that day, and closes no open owner decision. Whether the reading of the list of members has to be recorded stays open. |
| Date | 2026-12-22 |
| Deciders | Daniel Amoako Kodua (product owner, J-Wise Tech Solutions); proposed by the Phase 3B Claude Code session |
| Finalize in | Phase 3B gate review. Phase 5A extends the decision with approvals |
| Related | [ADR-0017](ADR-0017-platform-identity-roles-and-privileged-access.md) (platform roles are another scope); [ADR-0028](ADR-0028-control-plane-postgres.md) (row-level security); [ADR-0043](ADR-0043-one-registry-for-operations.md); [ADR-0045](ADR-0045-cases-and-access-to-evidence.md); [ADR-0048](ADR-0048-personal-workspaces.md); [prompt 03b](../../prompts/03b-identity-authorization-evidence-api.md); FR-IDN-005, FR-IDN-006, NFR-IDN-002 |

## Context

Phase 3A isolated tenants and refused every request that named one. Phase 3B decides who may do what. The customer web shows the same permissions, Phase 3C adds platform roles, and Phase 5A will ask for approvals, so the rules have to exist in one place that all of them can read and test.

## Decision

1. **One organization, one tenant.** The tenant is the technical boundary for data, events and evidence. The organization is what people see and join. Both are created together, and a constraint keeps a second organization out of a tenant. Two organizations therefore never share anything by accident.

2. **Roles exist in three scopes.**

   | Scope | Roles |
   |---|---|
   | Organization | `org_owner`, `org_admin`, `security_admin`, `billing_admin`, `auditor`, `member` |
   | Project | `project_admin`, `project_maintainer`, `project_developer`, `project_viewer` |
   | Case | `case_lead`, `case_investigator`, `case_viewer`; and `case_personal`, which only the owner of a personal workspace has ([ADR-0048](ADR-0048-personal-workspaces.md)) |

   A person has one role per organization, project or case. Platform roles are a separate scope with its own matrix ([ADR-0047](ADR-0047-administration-entry-point.md)).

3. **One matrix, as data.** [`permission-matrix.v1.json`](../../packages/contracts/authz/permission-matrix.v1.json) says for each action which roles may perform it, under which conditions and what is recorded. It is JSON and not YAML, as the phase prompt had suggested: every language in this repository reads JSON without another parser. Its version is part of every decision and audit entry. It is `authz-2026.3` since Phase 3C added the two actions about support access (added 2026-12-31: and `authz-2026.4` since the third part of Phase 5A.2 added eight actions about steps and votes). An unknown role, action or condition stops the process at start.

4. **The decision is a pure function.** The facts (roles, second factor, project, case) are read in the same transaction as the work, and roles come from our database only. Roles or organizations in a token are not even read. The time comes from the database as well: its clock wrote when a role begins and ends, so it also says whether one counts. Two machines never agree exactly, and judged by the API's own clock an organization that somebody has just created would not exist for them yet. For changes that depend on who else has a role, the organization's row is locked first, so two requests cannot both remove the last but one owner.

5. **Outsiders learn nothing.** Whoever has no role in an organization gets the same 404 for it as for one that does not exist. The same holds for a project or a case the caller may not see. 403 goes only to somebody who may know that the thing exists.

6. **Second factor.** The four privileged roles (`org_owner`, `org_admin`, `security_admin`, `billing_admin`) and the owner of a personal workspace in its cases need one before they change anything. An organization can require it from everyone. Sensitive changes need one from the last 15 minutes. That is checked last, so nobody has to sign in again for something they may not do anyway.

7. **Giving roles.** The matrix lists which role may give which. Nobody changes their own role or approves their own request, and the last owner of an organization can neither leave nor be demoted. Removing somebody also ends their team, project and case roles and withdraws the invitations they sent. After a demotion, invitations they could no longer send are withdrawn.

8. **Private projects** are visible to their members and to `org_owner`, `org_admin`, `security_admin` and `auditor`. Service identities never see them.

9. **What is recorded.** Every denial, and every permitted action marked `always`, becomes an entry in the organization's audit chain, in the transaction of the work itself. An attempt from outside the organization is recorded in the caller's own chain, because the organization's trail must not fill up with strangers.

10. **Row-level security has four keys.** Next to the tenant (ADR-0028), a transaction can name the acting person, the login being checked and the digest of a cookie or invitation. A query that forgets its condition finds nothing.

11. **Contracts for later phases.** [`principal.v1`](../../packages/contracts/authz/principal.v1.schema.json) and [`decision.v1`](../../packages/contracts/authz/decision.v1.schema.json) are published. In a decision, any effect other than `allow` is no permission, so Phase 5A can add `require_approval` without an old consumer reading it as a yes.

## Alternatives considered

| Alternative | Why not chosen |
|---|---|
| Roles in Keycloak, sent in the token | A change would take effect with the next token, and whoever controls the provider could give roles. The owner asked for identity and permissions to stay separate |
| A policy engine such as OPA or Cedar | A second language and another dependency for rules that fit in one table. Phase 5A can look at it again when approvals need more |
| Checks written into each endpoint | Nobody could list or test them as a whole |
| Roles that each organization defines itself | Not needed yet, and every new role multiplies the cases to test. The matrix format would allow it |

## Consequences

### Positive

- The matrix is tested against a second one written by hand: 86,161 combinations. A guard fails the build when an operation has no cross-tenant test; there are 567 such cases now.
- A decision takes about a thousandth of a millisecond (p95), so it can run on every request.
- Clients receive the caller's `permissions` with each organization and project and need no rules of their own.

### Negative and risks

- A changed rule needs a release. That is intended: it is reviewed and versioned.
- Roles are read from the database on every request, which adds two or three queries each time.
- An owner cannot look into a case without being let in by somebody else. In a managed organization with one member nobody can ([ADR-0045](ADR-0045-cases-and-access-to-evidence.md)). Personal workspaces are the exception ([ADR-0048](ADR-0048-personal-workspaces.md)).

## Follow-ups

| Item | Where |
|---|---|
| Platform roles with a matrix of their own | Done in Phase 3C ([ADR-0047](ADR-0047-administration-entry-point.md)) |
| `require_approval` as a third effect | Phase 5A |
| Roles for runs, deployments and automations | With the phases that build them |

## Owner decisions pending

- Acceptance of this record.
- **Is it acceptable that reading the list of members is not recorded?** Names and addresses are personal data, which the [SRS](../srs/SRS-AF-001.md#121-classification-scheme) puts into class C3, and C3 asks for a record of every access. Inside one's own organization the list is read with almost every page, so only refused attempts are in the audit trail today. Reading cases, evidence and the trail itself is recorded every time.

## References

- [Matrix](../../packages/contracts/authz/permission-matrix.v1.json) and [second, hand-written matrix](../../services/api-gateway/test/authority.ts)
- [API conventions](../api/conventions.md), section 3
