# ADR-0016: Administration surface and API boundary

| Field | Value |
|---|---|
| Status | Accepted (2026-12-08, DEC-PAM-38) within the scope stated under "Acceptance scope". The access mechanism and the hosting of the staff realm stay open (OD-20) |
| Implementation | 2026-12-23: Phase 3C builds the API of decisions 3 to 8 for local development ([ADR-0047](ADR-0047-administration-entry-point.md)). Decision 2 has no mechanism yet, so nothing may be deployed. The console of decision 1 exists as a preview on example data ([ADR-0036](ADR-0036-staff-console-foundation-and-preview-isolation.md)). 2026-12-30: [ADR-0062](ADR-0062-entry-point-for-programs.md), still Proposed, adds a third entry point for programs of the platform to decisions 3 and 4, with a process, a database role and a password of its own |
| Approval basis | The owner's final approval of the planning amendment, 2026-12-08, recorded as DEC-PAM-38 in [decisions.md](../planning/decisions.md), after a review that mapped every numbered decision to DEC-PAM-01 to DEC-PAM-24 (REC-PAM-09) |
| Date | 2026-12-08 |
| Deciders | Daniel Amoako Kodua (product owner, J-Wise Tech Solutions); proposed by the platform administration and managed execution planning session |
| Finalize in | Phase 3C (administration API entry point); Phase 11C (console application) |
| Related | CLAUDE.md sections 1, 3 and 10; [ADR-0006](ADR-0006-polyglot-stack.md); [ADR-0010](ADR-0010-commerce-entitlements-and-billing-boundary.md); [ADR-0017](ADR-0017-platform-identity-roles-and-privileged-access.md); SRS FR-ADM-001, FR-ADM-018, NFR-ADM-001, NFR-ADM-002, NFR-ADM-006, CON-019; [platform administration](../security/platform-administration.md); [decisions.md](../planning/decisions.md) DEC-PAM-02, DEC-PAM-03, DEC-PAM-09, DEC-PAM-10, DEC-PAM-23 |

## Context

The constitution requires "an authorized internal administration surface for release metadata, support and billing reconciliation with auditable least-privilege access" (section 1). Before this amendment the planning records placed that surface in two different places: a route group of Forge Web in Phase 13 milestone M9, and an unnamed "operator admin surface" that the Phase 14B, 14C and 14D prompts depend on. Phase 5A already refers to a "platform administrator" who approves policy broadening, a role no earlier phase defines.

Platform staff act across every tenant. A flaw in the customer application, a confused session or a leaked customer token must not become a path to those functions. At the same time the team is small, and the constitution warns against deployable services that isolation, scaling or ownership do not require (section 0, item 3).

## Decision

1. **A separate console application.** The Platform Administration Console is `apps/admin`: Next.js, React and strict TypeScript on the shared design system of Phase 11A. It has its own origin, its own staff-only identity realm and OIDC client, its own sessions and token audience, restricted network exposure, an independent release and its own authorization boundary. It shares no session, cookie or token with Forge Web, the customer portal or the public website.
2. **Network exposure.** The console and the administration API are not reachable from the public internet. Access is through a private network or an identity-aware access mechanism, chosen in the implementation phase (OD-20). An IP allowlist is never the only control.
3. **One control-plane codebase, two entry points.** The administration API is a second entry point of the existing control plane (NestJS, Fastify, TypeScript, PostgreSQL, OpenAPI). It is not a separate backend codebase and not a microservice.
4. **Independently deployable entry points.** The customer entry point and the administration entry point run as separate processes with distinct process identities, database roles, token audiences, network policies and secret access. The customer process holds no administration credential and cannot call the administration entry point. Compromise of the customer API therefore does not by itself give any privileged administrative capability (NFR-ADM-006).
5. **Typed operator ports.** Administration modules reach other modules only through operator ports that return aggregate or operational-metadata types. Tenant-content types cannot be imported by administration modules; the import-boundary check of the repository enforces this.
6. **A restricted database role.** The administration process connects with a database role that has no privilege on tenant-content, evidence or secret tables and cannot bypass row-level security. A negative test for every such table is part of the Phase 3C gate (NFR-ADM-001).
7. **Separate OpenAPI document.** The administration API has its own versioned OpenAPI document and generated client. The customer client contains no administration operation.
8. **API first.** Phase 3C delivers the administration API with no graphical interface. Phase 11C delivers the console. Every console panel is backed by an implemented service or operator port; a panel whose backend does not exist yet states that, and shows no fabricated operational data.
9. **Phase 13 milestone M9 changes meaning.** It becomes hardening and verification of the administration surface that 3C and 11C built, not its first construction.

