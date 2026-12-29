# ADR-0034: Local-development identity provider and token strategy

| Field | Value |
|---|---|
| Status | Accepted (2026-12-22) for local development only. Production identity infrastructure and its sizing are separate decisions, and the 1 GiB limit for Keycloak stays experimental. Superseded in part by [ADR-0035](ADR-0035-sessions-sign-in-and-online-checks.md), which is Accepted for development only: token introspection, realm and client names, and where the files are |
| Approval basis | The owner's written approval, 2026-12-22, given after the review of the Keycloak measurements and of the `jose` and `openid-client` results. It covers the verified Keycloak configuration and both libraries in their designated roles. The entry in [decisions.md](../planning/decisions.md) follows with the coordination records |
| Date | 2026-12-22 |
| Deciders | Daniel Amoako Kodua (product owner, J-Wise Tech Solutions); proposed by the Phase 3B Claude Code session |
| Finalize in | Phase 3B, before 3B.1 adds the identity compose profile or the first dependency. Revisit before Keycloak 27 (scheduled for March 2027) is adopted, and before any production identity hosting decision (Phase 9 or 13) |
| Related | [ADR-0017](ADR-0017-platform-identity-roles-and-privileged-access.md) (staff-only realm); [ADR-0027](ADR-0027-control-plane-http.md) (errors, paths, auth seam); [ADR-0028](ADR-0028-control-plane-postgres.md) (roles, RLS); [prompt 03b](../../prompts/03b-identity-authorization-evidence-api.md) sections 5, 8 to 10 and 19; [API conventions](../api/conventions.md) section on redaction |

## Context

3B replaces 3A's default-deny `Authenticator` with real OIDC access-token validation. Prompt 3B names Keycloak "or another provider approved by ADR". The owner proposed Keycloak for local development and asked this record to establish the following before any installation:

- the stable release;
- the license;
- ARM64 support;
- image provenance and digest;
- memory and CPU;
- realm separation;
- the token lifecycle, refresh rotation and reuse detection;
- PKCE, MFA and back-channel logout;
- service authentication;
- production migration and portability.

Forces:

- **The Mac.** The workstation has 8 GiB of memory and was under sustained memory pressure on 2026-12-22. The 3B budget is 512 MiB PostgreSQL, 256 MiB NATS and 1 GiB for the provider (prompt 3B section 5).
- **Licenses.** Product code is proprietary. Copyleft components need owner approval (CLAUDE.md section 4).
- **Portability.** The gateway must depend on standards (OIDC discovery, JWKS, JWT access tokens, RFC 9470), not on provider internals. That keeps a later production provider open.
- **Two realms.** The customer realm (3B) and the staff realm (3C, ADR-0017 decision 1) need separate issuers, audiences and sessions.
- **What this provider is not.** A local provider is test infrastructure, not a production architecture.

## Facts verified on 2026-12-22

| Item | Value | Source |
|---|---|---|
| Keycloak current release | 26.8.4, published 2026-12-21T08:32:23Z; 26.8.3 on 2026-12-15 | GitHub releases API, `keycloak/keycloak` |
| Why 26.8.4 is the floor | Its release notes fix CVE-2026-125652, client-level mandatory PKCE not applied from the login-actions entry point. They also fix CVE-2026-133221 (pending required actions such as `CONFIGURE_TOTP` bypassed), CVE-2026-135768 (policy-selected OTP flow accepting password-only SSO), CVE-2026-148842 (LoA inheritance) and a redirect-URI allowlist bypass. Each touches a flow 3B tests | 26.8.4 release notes |
| License | Apache-2.0 | GitHub repository metadata |
| Image | `quay.io/keycloak/keycloak:26.8.4`, multi-platform index `sha256:787cf57bff6f1b363a17e15bb87e08b9807159c67c22dc643cf794b740157504`. The `linux/arm64` manifest is `sha256:0a2093b16d037867f056355ddbde69d4f90c487d255c3fba49194c6e7cd6e41e`; `linux/amd64` and `linux/ppc64le` are also published | Quay API, read-only metadata; no pull |
| Memory | No official fixed limit was found. Red Hat's sizing guide (26.0) assumes about 70 % of the container limit as heap plus about 300 MB non-heap. Its example is a 1250 MB request with a 1360 MB limit, for a production-like node. The defaults are `-XX:MaxRAMPercentage=70` and `-XX:InitialRAMPercentage=50`. A user report on 26.4.1 describes heap growth to OOM at 1.5 GB | Red Hat build of Keycloak documentation; RHBK-1361; RHBK-3932 |
| Next major | Keycloak 27, scheduled for March 2027, removes long-deprecated features and APIs | Keycloak blog |
| `jose` | 6.3.1 (2026-12-08), MIT, single maintainer `panva`, no runtime dependencies, 226 KB unpacked. Its npm SLSA v1 provenance attestation is published. `"type": "module"` (ESM only) | npm registry metadata; GitHub releases API |
| `jose` advisories | Six, all medium, all in JWE handling (2021 padding-oracle timing, 2022 and 2024 resource exhaustion through crafted JWE). None concerns JWS or JWT verification. 3B uses no JWE | GitHub security advisories API, `panva/jose` |

