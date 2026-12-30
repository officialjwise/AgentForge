# API, event and contract conventions

| Field | Value |
|---|---|
| Status | Draft v0.4 (owner approval pending). The REST sections describe what the customer API does since Phase 3B and what the administration API and the support path do since Phase 3C; evidence is finalized in Phase 2A. |
| Date | 2026-12-22 (Phase 3B: sessions, second factors, errors, limits, provisional operations); 2026-12-23 (Phase 3C: three contracts, staff sign-in, labels of staff actions, support tickets) |
| Owner | Daniel Amoako Kodua, J-Wise Tech Solutions |
| Applies to | Every AgentForge HTTP API, event stream, webhook and shared contract in `packages/contracts` and `packages/protobuf` |
| Requirements | [SRS-AF-001](../srs/SRS-AF-001.md): FR-IDN-001, FR-IDN-003, FR-IDN-006, FR-EVD-*, FR-AUT-003, FR-COM-003, NFR-EVD-001, NFR-IDN-001 |

> Three APIs follow sections 2 to 8, each with its own document: the customer API ([OpenAPI](../../packages/contracts/openapi/control-plane.v1.json), [guide](customer-api.md)), the administration API for platform staff ([OpenAPI](../../packages/contracts/openapi/administration.v1.json), [ADR-0047](../adr/ADR-0047-administration-entry-point.md)) and the support path ([OpenAPI](../../packages/contracts/openapi/support.v1.json)). They run locally only. Webhooks, live streams and long-running operations are not built yet, so sections 3.13 and 3.15 are still a plan. Where a choice is marked **Proposed**, the owning phase confirms or replaces it through an ADR.

## 1. Scope and precedence

- Covers synchronous REST APIs (control plane, evidence API, customer portal backend), live activity streams (SSE), asynchronous events (NATS JetStream), inbound and outbound webhooks, identifier and time formats, tenant derivation, redaction, and the draft evidence contract.
- [`CLAUDE.md`](../../CLAUDE.md) section 12 is the source of the API rules restated here. If this document and `CLAUDE.md` disagree, `CLAUDE.md` wins and this document is corrected.
- gRPC/Protobuf is used only at native or service boundaries where it is required ([ADR-0006](../adr/ADR-0006-polyglot-stack.md)); the event, ID, time, tenant and redaction rules below apply to it too.

## 2. General principles

1. **Contracts first.** OpenAPI 3.1 documents, JSON Schemas (draft 2020-12) and `.proto` files in `packages/contracts` and `packages/protobuf` are the source of truth. Clients are generated from them; hand-written duplicates of contract types are not allowed.
2. **Contract drift is a CI failure.** CI regenerates clients and compares schemas against the previous release; an incompatible change without a version change fails the build (NFR-EVD-001).
3. **Strictness at the edge, tolerance inside.** Servers reject unknown or invalid input; consumers of events ignore unknown fields (section 4.4).
4. **IDs never authorize.** A path parameter, header or body field that names a tenant, organization or resource selects data; it never grants access. Authorization always derives from the authenticated principal (section 7).
5. **Message text is not a contract.** Clients branch on the stable error `code`, never on `title` or `detail` text.
6. **No secrets in transit logs.** Every API and event path follows the redaction rules in section 8.

## 3. REST conventions

### 3.1 Versioning and paths

| Rule | Convention |
|---|---|
| Base path | `/api/v{major}/...` for customers, for example `/api/v1/projects`. The administration API uses `/admin/v{major}/...` and is served by a process of its own. `/support/v{major}/...` is what a member of staff may read inside one organization with a support ticket (section 3.12). Health endpoints are unversioned (section 3.14). |
| Version scope | The major version covers the whole API surface of a service. Additive changes (new endpoints, new optional fields, new enum values documented as extensible) do not change the major version. |
| Breaking change | Removing or renaming a field, changing a type, tightening validation, or changing semantics requires a new major version served in parallel during a deprecation period (section 3.16). |
| Resource names | Plural nouns in kebab-case: `/api/v1/agent-runs/{run_id}/steps`. Nesting is at most two levels; deeper relations use filters. |
| Actions | State-changing actions that are not CRUD use a sub-resource verb with POST: `POST /api/v1/agent-runs/{run_id}/cancel`. |
| Tenant in path | Organization or project IDs may appear in paths for selection (`/api/v1/orgs/{org_id}/projects`). They must match the principal's memberships (section 7). |

### 3.2 Representation

| Rule | Convention |
|---|---|
| Media type | `application/json; charset=utf-8` for requests and responses; `application/problem+json` for errors |
| Field casing | `snake_case` on the wire for REST, events and evidence, matching the evidence contract field names. Generated TypeScript and Python types use the same names; no mapping layer. |
| Nulls | `null` means "unknown or not applicable" as documented per field; omitted optional fields mean "not provided". Never use empty strings or zero values as stand-ins for unknown. |
| Timestamps | RFC 3339 in UTC with `Z` (section 6) |
| Durations | Integer milliseconds in fields suffixed `_ms`, or seconds suffixed `_s`; no ambiguous units |
| 64-bit integers | Any value that can exceed 2^53 - 1 (sequences, epochs, nanosecond clocks, cgroup IDs, `aggregate_sequence`) is a decimal string matching `^(0\|[1-9][0-9]{0,19})$` plus a range check for unsigned 64-bit. JSON numbers lose precision above 2^53 - 1 in JavaScript, nanoseconds since boot pass that limit after about 104 days, and the `agentforge-jcs-1` canonicalization profile (2A) only accepts safe-range integers. Integers that cannot exceed the safe range (durations, counts, HTTP status) stay JSON numbers. The sensor process event contract v1 applies this rule (Phase 0B, [ADR-0007](../adr/ADR-0007-evidence-semantics-and-integrity.md)). |
| Money | Integer minor units with an ISO 4217 currency code field; no floating point. Currency values appear only after owner approval of prices (CON-015). |
| Binary and hashes | Hashes as lowercase hex with an algorithm prefix: `sha256:3f2a...`. Binary payloads by reference (object store URI or artifact ID), not inline |
| Enumerations | Lowercase `snake_case` strings. Each enum is documented as closed or extensible; clients must handle unknown values of extensible enums. |
| Collections | Response bodies for collections use an envelope `{ "data": [...], "page": {...} }`, never a bare array |

