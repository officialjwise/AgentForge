# Sign-in through a customer's own identity provider

**State:** planned, not built. Nobody can sign in through a company's provider today, and no setting for it is shown anywhere. The planned phase is 13 ([FR-ENT-001](../srs/SRS-AF-001.md)). This page says how it is meant to fit, so that nothing built earlier stands in its way.
**Related:** [ADR-0035](../adr/ADR-0035-sessions-sign-in-and-online-checks.md) (sign-in and sessions), [ADR-0042](../adr/ADR-0042-organizations-roles-and-permission-matrix.md) (roles), [trust domains](trust-domains.md)

## What exists

One table, `control.organization_identity_providers`. It has a type (`oidc` or `saml`), the provider's issuer, an email domain, whether that domain is proven, and a status. The only status the database accepts is `planned`, and the application may read the table but not write to it. No API operation uses it.

Signing in with Google or GitHub is something else. Those providers are the same for everybody and prove an account, not that somebody belongs to a company ([ADR-0035](../adr/ADR-0035-sessions-sign-in-and-online-checks.md), decision 9).

## How single sign-on is meant to work

```mermaid
sequenceDiagram
    actor P as Person
    participant W as Forge Web and API
    participant K as Keycloak
    participant C as Company's provider
    P->>W: Email address on the sign-in page
    W->>K: Authorization request with that address
    K->>C: The proven domain belongs to this provider
    C->>P: The company's own sign-in
    C->>K: Who it is
    K->>W: The same authorization code as for any other sign-in
    W->>W: Session, membership and roles from our database
```

1. **Keycloak talks to the company's provider, the API does not.** The API keeps accepting tokens from one issuer, so its checks, sessions and limits stay as they are.
2. **A domain has to be proven first**, with a DNS record. Until then its provider is not used. Otherwise somebody could claim another company's domain and receive its people.
3. **Setting it up needs approval.** Adding a provider changes Keycloak's configuration for everybody with that domain. The organization's security administrator asks for it, and platform administration (Phase 3C) carries it out through its approval rules.
4. **Membership never comes from the provider.** A successful sign-in says who somebody is. They join an organization by invitation, as today. A rule such as "everybody with our proven domain may join as a member" can be added as a setting of the organization, off by default.
5. **Roles are given in AgentForge only.** Groups sent by the provider are not read. If customers need them, each mapping has to be a visible setting with an audit entry, and it can never give an owner role.
6. **An existing account is not connected by itself**, not even for a proven domain. The person confirms it, as with Google and GitHub.
7. **An organization can require its provider.** The session records which provider was used, and the organization is refused to sessions that used another. This is one more condition in the permission matrix.
8. **The second factor stays ours**, unless the organization decides to trust its provider's. That would again be a setting, because it moves a security check outside AgentForge.

## What happens when somebody leaves the company

Blocking somebody at the company's provider stops new sign-ins. A session that exists goes on until it reaches its limit, because Keycloak does not ask the company's provider again. An administrator can remove the person from the organization, which works with their next request. Doing that automatically is what SCIM is for.

## How SCIM is meant to fit

SCIM lets a company's directory create and remove people. Nothing exists for it yet, not even a table. The plan:

| Question | Answer |
|---|---|
| Who calls | A [service identity](../adr/ADR-0044-service-identities.md) of the organization, with an action of its own that no other kind has |
| Adding a person | Creates an invitation that needs no email, or a membership once the domain is proven. The role is always `member` |
| Removing a person | Ends the membership, with everything that already happens then: team, project and case roles end and their open invitations are withdrawn |
| What it cannot do | Change an account. A person can belong to several organizations, and only the membership belongs to the company |
| The last owner | Cannot be removed, as today |
| Record | Every change in the organization's audit trail, with the service identity as the actor |

## Open questions for the owner

- Which plans include it. The entitlement does not exist yet.
- The production identity provider (OD-10). Steps 1 to 3 need one that can act as a broker per domain. Keycloak can.