Caveats:

- The memory figures are not a measurement on this Mac.
- Provenance shows where a package was built, not that its content is safe. A 2026 incident published malicious npm versions with valid provenance from a compromised maintainer account.
- `openid-client` was not evaluated. It is deferred.

## Decision

1. **Provider.** Keycloak, minimum 26.8.4, is the local-development and CI-test OIDC provider. Pin the image by the index digest above and record the ARM64 manifest digest. Pull only after Daniel's separate authorization. It is test infrastructure only. Production identity hosting, region and provider stay open (prompt 3B section 19).

2. **Isolation.**
   - It runs only under the compose profile `identity`, started on demand for flow tests, never during a lab build or a memory-pressure warning.
   - It is loopback-bound, with the development-mode start and its own embedded development store. It does not share the control-plane PostgreSQL, so no provider credential reaches the `af_*` roles.
   - It runs as the image's non-root user, with no host mounts except the read-only realm import.

3. **Memory.** Set an explicit container limit, never unbounded. Start at 1 GiB with `-XX:MaxRAMPercentage=70`, and measure the peak resident memory and the login, refresh and logout latency during the flow suite. If 1 GiB proves insufficient, raise the limit only with Daniel's approval (prompt 3B section 5). Never silently.

4. **Realms.** One local instance holds two realms:
   - `agentforge`, the customer realm, for 3B;
   - `agentforge-staff`, for 3C.

   Each has its own issuer URL, its own API audience (`forge-api` and the 3C administration audience) and its own sessions. The gateway pins the customer issuer exactly. A staff token fails issuer validation on the customer API, and a test proves it. A person who is both customer and staff has two accounts (ADR-0017 decision 1).

5. **Access tokens.**
   - JWT access tokens, 5-minute lifetime.
   - Signing algorithm allowlist: `RS256`, `PS256` and `ES256`. `none` and every `HS*` algorithm are rejected.
   - `aud` is set by an audience mapper to `forge-api`. `azp` must be in the registered client list.
   - ID tokens and logout tokens are rejected as access tokens. The check uses the token type and the absence of the access-token claims, under a negative test.
   - At most 60 seconds of clock skew (3B-F01).

6. **Refresh tokens.** Rotation is on ("Revoke Refresh Token") with maximum reuse 0. A replayed rotated token is rejected. Community reports from 25.x say reuse ends the whole session; 3B treats that as the desired reuse-detection behaviour and proves it in the flow suite rather than assuming it.

7. **Sessions and logout.**
   - The `sid` claim maps to `auth_sessions`.
   - OIDC Back-Channel Logout 1.0 posts to `POST /api/v1/auth/backchannel-logout`. The logout token is validated with the same issuer, key and audience rules, plus the `events` claim and the absence of `nonce`.
   - `POST /api/v1/sessions/current/revoke` revokes locally. Revocation takes effect within 60 seconds, with a cache TTL of at most 30 seconds (3B-N03).
   - Session identifiers are never logged (conventions, redaction). Logs carry a keyed hash at most.