### 3.3 Methods and status codes

| Method | Use | Success codes |
|---|---|---|
| GET | Read; safe and cacheable only where documented | 200 |
| POST | Create or trigger an action; requires `Idempotency-Key` when it has side effects (section 3.9) | 201 with `Location` for creation, 202 for accepted long-running work, 200 for synchronous actions |
| PATCH | Partial update with JSON Merge Patch (RFC 7396); requires `If-Match` (section 3.10) | 200 |
| PUT | Full replacement only where the resource is client-owned configuration; requires `If-Match` | 200 |
| DELETE | Delete or end something; idempotent, without `Idempotency-Key`. One staff operation takes a key: removing an authenticator writes to the audit trail and sends a message | 204, or 202 when deletion is asynchronous |

| Status | Meaning | Typical `code` |
|---|---|---|
| 400 | Malformed request (invalid JSON, wrong content type, unknown query parameter) | `request.malformed` |
| 401 | Missing, expired or invalid credentials | `auth.unauthenticated` |
| 403 | Authenticated but not permitted, where revealing existence is acceptable | `auth.forbidden`, `policy.denied` |
| 404 | Not found, or exists in another tenant (never 403 across tenants) | `resource.not_found` |
| 409 | State conflict, concurrent idempotent request in progress | `resource.conflict`, `idempotency.in_progress` |
| 412 | `If-Match` precondition failed | `precondition.failed` |
| 413 | Payload too large | `request.too_large` |
| 415 | Unsupported media type | `request.unsupported_media_type` |
| 422 | Well-formed but fails schema or business validation; idempotency key reused with a different request | `request.validation_failed`, `idempotency.key_reused` |
| 428 | Required precondition header missing (`If-Match`, `Idempotency-Key`) | `precondition.required` |
| 429 | Rate limit or quota exceeded | `rate_limit.exceeded`, `quota.exceeded` |
| 500 | Unexpected server error | `internal.error` |
| 502, 503, 504 | Dependency failure, not ready, or timeout | `dependency.unavailable`, `service.unavailable`, `dependency.timeout` |

### 3.4 Request validation

- Every request body, query and path parameter is validated against the OpenAPI schema before any handler logic runs.
- Request objects use `additionalProperties: false`; unknown fields are rejected with 422 `request.validation_failed`. Unknown query parameters are rejected with 400.
- String fields declare `maxLength`; arrays declare `maxItems`; numeric fields declare ranges. Each endpoint documents its maximum body size; the default limit is set in Phase 3A from measured needs.
- Identifiers are validated for format (section 5) before lookup.
- Validation errors list every failing field in `errors[]` with a JSON Pointer (RFC 6901) to the field and a field-level `code`.

### 3.5 Error format

Errors use Problem Details (RFC 9457) with AgentForge extension members. `code` is the client contract.

```json
{
  "type": "about:blank",
  "title": "Unprocessable Entity",
  "status": 422,
  "code": "request.validation_failed",
  "retryable": false,
  "correlation_id": "req_01jf7q4m0z8w2n6c5y3t1r0k9p",
  "errors": [
    { "pointer": "/name", "code": "maxLength" },
    { "pointer": "/visibility", "code": "enum" }
  ]
}
```

- `type` stays `about:blank` until the documentation has a public origin, which is an owner decision (OD-03).
- `title` is the name of the status. There is no free text: nothing in an error repeats input, SQL, a stack trace, an internal host name or another tenant's data.
- `errors[].code` is the JSON Schema keyword that failed, or `invalid` for a rule that a schema cannot express.
- `reason` is present when one code covers several situations that a person has to handle differently, for example `resource.conflict` with `case_closed`, `already_member` or `address_reserved`. The OpenAPI document lists the values. Clients branch on `code` and use `reason` for the wording; an unknown reason is treated like none.
- `retryable` states whether the same request may be retried (with the same idempotency key where one applies).
- `correlation_id` equals the request ID of section 3.7.

### 3.6 Error code registry

Codes are `<domain>.<reason>` in lowercase `snake_case`. Codes are added, never renamed or reused. The registry is [`error-codes.v1.json`](../../packages/contracts/errors/error-codes.v1.json), and each operation in the OpenAPI document lists the codes it can answer with.

| Code | HTTP | Retryable | Meaning |
|---|---|---|---|
| `request.malformed` | 400 | No | Syntax or framing error, or an unknown query parameter |
| `request.validation_failed` | 422 | No | Schema or business validation failure |
| `request.too_large` | 413 | No | Body exceeds documented limit |
| `request.unsupported_media_type` | 415 | No | Content type not accepted |
| `auth.unauthenticated` | 401 | No (sign in) | No valid credentials |
| `auth.forbidden` | 403 | No | Authenticated, but not permitted |
| `auth.session_revoked` | 401 | No (sign in) | The session existed and was ended, or a support ticket is over. `reason` can be `account_disabled` |
| `auth.step_up_required` | 401 | No (sign in again) | A second factor or a recent sign-in is missing. `WWW-Authenticate` says which (section 3.12) |
| `auth.csrf_invalid` | 403 | No (read the session again) | The browser's request has no valid CSRF token or comes from another origin |
| `tenant.suspended` | 403 | No | The organization is suspended; nothing in it can be read or changed |
| `resource.not_found` | 404 | No | Not found, or in another organization, or hidden from the caller |
| `resource.conflict` | 409 | No (read again) | The current state does not allow it, for example a name that is taken |
| `precondition.required` | 428 | No | `If-Match` or `Idempotency-Key` missing |
| `precondition.failed` | 412 | No (read again) | ETag mismatch |
| `idempotency.key_reused` | 422 | No | Same key, different request fingerprint |
| `idempotency.in_progress` | 409 | Yes (after delay) | Original request still executing |
| `rate_limit.exceeded` | 429 | Yes (after `Retry-After`) | Too many requests, or too many messages to one address |
| `quota.exceeded` | 429 | No | A technical upper bound is reached, such as 20 pending exports in a case |
| `spend_limit.reached` | 403 | No | Hard spending limit would be exceeded (FR-COM-007) |
| `entitlement.required` | 403 | No | The plan does not include the feature |
| `entitlement.limit_reached` | 403 | No | The plan includes it, and its number is used up, for example seats |
| `policy.denied` | 403 | No | Deterministic policy denied the action (FR-POL-001). For customers `reason` can be `last_owner`, `exceeds_restriction`, `feature_off`, `personal_workspace` or `personal_owner_present`; for staff `no_independent_approver`, `single_operator_ended`, `owner_decision_pending`, `prohibited`, `role_conflict`, `last_owner`, `last_authenticator` or `feature_off` |
| `policy.separation_of_duties` | 403 | No | Somebody else has to do this, for example approve one's own request. For staff `reason` is `own_request` or `own_action` |
| `policy.self_elevation` | 403 | No | Nobody changes their own role or gives more than they may. For staff `reason` is `self_grant` |
| `approval.required` | 409 | No (obtain approval) | Action is suspended pending approval |
| `approval.invalid` | 403 | No | Approval expired, replayed or bound to different arguments (FR-POL-002). For staff `reason` can be `request_expired`, `no_consent`, `out_of_scope`, `grant_expired` or `grant_ended` |
| `backend.unavailable` | 503 | Yes | Selected execution backend not reachable or not healthy |
| `evidence.store_unavailable` | 503 | Yes | Nothing can be said about the evidence now. Never shown as an empty list ([ADR-0045](../adr/ADR-0045-cases-and-access-to-evidence.md)) |
| `dependency.unavailable` | 502 | Yes | Upstream dependency error |
| `dependency.timeout` | 504 | Yes | Upstream timeout |
| `service.unavailable` | 503 | Yes | Service not ready or shedding load. With the reason `maintenance`, platform staff have paused changes: reading works, and `Retry-After` says when to try again |
| `internal.error` | 500 | Yes (bounded) | Unexpected failure; details only in server logs under the correlation ID |

