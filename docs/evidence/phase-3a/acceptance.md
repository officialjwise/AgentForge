# Phase 3A local acceptance reconciliation

2026-12-21 · feat/3a-api-foundation · implementation 9eb01a9 · follow-up to 8a1fb39

**Local implementation verified with the qualifications below. Final owner acceptance and integration are pending.** Reviewed [Section 17](../../../prompts/03a-api-foundation-persistence.md#17-acceptance-criteria-and-definition-of-done) against [the conventions](../../api/conventions.md), [the first measurements](README.md) and fresh checks. Only tests and documentation changed during reconciliation.

## Functional requirements

The Phase 3 overview gives the conventions precedence where the prompt conflicts. The wire contract uses dotted codes, a server-issued request ID and a 16-character minimum key. The differences remain visible for owner review.

| ID | Local disposition | Evidence and limits |
| --- | --- | --- |
| 3A-F01 | Pass with aliases | /v1/tenants and /api/v1/tenants share handlers. Health paths are unversioned. Unknown paths return 404 resource.not_found with correlation. |
| 3A-F02 | Pass | Strict flat schema, bounded strings and unknown-field rejection. HTTP test asserts all six JSON pointers, wrong type, injected SQL text and nested input. |
| 3A-F03 | Pass per conventions | X-Request-Id is always server-generated. Only UUID or ULID client hints survive. Valid v00 traceparent links to a fresh trace, which matches the event. Untrusted tracestate is dropped. |
| 3A-F04 | Pass per conventions | application/problem+json, about:blank, title, status, code, retryable, matching correlation_id and field errors verified. No exception strings in client errors. |
| 3A-F05 | Pass | Default 25, maximum 100, limit and scope bound to signed expiring cursors. Property tests cover tamper, limit, expiry and scope. Two synthetic memberships produced distinct pages. |
| 3A-F06 | Pass per conventions | 16–128 visible characters, missing key 428, replay returns original 201 body, changed hash 422, real HTTP conflict 409 idempotency.in_progress while the same key was locked. Verified 86,400 s default and expiry with zero-duration test rows. Advisory lock plus atomic result replaces stale in-progress leases. Expired rows are reclaimed on reuse. Bulk retention cleanup remains open. |
| 3A-F07 | Pass per conventions | /healthz and /livez return 200. /readyz checks database, exact migration history and stream availability. Failure returns 503 service.unavailable with failed names. The original outage run covered both restarts. Current checks used simulated unreachable ports and real healthy dependencies to preserve access. |
| 3A-F08 | Pass in explicit test mode | Generated SDK created, fetched and listed synthetic tenants. Foreign lookup returned 404. Exactly one tenant.created event (schema_version 1.0) was recorded for the replayed POST. A rollback left neither tenant nor event. The standalone process denies tenant actions pending 3B. |
| 3A-F09 | Pass | The relay orders eligible rows by available_at and ID under SKIP LOCKED. Ack-before-commit crash, message ID, restart, positive ack and retry tested against real dependencies. Bounded jitter and dead-letter transition tested with a lower unit threshold and asserted default 10. No live ten-failure soak. |
| 3A-F10 | Pass | The inbox rejected foreign scope and rolled back alongside a failed effect. Two deliveries of the recovered message yielded processed then duplicate with one committed effect. |
| 3A-F11 | Pass | Application role denied UPDATE and DELETE with SQLSTATE 42501 and lacks TRUNCATE. Verified per-tenant sequence, hash and previous hash across real rows. Changed copies failed verification. No protection claimed against a superuser or unanchored suffix removal. |
| 3A-F12 | Pass | Malformed port, malformed secret and forbidden authenticator configuration fail closed. Startup error includes only the key. Authenticator matrix below. |
| 3A-F13 | Pass for local shutdown | A held request completed after listener closure in 64.3 ms within the 10 s bound. Idle probe exercised SIGTERM of the standalone server. The relay exits after its active single-row transaction and interrupts idle polling. Verified SIGTERM even in a 30 s retry wait and successful relay shutdown in the crash suite. Forced termination of a stuck HTTP request at the 10 s deadline was not exercised. |

### Isolation and startup guards

The integration suite queried pg_roles and pg_class from af_app. The owner of control.tenants is af_owner. Row security and forced row security were true. Superuser and BYPASSRLS were false. An unscoped scan returned zero rows. A scoped scan without an application filter returned only its own tenant, a foreign lookup returned zero and a mismatched insert failed with 42501. Transaction-local scope is set by trusted server code. These checks do not establish 3B authorization or protection against arbitrary privileged SQL.

The test factory accepted only NODE_ENV=test plus TEST_AUTH=1 across 16 combinations. The standalone entry refused the flag even in test mode. The default provider denied a synthetic bearer header. The production TypeScript build includes src only. A separate inspection found neither fixture paths nor synthetic authenticator markers under dist.

### Crash-window proof

The original [bulk test](../../../services/api-gateway/test/integration/crash.ts) counts loss and repeated stream IDs. The additional [acknowledgement-window test](../../../services/api-gateway/test/integration/ack-recovery.test.ts) runs on an idle disposable queue. It pauses its own relay child after the real publish acknowledgement while the transaction is open. PostgreSQL still reported zero deliveries. After SIGKILL a fresh relay republished with the same Nats-Msg-Id. Both acknowledgements resolved to one stored stream sequence within the broker deduplication window. The consumer then received the message twice. One audit effect committed. Delivery remains at least once. The consumer test simulates redelivery independently of broker suppression.

## Nonfunctional requirements

Apple M2, 8 GiB, macOS ARM64, Node 22.23.5, pnpm 10.28.0, PostgreSQL 17.12 and NATS 2.12.15 on local Docker Desktop. Percentiles below are p50 / p95 / p99. The timings are single-machine observations with synthetic authentication and a quiet logger.

| ID | Target | Observed and limitation |
| --- | --- | --- |
| 3A-N01 | p95 below 20 ms health and 50 ms tenant GET | **Pass.** Health 0.316 / 0.541 / 0.851 ms. Tenant 1.902 / 3.089 / 4.202 ms. Each used 50 warm-ups then 1,000 sequential loopback requests consuming response bodies. |
| 3A-N02 | Default 1 MiB, reject oversize with 413 | **Pass.** Default 1,048,576 bytes. Over-limit JSON returned 413. Local HTTP injection. |
| 3A-N03 | p95 below 2 s at 100 events/s, polling 250 ms | **Pass.** 124.821 / 245.587 / 256.101 ms for 1,000 events at 100.030 writes/s. Outbox insertion to post-ack update measured with PostgreSQL timestamps. |
| 3A-N04 | SIGKILL during 1,000 publications, recover all IDs | **Pass.** Killed after 4, restarted, 1,000 unique, 0 missing, 0 duplicate stream IDs. Separate forced replay above. |
| 3A-N05 | Empty schema below 10 s and clean status | **Pass.** Original empty-volume run 0.872 s. Reviewed all three SQL headers for purpose, locks and forward fixes. Current db:status returned clean 3. No destructive reset. |
| 3A-N06 | Idle API below 250 MiB and container limits respected | **Pass with viewer pressure.** ps showed 107,440 KiB (104.92 MiB) one second after readiness. Cgroup memory.peak after reruns was 91.51/512 MiB PostgreSQL, 35.41/256 MiB NATS and 240/240 MiB pgAdmin. The optional viewer reached the cap. All three reported zero OOM events and zero OOM kills. Peaks cover the current cgroup lifetime. |
| 3A-N07 | No seeded secrets in logs | **Pass.** Captured JSON logs excluded Authorization, Cookie, Set-Cookie, query and password, secret, token and client_secret values. Request IDs and trace IDs present. This is targeted coverage. |
| 3A-N08 | Ready in under 10 s with dependencies running | **Pass.** 585.47 ms from child spawn through first successful loopback readiness poll. Includes probe interval. |
| 3A-N09 | At least 85% unit line coverage in each named area | **Pass.** Errors 98.86%, correlation 100%, idempotency 100%. Outbox inbox, relay and writer each 100%, relay entry point 94.74%. Node unit coverage of compiled JavaScript, including the relay subprocess. |

Unit branch coverage was 79.17% for errors, 100% for correlation, 95.24% for idempotency and 100% / 95.45% / 100% / 62.50% for inbox / relay / writer / relay entry point. Remaining paths include TypeScript decorator and module interop fallbacks, the equal-key comparator fallback, outbox row and envelope ID mismatch handling, successful batch counting and metrics in the relay process, and its top-level startup failure. The uncovered lines were compiled problem.js line 5 and relay.main.js lines 36–37. Real publish tests exercise the successful relay loop separately. The target applies to lines.

## Local services and viewer investigation

Docker inspection and host listener checks found only IPv4 loopback bindings. PostgreSQL uses 127.0.0.1:55432, NATS 127.0.0.1:54222 and pgAdmin 9.20.0 uses [127.0.0.1:55050](http://127.0.0.1:55050). The dedicated agentforge-3a_default bridge contained only these three services. No privileged containers, Docker socket mounts or extra published ports were present. State uses named volumes. Local peers and Docker administrators remain trusted. The three containers share a bridge and loopback ports are reachable from the host.

A fresh Chromium session reproduced the navigation problem and then verified the grid. The broad Tables selector opened the empty public schema (OID 2200). Cached tree expansion is asynchronous. The All Rows menu item also included a keyboard shortcut. Scoping each node by ancestry and matching the menu label with its suffix resolved both issues. The control schema (OID 16388 in this fixture) returned HTTP 200 with six tables. The tenants node selected successfully and the grid displayed one synthetic tenant. This was an automation issue. No application change or row edit was required.

Use the saved read-only connection and expand **Databases → agentforge → Schemas → control → Tables → tenants**, then right-click **View/Edit Data → All Rows**. Credentials stay in ignored local files as described in the [runbook](../../api/phase-3a.md). Direct SQL as af_viewer confirmed one tenant, three audit records, six table names in control and none in public. Access excludes idempotency_keys. The viewer defaults to a single synthetic tenant. Its session setting can be changed, so this local inspection account must never be treated as an authorization boundary.

The following command was checked with Compose --dry-run from the worktree root. It targets all three services and leaves containers and volumes in place. The full stop was intentionally deferred for inspection. Replace stop with start to resume.

```sh
docker compose --env-file .env --env-file .env.pgadmin \
  -f infrastructure/docker/compose.dev.yaml \
  -f infrastructure/docker/compose.pgadmin.yaml stop
```

## License exception

Daniel's ADR-0009 approval covers unmodified tweetnacl 1.0.3 under the Unlicense only as a transitive dependency of the private gateway's official NATS clients. The [policy](../../../scripts/license-policy.json) excludes Unlicense from the global allowlist. The general checker checks package and license. The mandatory [gateway lint guard](../../../services/api-gateway/scripts/nats-license.mjs) also checks the recursive installed dependency paths via pnpm why, exact version, license metadata and hashes of the loaded entry point, installed license and [preserved notice](../../../services/api-gateway/notices/tweetnacl-1.0.3.LICENSE). The negative cases reject another version, a changed license even if otherwise allowed, a direct dependency, another workspace and global allowlisting. Any change of version, license or approved use requires fresh review.

## Reconciliation checks and remaining Section 17 gates

| Where | Checks | Result |
| --- | --- | --- |
| Root | pnpm check | Passed formatting, lint, type checks, tests and build. 156 contracts, 40 UI, 45 website, 16 gateway unit tests and one gateway license test passed. Held HTTP drain took 64.3 ms. |
| Root | git diff c3edd9b -- piped to gitleaks stdin --redact --no-banner | No leaks detected in the local branch diff including staged follow-up files. |
| Root | pnpm contracts:check | Passed locally against main. OpenAPI and generated SDK committed. No previous v1 snapshot on main for historical comparison. |
| Root | pnpm licenses list --json, node scripts/check-licenses.mjs --pnpm with the inventory, node --test scripts/tests/check-licenses.test.mjs | Passed 659 entries (635 allowed and 24 covered by exceptions) and 16 checker tests. |
| services/api-gateway | pnpm test:integration, pnpm test:relay-crash | Eight integration tests including the parent passed. Bulk and targeted crash checks passed. The targeted test requires an idle fixture queue with no competing worker. |
| services/api-gateway | pnpm db:status, pnpm bench, pnpm bench:idle | Passed. See timings above. Original empty migration and dependency restart results remain in the [initial evidence](README.md). |

Proposed ADRs 0027–0029 and the [coordinator handoff](../../planning/handoffs/2026-12-21-phase-3a-to-3b.md) are local. Coordinator-owned status, traceability, ADR index, decision and changelog updates remain pending along with combined contract and lockfile checks. Hosted contract checks, green PR-head CI and merge are unverified under the local-only authorization. Phase 3B remains on hold.
