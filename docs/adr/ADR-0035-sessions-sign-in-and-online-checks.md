# ADR-0035: Browser sessions, sign-in and online session checks

| Field | Value |
|---|---|
| Status | Accepted (2026-12-29) for development only. It comes back to the owner when the production sign-in service is chosen (OD-10) |
| Approval basis | The owner's written decision, 2026-12-29 (DEC-1D-308, recorded in coordination records not yet published), after the review of the [Phase 3 gate report](../planning/handoffs/2026-12-29-phase-3-gate.md#132-the-adrs-of-section-9). It covers this record as it was on that day, and closes no open owner decision. Self-registration in production stays open too. |
| Date | 2026-12-22 |
| Deciders | Daniel Amoako Kodua (product owner, J-Wise Tech Solutions); proposed by the Phase 3B Claude Code session |
| Finalize in | Phase 3B gate review. Decision 4 is revisited with the production identity provider (OD-10) |
| Related | Supersedes [ADR-0034](ADR-0034-identity-provider-and-token-strategy.md) in part: token introspection, realm and client names, and where the files are; [ADR-0016](ADR-0016-administration-surface-and-api-boundary.md) and [ADR-0017](ADR-0017-platform-identity-roles-and-privileged-access.md) (separate staff realm); [ADR-0028](ADR-0028-control-plane-postgres.md); [prompt 03b](../../prompts/03b-identity-authorization-evidence-api.md); FR-IDN-004, FR-IDN-008 |

## Context

[ADR-0034](ADR-0034-identity-provider-and-token-strategy.md) chose Keycloak for local development and said how the API checks an access token. It left open how a browser is signed in, and it assumed that no request asks the provider whether a session still exists.

Building it showed two things:

- A signature proves only that a token was valid when it was issued. ADR-0034 relied on the provider's logout notice for everything that happens afterwards. If that notice gets lost, a session that ended at the provider keeps working until its token expires, which can take five minutes. The requirement is 60 seconds (3B-N03).
- Asking the provider (RFC 7662) took 5.1 ms on average against the local Keycloak. With a remembered answer, most requests do not pay even that.

The owner's instruction for the customer application is binding here: no password form of our own, no token in the browser's storage, and no second copy of what the identity provider already does.

## Decision

1. **The API signs the browser in, not the web application.** The browser holds one random value in a cookie named `__Host-af_session`: `Secure`, `HttpOnly`, `SameSite=Lax`, no domain. The database keeps only its SHA-256 digest. The provider's tokens are stored encrypted (AES-256-GCM, bound to their row) and never reach the browser. A request that changes something also needs the CSRF token of its session.

2. **One sealed cookie per attempt.** Sign-in is the authorization code flow with PKCE `S256`, state, nonce and the `iss` check of RFC 9207. What an attempt has to remember travels in an encrypted cookie of its own, so two open tabs do not disturb each other. An attempt lasts 60 minutes, as long as the link in a verification email, and a browser keeps at most four. Afterwards the browser can go only to a path of the web application, never to another origin or to the API. An answer to an attempt that is over, for example from a tab that was left open, never starts or changes a session: somebody who is signed in arrives at the application's start page, anybody else at the sign-in page with `error=expired`.

3. **A new value after every sign-in and step-up.** The former session of that browser ends at once.

4. **Every request checks the session, in two places.** This replaces the last paragraph of ADR-0034.

   | Check | Source | How old an answer may be |
   |---|---|---|
   | Is the account active, was the session ended in AgentForge, is a limit exceeded | Database | Read on every request |
   | Does the provider still honour the token | Introspection | "Yes" 30 seconds. "No" for ever. "Cannot be asked" 5 seconds |

   Raw evidence and exports never use a remembered answer. While the provider cannot be asked, everything else goes on with the database's answer, at most until the access token expires. A new sign-in is then refused at once with `error=unavailable`, and `/readyz` reports `degraded: ["identity"]`. Both end by themselves when the provider answers again. The logout notice is still processed and is usually faster than either check.

5. **Limits.** A browser session ends after 30 minutes without activity and 12 hours after the person signed in. Each organization can set lower values, never higher ones. The 12 hours count from the moment the provider saw the password or passkey, so a new session on top of an old sign-in at the provider does not extend them.

6. **One clock per question.** Whether somebody signed in again after a session was ended is decided from the provider's timestamps alone. Comparing them with ours would let a small clock difference revive a session or refuse a new one. There is one exception. When the platform ends every session of a person, one may exist that AgentForge has not seen yet, so a moment of our own clock counts too: a sign-in from before it opens nothing. If the provider's clock is a few seconds behind ours, somebody who signs in again within those seconds is asked once more. If it is ahead, a sign-in from the last seconds before that moment can still open a session, until the relay has ended it at the provider.