8. **Clients and grants.**
   - `forge-cli-dev` is a public client: authorization code with mandatory PKCE `S256` and loopback redirects only.
   - `svc-dev-runtime` is a confidential client using client credentials with `private_key_jwt`. Its key is generated locally into an ignored file (3B-F08).
   - The device grant is tested only if the realm configuration supports it without extra components.
   - The realm file contains no secret; a bootstrap script generates secrets and TOTP seeds into ignored files.

9. **MFA and step-up.** A conditional OTP flow serves the MFA test user. Freshness uses `auth_time` within 15 minutes plus an `acr` level, mapped in configuration to Keycloak's level-of-authentication values. The 401 challenge follows RFC 9470 (`insufficient_user_authentication`, `acr_values`, `max_age`). The mapping lives in a provider profile, not in the authorization code.

10. **Validation library.** `jose` 6.3.1, exact pin, used for `jwtVerify` with an explicit `algorithms` list and `createRemoteJWKSet`.
    - Unknown-`kid` refresh is bounded to once per 30 seconds (3B-F02), configured explicitly and not left to library defaults.
    - On a fetch failure the last good keys are kept, and an unknown `kid` fails closed (3B-N07).
    - The gateway compiles to CommonJS, and `jose` is ESM only. The design relies on `require(esm)` (Node 22.12 or later; the engines range starts at 22.22.2) and TypeScript 5.9's `nodenext` support. A spike must show that build, tests and start-up work before this decision is accepted. If it fails, the fallback is a dynamic `import()` in the identity module, not a different library.

11. **Portability.**
    - The gateway uses only discovery, JWKS, standard claims and RFC 9470.
    - Keycloak-specific material is confined to `infrastructure/docker/keycloak/`: the realm import, the bootstrap script, the audience mapper and the level-of-authentication mapping, plus one provider profile file.
    - Replacing the provider means a new profile and a new realm equivalent, not code changes in `authz` or the controllers.

## Alternatives considered

| Option | License (verified) | Reason not chosen |
|---|---|---|
| In-process test issuer only | n/a | Kept for every negative and ABAC test. It cannot show real PKCE login, rotation, reuse detection, back-channel logout or MFA |
| Zitadel | AGPL-3.0 since v3 | Copyleft needs owner approval under the license policy; no advantage for local testing |
| Authentik | `NOASSERTION` (mixed licensing reported by GitHub) | License position needs review; heavier stack (server, worker, its own database) |
| Ory Hydra and Kratos | Apache-2.0 | Two services plus a login and consent UI to build; more parts on an 8 GiB Mac |
| Dex | Apache-2.0 | A federation broker without its own MFA or rich user store; cannot test step-up |
| Logto | MPL-2.0 | Weak copyleft (file-level) needs owner review; less coverage of back-channel logout and LoA step-up in documentation checked so far (not verified) |
| A hosted provider (Auth0, Cognito, Entra) | commercial | Excluded: no hosted identity tenants in 3B (prompt 3B binding boundaries) |

The rows for Authentik, Ory and Logto rest on repository license metadata and general knowledge, not a full feature evaluation. They would be re-examined only if Keycloak fails its verification.

## Consequences

- 3B has a real provider for the flows that matter, on an Apache-2.0 component, without coupling the gateway to it.
- Memory is the main operational cost. The flow tests run only in an allocated window and are labelled "real IdP, synthetic users". Hosted CI runs only the in-process suites unless the container proves reliable on runners (prompt 3B section 5).
- Keycloak 27's breaking changes, three months away, and the 26.x security cadence (two security releases in December 2026) mean the pin is reviewed at each 3B session start.

## Risks

| Risk | Treatment |
|---|---|
| Memory above 1 GiB on the Mac | Measure. Ask before raising the limit. Run the flow tests only in an allocated window |
| Refresh-reuse behaviour differs from the community reports | Flow test asserts the actual behaviour; the ADR records it |
| ESM-only `jose` under CommonJS output | Spike before acceptance; dynamic-import fallback |
| Single-maintainer dependency | Exact pin, provenance and integrity checked at install, advisories watched; no JWE use |
| Development-mode settings leak into a later deployment | Dev mode, the embedded store and the realm file are confined to the `identity` profile. A production provider needs its own ADR |
| A compromised provider issues valid tokens | Residual (prompt 3B section 10): issuer pinning, audit and separation of duties limit the blast radius |

