# @agentforge/contracts

Private workspace package that owns AgentForge's cross-language contracts: JSON Schemas, synthetic
fixtures and the matching TypeScript types. Other code reads these files; it never copies them.
The C++ tests in `native/forge-sensor` read the same fixture files through the
`AGENTFORGE_CONTRACTS_DIR` compile definition.

## Status (Phase 0B)

| Item | Status |
|---|---|
| Sensor process event contract v1 (draft): `schemas/sensor/process-event.v1.schema.json` | Implemented |
| TypeScript types and constants: `src/sensor/process-event.ts` | Implemented |
| Synthetic fixtures and shared expectations: `fixtures/sensor/` | Implemented |
| Contract tests (Vitest): `test/sensor-contract.test.ts` | Implemented |
| File and network event contracts | Planned for Phase 1C |
| Canonicalization, hashing and signing of evidence | Planned for Phase 2A |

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

1. While v1 is a draft (before Phase 1 merges it), change the schema, the TypeScript type, the C++
   mirror in `native/forge-sensor/include/agentforge/sensor/event.hpp`, the fixtures and
   `expectations.json` in one change. Both test suites must pass.
2. After it is merged by a phase, add optional fields in a new `1.x` minor version only. Anything
   else is a new major version in a new schema file.
3. Fixtures stay synthetic: no real host names, user names, paths, addresses or secrets.
