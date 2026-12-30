# @agentforge/contracts

Private workspace package that owns AgentForge's cross-language contracts: JSON Schemas, synthetic
fixtures and the matching TypeScript types. Other code reads these files; it never copies them.
The C++ tests in `native/forge-sensor` read the same fixture files through the
`AGENTFORGE_CONTRACTS_DIR` compile definition.

## Status (Phase 0B)

Everything marked "In progress" is on branch `chore/phase-0b-engineering-foundation` and becomes Implemented when that branch merges (status vocabulary: [traceability matrix](../../docs/traceability/matrix.md), section 2).

| Item | Status |
|---|---|
| Sensor process event contract v1 (draft): `schemas/sensor/process-event.v1.schema.json` | In progress (Phase 0B) |
| Released snapshot `schemas/sensor/released/process-event.v1.0.schema.json` | In progress (Phase 0B); frozen once on `main` |
| TypeScript types and constants: `src/sensor/process-event.ts` | In progress (Phase 0B) |
| Synthetic fixtures and shared expectations: `fixtures/sensor/` | In progress (Phase 0B) |
| Contract tests (Vitest): `test/sensor-contract.test.ts` | In progress (Phase 0B) |
| Contract drift check (Vitest): `test/contract-compat.test.ts` (NFR-EVD-001) | In progress (Phase 0B) |
| File and network event contracts | Planned for Phase 1C |
| Evidence envelope schema (FR-EVD-001), canonicalization, hashing and signing | Planned for Phase 2A |
| Evidence access interface v1 (minor version 1.1) between the control plane and the evidence vault: `schemas/evidence-access/`, protocol in [`evidence-access/evidence-access-v1.md`](evidence-access/evidence-access-v1.md), vectors in `fixtures/evidence-access/` | In progress (Phase 2B). `forge-evidence access` of the development vault answers these requests ([`native/forge-forensics`](../../native/forge-forensics/README.md)); the control plane can ask through it ([ADR-0052](../../docs/adr/ADR-0052-reading-evidence-through-the-vault.md)), and no vault is connected by default |
| Vault logs v1: `ledger-entry`, `custody-record`, `rejection-record`, `registry-event`, `enrollment-record`, `service-key-record` and `retention-policy` in `schemas/evidence/`, their type registries beside them, vectors in `fixtures/evidence-log/` | In progress (Phase 2B). The development vault writes these logs |
| Control plane: `openapi/control-plane.v1.json` (customers), the permission matrix, error codes and settings in `authz/`, `errors/` and `settings/`, events in `events/` | Implemented (Phases 3A and 3B, on `main`) |
| Addresses that no organization and no project can take, because the web app uses them: `addresses/reserved.v1.json`. The API refuses them; the web app reads the same file | Implemented in the API; the web app follows |
| Administration of the platform: `openapi/administration.v1.json`, `openapi/support.v1.json`, `authz/platform-matrix.v1.json` and `authz/staff-authenticators.v1.json` | In progress (Phase 3C) |
| Policy v1 (draft): `policy/bundle.v1.schema.json` (rules), `policy/decision.v1.schema.json`, their TypeScript types in `policy/v1.ts`, the default rules in `policy/bundles/platform-default.v1.json`, what can be judged in `policy/actions.v1.json`, vectors for the fingerprint of a call in `fixtures/policy/` | In progress (Phases 5A.1 and 5A.2): read by [`packages/policy-engine`](../policy-engine/README.md), a library that nothing calls yet |
| Asking whether a step may happen, v1 (draft): `question`, `answer`, `permission`, `asked` and `approval-request` in `policy/`, how long each is good in `policy/ends.v1.json`, refusals in `policy/refusals.v1.json`, the protocol in [`policy/exchange-v1.md`](policy/exchange-v1.md), cases for every reader in `fixtures/policy/answers.v1.json` | In progress (Phase 5A.2): nothing answers these questions yet |
| Export bundles v1: `export-manifest`, `export-proof` and `elided-entry` in `schemas/evidence/`, the registries `export-contents.json` and `export-redaction.json`, vectors in `fixtures/evidence-export/` | In progress (Phase 2B). `export-manifest` is at 1.2, the others at 1.0. The development vault writes bundles; the program that reads and verifies them belongs to Phase 2C |

Results on 2026-12-07 on the Mac: typecheck exit 0, 78 of 78 tests passed ([evidence](../../docs/evidence/phase-0b/README.md)). CI runs the same suite in the `web` job; hosted CI has not run yet (REC-0A-11).

Nothing here is a live event. Every fixture record uses `source_kind: "synthetic_fixture"`, and the
tests fail if a fixture contains `live_kernel`.

## Commands

From the repository root, with the Node version in `.nvmrc`:

```bash
pnpm install --frozen-lockfile
pnpm --filter @agentforge/contracts test
pnpm --filter @agentforge/contracts typecheck
```

`pnpm -r test` and `pnpm -r typecheck` (and so `pnpm check`) include this package.

## The process event contract

The schema is the source of truth. Rules that matter to every reader:

- Every field is required. A nullable field is sent as an explicit `null`, and `null` means
  unknown: a `null` parent means the parent is unknown, not that there is none.
- 64-bit values (`stream_epoch`, `sequence`, `monotonic_ns`, `process.start_time_ns`,
  `parent.start_time_ns`, `cgroup_id`) are canonical decimal strings, because they exceed the exact
  integer range of JSON numbers in JavaScript (2^53 - 1). Readers also reject values above
  18446744073709551615. See `docs/api/conventions.md`.
- `(process.pid, process.start_time_ns, boot_id)` is the process key; it stays distinct when a PID
  is reused.