## Open items before acceptance

1. Daniel authorizes one pull of the pinned image and the start of the `identity` profile in an allocated window.
2. The `jose` CommonJS spike, after `jose` is added.
3. The measured memory and latency of the flow suite.
4. A decision on `openid-client` for the flow tests, or a Playwright-only alternative.
5. The exact error codes for 3B (see the 3B preparation handoff), landed under the contract drift check.

## Owner review, 2026-12-22

Daniel's decisions:

- **Provider.** Keycloak 26.8.4 is approved as the proposed local-development provider, subject to compatibility and resource verification. The customer and staff realms, issuers, clients, audiences and authorization boundaries stay separate.
- **Image pull.** One pull of the official image, pinned by its verified digest, is authorized in a coordinator-approved Docker window. Before pulling, the release, origin, digest and applicable advisories are rechecked.
- **Exposure and credentials.** Keycloak is not exposed publicly, and no production credentials are introduced.
- **Measurement.** Measure startup time, idle memory, authentication-workload memory and resource consumption. 1 GiB stays experimental: report the measurements before any increase. Production adoption is a separate decision.
- **`jose` 6.3.1.** An isolated compatibility evaluation is approved, covering the actual Node runtime, CommonJS output, TypeScript configuration, test runner, production build, compiled start-up and dependency loading, together with the dependency, license and security checks. The existing module architecture is preserved unless a change is genuinely necessary.
- **`openid-client`.** Approved as a development and test dependency for protocol-level tests. Playwright covers browser journeys.
- **Acceptance.** This ADR may proceed to formal acceptance once the open items above are satisfied and their results recorded.

Results (to fill in, add-only):

| Item | Result | Commit or run | Date |
| --- | --- | --- | --- |
| Pre-pull recheck: release, origin, digest, advisories | NOT RUN | | |
| Pull and digest match | NOT RUN | | |
| Startup time, idle memory, authentication-workload memory, CPU | NOT RUN | | |
| `jose` spike: runtime, CommonJS, TypeScript, `node:test`, build, compiled start-up, loading | NOT RUN | | |
| `jose` dependency, license and security checks | NOT RUN | | |

### `jose` spike result, 2026-12-22 (macOS local, M2, Node 22.23.5, pnpm 10.28.0)

The spike ran at 11:27:48Z to 11:28:15Z. It used a throwaway detached worktree of `fffa330556e95a08a57f3412fbae853db42caeda` in the session scratchpad, which was removed afterwards. Nothing was committed to any branch. `jose` was added exactly as `6.3.1`, which changed only `services/api-gateway/package.json` and `pnpm-lock.yaml` (+24 −8 lines in the lockfile). A probe module and four `node:test` cases were added to that throwaway copy only.