### 3.7 Correlation and trace context

| Header | Direction | Rule |
|---|---|---|
| `X-Request-Id` | Response (always) | Server-generated request ID (`req_` prefix, section 5). Also returned as `correlation_id` in error bodies and logged on every line for the request. |
| `X-Client-Request-Id` | Request (optional) | Client-supplied correlation hint, at most 128 printable ASCII characters. Logged as an untrusted attribute; never used for idempotency, deduplication or authorization. |
| `traceparent`, `tracestate` | Both | W3C Trace Context propagation. Incoming trace context from untrusted clients starts a new trace linked to the remote parent rather than joining internal traces blindly. |

Internal calls propagate the request ID and trace context. Event envelopes carry them as `correlation_id` and `trace_context` (section 4.2).

### 3.8 Cursor pagination

Every endpoint that returns an unbounded collection uses cursor pagination. Offset pagination is not used for unbounded collections.

- Request: `?limit=<n>&cursor=<opaque>`. `limit` is 25 by default and at most 100; values above the maximum return 422.
- Response: `{ "data": [...], "page": { "next_cursor": "<opaque or null>", "has_more": true } }`.
- Cursors are opaque, integrity-protected (signed or encrypted server-side), bound to the tenant, the endpoint and the filter and sort parameters, and expire. A cursor used with different parameters or by a different tenant returns 422 `request.validation_failed`.
- Sorting is stable: the documented sort key plus the resource ID as a tiebreaker (for example `created_at`, then `id`).
- Total counts are not returned by default; an endpoint may offer an approximate count only when it is cheap and documented as approximate.

### 3.9 Idempotency

- Every POST that must not happen twice requires an `Idempotency-Key` header (missing key: 428 `precondition.required`). The header follows revision 09 of the IETF HTTPAPI working group draft "The Idempotency-Key HTTP Header Field".
- A POST that has the same result when repeated, such as signing out or leaving an organization, takes no key. Neither does a question to the evidence store: every access has to be on record, a repeated one too.
- Key: 16 to 128 printable ASCII characters; clients generate a random value per logical operation (UUID recommended).
- Scope: the key is stored per tenant, principal and route. It is never shared across tenants.
- Fingerprint: the server stores a SHA-256 hash of the normalized request (method, route, relevant headers, canonical body).
  - Same key and same fingerprint after completion: return the stored status and body, with header `Idempotent-Replayed: true`.
  - Same key while the original is executing: 409 `idempotency.in_progress`.
  - Same key and different fingerprint: 422 `idempotency.key_reused`.
- Retention window: 24 hours. Afterwards the key counts as new.
- A request that was refused leaves its key free. After a second factor, the same request is sent again with the same key.
- Something that is shown once, such as a client secret, is not stored with the answer. A repeated request gets null in its place.
- The idempotency record is written in the same transaction as the state change and the outbox row (section 4.5). For operations with external side effects (model calls, cloud calls, Git pushes, payment provider calls) the harness rules apply: persist intent first, reconcile unknown outcomes before any retry, and never blindly replay a consequential operation (FR-HAR-003).

### 3.10 Optimistic concurrency

- Mutable resources have a `revision` in the body and the same number as a strong `ETag`. PATCH and PUT require `If-Match` (missing: 428); a mismatch returns 412 `precondition.failed`. A PATCH names at least one member to change.
- Approval-bound actions additionally bind the approval to the exact resource revision (FR-POL-002, FR-ART-003).

### 3.11 Rate limits, quotas and retries

- Each endpoint class documents in OpenAPI its rate limit, the scope it applies to (principal, tenant, IP for unauthenticated endpoints), required OAuth scopes, and retry semantics (NFR-IDN-001).
- 429 responses include `Retry-After`. Each API allows 600 requests per minute for one caller, 60 per minute from one address to each route that works without a session, and 6,000 per minute for the whole process. All three can be set ([environment variables](../setup/environment-variables.md)). They are counted in each process, so several processes allow a multiple. The `RateLimit` headers of the IETF draft are not sent.
- Quota exhaustion (plan or tenant limits) is distinguished from short-term rate limiting by `code`.
- Clients retry only when `retryable` is true, with exponential backoff and full jitter, a bounded number of attempts, and the same idempotency key. Non-idempotent requests without an idempotency key are never retried automatically.

### 3.12 Authentication and authorization

Decided in [ADR-0035](../adr/ADR-0035-sessions-sign-in-and-online-checks.md) (sessions), [ADR-0042](../adr/ADR-0042-organizations-roles-and-permission-matrix.md) (permissions), [ADR-0044](../adr/ADR-0044-service-identities.md) (service identities) and [ADR-0047](../adr/ADR-0047-administration-entry-point.md) (platform staff). The table and the four rules after it are about the customer API.

