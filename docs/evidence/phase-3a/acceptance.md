# Phase 3A local acceptance reconciliation

2026-12-21 · feat/3a-api-foundation · implementation 9eb01a9 · acknowledged baseline 8a1fb39 · reconciliation ee3e205 · focused verification 26e2ab2

**Accepted for development only on 2026-12-28.** [Terms, and what is missing](../../planning/current.md#accepted-for-development-only). The rest of this paragraph is from 2026-12-21, before the merge. **Local implementation verified with the qualifications below.** Reviewed [Section 17](../../../prompts/03a-api-foundation-persistence.md#17-acceptance-criteria-and-definition-of-done) against [the conventions](../../api/conventions.md), [the first measurements](README.md) and fresh checks. Only tests and documentation changed during reconciliation.

## Acceptance

Accepted for development only on 28 December 2026, under the owner's written order of 25 December 2026: a phase is accepted once every acceptance item is shown on `main` and an independent reviewer has confirmed it (recorded in coordination records not yet published). It covers `main` at `b711bb59e8f718c16480bff0374102a4b29580da`. The tests are those of a gate run on that commit, whose record was not published. [A new run](../../planning/handoffs/2026-12-29-phase-3-gate.md) on `b5db479d` repeated all of them on 29 December 2026. These limits belong to the acceptance:

- It covers neither staging nor production, and no real customer data.
- N05: the headers of 19 migration files do not name all their locks, or are wrong about them. [The page about migrations](../../../services/api-gateway/migrations/README.md#which-older-tables-a-migration-locks) names them.
- N06: while all tests ran, PostgreSQL touched its limit of 256 MiB 881 times. It was never out of memory, and no test failed.
- N09: unit tests cover 89.85 % of the lines of the outbox, and 71.32 % of one of its files, `writer`. The target for each module is 85 %.
- The speed was measured at `84d45dfc603ac2ed4ea31c744bfb00f33c9bb732`, not on this commit. With the new run it was measured again, on `b5db479d` itself, and every limit was met.

## On main, 2026-12-26

Added after an independent check of `main` on 2026-12-25, and brought up to date after a second one on 2026-12-26. **Where this section and a later one differ, this one counts.** The later ones stay as they were written on 2026-12-21 and 2026-12-22. The service has grown from 3 migrations to 28 since then, and Phases 3B and 3C changed most of its code. The measurements were repeated on 2026-12-28 and stand [below the table](#measured-on-main-2026-12-28).

Each test below passed in the hosted run [51899050826](https://github.com/officialjwise/AgentForge/actions/runs/51899050826) on `af60870b002e210566a98475fa732c284aa63727`, first attempt, with nothing skipped: 150 unit, 352 integration and 189 administration tests. Files are in `services/api-gateway/test`; the names of tests stand in quotes.

| ID | State on main | Tests |
| --- | --- | --- |
| 3A-F01 | Pass. Only `/api/v1` exists; the alias `/v1` is gone and answers 404 | `unit/http.ts`: "HTTP boundary, readiness, correlation, redaction and body cap" |
| 3A-F02 | Pass | The same test (six wrong fields, six pointers); "production seam denies synthetic headers, oversized page and nested body fail closed" |
| 3A-F03 | Pass per conventions | The same first test; `unit/http.ts`: "traceparent v00 rejects invalid flags width, version and zero ids"; `integration/control.test.ts`: "JetStream acknowledgement, scope checks and transactional inbox" (the event carries the request's trace and ID) |
| 3A-F04 | Pass per conventions | `unit/http.ts`: "HTTP boundary, …", "an answer holds what the contract names and nothing else" |
| 3A-F05 | Pass | `unit/foundation.ts`: "cursor and canonical fingerprint properties", "signed cursor expires"; `integration/control.test.ts`: "a person lists and reads exactly the tenants of their organizations" |
| 3A-F06 | Pass per conventions | `unit/foundation.ts`: "idempotency replay, conflict, lock, failed intent"; `integration/control.test.ts`: "HTTP conflict while a transaction holds the same replay key", "expired keys can be reused within the same caller scope" |
| 3A-F07 | Pass per conventions | `unit/http.ts`: "HTTP boundary, …"; `unit/foundation.ts`: "readiness fails for pending or altered history"; the suite `outages`: NATS and PostgreSQL each degraded and recovered |
| 3A-F08 | Pass for people and programs that are really signed in. The rule that the standalone process denies everything until 3B is over | `integration/control.test.ts` creates a tenant through the generated client: "a person lists and reads exactly the tenants of their organizations", "transaction rollback and in-flight contention"; `integration/service-identities.test.ts` for a program |
| 3A-F09 | Pass | `unit/foundation.ts`: "relay success, negative acknowledgement, dead letter and inbox"; `integration/control.test.ts`: "an event nobody accepts is set aside after the last attempt"; `integration/ack-recovery.test.ts` |
| 3A-F10 | Pass | `integration/control.test.ts`: "JetStream acknowledgement, scope checks and transactional inbox" |
| 3A-F11 | Pass | `unit/foundation.ts`: "per-tenant audit chain rejects reorder, deletion and mutation"; `integration/control.test.ts`: "RLS without owner privileges and append-only audit", "application role cannot bypass policies or truncate audit" |
| 3A-F12 | Pass | `unit/http.ts`: "bad config fails closed without values, production excludes test auth"; `unit/settings.ts`: "a server needs its own settings, and says at once which ones are missing", "what is wrong is named, whatever it is, and its value never is" |
| 3A-F13 | Pass. A request that takes longer than the limit is covered now | `unit/shutdown.ts`: "closing the HTTP listener drains a held request within the shutdown budget", "relay stops on SIGTERM even while waiting after a database error"; `integration/stop.test.ts`: "a request that outlives the grace period" |
| 3A-N01 | Within both limits in both runs | [Measured](#measured-on-main-2026-12-28) |
| 3A-N02 | Pass | `unit/http.ts`: "HTTP boundary, …" |
| 3A-N03 | Within the limit in both runs. One of six runs at `f37b015` came to 1.9 s of the 2 s allowed, and two more runs do not show how often that happens | [Measured](#measured-on-main-2026-12-28) |
| 3A-N04 | Pass | The suite `crash`: 1,000 events, 0 missing, 0 duplicate IDs, 1,000 effects |
| 3A-N05 | Within the limit in all four runs, and the history is clean. The headers of 19 files do not name all their locks, or are wrong about them. A migration on `main` never changes, so [the page about migrations](../../../services/api-gateway/migrations/README.md#which-older-tables-a-migration-locks) names them | [Measured](#measured-on-main-2026-12-28); `integration/migrations.test.ts` |
| 3A-N06 | The API is within the limit in both runs. The containers, while all tests ran at `b711bb59` and again at `b5db479d`: met with a remark both times. PostgreSQL touched its limit of 256 MiB 881 and 935 times and was never out of memory | [Measured](#measured-on-main-2026-12-28); [the gate run](../../planning/handoffs/2026-12-29-phase-3-gate.md#3a-n06-the-containers) |
| 3A-N07 | Pass | `unit/http.ts`: "HTTP boundary, …"; `integration/signin.test.ts`: "nothing secret is logged" |
| 3A-N08 | Within the limit in both runs | [Measured](#measured-on-main-2026-12-28) |
| 3A-N09 | Pass for each area. One file of the outbox is below the target on its own | See below |

**N09, lines covered by unit tests in that run, at `af60870b`:** errors 94.42 %, correlation 100 %, idempotency 100 %. In the outbox: `events`, `housekeeping`, `inbox` and `relay` 100 % each, `relay.main` 94.44 %, `writer` 71.32 %, which is about 90 % of the outbox as a whole. The uncovered lines of `writer` check and store the events that Phase 3B added. Every integration test that expects an event runs them, and the unit coverage does not count those.

**The same at `b711bb59`, 2026-12-28:** the numbers are the same, except for `relay.main` with 95.24 %. The outbox as a whole has 89.85 % (363 of 404 lines). [The gate report](../../planning/handoffs/2026-12-29-phase-3-gate.md#3a-n09-what-unit-tests-do-not-cover) has the percentages at `b5db479d` and lists the lines and branches that are not covered.

### Measured on main, 2026-12-28

On `84d45dfc603ac2ed4ea31c744bfb00f33c9bb732`, with an Apple M2 with 8 GiB, macOS 26.5.1, Node 22.23.5, and PostgreSQL 17.12 and NATS 2.12.15 in Docker on new, empty volumes. Every run that gave a result is here, not only the best one. Three numbers are p50 / p95 / p99.

| ID | What | Limit | First run | Second run |
| --- | --- | --- | --- | --- |
| 3A-N01 | `GET /healthz`, 1,000 requests | p95 below 20 ms | 0.263 / 0.747 / 1.656 ms | 0.279 / 0.728 / 1.860 ms |
| 3A-N01 | `GET /api/v1/tenants/{id}`, 1,000 requests | p95 below 50 ms | 1.823 / 3.045 / 3.998 ms | 1.963 / 3.273 / 4.926 ms |
| 3A-N03 | From writing an event to its arrival, 1,000 events at 100 a second | p95 below 2 s | 131.0 / 244.6 / 254.1 ms | 129.8 / 242.9 / 252.1 ms |
| 3A-N06 | Memory of the API at rest, by `ps` | below 250 MiB | 147,584 KiB (144.1 MiB) | 151,072 KiB (147.5 MiB) |
| 3A-N08 | From the start of the process until it is ready | below 10 s | 745 ms | 468 ms |

**3A-N05**, 28 migrations on an empty database, limit 10 s: 0.758, 0.628, 0.603 and 0.733 s. `migrate status` said "Migration history clean 28" each time.

**Containers (3A-N06)** while the speed was measured: at most 191.5 of 256 MiB for PostgreSQL and 19.6 of 128 MiB for NATS, by `memory.peak`, and `memory.events` counted neither a process that was stopped nor a limit that was reached.

- **Commands**, in `services/api-gateway` with the settings of the disposable test services: `node dist/db/migrate.js up` and `node coverage/test/integration/bench.js` (as `pnpm bench`), then `node scripts/idle.mjs` (as `pnpm bench:idle`).
- **Power.** The Mac was on AC for 47 to 60 minutes without a break and fully charged, with Low Power Mode off, both before and after each part. Before each part macOS had recorded no thermal warning, and it reported memory pressure level 2, a warning. Neither was read again afterwards. The first part ran from 08:41:00 to 08:43:25 UTC, the second one, for N06 and N08 and one more N05, from 08:53:34 to 08:54:19 UTC.
- **Two tries before that gave no result.** N06 and N08 were first tried twice in the first part, and both ended with "Shutdown failed" and exit code 1. The script around them had set `TEST_AUTH`, which the speed tests need and with which the real API refuses to start. That refusal is right. The API was not changed; the script now leaves the variable out for these two.
- **Memory at rest is about 40 % higher** than the 105 MiB of 2026-12-21, and still within the limit. Most of that had come by the end of Phase 3B, which measured 139 MiB. What takes it was not examined.
- **What the numbers do not show.** "At rest" is one second after the API is ready, without a connection to an evidence vault. The requests of N01 come one after the other and use the synthetic sign-in of the tests. All of it is one machine and two short runs.
- **Later commits.** `src`, the migrations, the packages and the lockfile are the same up to `6387fd5ccec3c61e824546f3ac0ed9d6b7ec7802`, so the numbers hold there as well.

## Evidence key

Each requirement links to its command and tested revision below. Local results only. The last revision added tests without changing runtime code. Git comparison from 9eb01a9 through 26e2ab2 found no changes in gateway src, migrations, infrastructure, packages, policy or lockfile.

- `9eb01a9743d60dc99c01516b3b71c3a291bf144a` contains the implementation. [Initial run history](../../planning/handoffs/2026-12-21-phase-3a-api-foundation.md#4-commands-and-results) distinguishes development runs without an exact source SHA.
- `8a1fb3942a105320e418be5cfdbf60a26984731f` was HEAD during the first reconciliation. The benchmark, idle probe and original crash harness used the unchanged implementation. The added tests in that working tree were recorded in `ee3e205e0134fe4077b59ec73b6d476d28701552`. Those checks preceded the commit.
- `26e2ab2351185caaadcf5cc0414bc290e77c6f75` is the tested revision for the added isolation, role, rollback and delivery checks. Subsequent review notes are documentation only.

## Functional requirements

The Phase 3 overview gives the conventions precedence where the prompt conflicts. The wire contract uses dotted codes, a server-issued request ID and a 16-character minimum key. The differences remain visible for owner review.

| ID | Command and revision | Local disposition | Evidence and limits |
| --- | --- | --- | --- |
| 3A-F01 | [U](#unit) [I](#integration) | Pass with aliases; [only `/api/v1` since](#on-main-2026-12-26) | /v1/tenants and /api/v1/tenants share handlers. Health paths are unversioned. Unknown paths return 404 resource.not_found with correlation. |
| 3A-F02 | [U](#unit) | Pass | Strict flat schema, bounded strings and unknown-field rejection. HTTP test asserts all six JSON pointers, wrong type, injected SQL text and nested input. |
| 3A-F03 | [U](#unit) [I](#integration) | Pass per conventions | X-Request-Id is always server-generated. Only UUID or ULID client hints survive. Valid v00 traceparent links to a fresh trace, which matches the event. Untrusted tracestate is dropped. |
| 3A-F04 | [U](#unit) | Pass per conventions | application/problem+json, about:blank, title, status, code, retryable, matching correlation_id and field errors verified. No exception strings in client errors. |
| 3A-F05 | [U](#unit) [I](#integration) | Pass | Default 25, maximum 100, limit and scope bound to signed expiring cursors. Property tests cover tamper, limit, expiry and scope. Two synthetic memberships produced distinct pages. |
| 3A-F06 | [U](#unit) [I](#integration) | Pass per conventions | 16–128 visible characters, missing key 428, replay returns original 201 body, changed hash 422, real HTTP conflict 409 idempotency.in_progress while the same key was locked. Verified 86,400 s default and expiry with zero-duration test rows. Advisory lock plus atomic result replaces stale in-progress leases. Expired rows are reclaimed on reuse. Bulk retention cleanup remains open. |
| 3A-F07 | [U](#unit) [I](#integration) [O](#outages) | Pass per conventions | /healthz and /livez return 200. /readyz checks database, exact migration history and stream availability. Failure returns 503 service.unavailable with failed names. The original outage run covered both restarts. Current checks used simulated unreachable ports and real healthy dependencies to preserve access. |
| 3A-F08 | [I](#integration) | Pass in explicit test mode; [with real sign-in since](#on-main-2026-12-26) | Generated SDK created, fetched and listed synthetic tenants. Foreign lookup returned 404. Exactly one tenant.created event (schema_version 1.0) was recorded for the replayed POST. A rollback left neither tenant nor event. The standalone process denies tenant actions pending 3B. |
| 3A-F09 | [U](#unit) [C](#crash) [O](#outages) | Pass | The relay orders eligible rows by available_at and ID under SKIP LOCKED. Ack-before-commit crash, message ID, restart, positive ack and retry tested against real dependencies. Bounded jitter and dead-letter transition tested with a lower unit threshold and asserted default 10. No live ten-failure soak. |
| 3A-F10 | [I](#integration) [C](#crash) | Pass | The inbox rejected foreign scope and rolled back alongside a failed effect. Two deliveries of the recovered message yielded processed then duplicate with one committed effect. |
| 3A-F11 | [U](#unit) [I](#integration) | Pass | Application role denied UPDATE and DELETE with SQLSTATE 42501 and lacks TRUNCATE. Verified per-tenant sequence, hash and previous hash across real rows. Changed copies failed verification. No protection claimed against a superuser or unanchored suffix removal. |
| 3A-F12 | [U](#unit) [D](#distribution) | Pass | Malformed port, malformed secret and forbidden authenticator configuration fail closed. Startup error includes only the key. Authenticator matrix below. |
| 3A-F13 | [U](#unit) [B](#benchmarks) | Pass for local shutdown | A held request completed after listener closure in 64.7 ms within the 10 s bound. Idle probe exercised SIGTERM of the standalone server. The relay exits after its active single-row transaction and interrupts idle polling. Verified SIGTERM even in a 30 s retry wait and successful relay shutdown in the crash suite. Forced termination of a stuck HTTP request at the 10 s deadline was not exercised. |

### Isolation and startup guards

The integration suite queried pg_roles and pg_class from af_app. The owner of control.tenants is af_owner. Row security and forced row security were true. Superuser and BYPASSRLS were false. An unscoped scan returned zero rows. A scoped scan without an application filter returned only its own tenant, a foreign lookup returned zero and a mismatched insert failed with 42501. Transaction-local scope is set by trusted server code. These checks do not establish 3B authorization or protection against arbitrary privileged SQL.

The test factory accepted only NODE_ENV=test plus TEST_AUTH=1 across 16 combinations. The standalone entry refused the flag even in test mode. The default provider denied a synthetic bearer header. The production TypeScript build includes src only. A separate inspection found neither fixture paths nor synthetic authenticator markers under dist.

The single-connection test used a pool size of one and asserted an unchanged PostgreSQL backend PID throughout. With no context, both tenant and audit scans were empty. After an A commit, a B rollback and a B commit, each new checkout had null scope and zero visible rows. Each scoped query saw only the expected tenant. The failed inbox effect left zero inbox markers and zero audit effects. Retry followed by duplicate left one of each.

On both route prefixes an authenticated reader without memberships or provisioning permission supplied role, actor, provision and tenant headers. A valid creation request returned 403, forged body fields 422, a role query parameter 400 and the attempted tenant read 404. The list stayed empty. The authentication provider alone establishes the principal. Future token or membership authorization is outside this result.

### Crash-window proof

The original [bulk test](../../../services/api-gateway/test/integration/crash.ts) counts loss and repeated stream IDs. The additional [acknowledgement-window test](../../../services/api-gateway/test/integration/ack-recovery.test.ts) runs on an idle disposable queue. It pauses its own relay child after the real publish acknowledgement while the transaction is open. PostgreSQL still reported zero deliveries. After SIGKILL a fresh relay republished with the same Nats-Msg-Id. Both acknowledgements resolved to one stored stream sequence within the broker deduplication window. The consumer then received the message twice. One audit effect committed. Delivery remains at least once. The consumer test simulates redelivery independently of broker suppression.

| Scenario | Unique event IDs | Stored stream records | Consumer calls | Duplicate calls | Committed effects | Duplicate effects |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Recovered bulk fixture, consumed in follow-up | 1,000 | 1,000 | 1,000 | 0 | 1,000 | 0 |
| Crash after broker ack, forced second delivery | 1 | 1 | 2 | 1 | 1 | 0 |

The bulk test originally counted stream records only. The follow-up passed each matching stored message and its actual subject through the real inbox helper and checked one synthetic audit effect per tenant in PostgreSQL. Calls count application deliveries made by the harness. Neither test measures durable subscription redelivery rates or guarantees exactly-once transport. The forced replay had two acknowledged publish attempts. The original bulk run did not count publish attempts.

## Nonfunctional requirements

Apple M2, 8 GiB, macOS ARM64, Node 22.23.5, pnpm 10.28.0, PostgreSQL 17.12 and NATS 2.12.15 on local Docker Desktop. Percentiles below are p50 / p95 / p99. The timings are single-machine observations with synthetic authentication and a quiet logger.

| ID | Command and revision | Target | Observed and limitation |
| --- | --- | --- | --- |
| 3A-N01 | [B](#benchmarks) | p95 below 20 ms health and 50 ms tenant GET | **Pass.** Health 0.316 / 0.541 / 0.851 ms. Tenant 1.902 / 3.089 / 4.202 ms. Each used 50 warm-ups then 1,000 sequential loopback requests consuming response bodies. |
| 3A-N02 | [U](#unit) | Default 1 MiB, reject oversize with 413 | **Pass.** Default 1,048,576 bytes. Over-limit JSON returned 413. Local HTTP injection. |
| 3A-N03 | [B](#benchmarks) | p95 below 2 s at 100 events/s, polling 250 ms | **Pass.** 124.821 / 245.587 / 256.101 ms for 1,000 events at 100.030 writes/s. Outbox insertion to post-ack update measured with PostgreSQL timestamps. |
| 3A-N04 | [C](#crash) | SIGKILL during 1,000 publications, recover all IDs | **Pass.** Killed after 4, restarted, 1,000 unique, 0 missing, 0 duplicate stream IDs. Separate forced replay above. |
| 3A-N05 | [M](#migrations) | Empty schema below 10 s and clean status | **Historical timing, current status passed.** Original empty-volume run 0.872 s. Exact pre-commit revision unavailable. Reviewed all three SQL headers for purpose, locks and forward fixes. Current db:status returned clean 3. No destructive reset. |
| 3A-N06 | [B](#benchmarks) | Idle API below 250 MiB and container limits respected | **Pass with viewer pressure.** ps showed 107,440 KiB (104.92 MiB) one second after readiness. Cgroup memory.peak after reruns was 91.51/512 MiB PostgreSQL, 35.41/256 MiB NATS and 240/240 MiB pgAdmin. The optional viewer reached the cap. All three reported zero OOM events and zero OOM kills. Peaks cover the current cgroup lifetime. |
| 3A-N07 | [U](#unit) | No seeded secrets in logs | **Pass.** Captured JSON logs excluded Authorization, Cookie, Set-Cookie, query and password, secret, token and client_secret values. Request IDs and trace IDs present. This is targeted coverage. |
| 3A-N08 | [B](#benchmarks) | Ready in under 10 s with dependencies running | **Pass.** 585.47 ms from child spawn through first successful loopback readiness poll. Includes probe interval. |
| 3A-N09 | [U](#unit) | At least 85% unit line coverage in each named area | **Pass** at that revision; [the numbers on main](#on-main-2026-12-26). Errors 98.86%, correlation 100%, idempotency 100%. Outbox inbox, relay and writer each 100%, relay entry point 94.74%. Node unit coverage of compiled JavaScript, including the relay subprocess. |

Unit branch coverage was 79.17% for errors, 100% for correlation, 95.45% for idempotency and 100% / 95.45% / 100% / 62.50% for inbox / relay / writer / relay entry point. Remaining paths include TypeScript decorator and module interop fallbacks, the equal-key comparator fallback, outbox row and envelope ID mismatch handling, successful batch counting and metrics in the relay process, and its top-level startup failure. The uncovered lines were compiled problem.js line 5 and relay.main.js lines 36–37. Real publish tests exercise the successful relay loop separately. The target applies to lines.

## Local services and viewer investigation

Docker inspection and host listener checks found only IPv4 loopback bindings. PostgreSQL uses 127.0.0.1:55432, NATS 127.0.0.1:54222 and pgAdmin 9.20.0 uses [127.0.0.1:55050](http://127.0.0.1:55050). The dedicated agentforge-3a_default bridge contained only these three services. No privileged containers, Docker socket mounts or extra published ports were present. State uses named volumes. Local peers and Docker administrators remain trusted. The three containers share a bridge and loopback ports are reachable from the host.

The original browser run timed out. A bounded follow-up in a fresh Chromium session verified the grid. The local Playwright probe used a 12 s default locator timeout and at most 60 lookup iterations per tree level. Only loopback requests were allowed. No credentials or screenshots were captured in the report. The broad Tables selector opened the empty public schema (OID 2200). Cached tree expansion is asynchronous. The All Rows menu item also included a keyboard shortcut. Scoping each node by ancestry and matching the menu label with its suffix resolved both issues. The control schema (OID 16388 in this fixture) returned HTTP 200 with six tables. The tenants node selected successfully and the grid displayed one synthetic tenant. This was an automation issue. No application change or row edit was required.

Use the saved read-only connection and expand **Databases → agentforge → Schemas → control → Tables → tenants**, then right-click **View/Edit Data → All Rows**. Credentials stay in ignored local files as described in the [runbook](../../api/phase-3a.md).

**Separate SQL verification at 26e2ab2.** Direct SQL as af_viewer confirmed one tenant, three audit records, six table names in control and none in public. Current transaction read-only was on. No superuser or BYPASSRLS. Table and column privilege checks found no writes on any of the six tables. Access excludes idempotency_keys. The three ignored local files .env, .env.pgadmin and .env.pgpass were mode 0600. Docker inspection confirmed a read-only viewer password mount and no application, owner, bootstrap or NATS password variables on pgAdmin. Docker administrators can inspect service credentials. The viewer defaults to a single synthetic tenant. Its session setting can be changed, so this local inspection account must never be treated as an authorization boundary.

The following command was checked with Compose --dry-run from the worktree root. It targets all three services and leaves containers and volumes in place. The full stop was intentionally deferred for inspection. Replace stop with start to resume.

```sh
docker compose --env-file .env --env-file .env.pgadmin \
  -f infrastructure/docker/compose.dev.yaml \
  -f infrastructure/docker/compose.pgadmin.yaml stop
```

## License exception

Daniel's ADR-0009 approval covers unmodified tweetnacl 1.0.3 under the Unlicense only as a transitive dependency of the private gateway's official NATS clients. The [policy](../../../scripts/license-policy.json) excludes Unlicense from the global allowlist. The general checker checks package and license. The mandatory [gateway lint guard](../../../services/api-gateway/scripts/nats-license.mjs) also checks the recursive installed dependency paths via pnpm why, exact version, license metadata and hashes of the loaded entry point, installed license and [preserved notice](../../../services/api-gateway/notices/tweetnacl-1.0.3.LICENSE). The negative cases reject another version, a changed license even if otherwise allowed, a direct dependency, another workspace and global allowlisting. Any change of version, license or approved use requires fresh review.

## Commands by requirement

Run gateway commands from services/api-gateway. The identifiers above refer to these results. Use only isolated fixtures. Test compilation used `pnpm exec tsc`. The four affected TypeScript files passed Prettier. No new dependency, image or service was needed.

### Unit

**U · 26e2ab2** · `node --test --experimental-test-coverage --test-concurrency=1 coverage/test/unit/*.js` passed 17, failed 0. The targeted `node --test coverage/test/unit/http.js` passed six, included in the 17. See [HTTP](../../../services/api-gateway/test/unit/http.ts), [properties, audit and relay](../../../services/api-gateway/test/unit/foundation.ts) and [shutdown](../../../services/api-gateway/test/unit/shutdown.ts). The updated coverage and 64.7 ms drain above supersede the original run.

### Integration

**I · 26e2ab2** · `NODE_ENV=test TEST_AUTH=1 AF_STAGE=development node --env-file=../../.env --test coverage/test/integration/control.test.js` passed seven subtests and the parent. [Control-plane test](../../../services/api-gateway/test/integration/control.test.ts) used the generated client, real PostgreSQL, JetStream and the test authenticator.

### Crash

**C · 8a1fb39, ee3e205 and 26e2ab2** · `pnpm test:relay-crash` on the original harness recovered all 1,000. `pnpm test:integration` with the tests recorded at ee3e205 passed eight including the parent and the forced ack-window test. For the missing consumer measurement only, the local command at 26e2ab2 was `NODE_ENV=test TEST_AUTH=1 AF_STAGE=development node --env-file=../../.env coverage/retained.cjs`. This one-off selector verified 1,000 distinct synthetic slugs from the same crash fixture and checked the adjacent sequence boundaries. It called [verifyRecovery](../../../services/api-gateway/test/integration/crash-results.ts) for JetStream sequences 2015–3014 inclusive against the event-to-tenant map from the retained outbox. Results are in the table above. It appended synthetic inbox and audit records. The selector is local only. For a fresh isolated run, [pnpm test:relay-crash](../../../services/api-gateway/test/integration/crash.ts) now calls that same verifier automatically. The combined command was compiled but the bulk producer and kill were intentionally not repeated.

### Benchmarks

**B · 8a1fb39** · [pnpm bench](../../../services/api-gateway/test/integration/bench.ts) and [pnpm bench:idle](../../../services/api-gateway/scripts/idle.mjs) passed. N01 is HTTP round-trip time. N03 is database-to-broker publication lag. N06 also used cgroup memory.peak, memory.max and memory.events in each running container. N08 used the standalone idle probe.

### Migrations

**M · initial development run and 26e2ab2** · The [initial timing](README.md) used `node --env-file=../../.env dist/db/migrate.js up` before the implementation commit. No exact test SHA was recorded for that timing. `pnpm db:status` at 26e2ab2 reported clean 3, including checksum comparison. Confirm the empty-database timing in a future authorized fresh environment. Do not reset the inspection database.

### Distribution

**D · 26e2ab2** · After the contract build, the local Node probe spawned `TEST_AUTH=1 NODE_ENV=production node dist/main.js` and the same command with NODE_ENV=test. Both exited 1 with only the invalid key named. A recursive scan of dist JavaScript found no fixture paths or synthetic authentication markers. Unit checks covered the 16 flag combinations and rejected production stage with test mode.

### Outages

**O · original development run** · [pnpm test:outages](../../../services/api-gateway/test/integration/failure.ts) passed before the implementation was committed. Exact run SHA unavailable. Current U and I cover simulated failures and healthy local dependencies respectively. No repeat outage during inspection.

## Earlier reconciliation and remaining Section 17 gates

| Where | Checks | Result |
| --- | --- | --- |
| Root | pnpm check | Passed formatting, lint, type checks, tests and build. 156 contracts, 40 UI, 45 website, 16 gateway unit tests and one gateway license test passed. Held HTTP drain took 64.3 ms. |
| Root | git diff c3edd9b -- piped to gitleaks stdin --redact --no-banner | No leaks detected in the local branch diff including staged follow-up files. |
| Root | pnpm contracts:check | Passed locally against main. OpenAPI and generated SDK committed. No previous v1 snapshot on main for historical comparison. |
| Root | pnpm licenses list --json, node scripts/check-licenses.mjs --pnpm with the inventory, node --test scripts/tests/check-licenses.test.mjs | Passed 659 entries (635 allowed and 24 covered by exceptions) and 16 checker tests. |
| services/api-gateway | pnpm test:integration, pnpm test:relay-crash | Eight integration tests including the parent passed. Bulk and targeted crash checks passed. The targeted test requires an idle fixture queue with no competing worker. |
| services/api-gateway | pnpm db:status, pnpm bench, pnpm bench:idle | Passed. See timings above. Original empty migration and dependency restart results remain in the [initial evidence](README.md). |

The Section 10 owner-tamper example remains a test variation. The suite mutates copies of persisted audit rows and verifies the chain. It did not grant the migration owner an RLS bypass or alter stored audit history. Section 14 says CRUD, while F08 only defines create, list and get. There are no update or delete routes. The conventions use auth.unauthenticated for invalid or expired credentials. Separate token codes and live token validation are absent. No other F01–F13 capability was found missing within the agreed 3A scope.

Proposed ADRs 0027–0029 and the [coordinator handoff](../../planning/handoffs/2026-12-21-phase-3a-to-3b.md) are local. Coordinator-owned status, traceability, ADR index, decision and changelog updates remain pending along with combined contract and lockfile checks. Hosted contract checks, green PR-head CI and merge are unverified under the local-only authorization. Phase 3B remains on hold.

## Pre-merge amendment and hosted CI evidence

Added 2026-12-21 after the sections above, which stay as recorded.

**Hosted CI at `942599266c55fac418b3b8c630269fc26281690a`.** Run 50887091650 (`pull_request`, PR #18) passed all 14 jobs. On that exact revision, the control-plane job:

- passed 17 of 17 unit tests, with 91.94% line coverage;
- passed 9 of 9 integration tests;
- passed the relay crash test: 1,000 unique deliveries, 0 missing, 0 duplicate stream IDs and 1,000 effects;
- ran `migrate up` on freshly created volumes: "Migration history clean 3" about 0.27 s after the command started, by job log timestamps, and the status check clean with 3. This is the SHA-bound evidence for 3A-N05 that the Migrations section asked for. It comes from a hosted ubuntu-24.04 runner and from log timestamps, not a timed benchmark.

**Amendments, approved in principle by Daniel and not yet validated by hosted CI.**

| Commit | Change | Effect on the dispositions above |
| --- | --- | --- |
| `87f4844` | Tenant operations are served only under `/api/v1`. The `/v1` alias is removed from the controller, the OpenAPI snapshot and the SDK. Tests use the canonical path, and a regression check asserts `/v1/tenants` returns 404 `resource.not_found` | 3A-F01 becomes "Pass, `/api/v1` only" once the amended revision is validated. Integration results above ran through `/v1` at 26e2ab2 |
| `56a391c` | Subject environment tokens follow conventions §4.3: `dev`, `test`, `prod`, mapped from the stages. An unknown stage fails | Local streams created with the old `af.development.…` subjects need recreating; the NATS permissions are unchanged |

**Local checks at `56a391c`** (Apple M2, macOS ARM64, Node 22.23.5, pnpm 10.28.0):

- gateway lint and typecheck;
- 18 of 18 unit tests, the 17 above plus the token test, with 92.08% line coverage;
- the license guard test;
- `contracts:check` against `main` and `origin/main`;
- 156 contract tests;
- the SDK typecheck;
- `pnpm format:check`.

All passed.

**Not yet run at the amended revision:** the integration, relay crash and outage tests (an isolated run is planned with the coordinator), and hosted CI, which needs Daniel's authorization. The outage evidence above still has no commit SHA.

## Isolated validation of the amended revision, 2026-12-22

Added after the sections above, which stay as recorded. The [isolated run](isolated-validation-2026-12-22.md) tested `fffa330556e95a08a57f3412fbae853db42caeda`, which contains both amendments. Daniel accepted its results on 2026-12-22 within their demonstrated scope.

| Point left open above | State after the run |
| --- | --- |
| Integration tests at the amended revision | Passed, 9 of 9, through `/api/v1`. Locally, 3A-F01 is now "Pass, `/api/v1` only" |
| Relay crash test at the amended revision | Passed: one SIGKILL during 1,000 publications, 0 missing, 0 duplicate stream IDs, 1,000 effects |
| Outage evidence without a commit SHA (3A-F07, 3A-F09, [O](#outages)) | Replaced by a run bound to `fffa330`: NATS and PostgreSQL each degraded and recovered |
| Migration from an empty database (3A-N05) | Passed again, clean history of 3. This run was not a timed benchmark |
| ADR-0027, ADR-0028 and ADR-0029 | Accepted by Daniel on 2026-12-22, within their documented Phase 3A scope |

**Still open:** hosted CI on the exact head of PR #18, whose result is recorded on the pull request, and Daniel's merge decision. Real authentication and membership authorization are Phase 3B. The benchmarks (3A-N01, N03, N06 and N08) were not repeated at `fffa330`.

## NATS start-up failure on main after the merge, 2026-12-22

Added after the sections above, which stay as recorded. PR #18 was merged as `67609955c632baef103cefe683ab5ddd0d2d9ea8`. In run 51058319755 (`push`) on that commit, the control-plane job failed: the NATS container exited with code 1 at start-up, before any migration or test ran.

**Cause.** `infrastructure/docker/env.mjs` generates hexadecimal credentials, and `nats.conf` reads them as variables. NATS parses the text of a variable as configuration. A value that starts like `12e4` lexes as a number with a size suffix, the rest is a syntax error, and the server exits. The parser of the pinned version (v2.12.15, compiled from its source) refused our `nats.conf` for 19,399 of 100,000 generated sets of three credentials. It refused none of the same sets in quotes. The earlier local and hosted runs had drawn credentials without this shape.

**Fix.** Compose passes the three credentials in quotes. [nats-config.test.mjs](../../../infrastructure/docker/nats-config.test.mjs) loads fixed credentials of the failing shapes in the pinned server, and checks that the server still refuses the same value without quotes. It runs in the control-plane job before the services start. Existing `.env` files keep working; the next `docker compose up` recreates the NATS container and keeps its volume.
