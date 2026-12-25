# Phase 3A local evidence

Where each requirement is tested on `main`, and what was not measured there: [On main, 2026-12-25](acceptance.md#on-main-2026-12-25). See the [Section 17 reconciliation](acceptance.md) for the measurements of Phase 3A, crash recovery and pgAdmin grid verification, and the [isolated validation of 2026-12-22](isolated-validation-2026-12-22.md) for the integration, relay crash and outage results at `fffa330`. The following records the initial implementation.

## Inspection and scope on 2026-12-21

Clean feat-3a-api-foundation worktree, owned by the local macOS user, on feat/3a-api-foundation, c3edd9b, officialjwise/AgentForge. Checked status, worktrees, last 20 commits, 0B merge 7afebdb on main, constitution and handoff §§0,2. No applicable AGENTS.md. Phase 3A has no Phase 2 dependency. No root tsconfig. Node 22.23.5, pnpm 10.28.0, Darwin arm64. Docker 29.3.1, Compose 5.1.1, desktop-linux socket missing. Compose checks BLOCKED pending Desktop and pull authorization.

The workspace includes apps/* and packages/* only. Root check formats, recursively lints, typechecks and tests, then builds the website. Add services/* and contract commands. CI has contents read, SHA pinned web, scan, license and native jobs. Add an independent control-plane job. Contracts currently contain sensor and transport JSON Schemas, fixtures and tests. Leave them intact. ADR index through 0023, handoff reserves 0027–0029.

## Execution order

1. Build and test the strict HTTP boundary and fail-closed identity seam.
2. Configure isolated services and review SQL, roles and migration locking.
3. Test tenant selection, replay races, transactional events and audit.
4. Test relay recovery, inbox and readiness, then generate contracts, SDK and drift checks.
5. Record local checks, remaining integration risks and coordinator updates separately. Operational events carry identifiers, never evidence.

## Results on the local Apple M2, 8 GiB

Daniel started Docker Desktop and approved both pulls. The exact Compose tags and manifest digests are committed. The running binaries reported PostgreSQL 17.12 and nats-server v2.12.15. The initial socket blocker was resolved. No alternate PostgreSQL installation was needed. No hosted job was run.

| Prompt | Observed result | Method |
| --- | --- | --- |
| N01 | Liveness 0.200 / 0.312 / 0.590 ms, tenant GET 1.259 / 2.376 / 4.492 ms | pnpm bench, p50 / p95 / p99, 50 warm-up then 1,000 sequential loopback requests each, response body consumed. Synthetic auth, quiet log destination, local Compose database |
| N02 | 413 on over 1 MiB | Injected JSON body in HTTP unit test |
| N03 | 131.448 / 245.163 / 258.632 ms, 1,000 events, 100.027 writes/s | pnpm bench, 250 ms polls, synthetic HTTP injection. Database wall clock at outbox insertion to post-ack update, p50 / p95 / p99 |
| N04 | Killed after 43 published, restarted, 1,000 unique, 0 missing, 0 duplicate | pnpm test:relay-crash, compared the full inserted ID set against messages retrieved from the stream. This sample does not ensure a crash exactly between ack and commit |
| N05 | 0.872 s, 3 migrations, clean | Timed node --env-file=../../.env dist/db/migrate.js up from an empty Compose volume, then pnpm db:status |
| N06 | 106,912 KiB idle, 37.45 MiB PostgreSQL / 512 MiB, 15.29 MiB NATS / 256 MiB | pnpm bench:idle uses ps one second after readiness. Docker stats sampled after crash run, not peak measurements |
| N07 | No seeded sensitive header, query or body values in JSON lines | HTTP test including Set-Cookie, Authorization and client_secret |
| N08 | 579.09 ms | Spawn standalone API to first successful readiness poll, local dependencies already running |

The outage suite observed liveness staying available while readiness failed and recovered for each dependency. A disconnected broker caused a retry, and the queued event published after restart. Database outage returned a typed dependency error. Separate role and audit tests used actual SQL denial codes. Fixtures are synthetic and retained locally. The app cannot mutate audit entries. Tamper detection was exercised on a changed copy of fetched rows without modifying database history.

Reproduction commands and boundaries are in [the runbook](../../api/phase-3a.md). Measurements describe a single local development environment. They are not production capacity estimates or identity, authorization or forensic evidence.

Additional read-only PostgreSQL checks via node --env-file=../../.env from services/api-gateway returned rolsuper=false and rolbypassrls=false for af_app. has_table_privilege was false for UPDATE, DELETE and TRUNCATE on control.audit_events. EXPLAIN selected tenants_pkey (index-only scan), audit_events_pkey (backward index scan) and outbox_pending (index scan) for scoped lookup, last audit entry and ordered relay selection, respectively.

## N09 and final checks

The gateway's pnpm test reported one license test and 13 Node unit/property tests passing with zero skips. Node's experimental coverage report on compiled files loaded into the test process reported 98.86% lines in errors/problem, 100% in correlation/context, 97.62% in idempotency/store, and 100% in each of outbox/inbox, relay and writer. Overall loaded-file lines were 90.60%, including test code. The separate relay.main process is excluded from unit coverage and exercised by the crash and performance harnesses. The uncovered line numbers in the first three modules were problem.js 5, none in context.js and store.js 17. Remaining branch gaps include invalid trace and hint combinations, individual header limits, problem mapping fallbacks and the relay row ID mismatch. The final integration run reported 6 passing including its parent. The workspace check also ran 40 UI, 156 contract and 45 website tests and built the website.

A read-only pgAdmin login saw one synthetic tenant, three audit entries and one outbox event. has_table_privilege returned false for tenant UPDATE and idempotency SELECT. Viewer credentials and browser session state are excluded from Git. The optional pgAdmin service used the approved 9.20.0 image on loopback with the 240 MiB cap.