| Check | Command | Exit | Result |
| --- | --- | --- | --- |
| Frozen install, one job | `pnpm install --frozen-lockfile --child-concurrency=1` | 0 | PASS |
| Exact add | `pnpm --filter @agentforge/api-gateway add --save-exact jose@6.3.1` | 0 | PASS. The eslint peer warnings it prints concern existing lint plugins against eslint 10.16.0, not `jose` |
| TypeScript, `module: NodeNext`, CommonJS output, TypeScript 5.9.3 | `pnpm typecheck` | 0 | PASS. No TS1479; the ESM-only import type-checks |
| Boundaries and NATS licence lint | `pnpm lint` | 0 | PASS |
| Production build | `pnpm build` | 0 | PASS. `dist/common/jose-probe.js` contains `require("jose")`, so the CommonJS output loads the ESM package through `require(esm)` |
| Unit tests including the probe | `pnpm test` | 0 | PASS: 22 of 22, including the four probe cases (ES256 verify with an allowlist and `typ`; wrong issuer, wrong audience and expired rejected; `alg: none` and HS256 rejected; remote JWKS accepts `cooldownDuration: 30000`). Line coverage 92.30 % |
| Compiled load | `node -e 'require("./dist/common/jose-probe.js")'` | 0 | PASS (7 exports, `jwtVerify` is a function) |
| Compiled application module load | `node -e 'require("./dist/app.module.js")'` | 0 | PASS. The full `main.js` start was not run: it needs the database and broker, which belong to the Docker window |
| Licence inventory | `pnpm licenses list --json`, then `node scripts/check-licenses.mjs --pnpm <file>` | 0 | PASS: 660 packages, 636 allowed and 24 approved exceptions; `jose` 6.3.1 MIT. The first, scripted call omitted `--pnpm` and exited 64 (usage error); it was rerun correctly |
| Audit, production dependencies | `pnpm audit --prod` | 1 | No advisory for `jose`. The one finding is the existing `semver` alert through `apps/explainer` (GHSA-rfgr-cjwv-66j6), unrelated |
| Provenance | `pnpm view jose@6.3.1 dist.integrity dist.attestations.provenance.predicateType` | 0 | `sha512-mk93iX+xGxYGLrE4ClUZQ7ejfBIr6BO8ZZJ0/sFHlMAA1lJJRkVTN1eOOf+OWHvX6d0yEAixxyPOE7P6oZhOEg==`, SLSA provenance v1 |

Resources: the system-wide free memory reading was 34 % before, 32 % at the lowest sampled point and 36 to 37 % after. Swapouts rose by 5,236 pages over the run, well below the stop rule.

Conclusion: `jose` 6.3.1 works with the gateway as it is built, with no change to the module architecture. The dynamic-`import()` fallback in decision 10 is not needed. This closes the spike and the dependency, licence and security checks in the results table above. The Keycloak items stay NOT RUN.

### Keycloak and `openid-client` results, 2026-12-22 (Docker window)

The full record of this run is kept outside the repository.

| Item | Result |
| --- | --- |
| Pre-pull recheck | PASS: release 26.8.4, Quay index digest unchanged, no recent advisory covers 26.8.4 |
| Pull and digest match | PASS: one pull by digest, `arm64 linux`, RepoDigest equals the pinned index digest |
| Startup, idle, workload memory | Ready in 30.3 s. Idle 531.1 MiB; 562.7 MiB after 300 token requests; sampled peak 581.6 MiB at start-up, at about 200 % of two CPUs; no OOM. The 1 GiB limit held but stays experimental |
| `openid-client` 6.9.1 | Current release, MIT, provenance, 0 advisories. CommonJS build, unit tests (after a probe-authoring fix, recorded) and compiled load PASS. Live discovery, client credentials, refresh rotation, reuse rejection (which ends the session), revocation and end-session URL PASS against Keycloak 26.8.4 |
| `jose` against real Keycloak tokens | PASS: RS256 with a remote JWKS and an exact issuer |

Design findings now part of this ADR's decisions 5, 8 and 10:

- Keycloak uses header `typ: JWT`, so `at+jwt` is not required. Access tokens are distinguished by the `typ: Bearer` claim, the audience and the absence of `nonce` and `events`.
- The `forge-api` audience mapper is mandatory, because the default `aud` is `account`.
- S256 is enforced per client, because the provider also advertises `plain`.
- `allowInsecureRequests` is limited to the loopback development provider and rejected at production start-up.
- Service tokens have no `sid`.

Every open item before acceptance is now recorded. ADR-0034 is ready for Daniel's acceptance decision.

## Acceptance, 2026-12-22: what the implementation must handle

Daniel accepted this ADR with ten points that the implementation must handle explicitly. Each needs a test, negative where it says so. Items marked *proposed* are this session's choices, to be confirmed in the 3B.1 review.

