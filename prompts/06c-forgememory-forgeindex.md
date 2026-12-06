# 6C: ForgeMemory and ForgeIndex

| Field | Value |
|---|---|
| ID | 6C |
| Title | ForgeMemory (durable notes, plans, checkpoints, bounded summaries, scratchpad, tenant-scoped retrieval) and ForgeIndex (revision-aware repository and symbol index with ripgrep, Tree-sitter and LSP adapters, secret exclusion) plus the context service |
| Status | **Planned** |
| Owner | Daniel Amoako Kodua (product owner), J-Wise Tech Solutions |
| Revision | 1.0, 2026-12-06 (aligned with CLAUDE.md Revision 2.0) |
| Parent phase | [Phase 6 overview and exit gate](06-forgecore-ai-agents.md) |
| Prerequisites | 6B merged (harness, checkpoints contract, tool registry); 6A merged (model gateway for summaries); 5C filesystem server merged (read, search via ripgrep, protected paths); 4B merged (jobs for indexer execution). |
| Estimated sessions | 2 to 3 (1: ForgeMemory schema, notes, plans, scratchpad, retrieval; 2: ForgeIndex extraction jobs, storage, incremental updates, secret exclusion, search tools; 3 if needed: context service, summaries, LSP adapter, performance) |
| Environment class | Local macOS with Docker Compose and the ForgeRuntime local backend; hosted CI with mocked providers. No Linux lab. |

## Binding boundaries

- Never access the Hostinger KVM 4 / Coolify production VPS. No paid resources, public deployment, real secrets in Git or fabricated results.
- Mocked model providers for summaries in all automated tests; live calls only with Daniel's authorization and a spending cap.
- Index only authorized workspace content for the run's tenant and project; never index host paths, other tenants' repositories or excluded secret paths.
- The scratchpad holds explicit engineering notes and outputs, not private chain-of-thought, and is never committed to the customer's Git by default.
- Embeddings and pgvector are not introduced in this slice unless an ADR shows measured need and policy for sending content to an embedding provider.

## 1. Objective and outcome

When 6C is done:

- **ForgeMemory** (`forge_memory`, Python, PostgreSQL `memory` schema) stores durable, tenant-scoped records: structured engineering notes, versioned plans, checkpoints (extended from 6B), bounded context summaries (labeled as model-generated, with source ranges and hashes) and scratchpad entries; it supports keyword retrieval with PostgreSQL full-text search, scoped by tenant, project and run, with access checks and retention classes.
- **ForgeIndex** (`forge_index`, Python, `index` schema) maintains a revision-aware index of repository files and symbols keyed by (repository, commit, path, blob SHA). Extraction runs inside the run's workspace as bounded ForgeRuntime jobs (ripgrep and a Tree-sitter-based extractor), never by parsing untrusted repository content inside the harness process. Indexing is incremental by blob, respects ignore rules and exclusions, and stores metadata and symbols, not file content; content is fetched on demand through the filesystem server at a recorded revision.
- An **LSP adapter** interface exists with at least one implementation chosen by ADR (capability-reported), and other languages report `not_available`.
- A **context service** assembles each model turn's context within a token budget from the system template, task, plan, pinned notes, recent transcript, summaries and retrieved code, and records a `ContextManifest` (items, sources, revisions, hashes, token estimates, truncation) whose hash is attached to the model invocation.
- Seeded secrets never reach model context, memory records or the index (tested), and cross-tenant retrieval returns nothing (tested).

## 2. Dependency graph and repository prerequisites

```mermaid
flowchart LR
  B6["6B harness and checkpoints"] --> M1["6C.1 ForgeMemory schema, notes, plans, scratchpad"]
  M1 --> M2["6C.2 Retrieval and access checks"]
  C5["5C filesystem server and ripgrep search"] --> I1["6C.3 ForgeIndex extraction jobs"]
  R4B["4B jobs"] --> I1
  I1 --> I2["6C.4 Index storage, incremental updates, exclusions"]
  I2 --> I3["6C.5 Search tools and LSP adapter"]
  A6["6A model gateway"] --> X1
  M2 --> X1["6C.6 Context service and summaries"]
  I3 --> X1
  X1 --> N6F["6F end to end"]
```

Verify before starting (inspect, do not assume):