## Acceptance scope

Accepted by the owner on 2026-12-08 (DEC-PAM-38). Each numbered decision is within a decision the owner had already made:

| Decision | Owner decision |
|---|---|
| 1, 2 | DEC-PAM-02 (separate application, origin, staff realm, sessions, token audience, restricted exposure, independent release; no reliance on an IP allowlist alone) |
| 3, 4, 7 | DEC-PAM-03 (one codebase, two independently deployable entry points with distinct process identities, database roles, token audiences, network policies and secret access; the existing NestJS, Fastify, TypeScript, PostgreSQL and OpenAPI stack). The owner confirmed on 2026-12-08 that decision 7 (a separate OpenAPI document and client) is within DEC-PAM-03 and adds no decision of its own (DEC-1D-02) |
| 5, 6 | DEC-PAM-03 and DEC-PAM-08 (database privileges and typed operator ports as the means of no standing access) |
| 8, 9 | DEC-PAM-09 and DEC-PAM-10 (API first in 3C, console in 11C, Phase 13 M9 as hardening and verification) |

Acceptance selects no access product, virtual private network, identity provider or hosting arrangement, fixes no production configuration and commits no spending. Those stay with OD-20 and the implementation phases.

## Alternatives considered

| Alternative | Why not chosen |
|---|---|
| A route group inside Forge Web (`apps/web`) | Shares origin, session machinery and bundle with the customer application; one cross-site scripting flaw or routing mistake reaches staff functions. The earlier Phase 13 M9 wording |
| A fully separate administration backend service and codebase | Duplicates domain logic, contracts and migrations; no isolation that separate processes, roles and network policy of one codebase do not already give. Against the constitution's rule on premature services |
| One process serving both audiences, separated by route guards only | A single authorization mistake exposes every tenant; the process would hold both sets of secrets and both database privileges |
| Direct database or cloud-console access for operators instead of an application | Unaudited, unscoped and impossible to restrict to operational metadata; this is the "general database access" that is prohibited (class D) |
| A third-party administration panel generator over the database | Reads tables directly, so it cannot honour the no-standing-access rule or the action classes |
| IP allowlist as the access control | Addresses are shared, reassigned and spoofable inside a network; does not identify a person or a device |

## Consequences

### Positive

- A defect in the customer application, the customer API or their dependencies has no direct path to administrative functions.
- One codebase, one set of contracts and migrations: affordable for a small team.
- The no-standing-access rule is enforced in four places (network, token, module boundary, database role), so one missed check does not expose every tenant.
- Phase 5A's "platform administrator" and the 14B to 14D dependencies now refer to something an earlier phase defines.

### Negative and risks

- Two entry points must be deployed, monitored and upgraded. A migration must grant each database role exactly what it needs, and the negative tests must be kept current as tables are added.
- The shared codebase is still one supply chain: a malicious dependency is present in both processes. The separation limits what each process can reach, not what code it contains.
- The private access mechanism is an operational dependency; if it fails, administration is unavailable. A documented fallback that does not weaken the control is part of OD-20.
- A second OIDC realm and client must be operated, backed up and recovered ([ADR-0017](ADR-0017-platform-identity-roles-and-privileged-access.md)).

## Follow-ups

- Phase 3C: entry point, database role and its negative tests, operator-port types, import-boundary rules, OpenAPI document.
- Phase 11C: console application on the 11A design system; accessibility to WCAG 2.2 AA (NFR-ADM-004).
- Phase 13 M9: penetration test of the administration boundary in the authorized lab.
- Amend the Phase 13, 14B, 14C and 14D prompts to name `apps/admin` (done in the same change as this ADR).

## Owner decisions pending

- OD-20: the private or identity-aware access mechanism and its fallback.
- None for acceptance: accepted on 2026-12-08 (DEC-PAM-38).

## References

- CLAUDE.md sections 0 (item 3), 1 (customer documentation and operations), 3 and 10.
- [docs/security/platform-administration.md](../security/platform-administration.md), section 2.
- [docs/architecture/trust-domains.md](../architecture/trust-domains.md).