| # | Requirement | How 3B handles it | Proof |
| --- | --- | --- | --- |
| 1 | Strict issuer and audience validation | Exact string match on the one configured issuer. `aud` must contain the entry point's configured audience | Wrong issuer, staff issuer, missing, wrong and default (`account`) audience are all rejected |
| 2 | `forge-api` audience mapping | An audience mapper in the customer realm on every client that calls the API | A real token carries `forge-api`; one from a client without the mapper is rejected |
| 3 | Permitted signing algorithms | Explicit allowlist `RS256`, `PS256`, `ES256`, passed on every verification and never taken from the token or the JWKS | `none`, `HS256`, and HMAC signed with the public key are rejected |
| 4 | Access and identity tokens kept apart | Payload claim `typ` must be `Bearer`. A token with `nonce` or `events` is rejected. `azp` must be a registered client | ID, logout and refresh tokens are rejected as access tokens |
| 5 | Keycloak's actual header | The header `typ: JWT` is accepted. It proves nothing about the token's kind, so point 4 decides. The rule lives in the provider profile, so a provider that sends `at+jwt` can require it | Fixtures use the header observed on 26.8.4; an unexpected header `typ` is rejected |
| 6 | PKCE with `S256` only | Set per client in the realm for every client that uses the authorization code flow, and always sent by our clients | `plain` and a missing challenge are refused by the real provider |
| 7 | Refresh rotation and reuse | Rotation on, reuse 0. A reuse error ends our web session too. Refreshes of one session are serialized, so two parallel requests cannot look like reuse | Reuse ends the session; concurrent requests cause one refresh |
| 8 | Revocation and session invalidation | See the table below | Controllable-clock test of the 60-second bound |
| 9 | Key rotation and bounded caching | JWKS cached for a fixed maximum age (*proposed* 10 minutes). An unknown `kid` triggers at most one refetch per 30 seconds, then fails closed. After a failed refetch the last good keys may be used up to a hard limit (*proposed* 1 hour), then validation fails closed | Rotation, unknown-`kid` flood, removed key, and outage before and after the hard limit |
| 10 | Customer and staff isolation | Separate realms, issuers, audiences, clients, key sets, cookies, stores and entry points | Each side's token and cookie are rejected by the other |

Point 9 narrows decision 10, which kept the last good keys with no limit. A withdrawn key, for example after a compromise, would otherwise stay trusted for as long as the provider was unreachable. 3B-N07 still holds within the hard limit.

**HTTPS.** Production requires HTTPS for the issuer, JWKS, token, revocation and logout endpoints, and start-up fails otherwise. Plain HTTP is accepted only for a loopback address, in the development or test stage, through an explicit flag that production start-up rejects. No fixture may widen this.

### Which guarantee comes from where

Local verification checks a token without asking anyone. It cannot know what happened after the token was issued.

| Event | Local token verification alone | Online check, and the resulting bound |
| --- | --- | --- |
| Forged, altered, wrong issuer, audience, algorithm or client | Rejected | None needed |
| Expired token | Rejected at expiry plus at most 60 seconds of clock skew | None needed |
| Logout or session revoked in AgentForge | **Not detected**; valid for up to 5 minutes plus skew | Session status by `sid` in `auth_sessions`, cached for at most 30 seconds. Rejected within 60 seconds |
| Session ended at the provider | **Not detected** | Back-channel logout marks the session revoked, then as above. If the notice never arrives, the bound is the access token's remaining life; the next refresh is refused |
| Refresh token revoked or reused | Not applicable; the gateway never accepts refresh tokens | The provider refuses it at the token endpoint. Access tokens already issued need the session check |
| User disabled, membership or role removed | **Not detected** | Membership and roles are read from the database on every request, never from token claims. For a user disabled only at the provider, as for a session ended there |
| Service identity disabled | **Not detected**, and there is no `sid` to check | Service identity status in the database, checked on every request |
| Signing key withdrawn | Detected only once the cached key set is replaced | The JWKS maximum age, or the hard limit if the provider is unreachable |

Therefore every API request makes the session or service-identity check after local verification. If that check cannot run, the request fails closed. Raw evidence reads and exports bypass the 30-second cache (*proposed*). Token introspection (RFC 7662) is not used: it would add a provider call to every request, and the session check already gives a bounded result.