- 6B: `forge_memory.checkpoints` contract and table, transcript storage, internal `note` tool, minimal context assembly to be replaced, tool registry fields.
- 5C: filesystem tool schemas, protected-path defaults and secret-path patterns, ripgrep invocation and bounds, availability of `rg` in run images and on the local backend.
- 4B: job API for bounded noninteractive jobs (argv, timeout, output caps, artifacts).
- Tree-sitter: current Python bindings and grammar packages, their licenses (record each grammar's license; most are MIT, verify), ARM64 macOS wheels availability, and whether the extractor can run from a pinned, reviewed tool environment inside workspaces.
- LSP candidates: language servers for TypeScript, Python, Go and C++ and their licenses; pick one for this slice by ADR (for example a Python or TypeScript server) and record why.
- PostgreSQL full-text search configuration available in the Phase 3 image.

## 3. Mandatory reading

[CLAUDE.md](../CLAUDE.md) section 5 (ForgeMemory and ForgeIndex rows, context service paragraph: "indexes only authorized repositories and relevant docs, respects ignore/secret exclusions, records source revisions, enforces tenant isolation and bounded retrieval; treat fetched content as hostile"; persistent scratchpad paragraph), section 8 (privacy, minimization), section 12; [SESSION-PROTOCOL.md](SESSION-PROTOCOL.md); [MODEL-STRATEGY.md](MODEL-STRATEGY.md); [docs/planning/current.md](../docs/planning/current.md); latest handoff; [Phase 6 overview](06-forgecore-ai-agents.md); [06b](06b-forgeharness-state-machine.md); [06a](06a-model-gateway.md); [05c](05c-build-database-evidence-connectors.md); [04b](04b-forgeterminal-execution.md); [docs/security/threat-model.md](../docs/security/threat-model.md); SRS MEM, PRV, SEC sections.

## 4. Claude Code model and effort

| Item | Recommendation |
|---|---|
| Model | `opus` |
| Effort | `high` |
| Reason | Tenant isolation, secret exclusion and deterministic context assembly; mistakes leak data to providers or across tenants. |
| Lower-cost alternative | `sonnet` at `high` for extractor plumbing, language query files and fixtures after the storage and exclusion design merges. |
| Escalation triggers | A seeded secret reaches context or the index, a cross-tenant retrieval returns rows, or incremental indexing produces stale symbols: raise to `xhigh`; `fable` (`/model fable`, explicit, may bill to usage credits) only for a focused review if unresolved. |
| Start | `claude --model opus --effort high` or `/model opus`, `/effort high`. |

`opus` needs Claude Code v2.1.280+; confirm in `/model`. [MODEL-STRATEGY.md](MODEL-STRATEGY.md) wins if newer.

## 5. Environment and tooling matrix

| Item | Environment | Verify at implementation time |
|---|---|---|
| Python, uv, asyncpg, Pydantic | macOS, CI | From 6A/6B |
| PostgreSQL full-text search | Docker Compose, CI | Configuration and index type (GIN) |
| ripgrep | Workspace (local backend, run images) | Version; MIT or Unlicense; present in images (5C) |
| Tree-sitter bindings and grammars | Workspace tool environment | Exact versions, licenses per grammar, wheel availability for macOS ARM64 and Linux |
| Language server (one, per ADR) | Workspace | Version, license, memory footprint (budget 300 MiB) |
| Linux lab | Not used | Not applicable |

The indexer tool environment is a pinned, reviewed Python environment provisioned into workspaces by the runtime (local backend: a dedicated virtual environment outside the repository; Docker backend: included in the run image). Never install it into the customer repository.

## 6. Scope and explicit exclusions

In scope: `memory` schema (notes, plans, checkpoints extension, summaries, scratchpad index), memory tools for the agent (`note_add`, `note_search`, `plan_get`), retrieval with full-text search and filters; `index` schema; `forge-indexer` extractor run as a workspace job; incremental indexing by Git diff and working-tree status; exclusions; agent tools `symbol_search`, `file_outline`, `find_references` (LSP when available); the context service and `ContextManifest`; summaries through 6A; tests and fixtures.

Excluded: embeddings and vector search (ADR later, with measured need and provider policy); cross-repository organization-wide search; indexing of non-repository documentation sources beyond files in the workspace (later phases may add approved docs sources); UI (Phase 11); artifacts versioning (7A); any write tool to repositories (5C owns edits).

## 7. Architecture and module boundaries

```text
services/agent-orchestrator/src/
  forge_memory/
    checkpoints.py              # from 6B; extended with summary references
    notes.py                    # Note model, kinds, lifecycle (active, superseded, archived)
    plans.py                    # versioned plan documents
    summaries.py                # ContextSummary records (model-generated, labeled)
    scratchpad.py               # scratchpad entries and file references
    retrieval.py                # full-text search with tenant/project/run scope
    migrations/                 # `memory` schema
  forge_index/
    extractor/                  # code shipped into the workspace tool environment
      forge_indexer.py          # CLI: reads file list from stdin, emits bounded NDJSON (files, symbols)
      queries/                  # Tree-sitter query files per language (definitions, containers)
    ingest.py                   # validates NDJSON, writes index rows
    incremental.py              # computes changed blobs from git diff and status
    exclusions.py               # path and content exclusion rules (shared with redaction)
    lsp/
      adapter.py                # LspAdapter protocol: definition, references, diagnostics, capabilities
      <server>_adapter.py       # one implementation chosen by ADR
    tools.py                    # symbol_search, file_outline, find_references
    migrations/                 # `index` schema
  forge_harness/context/
    service.py                  # ContextService: assembles items within budget
    manifest.py                 # ContextManifest model and hashing
    templates/                  # summary prompt templates, versioned
packages/contracts/memory/
  note.v1.schema.json
  context-manifest.v1.schema.json
packages/contracts/index/
  indexer-output.v1.schema.json
```

Data flow for indexing: harness requests `index.refresh(run)` -> computes the file list to (re)index with `git ls-files -z` and `git diff --name-status -z <indexed_commit> <head>` plus `git status --porcelain=v2 -z` executed as workspace jobs -> applies path exclusions -> launches `forge-indexer` as a bounded job with the file list on stdin -> ingests validated NDJSON into `index` rows keyed by blob SHA (reusing existing rows for unchanged blobs).

Content flow for retrieval: tools return symbols and locations; file content for context is fetched through the 5C filesystem `read` tool at the recorded revision with line ranges, passes redaction, and is wrapped as untrusted content.

Dependency direction: the context service depends on memory, index and the 6A gateway (for summaries); the harness depends on the context service. Memory and index do not depend on the harness loop.

## 8. Requirements

Map to FR-MEM-*, NFR-MEM-*, FR-PRV-*, FR-SEC-*.

Functional (ForgeMemory):

| Local ID | Requirement |
|---|---|
| 6C-F01 | Notes: kinds `decision`, `finding`, `convention`, `risk`, `todo`, `question`; fields: title (at most 200 characters), body (at most 8 KiB after redaction), scope (tenant, project, optional task and run), source references (file and line range at commit SHA, tool invocation ID, URL for fetched docs), author (`agent` with run ID or `user` with principal ID), status (`active`, `superseded`, `archived`), `superseded_by`, redaction policy version and counts, retention class, timestamps. |
| 6C-F02 | Agent-created notes are labeled `agent_authored` and cannot be marked as verified facts; users can promote or archive them (audited). |
| 6C-F03 | Plans: versioned documents per run; each revision immutable with items (ID, text, status `pending`, `in_progress`, `done`, `blocked`, `dropped`, related requirement IDs, evidence refs); the current revision pointer moves forward only. |
| 6C-F04 | Summaries: created when the transcript for the next turn would exceed the configured fraction of the context budget (default 60 percent); each summary covers a contiguous transcript range, stores source message hashes, the producing model invocation ID and template version, and is labeled `model_generated_summary`; original messages are retained per retention policy, not deleted. |
| 6C-F05 | Scratchpad: per run, a workspace directory (default `.agentforge/scratch/`) excluded from Git through `.git/info/exclude` set by the runtime at workspace creation (not by editing `.gitignore`); entries (temporary scripts, experiment outputs) are registered in `memory.scratchpad_entries` with path, digest and size; Git tools in 6F refuse to stage scratchpad paths. |
| 6C-F06 | Retrieval: `note_search(query, filters)` uses PostgreSQL full-text search over title and body with tenant and project scope enforced by RLS and explicit predicates; results bounded (default 20, at most 8 KiB each); ranking deterministic for equal scores (tie-break by ID). |
| 6C-F07 | Access: memory records readable only by principals with project access (3B matrix) and by the run's worker identity for its own tenant and project; cross-tenant IDs return `NOT_FOUND`. |
| 6C-F08 | Retention: classes `run_ephemeral` (deleted after run retention period), `project` (kept until archived), `evidence_linked` (kept per evidence policy); deletion respects legal hold flags from Phase 2 custody where linked. |

Functional (ForgeIndex):

| Local ID | Requirement |
|---|---|
| 6C-F09 | Index keys: repository ID, commit SHA, path, blob SHA; file rows record language, size, binary flag, generated or vendored flag, exclusion reason (if excluded), and extractor version. Excluded files are recorded with reason but no symbols. |
| 6C-F10 | Symbols: name, kind (`function`, `method`, `class`, `interface`, `type`, `enum`, `variable`, `constant`, `module`, `test`), range (start and end line and column), container name, signature line digest, language; no file content stored in the index. |
| 6C-F11 | Languages for initial extraction: TypeScript and JavaScript, Python, Go, C and C++ (grammar availability verified); others indexed as files without symbols and reported as `symbols_not_supported`. |
| 6C-F12 | Extraction runs only as a workspace job via ForgeRuntime with argv, timeout (default 120 s per batch), output cap (default 16 MiB NDJSON per batch), batches of at most 500 files, and file size limit (default 1 MiB per file). Malformed or oversized output fails the batch with `INDEXER_OUTPUT_INVALID`; partial batches are not ingested. |
| 6C-F13 | Incremental: re-index only blobs not already indexed for this repository; working-tree changes are indexed under a synthetic revision key `worktree:<digest>` tied to the run, superseded on commit. |
| 6C-F14 | Exclusions: Git ignore rules; 5C protected and secret-path patterns (for example `.env*`, private key and certificate files, credential files, package manager auth files); paths listed in the project manifest's exclusion section (if the 5C schema provides one; otherwise add an optional field through an ADR); binary files; files above the size limit; directories marked vendored or generated by configuration. The same exclusion function is used by the context service and by redaction. |
| 6C-F15 | Content secret scan: snippets fetched for context are scanned for high-confidence secret patterns and known secret values; matches are redacted before inclusion and counted in the manifest. |
| 6C-F16 | Agent tools: `symbol_search(name or pattern, kind?, path_glob?)` bounded to 100 results; `file_outline(path)` from the index at the current revision; `find_references(symbol at location)` through LSP when available, else `NOT_AVAILABLE` with the capability report; `code_search` remains the 5C ripgrep tool. |
| 6C-F17 | LSP adapter: starts the chosen language server as a long-lived workspace job with stdio JSON-RPC bridged by the runtime, with memory and time limits, initialization bounded to 60 s, and a capability report (`available`, `missing`, `unsupported`, `not_verified`); shuts down with the run. |

Functional (context service):

| Local ID | Requirement |
|---|---|
| 6C-F18 | Assembly order and budgets: system template (fixed), mode and policy summary, task statement, current plan, pinned notes, latest summaries, recent transcript messages (newest first until budget), retrieved code and notes (bounded share, default 30 percent of the input budget), tool results already in the transcript. Truncation is explicit and recorded. |
| 6C-F19 | `ContextManifest`: ordered items with kind, source reference (message ordinal, note ID, file path and line range at commit, summary ID), content SHA-256, token estimate, truncated flag and redaction counts; the manifest hash (RFC 8785 JSON, domain `agentforge/context-manifest/v1`) is included in the 6A request metadata and invocation record. |
| 6C-F20 | Determinism: identical inputs (same records and revisions) produce an identical manifest and manifest hash. |
| 6C-F21 | Untrusted wrapping: repository content, tool outputs, fetched pages and agent-authored notes are inserted inside labeled untrusted envelopes; only templates authored by AgentForge maintainers and the human task statement are presented as instructions. |

Nonfunctional:

| Local ID | Target |
|---|---|
| 6C-N01 | Full index of the synthetic medium repository fixture (about 2,000 files across the five language families, generated deterministically) completes within 120 s on the Mac local backend; measured and recorded. |
| 6C-N02 | Incremental re-index after a one-file change completes within 5 s (median of 20 runs). |
| 6C-N03 | `symbol_search` and `note_search` p95 under 200 ms with 100,000 symbol rows and 10,000 notes (measured). |
| 6C-N04 | Secret exclusion: 100 percent of seeded canaries (at least 40, in excluded paths, in allowed source files and in tool outputs) absent from index rows, memory records, context manifests and mock-received model requests. |
| 6C-N05 | Cross-tenant isolation: 0 rows returned across all memory and index queries in a two-tenant fixture (all query paths enumerated in a test). |
| 6C-N06 | Determinism: 100 repeated context assemblies over fixed fixtures produce identical manifest hashes. |
| 6C-N07 | Extractor robustness: fuzzed and adversarial source files (deep nesting, huge lines, invalid UTF-8, grammar edge cases) never crash the harness; worst case a batch fails within its timeout with a recorded error. |

## 9. Contracts, domain model, serialization and versioning

Indexer output (`indexer-output.v1.schema.json`), one JSON object per line:

```json
{"type":"file","path":"src/inventory/stock.ts","blob":"<sha1-or-sha256 per repo format>","lang":"typescript","size":2048,"binary":false,"excluded":null,"extractor":"forge-indexer/1"}
{"type":"symbol","path":"src/inventory/stock.ts","blob":"<blob>","name":"reserveStock","kind":"function","range":[12,0,40,1],"container":null,"sig_digest":"<sha256>"}
{"type":"batch_end","files":1,"symbols":1,"errors":[]}
```

Schema sketch (`index` and `memory`, RLS by tenant):

```sql
create table index.files (tenant_id uuid not null, repository_id uuid not null, blob_sha text not null,
  language text, size_bytes int not null, is_binary boolean not null, exclusion_reason text,
  extractor_version text not null, primary key (tenant_id, repository_id, blob_sha));
create table index.revision_paths (tenant_id uuid not null, repository_id uuid not null,
  revision text not null, path text not null, blob_sha text not null,
  primary key (tenant_id, repository_id, revision, path));
create table index.symbols (tenant_id uuid not null, repository_id uuid not null, blob_sha text not null,
  ordinal int not null, name text not null, kind text not null, start_line int not null, start_col int not null,
  end_line int not null, end_col int not null, container text, sig_digest text not null,
  primary key (tenant_id, repository_id, blob_sha, ordinal));
create index on index.symbols (tenant_id, repository_id, name);
create table memory.notes (id uuid primary key, tenant_id uuid not null, project_id uuid not null,
  task_id uuid, run_id uuid, kind text not null, title text not null, body text not null,
  source_refs jsonb not null, author jsonb not null, status text not null, superseded_by uuid,
  retention_class text not null, redaction jsonb not null, search tsvector not null,
  created_at timestamptz not null);
create table memory.plans (run_id uuid not null, revision int not null, tenant_id uuid not null,
  items jsonb not null, created_by jsonb not null, created_at timestamptz not null,
  primary key (run_id, revision));
create table memory.summaries (id uuid primary key, tenant_id uuid not null, run_id uuid not null,
  from_ordinal int not null, to_ordinal int not null, text text not null, source_hashes jsonb not null,
  model_invocation_id uuid not null, template_version text not null, created_at timestamptz not null);
create table memory.scratchpad_entries (id uuid primary key, tenant_id uuid not null, run_id uuid not null,
  path text not null, sha256 text not null, size_bytes bigint not null, created_at timestamptz not null);
```

Blob identity follows the repository's Git object format (SHA-1 or SHA-256); store the format with the repository record. Versioning: extractor version is recorded per file; changing query files or extractor logic bumps the version and triggers re-extraction lazily (rows with old versions are refreshed on next access or in a background job). Schemas evolve additively within v1.

## 10. Security, privacy and trust boundaries

| STRIDE | Threat | Control |
|---|---|---|
| Spoofing | Indexer output claims files or tenants it was not given | Ingest validates every path against the submitted file list and the run's repository; tenant and repository IDs come from the run, never from output |
| Tampering | Malicious repository content exploits a parser | Parsing only inside the workspace job sandbox (Docker backend isolation in production paths; local backend is trusted execution and labeled); output schema validation and size caps |
| Repudiation | Unclear context sent to a model | ContextManifest hash in invocation records |
| Information disclosure | Secrets indexed or sent to providers | Shared exclusion rules, content secret scan, redaction, canary tests (6C-N04) |
| Information disclosure | Cross-tenant memory or index retrieval | RLS, explicit predicates, enumerated query tests (6C-N05) |
| Denial of service | Huge repositories or pathological files | Batch limits, file size limits, timeouts, per-run indexing budget |
| Elevation | Agent-authored notes treated as instructions in later runs | Untrusted envelope for notes; `agent_authored` label; only maintainer templates and the human task are instructions |

Privacy: memory stores explicit notes and summaries, not hidden reasoning. Summaries are model output and may be wrong; they are labeled and never treated as evidence of facts.

## 11. Evidence, audit and forensic impacts

Context manifests (hashes, sources and revisions) make each model turn's inputs reconstructable by reference without storing all content in evidence. Index refresh jobs produce runtime job records (4B). Note creation, promotion and archival are audited. Summaries reference the model invocation that produced them. Evidence records link `context_manifest_hash` to `model_invocation_id`, enabling an investigator to see which repository revision and which notes were in scope.

## 12. Ordered implementation steps

1. Inspect prerequisites; record Tree-sitter, grammar and language server versions and licenses; plan.
2. ADRs: indexer execution inside workspaces; blob-keyed storage; exclusion rule source of truth; LSP server choice; no embeddings in Phase 6 (criteria for later adoption); scratchpad location and Git exclusion approach.
3. Implement `memory` migrations, notes, plans, summaries, scratchpad entries, retrieval and agent tools; tests including RLS.
4. Implement `forge-indexer` extractor with query files; package it into the workspace tool environment for the local backend and document the run-image addition for the Docker backend.
5. Implement ingest, incremental computation, exclusions and the content secret scan; canary fixtures.
6. Implement index tools; implement the chosen LSP adapter with capability reporting.
7. Implement the context service and manifest; replace 6B minimal assembly; summaries through 6A with mock scripts.
8. Generate synthetic fixtures (medium repository generator, adversarial files, two-tenant dataset); run NFR measurements.
9. Docs, traceability, notices, changelog; open PR.

## 13. Error handling, retries, idempotency, concurrency, performance and recovery

- Index refresh is idempotent by (repository, revision) and blob; concurrent refreshes for the same run are serialized by an advisory lock keyed by run and repository.
- A failed batch is retried once with half the batch size; persistent failure marks affected files `extraction_failed` and continues (the run is not failed because of indexing).
- LSP crashes: restart once with backoff; afterwards report `not_available` for the run.
- Summarization failure (provider error, budget): fall back to truncation with an explicit `summary_unavailable` marker in the manifest; never silently drop context without recording it.
- Memory writes from the harness occur within step transactions where they relate to a step (note creation is part of the `note_add` tool step), keeping reconciliation simple (`idempotent_write` by note idempotency key).

## 14. Test plan

| Level | Tests | Label |
|---|---|---|
| Unit | Note validation and bounds, plan revisioning, retrieval ranking tie-breaks, exclusion rules, manifest hashing, budget allocation in context assembly | macOS, CI |
| Integration | Memory RLS and access checks, full-text search, index ingest from recorded extractor output, incremental updates over fixture commit sequences | Docker Compose, CI |
| Workspace jobs | Extractor runs on fixtures through the local backend; batch limits, timeouts, malformed output rejection | Local backend (trusted execution), CI where runtime is available |
| Security | 6C-N04 canaries, 6C-N05 two-tenant enumeration, adversarial indexer output (paths outside list, foreign tenant IDs), agent-authored note injection fixture | macOS, CI |
| Fuzz | Extractor with adversarial files (6C-N07); NDJSON ingest parser with property-based inputs | macOS, CI |
| Performance | 6C-N01 to 6C-N03, 6C-N06 | macOS, recorded |
| LSP | Capability report, definition and references on a fixture, crash and restart | Local backend |

Fixture provenance: the synthetic repositories are generated by a committed script with a fixed seed; any recorded extractor output used in integration tests is generated by actually running the extractor and labeled with its version.

## 15. Reproducible commands (placeholders until code exists)

```bash
uv sync --frozen
uv run pytest services/agent-orchestrator/tests/memory services/agent-orchestrator/tests/index -m "not live_provider"
docker compose -f infrastructure/docker/compose.dev.yaml up -d postgres nats
uv run pytest services/agent-orchestrator/tests/integration -k "memory or index or context"
uv run python tests/fixtures/synthetic-repos/generate_medium_repo.py --seed 6 --out <tmp-dir>
uv run forge-index refresh --run <run-id>          # development helper against the local backend
uv run pytest services/agent-orchestrator/tests/perf -m perf --benchmark-json <tmp-dir>/perf.json
```

## 16. CI, documentation and traceability updates

CI: memory, index and context unit and integration jobs; extractor fuzz job (bounded time); performance jobs run locally and recorded (CI only checks they execute). Docs: `docs/architecture/module-map.md`, `docs/security/threat-model.md` (indexer sandboxing, secret exclusion, note injection), `docs/api/conventions.md` (memory tool schemas if exposed), `DEVELOPMENT.md` (indexer tool environment), `docs/traceability/matrix.md` (FR-MEM-*), `THIRD_PARTY_NOTICES.md` (Tree-sitter, grammars, language server), `CHANGELOG.md`, ADRs, planning records.

## 17. Acceptance criteria and definition of done

- [ ] 6C-F01 to 6C-F21 implemented with tests; 6C-N01 to 6C-N07 measured and recorded with actual results.
- [ ] Indexer never runs inside the harness process; output validation rejects adversarial cases.
- [ ] Canary and two-tenant suites PASS; manifests deterministic.
- [ ] LSP adapter for the ADR-selected language works on a fixture; others report `not_available` honestly.
- [ ] Scratchpad excluded from Git and from staging by tests.
- [ ] Licenses recorded for all new tools and grammars; docs, traceability, changelog updated; CI green; PR merged or blocker reported.

## 18. Review, rollback and known limitations

Review focus: exclusion completeness and single source of truth, ingest validation against submitted lists, RLS coverage, determinism of assembly, labeling of summaries and agent notes. Rollback: revert PRs; the harness falls back to 6B minimal context assembly (keep it behind a configuration switch until the gate). Known limitations: keyword retrieval only; symbol extraction is syntactic (no type resolution) except where LSP is available; summaries can omit details; local backend runs the extractor as trusted execution.

## 19. Owner decisions to surface

Retention periods for notes, summaries and scratchpad entries (to be decided, owner); whether embeddings will ever be allowed and with which provider and data classes (to be decided, owner); default excluded directories (proposal: `node_modules`, `vendor`, `dist`, `build`, `.venv`, plus generated markers); which language server to support first (proposal in ADR).

## 20. Git delivery

Branch `feat/forgememory-forgeindex`. PR template with requirement IDs and labeled results. Delivery policy: inspect actual diff, target, head SHA, review state, conflicts and CI for that exact revision; run checks; prefer squash; verify the merge and record its SHA. No force-push, history rewrite, self-approval of a required review, protection bypass or weakened checks; if blocked, leave the PR open and report the blocker and next action. Never report a pending PR as merged. Stop at the 6C boundary.

## 21. Completion and handoff report

`docs/planning/handoffs/<YYYY-MM-DD>-phase-6c-memory-index.md` from [TEMPLATE.md](../docs/planning/handoffs/TEMPLATE.md); update [current.md](../docs/planning/current.md) and [implementation-status.md](../docs/planning/implementation-status.md). Record tool and grammar versions with licenses, measured NFRs, canary and isolation results, LSP capability report, owner decisions, PR URL, merge SHA and the next prompt ([6D](06d-forgetest-runner.md), Sonnet at `high`, or [6E](06e-forgebrowser-web-tools.md) if not yet done).

## 22. Session start instruction

> Read CLAUDE.md, prompts/SESSION-PROTOCOL.md, docs/planning/current.md, the latest handoff, prompts/06-forgecore-ai-agents.md and prompts/06c-forgememory-forgeindex.md completely. Execute only 6C (ForgeMemory notes, plans, checkpoints, labeled summaries, scratchpad and tenant-scoped retrieval; ForgeIndex revision-aware file and symbol index extracted inside workspace jobs with ripgrep, Tree-sitter and one ADR-selected LSP adapter, incremental by blob, with secret and path exclusions; deterministic context service with recorded manifests), validate and document actual results with mocked providers, merge eligible in-scope PRs under the delivery policy, report results and stop at the 6C boundary. No Coolify VPS access, paid resources, public deployment or real secrets.
