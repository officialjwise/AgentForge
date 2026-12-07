# forge-sensor

ForgeSensor is AgentForge's native runtime acquisition module. Its design is in [CLAUDE.md](../../CLAUDE.md), section 8, and [ADR-0008](../../docs/adr/ADR-0008-native-linux-target-and-validation-lab.md). This directory holds the **portable core delivered in Phase 0B**. It has no Linux kernel code, no eBPF program and no live collection: those arrive in Phase 1B ([prompts/01-forgesensor.md](../../prompts/01-forgesensor.md)).

## Status

| Part | Status | Notes |
|---|---|---|
| Process event contract types (`ProcessEventV1`, `ProcessKey`, `SourceKind`) | In progress (Phase 0B, branch `chore/phase-0b-engineering-foundation`) | C++ form of the draft contract [`process-event.v1`](../../packages/contracts/schemas/sensor/process-event.v1.schema.json) |
| `EventSource` interface | In progress (Phase 0B) | 0B minimum only. Phase 1A adds `Normalizer`, `EventSink`, `Clock`, `WorkloadResolver` and `HealthReporter` (FR-SEN-002) |
| Fixture loader | In progress (Phase 0B) | Reads synthetic JSON Lines fixtures; FR-SEN-014 |
| `MockEventSource` | In progress (Phase 0B) | Deterministic replay of a validated fixture; FR-SEN-013 |
| Linux eBPF adapter, transport, spool, workload mapping | Planned (Phase 1B to 1D) | Nothing here observes a kernel |

Every event this code produces is labeled `synthetic_fixture`. The fixture loader rejects any fixture record with another `source_kind`, and only a future kernel adapter may emit `live_kernel`. A passing test here says nothing about live kernel behavior.

## Layout

```text
include/agentforge/sensor/
  result.hpp             Result<T, E>: value or error, no exceptions across interfaces
  event.hpp              ProcessEventV1 and its parts; ProcessKey survives PID reuse (pid, start time, boot ID)
  event_source.hpp       EventSource: next(ProcessEventV1&) -> ok | end_of_stream | error; kind()
  fixture_loader.hpp     load_process_fixture(path) and read_process_fixture(stream): bounded JSON Lines reader with stable error codes
  mock_event_source.hpp  MockEventSource::from_fixture(path)
src/                     implementations (nlohmann-json is a private dependency of the library)
tests/                   GoogleTest suite: event_contract_test, fixture_loader_test, mock_event_source_test
```

Contract rules the code follows:

- `null` means unknown, never a guessed value. For example, `std::nullopt` for `parent` means the parent is unknown, not absent.
- 64-bit integers are decimal strings in JSON ([API conventions](../../docs/api/conventions.md), section 3.2).
- Monotonic time (`monotonic_ns`) is kept separate from UTC (`observed_time_utc`) and cannot be compared across boots.
- `sequence` is monotonic within one `(collector_id, boot_id, stream_epoch)` stream.

The fixture loader and the TypeScript reader in [`packages/contracts`](../../packages/contracts/README.md) apply the same framing, limits and error-priority rules. Both check every fixture against the shared `fixtures/sensor/expectations.json`. Error codes (`FixtureErrorCode`) are part of that contract: never rename or reorder them, only add at the end. Default bounds are 4096 bytes per line, 100,000 records and 1,000 errors. A file with any invalid record yields every error, in line order, and no events.

## Build and test

Prerequisites, presets and the lab workflow are in [DEVELOPMENT.md](../../DEVELOPMENT.md), sections 3.1, 10 and 11.

```bash
export VCPKG_ROOT="$HOME/vcpkg"
cmake --preset dev
cmake --build --preset dev
ctest --preset dev        # 31 tests, label "portable"
```

- The tests read the contract files in place from `packages/contracts` (`AGENTFORGE_CONTRACTS_DIR`); nothing is copied into the build tree.
- GoogleTest discovery runs at test time (`DISCOVERY_MODE PRE_TEST`), so building never runs a test binary.
- Linux validation uses the `ci-linux` (warnings as errors), `asan` and `tsan` presets in the lab with `--parallel 1`. Sanitizer tests run under `setarch "$(uname -m)" -R`.

Results on 2026-12-07 ([evidence](../../docs/evidence/phase-0b/README.md)):

| Environment | Presets | Result |
|---|---|---|
| macOS arm64, Apple Clang 17 | `dev`, `release` | PASS, 31 of 31, 0 warnings |
| macOS arm64 | `asan`, `tsan` | BLOCKED: sanitizer runtime fault on macOS 26.5.1 (REC-0B-08) |
| `agentforge-lab`, Ubuntu 24.04.5 `aarch64`, GCC 13.3.0 and Clang 18.1.3 | `ci-linux` (both compilers), `linux-integration`, `asan`, `tsan` | PASS, 31 of 31 each, 0 warnings, no sanitizer report. Portable tests only: no kernel integration |
| GitHub-hosted `ubuntu-24.04` (x86-64) | `ci-linux`, `asan`, `tsan`, `linux-integration` | NOT RUN: hosted CI cannot start yet (REC-0A-11) |

## Rules for changes

- C++20 without compiler extensions or named modules (CON-018, DEC-0B-07). RAII and move-only handles; no raw owning pointers; no exceptions across interfaces; bounded buffers.
- Format with clang-format 18 and lint with clang-tidy 18 (repository `.clang-format` and `.clang-tidy`). `tests/.clang-tidy` relaxes five checks for GoogleTest code, with reasons.
- A contract change starts in `packages/contracts` and must pass its drift check. Update the C++ types, the loader and the shared fixtures and expectations in the same change.
- Linux-only code goes behind `AGENTFORGE_ENABLE_EBPF` and the `linux-integration` preset. Never add a macOS kernel collector, real or simulated.
