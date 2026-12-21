# Phase 3A contracts for Sessions 1 and 4

**Local review only.** The formal gate is open. Runtime and contract files at 9eb01a9 are unchanged through test revision 26e2ab2. See [requirement evidence](../../evidence/phase-3a/acceptance.md) and [integration and 3B gates](2026-12-21-phase-3a-to-3b.md).

## What a client can call

Import `controlPlane` and the generated `paths`, `operations` and `components` types from [@agentforge/sdk-typescript](../../../packages/sdk-typescript/src/index.ts). Supply the base origin including the configured port. The [OpenAPI 3.1 snapshot](../../../packages/contracts/openapi/control-plane.v1.json) already includes the path prefix. Use `components["schemas"]` for CreateTenant, Tenant, TenantPage and Problem.

| Routes | Current contract |
| --- | --- |
| GET /healthz, /livez, /readyz | Public local probes. Readiness returns 503 service.unavailable and failed component names on failure. |
| GET /api/v1/tenants | Principal memberships only. Cursor and limit (25 default, 100 maximum). Returns data and page with next_cursor and has_more. |
| GET /api/v1/tenants/{tenant_id} | Opaque tnt_ ID. Both foreign and missing tenants return 404. |
| POST /api/v1/tenants | Trusted provisioning permission required. Send slug, display_name and a fresh 16–128 visible ASCII Idempotency-Key per intent. Returns 201 and Location. Replays return the stored response with Idempotent-Replayed. |

Tenant operations are served only under /api/v1; the /v1 alias was removed before the first merge, so a /v1 request returns 404. The normal process denies protected routes with 401 until 3B. The test-only principal is unavailable to deployed clients. No role, actor or membership can be selected through client headers, payload or query. Keep tokens out of browser storage and coordinate the BFF session boundary before wiring live data.

Use the [error registry](../../../packages/contracts/errors/error-codes.v1.json) and branch on Problem.code. Preserve X-Request-Id for support. Common outcomes include auth.unauthenticated (401), auth.forbidden (403), resource.not_found (404), resource.conflict and idempotency.in_progress (409), request.validation_failed with pointer errors and idempotency.key_reused (422), precondition.required (428) and rate_limit.exceeded (429). Respect retryable and Retry-After. Preserve the same key for retries of one operation.

## Customer journeys and settings

3D can use typed synthetic previews. A tenant is distinct from an organization. There are no live endpoints yet for login, refresh, logout, current user, organization selection, project creation or retrieval, memberships, invitations, permissions, activity feeds, account changes, settings reads or writes. Cross-tenant project rejection remains a 3B and 3D-4 integration check. The separate pgAdmin URL is developer tooling only.

| Owner | Boundary |
| --- | --- |
| 3A | [@agentforge/contracts/settings/v1](../../../packages/contracts/settings/v1.ts) exports Registry, Definition, Scope, SettingType, Effect, Value, Assignment, Effective, Change and Proposal. Schema 1.0 describes boolean, integer and enum definitions, scope precedence, permissions, restrictions, revisions and approval metadata. No key catalogue, evaluator, persistence or HTTP settings operations. |
| 3B | Authenticate the principal, resolve membership, enforce permitted customer scopes and effective read/write permissions on the server. Tenant isolation cannot depend on UI state. |
| 3C | Own governed administration, versioned activation, approval, audit, rollback and protected controls. Owning services must register their keys. Confirm concrete registry storage and endpoint ownership with the coordinator under proposed [ADR-0018](../../adr/ADR-0018-platform-configuration-and-versioned-activation.md). |
| 3D | Render effective value, source, inheritance, lock, restriction reason, effect and revision. Keep preference and policy separate. Preserve false, zero, null and unset. Send expected_revision with mutations once APIs exist. Handle stale or forbidden writes and re-read server state. Never infer authorization from editable controls. |

## Coordinator actions

At ee3e205, `pnpm contracts:check` passed against local main 78e2714. Main had no previous v1 snapshot. After the same build, `CONTRACT_BASE=8a1fb39 node scripts/contracts.mjs --check` in services/api-gateway also passed against the acknowledged snapshot, error registry and event contracts. No SDK or snapshot drift. The structural check cannot guarantee semantic compatibility.

Relative to c3edd9b the implementation changes pnpm-lock.yaml (+946/−18) and scripts/license-policy.json (+10/−0). Neither changed after 8a1fb39. Preserve both 2A and 3A export blocks and CI jobs. Combine 3D's web and UI manifests with the gateway and SDK importers before regenerating the lockfile using pnpm 10.28.0 on the authorized integration tree. Review the resulting inventory and frozen installation there. No combined lockfile was created in this worktree.

Keep Daniel's ADR-0009 approval limited to unmodified tweetnacl@1.0.3 under the Unlicense, transitively via official NATS clients in the private gateway. Preserve the [guard](../../../services/api-gateway/scripts/nats-license.mjs), notice and negative tests. The generic inventory checker alone cannot enforce the version or dependency path. Do not globally allow the license.
