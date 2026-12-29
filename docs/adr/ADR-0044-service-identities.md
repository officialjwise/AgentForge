# ADR-0044: Service identities are clients of the identity provider

| Field | Value |
|---|---|
| Status | Accepted (2026-12-29) for development only. It comes back to the owner when the production sign-in service is chosen (OD-10) |
| Approval basis | The owner's written decision, 2026-12-29 (DEC-1D-308, recorded in coordination records not yet published), after the review of the [Phase 3 gate report](../planning/handoffs/2026-12-29-phase-3-gate.md#132-the-adrs-of-section-9). It covers this record as it was on that day, and closes no open owner decision. |
| Date | 2026-12-22 |
| Deciders | Daniel Amoako Kodua (product owner, J-Wise Tech Solutions); proposed by the Phase 3B Claude Code session |
| Finalize in | Phase 3B gate review. Phase 4 builds the first real programs that use it |
| Related | [ADR-0034](ADR-0034-identity-provider-and-token-strategy.md) (token rules); [ADR-0035](ADR-0035-sessions-sign-in-and-online-checks.md) (online checks); [ADR-0042](ADR-0042-organizations-roles-and-permission-matrix.md) (permission matrix); [prompt 03b](../../prompts/03b-identity-authorization-evidence-api.md), requirement 3B-F08; FR-IDN-005 |

## Context

Workers, collectors and automations of later phases call the API without a person. Each needs an identity that belongs to one organization, may do little, and can be stopped at once.

The phase prompt expected each identity to be a client that an operator adds to Keycloak's realm file by hand, and its credential to be exchanged by hand too. It left automation for a later decision, because the obvious way is Keycloak's administration API, and a key for that API can change the whole realm.

A smaller way exists: OpenID Connect Dynamic Client Registration (RFC 7591 and RFC 7592). A client that may only register clients cannot read or change anything else in the realm.

## Decision

1. **Each service identity is a client of its own at the identity provider.** It gets tokens with the client credentials grant and sends them like a person's token. The token says only which client it is. Organization, status and permitted actions come from our database.

2. **The API registers the clients** through dynamic client registration, as `forge-client-registrar`. That client has one role in the realm, `create-client`. To change or remove a client it needs the registration token which the provider issued for that client; it is stored encrypted next to the identity. Registration without the registrar's token is refused in both realms.

3. **A key of the program's own is the preferred credential.** The caller sends the public half of a P-256 key, and the program signs its token requests (`private_key_jwt`). The private half never reaches us. Without a key, the answer contains a client secret once. It is not stored, and a repeated request answers without it.

4. **Rotation makes a new client.** The new credential comes with a new `client_id`, and the former one stops at once. There is no overlap: whoever rotates has to give the program its new credential right away. If the change fails, the former credential never stopped working.

5. **Disabling is immediate and permanent for the credential.** From the next request on, our database refuses the client, whether or not the provider could be told. An identity becomes active again only with a new credential. It is never deleted, because the audit trail names it.

6. **It may do what its list says, and never what needs a person.** `allowed_actions` can contain eight actions of the matrix: reading the organization, its projects, environments, teams, plan and audit trail, and creating and changing projects. Everything about cases, evidence, people, approvals and other service identities is left out. A service identity never sees a private project.

7. **People and programs cannot be mistaken for each other.** A token with a person's session is accepted only from the clients listed for people (`forge-web`, `forge-cli`), and a token without one only from a client that has an active row here.

8. **The kinds** are `runtime_worker`, `collector`, `automation` and `integration`. `internal` is reserved for AgentForge's own services and cannot be created through the API.

## Alternatives considered

| Alternative | Why not chosen |
|---|---|
| Clients written into the realm file by hand | No organization could create or stop an identity by itself, and every rotation would need an operator |
| Keycloak's administration API | Its key could change every client, person and policy of the realm |
| API keys of our own | A second kind of credential, with its own storage, checks and revocation |
| An overlap of two credentials during rotation | A stolen credential would keep working during the overlap. It can be added when a program needs it |

## Consequences

### Positive

- An organization creates, rotates and stops its service identities itself, within one request each.
- With a key, no secret is ever transferred or shown.
- Disabling does not depend on the identity provider being available.

### Negative and risks

- **The registrar could register more than we do.** Keycloak has no rule that limits which grants a registered client may ask for, so a stolen registrar key could create a client for browser sign-in or passwords. Decision 7 is the defence: the API refuses a person's token from any client that is not on its list. The realm also limits what registered clients may contain: scopes, mappers and origins from a fixed list, and no roles. The key exists only in the API process. In production the provider's address for registration should be reachable from the API only.
- Creating and rotating need the provider. While it is unavailable they fail with `dependency.unavailable`, and nothing changes.
- If the provider cannot be told to remove a client, it keeps one that our API refuses. It can still get tokens there, which are worth nothing here.
- The registration protocol is a standard, but the details were checked with Keycloak only. Another provider (OD-10) has to support it, or this part is built again.

## Follow-ups

| Item | Where |
|---|---|
| Identities bound to a worker's verified enrollment instead of a stored credential | Phase 4 and Phase 9C ([ADR-0019](ADR-0019-managed-execution-isolation-and-tenancy.md)) |
| Removing clients that the provider could not remove at the time | When it has happened, with the production provider |
| Restrict the provider's registration address on the network | Production identity provider (OD-10) |

## Owner decisions pending

- Accept that the API creates clients at the identity provider, instead of the manual way that the phase prompt described.

## References

- RFC 7591 and RFC 7592 (dynamic client registration), RFC 7523 (`private_key_jwt`), RFC 7638 (key identifiers)
- [`registrar.ts`](../../services/api-gateway/src/identity/registrar.ts), [`service-identities.service.ts`](../../services/api-gateway/src/modules/service-identity/service-identities.service.ts)