| Caller | Credential |
|---|---|
| Browser | The cookie `__Host-af_session` (`Secure`, `HttpOnly`, `SameSite=Lax`). It is set by the API's own sign-in endpoints. A page never sees a token |
| CLI, extension, IDE | An OIDC access token (`Authorization: Bearer`), obtained with PKCE or the device flow. They never collect passwords (FR-IDN-008) |
| Program | An OIDC access token from the client credentials grant, for a service identity of one organization |

- Each token is checked for issuer, audience, expiry and signature, and the session behind it for being alive.
- **CSRF.** A browser's request that changes something carries the `csrf_token` of `GET /api/v1/auth/session` in `X-CSRF-Token`. A token in `Authorization` needs none.
- **Second factor.** An action that needs a second factor, or a recent one, answers 401 `auth.step_up_required` with the challenge of RFC 9470:

  ```http
  WWW-Authenticate: Bearer error="insufficient_user_authentication", acr_values="mfa", max_age="900"
  ```

  A browser is sent to `/api/v1/auth/login?acr=mfa&return=<path>` and repeats its request afterwards. A CLI signs in again with the same `acr_values`. Without `acr_values`, signing in again is enough; `reason` is then `sign_in_again`.
- **Permissions.** Every operation inside an organization names an action of the [permission matrix](../../packages/contracts/authz/permission-matrix.v1.json) in `x-agentforge-action`. It is decided on the server for every request (FR-IDN-006). Answers that describe an organization or project carry the caller's `permissions`, so that a screen can hide what would be refused. They are a hint for display, never a proof.
- Internal services use workload identities (short-lived tokens or mTLS), never shared static keys.

**The administration API** has one kind of caller, a member of staff in a browser. The credential is the cookie `__Host-af_staff_session`, set by the staff sign-in endpoints of that API; a bearer token opens nothing there. The rules above apply with these differences:

- A change needs a second factor used within the step-up window, five minutes by default. Only ending one's own sign-in does not. Outside development that is a passkey or a security key, so the challenge asks for `acr_values="phr"`. The console sends the browser to `/admin/v1/auth/login?return=<path>`, which always asks for the factor, and repeats the request with the same `Idempotency-Key`.
- An operation names its actions of the [platform matrix](../../packages/contracts/authz/platform-matrix.v1.json) in `x-agentforge-duty`, each with its class: `read`, `routine`, `A`, `B`, `C`, `consent` or `request` ([section 6 of the administration record](../security/platform-administration.md#6-permission-matrix)). The process does not start with a changing operation that names none.
- A governed operation answers 200 with an `outcome`: `executed`, `proposed` (somebody else has to approve it) or `held` (it is carried out at `held_until` unless somebody stops it). A client says what happened, never more. Asking for the same again while the request is open answers 409 `resource.conflict` with the reason `already_requested`.

**The support path** takes a ticket, `Authorization: Bearer afs_…`, that the administration API gives to one member of staff for one support access. It lasts minutes, reads only, and works only while the customer's consent, or an approved emergency access, is in force and the staff session behind it has not ended or been idle for too long. Reading with the ticket does not count as using that session. Each use is looked up again and written down before the answer leaves.

### 3.13 Long-running operations and live activity

- Work that cannot finish within the request timeout returns 202 with `Location` pointing to an operation or run resource that clients poll or stream.
- Live activity (run progress, tool calls, terminal output references, approvals) is delivered with Server-Sent Events (`text/event-stream`). Each event has an `id` that is monotonic per stream; clients resume with `Last-Event-ID`. Events reuse the envelope fields of section 4.2 in their `data` payload.
- WebSocket is used only where bidirectional semantics are required (for example interactive PTY input in ForgeTerminal, FR-TRM-004), with per-session authorization and the same redaction rules.
- Streams never contain private model reasoning (FR-HAR-005).

### 3.14 Health and readiness

| Endpoint | Purpose | Rules |
|---|---|---|
| `GET /livez` | Process liveness; no dependency checks | 200 with `{"status":"ok"}` or non-200. No version, hostnames or dependency details. |
| `GET /readyz` | Ready to serve traffic: required dependencies reachable, migrations applied | 200 or 503 with a list of failing check names only (no connection strings or error text). A dependency that people can work without for a while, such as the identity provider, is named in `degraded` and leaves the status at 200. |

Health endpoints are unauthenticated, rate limited, and should be exposed only on an internal port or path where the deployment model allows. Detailed diagnostics are available through authenticated, audited admin endpoints or telemetry, not through public health endpoints. Collectors report readiness through the same pattern plus heartbeats (FR-OBS-002, FR-SEN-012).

### 3.15 Webhooks

**Inbound** (GitHub, payment provider, integrations; FR-GIT-005, FR-AUT-003, FR-COM-003):

1. Verify the provider signature over the exact raw request body before parsing, using the provider's documented scheme and a constant-time comparison.
2. Enforce the provider's timestamp tolerance where the scheme includes a timestamp; reject stale deliveries.
3. Deduplicate by provider delivery or event ID with a unique constraint in an inbox table (section 4.5).
4. Persist the verified, classified payload before acknowledging with 2xx. Payment payloads never contain raw card data by design (hosted checkout); if a field would carry sensitive data it is dropped before persistence.
5. Process asynchronously and idempotently; fetch authoritative state from the provider API where ordering matters rather than trusting event order.
6. Rate limit per source and validate payloads against a schema; treat all content as untrusted.

**Outbound** (AgentForge notifying customer systems, later phases): signed with HMAC-SHA256 over `timestamp + "." + raw_body` using a per-endpoint secret, headers carrying timestamp, signature and delivery ID; at-least-once delivery with bounded retries and backoff; documented replay window; secrets rotatable with overlap.

### 3.16 Deprecation

- Deprecated endpoints or fields are marked in OpenAPI (`deprecated: true`) and announced in the changelog.
- Responses from deprecated endpoints carry a `Deprecation` header and, once a removal date is set, a `Sunset` header (RFC 8594) and a `Link` to migration guidance.
- The minimum deprecation period is an owner decision; it is not shorter than one minor release cycle.

### 3.17 Provisional operations

An operation whose answer nothing can fill yet, such as the evidence timeline, is published with `x-agentforge-provisional`. Its shape may still change in ways that section 3.1 forbids. It loses the mark once it works, and never gets it back. Every other published operation is held to section 3.1 by `contracts:check`.

## 4. Event schema conventions

### 4.1 Transport and formats

| Topic | Convention |
|---|---|
| Durable transport | NATS JetStream (CLAUDE.md section 3). |
| Domain events (control plane) | Versioned JSON validated by JSON Schema 2020-12, stored in `packages/contracts/events/`. |
| High-volume or native streams (sensor records, evidence batches between native components) | Protobuf in `packages/protobuf`, with the same envelope semantics. Canonical forms for hashing and signing are defined by the evidence contract, not by Protobuf serialization (see [ADR-0007](../adr/ADR-0007-evidence-semantics-and-integrity.md)). |
| Evidence | Evidence records are not domain events. They follow the evidence contract (section 9) and are ingested through authenticated evidence ingestion. A domain event may reference an `evidence_id`; it never replaces the evidence record. |
| Workflow history | Temporal workflow history, if adopted, is neither a domain event log nor evidence (FR-HAR-006). |

### 4.2 Envelope

Every domain event uses this envelope:

| Field | Type | Required | Meaning |
|---|---|---|---|
| `event_id` | string (`evt_` ID) | Yes | Unique per event; the consumer deduplication key |
| `event_type` | string | Yes | `<domain>.<entity>.<past_tense_verb>`, for example `run.state.changed` |
| `schema_version` | string `MAJOR.MINOR` | Yes | Version of the `data` schema for this `event_type` |
| `occurred_at` | RFC 3339 UTC | Yes | When the state change happened at the producer |
| `published_at` | RFC 3339 UTC | Yes | When the outbox relay published it |
| `producer` | object `{service, version, instance_id}` | Yes | Emitting component and build version |
| `tenant_id` | string (`tnt_` ID) | Yes for tenant data | Set by the producer from the authenticated context of the originating request (section 7); validated against the producer's identity and permitted subjects |
| `subject` | object `{type, id}` | Yes | The aggregate the event is about |
| `aggregate_sequence` | string, decimal unsigned 64-bit (section 3.2) | Yes | Monotonic per aggregate; consumers use it to detect gaps and stale events |
| `correlation_id` | string | Yes | Request ID or run ID that started the causal chain |
| `causation_id` | string | No | `event_id` or request ID that directly caused this event |
| `trace_context` | object `{traceparent, tracestate}` | No | W3C Trace Context |
| `data_classification` | enum `c0` to `c3` | Yes | Highest class of data in `data` ([SRS section 12](../srs/SRS-AF-001.md#12-data-classification-retention-and-privacy)); `c4` data never appears in events |
| `data` | object | Yes | Event payload, validated by the schema for `event_type` and `schema_version` |

Events carry references (IDs, digests, object URIs) instead of large or sensitive content.

### 4.3 Subject naming

- JetStream subjects: `af.<env>.<domain>.<event_type>.v<major>`, for example `af.dev.run.run.state.changed.v1`. Events of the control plane carry the tenant ID as well: `af.<env>.control.<tenant_id>.<event_type>.v<major>` ([ADR-0027](../adr/ADR-0027-control-plane-http.md)). Consumers re-check `tenant_id` against their own authorization scope either way.
- Environments (`dev`, `test`, `staging`, `prod`) never share streams or credentials.

### 4.4 Schema evolution rules

| Change | Allowed within a major version? |
|---|---|
| Add an optional field | Yes (minor bump) |
| Add a value to an enum documented as extensible | Yes (minor bump); consumers must handle unknown values |
| Add a required field | No (new major) |
| Remove or rename a field | No (new major). Removed JSON field names and Protobuf field numbers are reserved forever |
| Change a field's type, unit or meaning | No (new major) |
| Tighten validation (shorter max length, narrower range) | No (new major) |
| Change Protobuf field numbers | Never |

- Producers validate strictly against the declared schema version before writing to the outbox. Consumers are tolerant readers: they ignore unknown fields and reject only what they cannot process safely.
- A new major version is published in parallel with the old one (dual publishing) until all consumers have migrated; the migration plan is part of the change.
- CI runs a compatibility check of each changed schema against the last released version (NFR-EVD-001). Since Phase 0B this is `packages/contracts/test/contract-compat.test.ts`: each released version is a frozen snapshot in `schemas/<area>/released/<contract>.v<major>.<minor>.schema.json` with a pinned canonical SHA-256; the current schema must equal its newest snapshot apart from annotations, and each snapshot must differ from the previous one only by annotations and new optional fields. No enum in a v1 contract is declared extensible, so a new enum value needs a new major version.

### 4.5 Transactional outbox and inbox

- **Outbox.** A producer writes the state change and the event row to its database in one transaction. A relay publishes outbox rows to JetStream and marks them published after the broker acknowledges. Relay restarts can publish a row more than once; that is expected.
- **Inbox.** Each consumer records processed `event_id` values (per consumer name) in an inbox table with a unique constraint, in the same transaction as the consumer's own state change. A duplicate `event_id` is acknowledged without reprocessing.
- **Ordering.** Ordering is guaranteed only per aggregate, using `aggregate_sequence`. Consumers that need order buffer or refetch when they see a gap and ignore events older than the state they hold. There is no global ordering.

### 4.6 Retries, dead-letter queues and replay

- Consumers retry transient failures with bounded exponential backoff and jitter; the maximum attempt count is configured per consumer.
- After the maximum attempts, the message moves to a dead-letter stream with the original envelope and payload, the consumer name, attempt count, last error `code` and timestamps. Dead-letter messages are classified like the original data.
- Replay from a dead-letter stream or from retained stream history is an authorized, audited operation that names the consumer, the range and the reason. Replay tests are part of each consumer's test suite.
- Built so far: an event that the control plane cannot deliver is set aside in its outbox with the last error, and other aggregates go on. An operator releases it with the statement in the [runbook](../operations/control-plane-operations.md). A command that does this with an audit entry is still to be built.
- Poison messages never block other aggregates.

### 4.7 Delivery guarantees

AgentForge provides at-least-once delivery with idempotent consumers. It does not claim exactly-once distributed delivery. Documentation, UI and marketing must not describe event processing as exactly-once.

### 4.8 Native wire layouts and sensor contracts (Phase 1A)

The record layout between a kernel program and the ForgeSensor userspace is a binary contract, versioned separately from the JSON contracts. Version 1 is `native/forge-sensor/include/agentforge/sensor/wire/raw_event_v1.h`.

- **Shape.** Fixed-size, little-endian records: a 32-byte header (magic, version, type, size, flags, kernel sequence, monotonic time) followed by a type-specific body. Exec records are 360 bytes in all, exit records 96. Big-endian hosts are unsupported and fail at compile time.
- **One header for C and C++.** The header is plain C with project typedefs, so the eBPF program and the parser share it. Every size and field offset has a `static_assert` in C and in C++; a test compiles it as C.
- **Strict parsing.** The parser checks length, `size`, magic, version, type, flags, reserved bits, zero padding and NUL termination before copying fields with `memcpy` (no casts of the buffer, no alignment assumptions). Each rejection has one stable `ParseErrorCode`; codes are append-only.
- **Version rules.** Any change to a field's position, size, type or meaning, or to a record's size, is a new layout version with a new header file; the old parser keeps working until every producer has moved. New flags or record types also need a new version, because a version 1 parser rejects unknown flags and types instead of guessing. Reserved bits and padding stay zero, so they can never carry data by accident.
- **What crosses into JSON.** Only the normalizer turns wire records into contract events. Wire-only fields (the exec filename, the kernel's own sequence number) are not emitted (DEC-1A-03).

The JSON contracts the sensor produces follow section 4.4:

| Contract | Version | Schema | Released snapshot |
|---|---|---|---|
| Process event | 1.1 (adds optional `workload`, `config_version`, `time_uncertainty_ns`) | `packages/contracts/schemas/sensor/process-event.v1.schema.json` | `released/process-event.v1.0` and `v1.1`, pinned by hash |
| Health snapshot | 1.0 | `packages/contracts/schemas/sensor/health.v1.schema.json` | `released/health.v1.0`, pinned by hash |

A reader of minor version N ignores fields added in a later minor version, and rejects them in a record that declares version N or earlier (DEC-1A-07). Golden files in `packages/contracts/fixtures/sensor/normalized/` and `fixtures/sensor/health/` are byte-exact pipeline output checked by both the C++ and the TypeScript tests.

## 5. Identifier formats

Implemented in the control plane without a library; evidence IDs follow in Phase 2A:

- Internal identifiers are UUIDv7 (RFC 9562), which are time-ordered for index locality.
- The external representation is type-prefixed: `<prefix>_<suffix>`, where the suffix is the UUID encoded as 26 characters of Crockford base32 (lowercase on output, case-insensitive on input). This matches the TypeID format; adoption of a library for it is subject to the normal license and version review.
- IDs are opaque to clients. Clients must not parse timestamps or meaning from them. The UUIDv7 time component is not an event time and is never used as evidence time.
- Prefixes prevent mixing IDs of different types; the API rejects an ID with the wrong prefix with 422.

| Prefix | Entity | Prefix | Entity |
|---|---|---|---|
| `tnt` | Tenant | `apr` | Approval |
| `org` | Organization | `pdc` | Policy decision |
| `prj` | Project | `art` | Artifact |
| `usr` | User | `evd` | Evidence record |
| `ses` | Session | `exp` | Evidence export request (Phase 3B) |
| `team` | Team | `vrf` | Evidence verification request (Phase 3B) |
| `env` | Project environment | `inv` | Invitation |
| `hov` | Handover of a case from a personal workspace (Phase 3B) | | |
| `svc` | Service or workload identity | `bat` | Evidence batch or manifest |
| `wsp` | Workspace | `case` | Investigation case |
| `bke` | Backend | `col` | Collector |
| `run` | Run | `aut` | Automation |
| `tsk` | Task | `sub` | Subscription |
| `stp` | Step | `ent` | Entitlement grant |
| `att` | Attempt | `usg` | Usage record |
| `tci` | Tool call invocation | `rel` | Release |
| `evt` | Domain event | `req` | Request (correlation) |
| `acc` | Evidence access, one per API request or list page (Phase 2B) | `cfl` | Case scope conflict record (Phase 2B) |
| `cus` | Custody record (Phase 2B) | | |
| `stf` | Member of platform staff (Phase 3C) | `sga` | Role of a member of staff (Phase 3C) |
| `atr` | Authenticator of a member of staff (Phase 3C) | `rvw` | Review after an action (Phase 3C) |
| `pae` | Entry of the platform audit trail (Phase 3C) | `aex` | Export of the platform audit trail (Phase 3C) |
| `fnd` | Finding about the platform audit trail (Phase 3C) | `ntc` | Notice to customers (Phase 3C) |
| `sup` | Support access to one organization (Phase 3C) | `dsr` | Request to export or delete a customer's data (Phase 3C) |
| `rcv` | Recovery of the platform's administration (Phase 3C) | `qst` | Question of a program about one step (Phase 5A.2) |
| `ask` | Record that a person asked for one step (Phase 5A.2) | `prm` | Permission for one step (Phase 5A.2) |

External identifiers (Git commit SHAs, provider event IDs, cloud request IDs, image digests, kernel boot IDs) are stored verbatim with a field naming their source; they are never re-encoded into AgentForge IDs.

## 6. Time and clock uncertainty

| Field or rule | Convention |
|---|---|
| Wall-clock format | RFC 3339 UTC with `Z`, for example `2026-12-06T18:53:04.123456Z`. Store with the precision the source provides (microseconds in PostgreSQL `timestamptz`; nanoseconds as a separate decimal-string field where a source provides them, section 3.2). Never store local time without an offset. |
| `event_time_utc` | When the event happened according to the source. Null when unknown. |
| `observed_time_utc` | When the collector or producer observed or recorded it. |
| `ingest_time_utc` | When AgentForge ingestion accepted it (server clock). |
| `monotonic_time_ns` | Monotonic clock value where available (for example kernel `CLOCK_MONOTONIC` from eBPF). Comparable only within the same `boot_id` and collector. Not wall-clock time. |
| `boot_id` | Kernel boot identifier for sources on a host; required with `monotonic_time_ns`. |
| `clock_source` | Enum: `kernel_monotonic`, `kernel_realtime`, `ntp_synced_wallclock`, `unsynchronized_wallclock`, `provider_reported`, `unknown`. |
| `clock_sync_state` | Enum: `synced`, `unsynced`, `unknown`, with the last sync observation where known. |
| `time_uncertainty_ms` | Estimated bound on the error of `event_time_utc` in milliseconds, or null with `time_uncertainty_reason` when no bound can be stated. Never zero by default. |
| Ordering | No global timestamp ordering is assumed. Ordering within a source uses `source_sequence`; across sources, timelines use partial ordering with uncertainty intervals (FR-FOR-008). Time proximity alone is never attribution. |
| Schedules | Automations store an IANA timezone and documented daylight-saving and missed-run behavior (FR-AUT-004). |

## 7. Tenant derivation

1. **API requests.** The tenant comes from the authenticated principal: the token or session identifies the person or service identity, and nothing else: organizations, roles and tenants come from our database, never from claims. A tenant or organization ID in the path, query or body only selects among permitted tenants; a mismatch returns 404 `resource.not_found` and an audit event.
2. **Service and workload identities.** Each service identity is bound to a tenant (or explicitly marked platform-scoped and limited to platform operations). Tokens are short-lived.
3. **Collectors and evidence sources.** A collector's tenant comes from its enrollment record, bound to its mTLS identity or signing key. A `tenant_id` value inside an event payload is never trusted; if it conflicts with the enrolled tenant, the record is rejected and audited (FR-EVD-002).
4. **Events.** Producers set `tenant_id` from the authenticated context of the originating operation. Broker permissions restrict which subjects each producer and consumer may use. Consumers verify `tenant_id` against their own scope before acting.
5. **Storage.** Every tenant-owned table includes `tenant_id` in its primary access paths, and every query filters by it. PostgreSQL row-level security is forced on every such table as a second layer ([ADR-0028](../adr/ADR-0028-control-plane-postgres.md)). Object storage keys are prefixed by tenant and access is mediated by the service, not by client-provided keys.
6. **Caches and queues.** Cache keys include the tenant ID; queue consumers and work items carry and re-check it.
7. **Platform staff.** A member of staff belongs to no tenant, and no staff role gives access to one. In the administration API an organization in the path is the object of an action, and its database role sees metadata only. On the support path the tenant, and the project if there is one, come from the access behind the ticket, never from the request.
8. **Webhooks from providers.** The tenant is resolved from AgentForge's own mapping of provider installation or customer IDs (for example a GitHub App installation ID or a payment provider customer ID), never from free-form payload fields.

## 8. Redaction and logging

- **Never logged or stored in telemetry:** `Authorization`, `Cookie`, `Set-Cookie`, `Proxy-Authorization` and API-key headers; OIDC tokens, refresh tokens and session IDs; provider API keys; webhook secrets; signing or encryption keys; passwords; payment card data (which AgentForge never receives); environment variable values; private keys in any form.
- **Not logged by default:** request and response bodies, prompt contents, model outputs, source file contents, terminal output and browser traces. Where an operation needs them (for example a run transcript), they are stored as classified artifacts under the redaction policy, not in logs.
- **Query strings:** parameters named like `token`, `secret`, `password`, `key`, `signature`, `code` or `state` are redacted before logging.
- **Redaction marker:** replaced values become `[REDACTED:<class>]`, for example `[REDACTED:credential]`.
- **No hashing as redaction for low-entropy secrets.** Plain hashes of passwords, short tokens or other guessable values are not stored as substitutes. Where correlation of a high-entropy credential is genuinely needed, a keyed HMAC with a tenant-scoped key held in KMS may be used, and its use is documented.
- **Policy versioning:** the redaction policy has a version; records produced under it store `redaction_policy_version` and coverage indicators (FR-PRV-002).
- **Structured logs:** JSON lines with `timestamp`, `level`, `service`, `version`, `request_id`, `trace_id`, `tenant_id` (where applicable), `event` and bounded attributes. Log volume and attribute cardinality are bounded (NFR-OBS-001).
- **Errors:** stack traces stay in server logs under the request ID and never reach clients.

## 9. Evidence contract v1 field list

> The contract is the JSON Schema [`envelope.v1.schema.json`](../../packages/contracts/schemas/evidence/envelope.v1.schema.json) (Phase 2A, [ADR-0026](../adr/ADR-0026-evidence-envelope-chains-and-checkpoints.md)); its released minor 1.0 does not change. This list is a summary for readers, and a test compares its field names and its "Null allowed" column with the schema (FR-EVD-001). The clock fields are provisional (ADR-0026 section 3). A null value always means unknown, never a guess, and a stand-in for unknown is refused when a record is accepted (FR-EVD-007; ADR-0026 section 1A).

| Group | Field | Type | Null allowed | Notes |
|---|---|---|---|---|
| Identity | `schema_version` | string `MAJOR.MINOR` | No | Evidence contract version |
| Identity | `evidence_id` | string (`evd_` ID) | No | Globally unique |
| Identity | `tenant_id` | string (`tnt_` ID) | No | Derived from the authenticated source (section 7), never from payload |
| Source | `source_id` | string | No | Stable ID of the source (collector, connector, provider account) |
| Source | `source_type` | enum | No | For example `forge_sensor`, `forge_harness`, `mcp_gateway`, `git_provider`, `ci_provider`, `cloud_audit`, `deploy`, `synthetic_fixture` |
| Source | `collector_id` | string, simple identifier | Yes | The identity the collector was enrolled under; null when the source is not a collector. Not a `col_` ID: sources that existed before the envelope keep the identifier they sign with |
| Source | `collector_version` | string | Yes | Build version |
| Source | `collector_binary_digest` | string `sha256:...` | Yes | Digest of the collector binary, where known |
| Source | `event_type` | string | No | Dotted event type with at least two parts, for example `sensor.process`; the event type registry names the schema of its `metadata` |
| Ordering | `source_sequence` | string, decimal unsigned 64-bit | No | Monotonic per source stream |
| Ordering | `boot_id` | string | Yes | Host boot identifier for host sources |
| Ordering | `stream_epoch` | string, decimal unsigned 64-bit | No | Increments when a source restarts a stream |
| Ordering | `predecessor_hash` | string `sha256:...` | Yes | Hash of the previous record in the per-source chain; null only for the first record of an epoch |
| Ordering | `checkpoint_ref` | string | Yes | Reference to the latest anchored checkpoint |
| Time | `event_time_utc` | RFC 3339 | Yes | Section 6 |
| Time | `observed_time_utc` | RFC 3339 | Yes | Section 6. Null when the source could not establish UTC; never filled from another time |
| Time | `ingest_time_utc` | RFC 3339 | No | Set by ingestion |
| Time | `monotonic_time_ns` | string, decimal unsigned 64-bit | Yes | Comparable only within `boot_id` |
| Time | `clock_source`, `clock_sync_state` | enum | No | Section 6; `unknown` is a valid value |
| Time | `time_uncertainty_ms` | integer | Yes | Bound on the error of `event_time_utc` only, at least 1 |
| Time | `time_uncertainty_reason` | enum | Yes | Why `time_uncertainty_ms` is null; null when it is set |
| Time | `observed_time_uncertainty_ms` | integer | Yes | Bound on the error of `observed_time_utc` only, at least 1; a source's finer bound is rounded up |
| Time | `observed_time_uncertainty_reason` | enum | Yes | Why `observed_time_uncertainty_ms` is null; null when it is set |
| Actor | `actor` | object `{type, id, display_ref}` | Yes | Human, service, agent or unknown; `display_ref` is a reference, not personal data |
| Actor | `workload` | object `{type, id, cgroup_id, container_id, pid, process_start_time, uid}` | Yes | Fields individually nullable; `cgroup_id` and `process_start_time` follow the 64-bit decimal-string rule (section 3.2) |
| Actor | `identity_resolution_method` | enum | No | For example `authenticated_token`, `enrolled_workload_mapping`, `cgroup_lookup`, `inferred`, `unknown` |
| Correlation | `session_id`, `task_id`, `run_id`, `step_id`, `attempt_id`, `tool_call_id` | string | Yes | Where known |
| Correlation | `trace_id`, `span_id` | string | Yes | Supporting signals only; not proof of execution |
| Governance | `policy_decision_id`, `approval_id` | string | Yes | Links to policy and approval records |
| Resources | `resource_refs` | object `{repository, commit_sha, build_id, artifact_digest, image_digest, deployment_id, cloud_account_id, cloud_region, cloud_request_id}` | Yes | Fields individually nullable |
| Content | `payload_classification` | enum `c0` to `c3` | No | [SRS section 12](../srs/SRS-AF-001.md#12-data-classification-retention-and-privacy) |
| Content | `metadata` | object | No | Redacted, normalized, schema-validated per `event_type` |
| Content | `redaction_policy_version` | string | No | Policy applied before storage |
| Content | `raw_object_ref` | string | Yes | Present only when raw capture is authorized |
| Content | `derived_from` | array of evidence IDs | Yes | For derived records, always together with the transformation |
| Content | `transformation` | object `{name, version}` | Yes | What produced a derived record; null for an original record |
| Integrity | `content_hash` | string `sha256:...` | No | Domain-separated hash of the canonical form (ADR-0007) |
| Integrity | `signature` | object `{alg, key_id, value}` | Yes | Null when covered by a signed batch |
| Integrity | `signed_batch_ref` | string (`bat_` ID) | Yes | Exactly one of `signature` or `signed_batch_ref` is present once integrity is applied |
| Integrity | `signed_batch_leaf_index` | string, decimal unsigned 64-bit | Yes | Position of the record in the signed batch; locates its inclusion proof. Only with `signed_batch_ref` |
| Integrity | `ingest_authentication` | enum | No | How the submitting source was authenticated at ingestion (for example `mtls_enrolled_collector`, `service_token`, `provider_signature`, `none`) |
| Integrity | `source_authenticity` | enum | No | Whether the content is attributable to the source (`signature_verified`, `batch_signature_verified`, `unverified`) |
| Assessment | `provenance_confidence` | enum | No | `observed`, `corroborated`, `inferred`, `unknown` |
| Assessment | `coverage` | object `{hooks, scope, degraded, unsupported, drop_count_since_last}` | Yes | Visibility indicators for the source at capture time |
| Assessment | `errors` | array of `{code, detail}` | Yes | Collection or parsing problems for this record |

Separate fields keep three properties apart, as `CLAUDE.md` requires: transport protection (TLS or mTLS, recorded in `ingest_authentication`), integrity (`content_hash`, chain and checkpoints), and source authenticity (`signature`, `source_authenticity`). None of them proves that a source was truthful or complete.

## 10. Open decisions

| Decision | Owner phase |
|---|---|
| Documentation origin for error `type` URIs | Owner (OD-03) |
| Minimum deprecation period | Owner |

Decided since the first draft: `snake_case` on the wire, the ID encoding, 24 hours for idempotency keys, a body limit of 1 MiB and the tenant ID in event subjects (Phases 3A and 3B); canonical serialization, hash domains and signatures ([ADR-0024](../adr/ADR-0024-evidence-canonicalization-hashing-and-merkle.md), [ADR-0025](../adr/ADR-0025-evidence-signatures-keys-and-verification-policy.md)).

## 11. References

- RFC 9457 Problem Details for HTTP APIs: https://www.rfc-editor.org/rfc/rfc9457
- RFC 3339 Date and Time on the Internet: https://www.rfc-editor.org/rfc/rfc3339
- RFC 9562 UUIDs (including UUIDv7): https://www.rfc-editor.org/rfc/rfc9562
- RFC 7396 JSON Merge Patch: https://www.rfc-editor.org/rfc/rfc7396
- RFC 6901 JSON Pointer: https://www.rfc-editor.org/rfc/rfc6901
- RFC 8594 Sunset header: https://www.rfc-editor.org/rfc/rfc8594
- RFC 8785 JSON Canonicalization Scheme: https://www.rfc-editor.org/rfc/rfc8785
- RFC 9470 OAuth 2.0 Step Up Authentication Challenge: https://www.rfc-editor.org/rfc/rfc9470
- W3C Trace Context: https://www.w3.org/TR/trace-context/
- OpenAPI Specification: https://spec.openapis.org/oas/ (pin the exact version used, 3.1.x proposed)
- IETF HTTPAPI working group drafts (idempotency key, rate-limit headers): https://datatracker.ietf.org/wg/httpapi/documents/
