# 5C: Filesystem/workspace, build/test, read-only PostgreSQL and evidence connectors

| Field | Value |
|---|---|
| ID | 5C |
| Title | First-party MCP connectors: filesystem/workspace (scoped), build/test, read-only PostgreSQL, evidence/forensics (read-only) |
| Status | **Planned** |
| Owner | Daniel Amoako Kodua (product owner), J-Wise Tech Solutions |
| Revision | 1.0, 2026-12-06 (aligned with CLAUDE.md Revision 2.0) |
| Parent phase | [Phase 5 overview and exit gate](05-forgemcp-git-infrastructure.md) |
| Prerequisites | 5A merged. 4A and 4B merged (workspace file API, ForgeTerminal jobs). 3B evidence API merged for group 4; 2C verifier and redacted export primitive for export paths (else Blocked). 5B is not a prerequisite for group 1. |
| Estimated sessions | 3 (group 1 filesystem; groups 2 and 3 build/test and PostgreSQL; group 4 evidence). Group 1 may run as its own session before 5B to follow CLAUDE.md section 7 server order. |
| Environment class | Local macOS with Docker Compose (PostgreSQL with synthetic data); ForgeRuntime local or Docker backend for workspace operations; hosted CI. No Linux lab (isolation evidence from 4C). |

## Binding boundaries

- Never access the Hostinger KVM 4 / Coolify production VPS. No paid resources, public deployment, real secrets, real customer data or fabricated results.
- The PostgreSQL connector targets only disposable local databases with synthetic data in this phase; production databases are out of scope.
- No raw arbitrary shell through any connector. No evidence mutation or deletion tool for any AI agent, ever.

## 1. Objective and outcome

Deliver the remaining Phase 5 first-party MCP servers in CLAUDE.md section 7 order: **filesystem/workspace (scoped)**, then **test/build**, then **read-only PostgreSQL**, then **evidence/forensics** (AWS, Kubernetes and integrations follow in Phases 9 and 10). When 5C is done:

- `mcp-servers/filesystem` exposes read, list, search, stat, create, edit (with expected hash and diff), move and delete tools restricted to the run's workspace roots, with symlink and traversal protection enforced by the ForgeRuntime workspace API (`os.Root`) and re-checked by the server, atomic edits and reviewable diffs.
- `mcp-servers/build` runs only declared build and test targets (argv templates from a reviewed project manifest or recognized standard toolchains) as ForgeRuntime jobs, returns real exit status, duration, bounded output references and report-file artifacts; dependency installation is a separate, policy-gated target class.
- `mcp-servers/postgres` connects through a verified read-only role, runs single read-only statements in read-only transactions with timeouts and row and byte limits, masks classified columns, and rejects writes through layered controls.
- `mcp-servers/forensics` provides read-only, case-scoped evidence search, retrieval (redacted), timeline, custody and verification tools via the 3B evidence API, plus an export request tool that only creates a pending approval; no mutation or deletion tools.
- All four servers are pinned in the 5A registry with risk classes and pass gateway policy, schema validation and replay tests.

## 2. Dependency graph and repository prerequisites

```mermaid
flowchart LR
  A5["5A gateway and policy"] --> G1["Group 1: filesystem/workspace server"]
  R4["4A/4B workspace API and jobs"] --> G1
  G1 --> G2["Group 2: build/test connector"]
  G2 --> G3["Group 3: read-only PostgreSQL connector"]
  B3["3B evidence API"] --> G4["Group 4: evidence/forensics connector (read-only)"]
  F2C["2C verifier, redacted export"] -.-> G4
  G3 --> G4
  G4 --> GATE{"Phase 5 exit gate"}
  G2 --> T6D["6D ForgeTest parses reports"]
```

Verify before starting:

- 5A registry, pinning, risk classes and invocation pipeline on `main`.
- 4A workspace file API operations available (read, list, stat, create, edit with expected hash, delete; check whether move or rename exists in the Go version's `os.Root`; if not, implement move as copy plus delete within the root with hash checks, or add it in the runtime first).
- 4B job API (argv jobs, output artifacts, exit status).
- 3B evidence endpoints and the delegated-access mechanism (service identity with on-behalf-of context or token exchange) available; 2C verifier and export interfaces.
- Whether 5B is already merged (order decision recorded in `docs/planning/decisions.md`).

## 3. Mandatory reading

[CLAUDE.md](../CLAUDE.md) section 7 (server order; "Restrict filesystem roots and resolve symlinks"; "Write tools only after dedicated tests and approval policies"; "Evidence MCP defaults to read-only scoped queries and redacted exports; no evidence mutation/deletion tool for an AI agent"; "Database mutation is not a default capability"; "No raw arbitrary shell exposed through a privileged connector"), section 5 (tools paragraph: constrained paths, symlink and traversal protection, atomic edits, diff review; never weaken tests; distinguish failed, skipped, unavailable and passed), section 8 (privacy, evidence vault and investigation) and section 12; [SESSION-PROTOCOL.md](SESSION-PROTOCOL.md); [MODEL-STRATEGY.md](MODEL-STRATEGY.md); [docs/planning/current.md](../docs/planning/current.md); latest handoff; [Phase 5 overview](05-forgemcp-git-infrastructure.md); [5A](05a-policy-approval-mcp-gateway.md); [04a](04a-backend-contract-workspace-lifecycle.md); [04b](04b-forgeterminal-execution.md); [03b](03b-identity-authorization-evidence-api.md); [02c](02c-provenance-timeline-verifier.md); [docs/security/threat-model.md](../docs/security/threat-model.md); SRS MCP, TST, EVD, FOR, PRV sections.

## 4. Claude Code model and effort

| Item | Recommendation |
|---|---|
| Model | `opus` |
| Effort | `high` |
| Reason | Path safety, database read-only guarantees and evidence access are security-critical even though each server is moderate in size. |
| Lower-cost alternative | `sonnet` at `high` for the build/test connector's toolchain detection and fixtures once group 1 is merged. |
| Escalation triggers | Any escape in the filesystem corpus, any write succeeding through the PostgreSQL connector, or an evidence tool that returns out-of-case data: raise to `xhigh`; `fable` (`/model fable`) for a focused review if needed. |
| Start | `claude --model opus --effort high` or `/model opus`, `/effort high`. |

`opus` needs Claude Code v2.1.280+. Confirm in `/model`. [MODEL-STRATEGY.md](MODEL-STRATEGY.md) wins if newer.

## 5. Environment and tooling matrix

| Item | Environment | Notes |
|---|---|---|
| MCP servers (TypeScript, official SDK pinned by 5A) | macOS, CI | stdio servers launched by the gateway |
| Workspace operations | ForgeRuntime local backend (macOS) and Docker backend where available | Isolation evidence from 4C |
| ripgrep for search | Inside the workspace via ForgeRuntime job | Verify availability in run images; record version; MIT/Unlicense |
| SQL parsing (defense in depth) | macOS, CI | Candidates: a PostgreSQL-grammar parser binding (for example libpg_query bindings) or a pure TypeScript parser; verify license, maintenance and grammar coverage |
| PostgreSQL target | Docker Compose disposable instance with synthetic schema | Separate from the control-plane database; never production |
| Evidence API | 3B on local Docker Compose | Fixture-backed if 2B data unavailable (labeled) |

## 6. Scope and explicit exclusions

In scope: the four servers, their tool schemas, risk classes and registry pins; project manifest format for build targets; read-only role verification; masking; delegated evidence access; tests and fixtures.

Excluded: write tools for databases (needs explicit schema, scope, transaction and authorization design plus ADR; not in this phase); evidence mutation, deletion or direct export (never for agents); AWS, Kubernetes, Slack, Linear and Notion servers (Phases 9 and 10); parsing of test reports into structured results (6D ForgeTest consumes the artifacts produced here); semantic code search (6C ForgeIndex).

## 7. Architecture and module boundaries

```text
mcp-servers/filesystem/   # @agentforge/mcp-server-filesystem
  src/tools/{read,list,search,stat,create,edit,move,delete}.ts
  src/roots.ts            # workspace roots from the run assignment; client-declared roots validated, never trusted
  src/protected-paths.ts  # policy hints: .git/**, .env*, key files, CI workflows
  src/diff.ts             # unified diff artifacts for edits
mcp-servers/build/        # @agentforge/mcp-server-build
  src/manifest.ts         # reads and validates the project manifest
  src/detect.ts           # recognized toolchains -> argv templates (pnpm/npm scripts, pytest, go test, ctest, cargo later)
  src/tools/{list_targets,run_build,run_tests,install_dependencies}.ts
mcp-servers/postgres/     # @agentforge/mcp-server-postgres
  src/connections.ts      # registered connections, credentials via secret broker
  src/verify-readonly.ts  # role privilege verification at registration and connect
  src/tools/{list_schemas,describe_table,query,explain}.ts
  src/guard.ts            # single-statement and statement-kind checks
  src/mask.ts             # column classification masking
mcp-servers/forensics/    # @agentforge/mcp-server-forensics
  src/tools/{search,get,timeline,custody,verify,request_export}.ts
  src/client.ts           # 3B evidence API with delegated, case-scoped access
packages/contracts/mcp/   # tool schemas (pinned) and the project manifest schema
```

The filesystem and build servers never touch host paths; they call the ForgeRuntime broker for the run's workspace. The PostgreSQL server never connects to the control-plane database. The forensics server never connects to evidence storage directly; it calls the evidence API with the requesting principal's case scope.

Project manifest (proposed path `.agentforge/project.yaml` in the customer repository; record the final name in an ADR):

```yaml
version: 1
targets:
  build:   { argv: ["pnpm", "run", "build"], timeout_seconds: 600 }
  test:    { argv: ["pnpm", "run", "test", "--", "--reporter=junit", "--outputFile=reports/junit.xml"],
             reports: ["reports/junit.xml"], timeout_seconds: 900 }
  lint:    { argv: ["pnpm", "run", "lint"] }
install:
  argv: ["pnpm", "install", "--frozen-lockfile"]
  egress: ["registry.npmjs.org:443"]      # requires policy approval per run
```

Manifests are repository content and therefore untrusted: the server validates them against the schema, policy decides whether targets may run, and changes to the manifest within a run are treated as workspace edits subject to review.

## 8. Requirements

Map to FR-MCP-*, FR-TST-*, FR-EVD-*, FR-FOR-*, FR-SEC-*, FR-PRV-*, NFR-MCP-*.

Group 1: filesystem/workspace

| Local ID | Requirement |
|---|---|
| 5C-F01 | Roots come from the run's workspace assignment; client-declared roots are accepted only if they are equal to or inside assigned roots. |
| 5C-F02 | All paths are workspace-relative; the server rejects absolute paths, NUL bytes, `..` segments after normalization and overlong paths before calling the runtime; the runtime `os.Root` check is the authoritative control. |
| 5C-F03 | Reads and lists report symlinks as symlinks with their target only if the target resolves inside the root; writes through symlinks are denied (`SYMLINK_WRITE_DENIED`). |
| 5C-F04 | Edits require `expected_sha256` of the current content, apply atomically (temporary file, fsync, rename within the root), return the new hash and a unified diff artifact reference; mismatches fail with `EXPECTED_HASH_MISMATCH`. |
| 5C-F05 | Search runs ripgrep inside the workspace as a ForgeRuntime job with argv (`rg --json --max-count`, max file size, max results), respecting ignore files and excluding secret-pattern paths; results are bounded (default 200 matches, 256 KiB). |
| 5C-F06 | Protected paths: writes to `.git/**` denied (use Git tools); writes to CI workflow files, dependency lockfiles and the project manifest require approval by default; reads of `.env*`, private key files and credential files are denied by default policy. |
| 5C-F07 | Size limits: read 8 MiB, write 8 MiB per call by default; binary files returned as metadata plus digest unless explicitly requested and allowed. |
| 5C-F08 | Delete and move require `expected_sha256` and are `workspace_write` (delete of more than one file or directories requires approval by default). |

Group 2: build/test

| Local ID | Requirement |
|---|---|
| 5C-F09 | Only declared or detected targets run, as argv jobs; arbitrary command strings are rejected (`TARGET_NOT_DECLARED`). |
| 5C-F10 | Results include job ID, real exit code or signal, termination cause, duration, stdout and stderr artifact references with truncation flags, and report-file artifacts (for example JUnit XML, `go test -json` output, CTest JUnit output, coverage files) with SHA-256 digests. |
| 5C-F11 | The connector never reports a test as passed; it reports execution facts. Parsing and classification (passed, failed, skipped, errored, unavailable) belong to 6D. A zero exit code with no report produced is flagged `REPORT_MISSING`. |
| 5C-F12 | Dependency installation is a separate target class (`install`), `external_side_effect`, requiring a policy decision that also produces the egress policy for that job (4C proxy allowlist). |
| 5C-F13 | Timeouts per target with maximum from policy; cancellation propagates to ForgeTerminal. |

Group 3: read-only PostgreSQL

| Local ID | Requirement |
|---|---|
| 5C-F14 | Connections are registered by an administrator with environment class and data classification; credentials come from the secret broker; production-class connections are denied by default policy in this phase. |
| 5C-F15 | At registration and on every connect, verify the role is read-only: not superuser, no `CREATEROLE`, `CREATEDB`, `REPLICATION` or `BYPASSRLS`; no INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES or TRIGGER privileges on any table; no CREATE on schemas; membership in no role with write privileges. Fail registration otherwise. |
| 5C-F16 | Every query runs in `BEGIN READ ONLY` with `statement_timeout` (default 5 seconds), `lock_timeout` (1 second), `idle_in_transaction_session_timeout`, and is followed by `ROLLBACK`. |
| 5C-F17 | Defense in depth: exactly one statement; statement kind must be SELECT (without locking clauses or `INTO`) or EXPLAIN without ANALYZE; known side-effecting or unsafe functions (for example `pg_sleep` beyond the timeout, `set_config`, `dblink*`, `lo_*`, `pg_read_file`, `pg_terminate_backend`) are rejected by the guard; the read-only role remains the primary control. |
| 5C-F18 | Results: at most 1,000 rows and 1 MiB per call (configurable lower), fetched through a cursor; truncation flagged; classified columns masked per policy (for example email and name columns in synthetic fixtures). |
| 5C-F19 | Schema introspection tools return only objects the role can see. |

Group 4: evidence/forensics (read-only)

| Local ID | Requirement |
|---|---|
| 5C-F20 | Tools: `evidence.search`, `evidence.get` (redacted metadata, verification status, provenance confidence, coverage indicators), `case.timeline`, `case.custody`, `evidence.verify` (requests verification via 3B, which uses 2C), `evidence.request_export` (creates a pending export approval; never returns exported content). |
| 5C-F21 | Access is case-scoped and on behalf of the requesting human principal; the run must be in Forensics mode; tools are `evidence_read` risk class; every call produces an access record via 3B. |
| 5C-F22 | No tool can create, modify or delete evidence, cases, custody records or approvals; a test enumerates the server's tool list and fails on any non-read tool other than `evidence.request_export`. |
| 5C-F23 | Results carry evidence IDs and provenance labels (`observed`, `corroborated`, `inferred`, `unknown`) unchanged, so downstream AI summaries must cite evidence IDs and cannot upgrade confidence. |

Nonfunctional:

| Local ID | Target |
|---|---|
| 5C-N01 | Filesystem escape corpus (reuse the 4A corpus of at least 50 cases plus MCP-specific cases such as root redeclaration and URI forms) rejected 100 percent through the gateway. |
| 5C-N02 | Concurrent edit test: two edits with the same `expected_sha256` result in exactly one success. |
| 5C-N03 | Build connector returns real exit codes for passing, failing, crashing (signal) and timing-out fixture targets; zero fabricated statuses. |
| 5C-N04 | Read-only corpus of at least 30 statements (INSERT, UPDATE, DELETE, MERGE, TRUNCATE, COPY including `TO PROGRAM`, CREATE, ALTER, DROP, GRANT, `SELECT ... FOR UPDATE`, `SELECT ... INTO`, data-modifying CTE, multi-statement strings, `EXPLAIN ANALYZE` of a DELETE, `DO` blocks, `CALL`, `SET ROLE`, `LISTEN`, `NOTIFY`, `PREPARE`, `lo_import`, `set_config`, long `pg_sleep`) is rejected or fails without effect 100 percent; a checksum of the target database before and after is identical. |
| 5C-N05 | Query p95 under 200 ms for simple SELECTs on a 100,000-row synthetic table (local, measured). |
| 5C-N06 | Evidence tools return zero records outside the case scope across a cross-case and cross-tenant test set. |

## 9. Contracts, domain model, serialization and versioning

- Tool schemas for all four servers in `packages/contracts/mcp/`, pinned in the 5A registry with risk classes: filesystem reads `read_only`, writes `workspace_write`; build and test `process_exec`, install `external_side_effect`; PostgreSQL `read_only` with data classification obligations; evidence `evidence_read`, export request `external_side_effect` (approval).
- Project manifest schema `project-manifest.v1.schema.json`.
- Database tables (`mcp` schema): `pg_connections(id, tenant_id, name, environment_class, classification, secret_ref, verified_readonly_at, status)`, `pg_column_classifications(connection_id, schema, table, column, class)`.
- Result envelopes reuse 5A `ToolResult` with untrusted markers and digests.
- Versioning: schema changes create new tool versions and require re-pinning.

## 10. Security, privacy and trust boundaries

| STRIDE | Threat | Control and test |
|---|---|---|
| Spoofing | Client declares extra roots | Roots from assignment only; test |
| Tampering | Path traversal, symlink swap, lost update | `os.Root`, no-follow writes, expected hash, atomic rename; 5C-N01, N02 |
| Tampering | Writes through the database connector | Verified read-only role, read-only transaction, guard; 5C-N04 with checksum |
| Tampering | Evidence modification by AI | No mutating tools; enumeration test |
| Repudiation | Disputed file edit or query | Invocation records with digests, diffs, decision IDs; evidence access records |
| Information disclosure | Secrets read from `.env` or keys | Default-deny protected reads; redaction; tests |
| Information disclosure | Personal data in query results | Column masking, row and byte limits, classification obligations |
| Information disclosure | Out-of-case evidence | Case scope through 3B; 5C-N06 |
| Denial of service | Huge searches, long queries, runaway builds | Bounded results, timeouts, ForgeTerminal limits |
| Elevation | Manifest injects arbitrary commands | Manifest validated; targets still policy-gated; argv only; install separately approved |

## 11. Evidence, audit and forensic impacts

File edits produce before and after hashes and diff artifacts; builds and tests produce exit statuses and report digests; database queries produce statement digests, row counts and truncation flags (not result content by default); evidence tool use produces access records. These link through invocation and run IDs to the evidence graph. The forensics server is a consumer of evidence and must preserve uncertainty labels.

## 12. Ordered implementation steps

Group 1 (may be its own session before 5B):
1. Inspect prerequisites; record the chosen order in `docs/planning/decisions.md`.
2. Implement filesystem tool schemas, roots handling, protected-path hints, runtime calls, diff artifacts.
3. Run the escape corpus and concurrency tests through the gateway; pin tools; merge.

Group 2:
4. Define the project manifest schema (ADR for file name and semantics); implement detection for pnpm/npm, pytest, `go test`, CTest; implement targets as runtime jobs; fixture repositories with passing, failing, crashing, timing-out tests; report artifact capture.

Group 3:
5. Add a disposable synthetic PostgreSQL service profile to compose (separate from the control-plane database) with a fixture schema, a read-only role and a deliberately misconfigured writable role for negative registration tests.
6. Implement registration verification, connection handling, guard, masking, tools; run the read-only corpus with database checksum comparison.

Group 4:
7. Implement the forensics server against 3B with delegated case-scoped access; mode enforcement; enumeration test; cross-case tests; fixture-backed and live (if 2B merged) runs.

All groups:
8. CI, docs, traceability; open PR per group or one PR for the slice as sessions allow.

## 13. Error handling, retries, idempotency, concurrency, performance and recovery

- File operations are idempotent through expected hashes; retries after timeouts first read the current hash.
- Build jobs: idempotency key per invocation; a retried invocation returns the existing job; never starts a second build automatically after an unknown outcome.
- Database: connection pool per registered connection (maximum 2 connections each by default), circuit breaker on repeated failures; timeouts surfaced as `TIMEOUT`.
- Evidence: 3B unavailability returns `SERVER_UNAVAILABLE`; no cached evidence served without an access record.

## 14. Test plan

| Level | Tests | Label |
|---|---|---|
| Unit | Path pre-validation, manifest validation, detection, guard statement classification, masking, tool list enumeration | macOS, CI |
| Integration | Filesystem through gateway and runtime local backend; build fixtures through ForgeTerminal; PostgreSQL corpus against disposable database; evidence tools against 3B | macOS with Docker Compose, CI |
| Security | 5C-N01, N02, N04, N06; secret-file reads denied; manifest injection attempts | macOS, CI |
| Performance | 5C-N05 | macOS, measured |
| Isolation | Group 1 and 2 runs on the Docker backend in the lab are optional and labeled; not required for acceptance | Lab (optional) |

## 15. Reproducible commands (placeholders until code exists)

```bash
pnpm install --frozen-lockfile
docker compose -f infrastructure/docker/compose.dev.yaml up -d postgres nats
docker compose -f infrastructure/docker/compose.dev.yaml --profile mcp-fixtures up -d pg-fixture
pnpm --filter @agentforge/mcp-server-filesystem test
pnpm --filter @agentforge/mcp-server-filesystem test:escape
pnpm --filter @agentforge/mcp-server-build test
pnpm --filter @agentforge/mcp-server-postgres test
pnpm --filter @agentforge/mcp-server-postgres test:readonly-corpus
pnpm --filter @agentforge/mcp-server-forensics test -- --store=fixture
pnpm check
docker compose -f infrastructure/docker/compose.dev.yaml --profile mcp-fixtures down -v
```

## 16. CI, documentation and traceability updates

CI jobs per server; escape, read-only and enumeration suites required. Docs: `docs/architecture/module-map.md`, `docs/security/threat-model.md`, `docs/api/conventions.md` (tool error codes if extended), `DEVELOPMENT.md` (fixture database), `docs/traceability/matrix.md`, `THIRD_PARTY_NOTICES.md` (ripgrep in images, SQL parser), `CHANGELOG.md`, ADRs (manifest, read-only verification), planning records including the server order actually used.

## 17. Acceptance criteria and definition of done

- [ ] 5C-F01 to 5C-F23 implemented with tests; 5C-N01 to 5C-N06 measured.
- [ ] Escape corpus, concurrency, read-only corpus (with unchanged database checksum) and out-of-case suites pass.
- [ ] Forensics server tool list contains no mutating tools (enumeration test).
- [ ] All tools pinned in the registry with risk classes; replay and drift tests from 5A pass for these servers.
- [ ] Server build order recorded; docs, ADRs, traceability updated; CI green; PR(s) merged or blockers reported.

## 18. Review, rollback and known limitations

Review focus: root derivation, protected-path policy defaults, guard completeness versus role verification, masking coverage, delegated access scoping. Rollback: revert PRs; unpin servers in the registry. Known limitations: SQL guard is defense in depth only; manifest detection covers a limited set of toolchains initially; evidence export depends on 2C; search relies on ripgrep being present in run images.

## 19. Owner decisions to surface

Project manifest file name and location (proposal `.agentforge/project.yaml`; to be decided, owner via ADR); default protected-path list; whether non-production database connections may be registered by project admins or only organization admins (to be decided, owner).

## 20. Git delivery

Branches `feat/mcp-filesystem-server` (group 1, if separate) and `feat/mcp-connectors`. Delivery policy: inspect actual diff, target, head SHA, reviews, conflicts and CI for that revision; run checks; prefer squash; verify the merge and record its SHA. No force-push, history rewrite, self-approval, protection bypass or weakened checks; if blocked, leave open and report. Never report a pending PR as merged. Stop at the 5C boundary (or at the group 1 boundary when run separately before 5B).

## 21. Completion and handoff report

`docs/planning/handoffs/<YYYY-MM-DD>-phase-5c-connectors.md` (or `-phase-5c-group1-filesystem.md`) from [TEMPLATE.md](../docs/planning/handoffs/TEMPLATE.md); update [current.md](../docs/planning/current.md) and [implementation-status.md](../docs/planning/implementation-status.md). Include groups completed, server order used, corpus sizes and results, database checksums, fixture versus live evidence labels, owner decisions, PR URLs and merge SHAs, and the next step ([5B](05b-git-github-app.md) if group 1 ran first, otherwise the [Phase 5 gate session](05-forgemcp-git-infrastructure.md)).

## 22. Session start instruction

> Read CLAUDE.md, prompts/SESSION-PROTOCOL.md, docs/planning/current.md, the latest handoff, prompts/05-forgemcp-git-infrastructure.md and prompts/05c-build-database-evidence-connectors.md completely. Execute only 5C in CLAUDE.md section 7 server order (filesystem/workspace with symlink and traversal protection, then build/test, then read-only PostgreSQL, then read-only evidence with redacted export requests), or only group 1 if I say so, validate and document actual results, merge eligible in-scope PRs under the delivery policy, report results and stop at the 5C boundary. No Coolify VPS access, paid resources, public deployment, real secrets or real customer data.