- `monotonic_ns` is the kernel monotonic clock, not UTC. `observed_time_utc` is RFC 3339 with `Z`
  and must be a real calendar time.
- `process.comm` is at most 16 bytes of UTF-8 (bytes, not characters) and never holds argv or the
  environment.
- `exit_code` is `null` for `process_exec` and an integer for `process_exit`.
- Versions: a reader rejects an unknown major version. For a later `1.x` minor it ignores unknown
  fields and records which ones it ignored. A record that declares `1.0` must not contain unknown
  fields.
- A merged schema file never changes. A breaking change is a new file (`process-event.v2.schema.json`).

## Fixture files

Fixture files are JSON Lines: UTF-8 without a byte order mark, one JSON object per line, each line
ended by LF (a final line without LF is also read). Fixture readers add one policy on top of the
schema: `source_kind` must be `synthetic_fixture`.

| Path | Content |
|---|---|
| `fixtures/sensor/process-exec-exit.synthetic.v1.jsonl` | 14 records: exec and exit, parent and child, PID 4102 reused with a new start time, unknown parent, unknown `observed_time_utc`, unknown `comm` |
| `fixtures/sensor/compat/minor-version-unknown-fields.synthetic.v1.jsonl` | Two `1.1` records with fields a `1.0` reader ignores and records |
| `fixtures/sensor/invalid/*.jsonl` | One violation per file (one file has two) |
| `fixtures/sensor/expectations.json` | The result every reader must produce for every file above |

Prettier does not touch `fixtures/` because the files are byte-exact test data.

### Reader rules shared by C++ and TypeScript

Both readers must produce the same `(line, field, code)` results for every file listed in
`expectations.json`. `field` is a dotted path such as `process.pid`, and empty when the error is not
about one field.

- Before reading each line, in this order: once `max_errors` errors are collected, stop with
  `too_many_errors`; a line beyond `max_records` stops with `too_many_records`; a line longer than
  `max_line_bytes` stops with `line_too_long`. The error is reported on the line that was not read.
  A reader never holds more than `max_line_bytes + 1` bytes of one line.
- An empty line, a byte order mark, invalid UTF-8, an unpaired surrogate escape, a number that
  overflows a double (such as `1e400`) or invalid JSON is `malformed_json`. A duplicate key, at any
  depth, is `duplicate_key`. A line that is not a JSON object is `invalid_type`.
- `schema` and `schema_version` are checked first: an unknown contract is `unsupported_schema`; a
  version other than `1.x` is `unsupported_schema_version`. Either one stops checks on that record.
- Other fields: `missing_field`, `unknown_field`, `invalid_type` (wrong JSON type, including a number
  with a fraction where an integer is required), `invalid_value` (pattern, range, length, calendar)
  and `constraint_violation` (`exit_code` against `event_type`). A number written as `4100.0` counts
  as the integer 4100, as JSON Schema defines it.
- At most one error per field, chosen in this order: `missing_field`, `invalid_type`,
  `invalid_value`, `constraint_violation`, `unknown_field`.
- A record with any error is reported, never skipped silently, and a file with any error yields no
  events.

The error codes are listed, in order, in `FIXTURE_ERROR_CODES` and in `expectations.json`. Never
rename or reorder them; add new codes at the end.

## Changing the contract

Every contract change updates, in one change: the schema, the TypeScript type, the C++ mirror in
`native/forge-sensor/include/agentforge/sensor/event.hpp`, the fixtures and `expectations.json`.
Both test suites must pass. Fixtures stay synthetic: no real host names, user names, paths,
addresses or secrets.

### Released snapshots and the drift check

`test/contract-compat.test.ts` enforces the evolution rules of the
[API conventions, section 4.4](../../docs/api/conventions.md) (NFR-EVD-001):

- Every schema `schemas/<area>/<contract>.v<major>.schema.json` has frozen snapshots of its
  released versions in `schemas/<area>/released/<contract>.v<major>.<minor>.schema.json`. Minor
  versions start at 0, without gaps.
- Each snapshot's canonical SHA-256 (keys sorted, no whitespace) is pinned in `PINNED_RELEASES`.
  Editing a snapshot fails the test, so replacing one takes a deliberate, reviewable change to the
  pin.
- The current schema must equal its newest snapshot, apart from annotations (`title`,
  `description`, `$comment`, `examples`).
- Each snapshot may differ from the one before it only by annotations and new optional properties.
  Removing, renaming or newly requiring a field, changing a type or pattern, tightening a bound,
  and adding or removing an enum value are all incompatible. No enum in a v1 contract is declared
  extensible.
- `$id` ends with `:v<major>`, and the `schema_version` pattern accepts the newest release.

To add an optional field (a compatible change):

1. Change the schema, then copy it byte for byte to the next minor snapshot, for example
   `released/process-event.v1.1.schema.json`.
2. Add the snapshot to `PINNED_RELEASES` with a placeholder value and run the tests. The failure
   message shows the computed hash. Check that the snapshot is a verbatim copy, then put that hash
   in the pin.
3. Make sure the `schema_version` pattern accepts the new minor, update the TypeScript type, the
   C++ mirror (a 1.0 reader reports fields it does not know as `ignored_fields`), the fixtures and
   the expectations.

Anything else is a new major version. Add a new schema file, for example
`process-event.v2.schema.json` with `$id` ending in `:v2`, together with its `v2.0` snapshot and
pin. Add it to the test's expected schema list, and keep publishing the old major until every
consumer has migrated.

The v1 contract is still a draft: the owner has not approved it yet. If the owner's review of the
Phase 0B pull request asks for an incompatible change, make it in that pull request, replacing the
v1.0 snapshot and its pin together with the schema. Once v1.0 is on `main`, its snapshot never
changes.
