# Handoff: 3B readiness, entry state and the first slice

**Preparation only.** Written 2026-12-21 by the backend session (Claude Opus High). This record adds no 3B code, branch, dependency, image, identity provider or contract. Everything below the entry-state table is a proposal for Daniel and the coordinator. It reads with [the 3A to 3B handoff](2026-12-21-phase-3a-to-3b.md) and [prompt 3B](../../../prompts/03b-identity-authorization-evidence-api.md).

## 1. Entry state, checked 2026-12-21

| Prerequisite | State | Basis |
| --- | --- | --- |
| 3A merged on `main` | **Not met** | Pushed to `feat/3a-api-foundation` at `e283c46` only; no PR, no CI run, no merge. A remote branch does not satisfy the merge requirement |
| 2A evidence contracts merged | **Not met** | Local only; its handoff records the 2A gate as open. Its branch also carries the unpublished coordination commits, so it needs a clean publication candidate, as 3A did |
| 2B ingestion and custody | Not started | Needed only for 3B.4's live evidence queries |
| Identity-provider ADR | **None** on `main` or any local branch | The coordinator has assigned ADR-0034 (identity provider) and ADR-0035 to 3B; 0031 and 0032 are reserved for 1E-2 |
| Local identity-provider image | None present | `docker images` lists PostgreSQL and NATS only; a pull needs Daniel's approval |
| JWT and JWKS library | None in the gateway | Would be a new dependency |
| 3B worktree and owner | None | To be created from the merged `main` |
| Merge enforcement on `main` | No branch protection and no rulesets | The all-jobs rule is DEC-OPS-03 policy: every CI job passes on the exact head SHA, with no fixed count. 3A's `ci.yml` adds a `control-plane` job; earlier "13 of 13" mentions record past runs |

## 2. Reconciling prompt 3B with 3A as built

- **Error codes.** Prompt 3B names SCREAMING_SNAKE codes (`SESSION_REVOKED`, `MFA_STEP_UP_REQUIRED`, `TOKEN_INVALID`, `PERMISSION_DENIED`, `RESOURCE_NOT_FOUND` and others). The 3A registry, `packages/contracts/errors/error-codes.v1.json`, uses dotted lowercase families. It already has `auth.unauthenticated`, `auth.forbidden`, `resource.not_found`, `entitlement.required`, `approval.required` and `dependency.unavailable`. Proposal: keep the registry's convention (ADR-0027, Proposed). Map the prompt's `PERMISSION_DENIED` and `RESOURCE_NOT_FOUND` to the existing codes, with `reason_code`. Add the new codes within the existing families, for example `auth.session_revoked` and `auth.mfa_step_up_required`. The exact names land in the 3B.1 contract change, under the snapshot drift check.
- **Routes.** The prompt writes `/v1/...`. Daniel approved in principle removing the `/v1` alias, and the pre-merge amendment serves 3A only under `/api/v1` (conventions §3.1). 3B routes therefore use `/api/v1/...` only, for example `/api/v1/me`; the mapping is recorded with the other prompt conflicts (DEC-1D-144).
- **Principal.** 3A's `Principal` is `{ id, tenants, provision }`, behind an abstract `Authenticator` whose default denies every request (`services/api-gateway/src/common/auth.ts`). 3B.1 binds an OIDC validator in its place. Tenants come from membership rows, never from token claims (3B-F03, 3B-F06). The 3A test principal stays reachable only with `NODE_ENV=test` and `TEST_AUTH=1`, and prompt step 11's test proves that deployed wiring cannot select it.
- **Global identity tables.** `users` and `auth_sessions` are not tenant-scoped, unlike every 3A table. The 3B.1 migration has to state their grants and row-level-security position explicitly; it cannot rely on the 3A tenant context.
- **Realms.** 3B covers the customer realm only. The staff realm is 3C's (ADR-0017, DEC-PAM-02), with a separate issuer, audience and sessions. A single local provider instance can hold both realms.
- **Browser sessions.** 3B.1 serves a bearer-token API. Cookie sessions and the backend-for-frontend belong to 11A and 3D-4 (prompt 3B, section 6). That decision is needed before 3D-4 and does not block 3B.1.

## 3. Dependency order