7. **What counts as a second factor.** `acr` is `mfa` or `phr`, or `amr` contains `otp`, `hwk`, `swk` or `mfa`. Its age counts from `auth_time`. If an action needs a fresh one, the answer is 401 `auth.step_up_required` with the challenge of RFC 9470. For staff, a sign-in is resistant to phishing only when `acr` is `phr` and `amr` contains `hwk`.

8. **One renewal at a time.** Refresh tokens rotate and may be used once. The request that renews a session holds a 10-second lease; the others wait or use the token that is there. Two parallel requests can therefore not look like a stolen refresh token.

9. **Google and GitHub go through Keycloak.** Their tokens are not stored and their word that an address is verified is not trusted. An address that already has an account is never connected by itself: the person confirms it with a link in an email or with the password, and in the same browser. AgentForge's second factor is still asked for. Both stay off until their credentials exist.

10. **Names and places.** The realms are `agentforge-customer` and `agentforge-staff`. The clients are `forge-web` (browser), `forge-cli` (public, device sign-in), `forge-api` (audience and introspection), `forge-client-registrar` and `svc-*` ([ADR-0044](ADR-0044-service-identities.md)). Keycloak has a Compose project, a database and a volume of its own, and everything about it is in `infrastructure/identity/`. ADR-0034 had named a profile of the shared Compose file and an embedded store.

11. **The staff console uses the same code with other keys.** Phase 3C creates a second instance with the staff issuer, audience, clients, cookies and tables. Nothing of one is accepted by the other.

## Alternatives considered

| Alternative | Why not chosen |
|---|---|
| Tokens in the browser, in memory or in `localStorage` | Any script in the page could take them. The owner excluded it |
| The web application's server holds the session | The rules for revocation, limits and second factors would exist twice, in the web application and in the API |
| Only local checks, as ADR-0034 said | A lost logout notice leaves a session usable for up to five minutes |
| Asking the provider on every request | An outage of the provider would stop the API at once, and every request would wait for it |
| Shorter access tokens instead of asking | One minute would mean a refresh per minute and session, and revocation would still depend on it |
| An authentication service of our own | Password storage, recovery, passkeys and brute-force protection would be ours to get right |

## Consequences

### Positive

- A session that ends in AgentForge is over with the next request. One that ends at the provider is over within 30 seconds, also when no notice arrives.
- The web application needs no code for tokens, renewal or second factors. It follows links and reads one endpoint.
- A stolen copy of the database contains no usable session: cookies are stored as digests and tokens are encrypted.

### Negative and risks

- The API needs the provider for sign-in, renewal and introspection. During an outage people who are signed in can work for up to five minutes, and nobody can sign in.
- A command line signed in with a device code shares the browser's session at Keycloak, so signing out in the browser ends it too. The Phase 6 command line has to end its provider session itself before it signs in again.
- After somebody disconnects AgentForge in their Google or GitHub account, existing sessions go on until they end for another reason. Disconnecting is possible on Keycloak's account page only, because our tokens are not valid there.
- The page that connects a Google or GitHub account tells that an account with this address exists. Whoever controls such an address at the provider can start the connection, but the account's owner has to confirm it.
- A compromised identity provider can sign in as anybody. Separate realms, audit entries and the rule that roles never come from tokens limit what follows from that. They do not prevent it.
- Google and GitHub are tested with simulated providers in the suites. The owner tried both with real credentials on 2026-12-23 and 2026-12-24; not every step has a result yet ([evidence](../evidence/phase-3b/README.md)).

## Follow-ups

| Item | Where |
|---|---|
| Staff instance, with passkeys required for administrative actions | Done in Phase 3C ([ADR-0047](ADR-0047-administration-entry-point.md)) |
| Command line: end the provider session on `auth.session_revoked`, then sign in again | Phase 6F |
| Sign-in through a customer's own identity provider | Prepared, not built: [identity federation](../architecture/identity-federation.md) |
| The remaining steps with real Google and GitHub credentials | [Owner checklist](../setup/owner-credentials-checklist.md) |

## Owner decisions pending

- OD-10: the production identity provider, its hosting and region.
- Whether anybody may register in production, or only invited people. The setting exists (`AUTH_SELF_REGISTRATION`) and has no default there.

## References

- RFC 6749, RFC 7636 (PKCE), RFC 7662 (introspection), RFC 9207 (`iss` in the authorization response), RFC 9470 (step-up)
- OpenID Connect Back-Channel Logout 1.0
- [Sign-in themes](../../infrastructure/identity/themes/README.md), [Google](../setup/oauth-google.md), [GitHub](../setup/oauth-github.md)