Prompt 3B's own dependency graph (section 2) feeds 2A only into 3B.4, the evidence API, and makes 3B.1 to 3B.3 depend on 3A alone. The prompt's header and the execution matrix list 2A as a prerequisite of all of 3B. If Daniel confirms that the graph governs, 3B.1 can start once 3A is merged, without waiting for 2A.

## 4. Proposed first slice: 3B.1

Scope: 3B-F01 to 3B-F04, with 3B-N01, 3B-N03, 3B-N07 and 3B-N08 measured for the identity paths. It adds one NestJS feature module, `services/api-gateway/src/modules/identity/`, covering token validation, the JWKS cache, just-in-time users, sessions, the revocation cache, back-channel logout, `GET /api/v1/me` and `POST /api/v1/sessions/current/revoke`. It also adds one migration for `users` and `auth_sessions`. No other module is created.

Tests:

- **In-process issuer.** Keys are generated at test start and the issuer lives under `test/`. It covers `alg: none`, HS256 key confusion, the wrong issuer, the wrong audience, an unregistered authorized party, an ID token presented as an access token, expiry and `nbf` at the 60-second skew boundary, unknown `kid` refresh at most once per 30 seconds, and validation with cached keys while the provider is unavailable.
- **Sessions.** A revoked session is rejected within 60 seconds under a controllable clock. Expired sessions are rejected. Back-channel logout works where the provider supports it.
- **Provisioning and isolation.** Provisioning is idempotent on (`iss`, `sub`) and creates no membership. A principal of tenant A authenticated through OIDC cannot read tenant B through the existing 3A routes, and gets 404, not 403.
- **Redaction.** Tokens, the `Authorization` header and e-mail addresses never reach the logs.
- **Real provider flows**, after the image is approved, labelled "real IdP, synthetic users": PKCE login driven by Playwright, refresh rotation with reuse rejection, logout.

Test identities: synthetic `.test` users and generated client secrets go into ignored files. The realm file holds no secret. Nothing from `test/` or the realm file is wired into `dist/` start-up paths.

3B.1 makes no forensic-store call. Live evidence queries stay with 3B.4 and depend on 2B.

## 5. Test resources

- PostgreSQL and NATS from the 3A compose file, under a separate compose project name, so that the existing 3A database and volumes are not touched.
- The identity provider: about 1 GiB of memory, per prompt 3B section 5. Start it only for the flow tests, never during a lab build, and coordinate it with Session 1 on the 8 GiB Mac.
- npm: `jose` at runtime for JWT and JWKS, and `openid-client` as a development dependency for the flow tests, both candidates named in prompt 3B. Both need approval as new dependencies. Licenses and versions are checked against their official sources and the license policy when they are added.
- Hosted CI: the in-process suites extend the existing `control-plane` job. Provider flows run in CI only if the container proves reliable on hosted runners.

## 6. Integration order

1. A 3A PR to `main` with hosted CI on its exact head, followed by Daniel's merge decision. The feature history keeps its individual commits. The delivery policy prefers squash, so the merge method needs Daniel's choice.
2. The identity-provider ADR, ADR-0034 (assigned by the coordinator), is written as Proposed for Daniel's decision.
3. A 3B worktree from the merged `main`, then the in-process slice of 3B.1, committed per functionality.
4. The provider compose profile, realm and flow tests, once the image pull is approved.
5. A review stop before 3B.2 (tenancy) and advance notice before 3B.3 (the authorization matrix, `opus` `xhigh`).
6. 3B.4 after 2A has merged, with its live parts after 2B.

## 7. Decisions needed

| ID | Decision | Unblocks |
| --- | --- | --- |
| D1 | Open the 3A PR and run hosted CI on its head (14 jobs) | The 3A merge |
| D2 | Confirm that 2A gates only 3B.4 | 3B.1 to 3B.3 before 2A merges |
| D3 | Keycloak as the local development identity provider, recorded in ADR-0034 | The realm, profile and flow tests |
| D4 | Approve the `jose` and `openid-client` dependencies and one Keycloak image pull, pinned by digest | Implementation |
| D5 | The 3B branch and worktree, owned by the backend session | Starting work |

Not needed now: production identity hosting and region, the final role catalogue, and plan codes (prompt 3B, section 19).
