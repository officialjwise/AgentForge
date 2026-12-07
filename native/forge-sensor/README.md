# forge-sensor

ForgeSensor is AgentForge's native runtime acquisition module. Its design is in [CLAUDE.md](../../CLAUDE.md), section 8, [ADR-0007](../../docs/adr/ADR-0007-evidence-semantics-and-integrity.md) (including the sequence-semantics addendum) and [ADR-0008](../../docs/adr/ADR-0008-native-linux-target-and-validation-lab.md). This directory holds the **portable core delivered in Phase 1A**, on top of the Phase 0B contract types. It has no Linux kernel code, no eBPF program and no live collection: those arrive in Phase 1B ([prompts/01b-linux-ebpf-process-events.md](../../prompts/01b-linux-ebpf-process-events.md)).

Every event this code produces is labeled `synthetic_fixture`, because the only source is the mock. The label comes from `EventSource::kind()`, never from the record, so a normalizer cannot relabel a source. Only a future kernel adapter may emit `live_kernel`. A passing test here says nothing about live kernel behavior.

## Status

| Part | Status | Requirement |
|---|---|---|
| Six interfaces: `EventSource`, `Normalizer`, `EventSink`, `Clock`, `WorkloadResolver`, `HealthReporter` | Implemented (Phase 1A) | FR-SEN-002 |
| Wire layout `raw_event_v1.h` (C and C++) and bounds-checked parser | Implemented (Phase 1A) | FR-SEN-015, NFR-SEN-002, NFR-SEN-008 |
| Process normalizer, typed IDs, clocks, static workload resolver with cgroup allowlist | Implemented (Phase 1A) | FR-SEN-016, FR-SEN-017, FR-SEN-023 |
| Per-stream sequencer and sequence tracker | Implemented (Phase 1A) | FR-SEN-018 |
| Bounded queue, sinks, pipeline, health snapshot | Implemented (Phase 1A) | FR-SEN-004, FR-SEN-019, FR-SEN-020 |
| Strict sensor configuration | Implemented (Phase 1A) | FR-SEN-003, FR-SEN-021 |
| `MockEventSource` with deterministic fault plan (separate `sensor_mock` library) | Implemented (Phase 1A; replaces the 0B mock) | FR-SEN-003, FR-SEN-013, FR-SEN-022 |
| Fixture loader | Phase 0B, unchanged behavior | FR-SEN-014 |
| Linux eBPF adapter, transport, spool | Planned (Phase 1B to 1D) | Nothing here observes a kernel |

## Interfaces and threading model

```text
EventSource --poll--> RawRecord --parse--> ParsedEvent --normalize--> NormalizedEvent
   (mock)               (wire)               (resolver filters scope)      | sequence (per stream)
                                                                           v
                                         HealthReporter <-- snapshot   BoundedQueue --> EventSink
```

| Interface | Header | Contract |
|---|---|---|
| `EventSource` | `event_source.hpp` | `start`, `poll(span<RawRecord>, timeout)`, `stop`, `kind`, `capabilities` (hook reports: `attached`, `unsupported`, `failed`, `not_attempted`), `counters`, `exhausted`. Polling fills caller-owned fixed-size buffers and never allocates |
| `Normalizer` | `normalizer.hpp` | `normalize(ParsedEvent, NormalizationContext)` to a contract event. Leaves the sequence at 0: only the pipeline numbers accepted events |
| `EventSink` | `event_sink.hpp` | `submit(span<const NormalizedEvent>)` returns how many were accepted; `flush(deadline)`. `InMemorySink`, `JsonLinesSink` (development output, not evidence storage) and `CountingSink` |
| `Clock` | `clock.hpp` | Monotonic time, UTC (may be unknown), boot ID and the UTC mapping uncertainty (unknown is `nullopt`, never zero). `SystemClock` (portable) and `FakeClock` (tests) |
| `WorkloadResolver` | `workload_resolver.hpp` | Identity, `unknown()` when in scope but not attributable, or `out_of_scope` when the event must not be collected (counted as filtered, not as loss). `StaticWorkloadResolver` maps configured cgroups |
| `HealthReporter` | `health_reporter.hpp` | `report(HealthSnapshot)`, `noexcept`, never blocks indefinitely. `RecordingHealthReporter` and `LogHealthReporter` |

`SensorPipeline` (`pipeline.hpp`) runs two threads. The **producer** polls the source, parses, normalizes, numbers each accepted event and pushes it onto the bounded queue. The **consumer** pops batches and submits them to the sink. All failures cross interfaces as `Result`; no exception escapes. Stage counters are atomics, and a snapshot always reconciles: every record received is accepted or rejected, every accepted record is normalized, filtered or failed, and so on (see `health.hpp`).

- **Sequencing before the queue.** Numbers are assigned in the producer, so an event the queue discards still used its number and shows up downstream as a gap. A gap means possible loss; it never says which event or why.
- **Streams.** A stream is `(collector_id, boot_id, stream_epoch)`. Numbers start at 1, increase by one and never wrap; the 2^64 - 1 limit fails the stream with `sequence_exhausted`. A restart uses the next epoch and reports the previous epoch's last number. A boot ID change also starts a new epoch.
- **Overflow policies.** `drop_newest`, `drop_oldest` and `block_with_timeout`. Every discard is counted and turns health `degraded` with reason `queue_overflow`.
- **Shutdown.** `stop()` stops the source, then drains the queue until `drain_deadline`. Events still queued at the deadline are counted as `undrained_at_shutdown`.
- **Threads.** `std::thread` with atomic stop flags. `std::jthread` is not used because the LLVM 18 libc++ that clang-tidy uses on the Mac lacks it without `-fexperimental-library` (DEC-1A-11).

## Wire layout and parser

`include/agentforge/sensor/wire/raw_event_v1.h` is plain C so the Phase 1B eBPF program can share it. Fixed-size, little-endian records: a 32-byte header, then an exec record (360 bytes in all) or an exit record (96 bytes). `static_assert` checks sizes and offsets in C and C++, and `tests/unit/wire_layout_c.c` compiles it as C. Versioning rules are in [API conventions](../../docs/api/conventions.md), section 4.8.

The parser (`wire/parser.hpp`) copies fields with `memcpy` after checking the record length, size field, magic, version, type, reserved bits, padding, NUL-terminated strings and flags. It returns one of 14 stable `ParseErrorCode` values and never allocates (checked by `allocation_test`). The exec filename is parsed but never emitted; argv and environment are not in the layout at all (`privacy_test`).

## Configuration

`config.hpp` parses a strict JSON document (`schema` `agentforge.sensor.config`, version `1.0`, at most 64 KiB). Unknown keys, duplicate keys, wrong types and out-of-range values are errors, reported with a JSON path and a stable `ConfigErrorCode`. A `production` profile refuses the mock source. `PipelineOptions::from_config` turns a configuration into pipeline options. Example:

```json
{
  "schema": "agentforge.sensor.config",
  "schema_version": "1.0",
  "config_version": "dev-1",
  "collector_id": "synthetic-collector-0001",
  "profile": "development",
  "source": { "kind": "mock" },
  "queue": { "capacity": 4096, "overflow_policy": "drop_oldest", "block_timeout_ms": 10 },
  "pipeline": { "poll_batch": 64, "poll_timeout_ms": 50, "sink_batch": 256, "drain_deadline_ms": 2000, "health_interval_ms": 1000, "initial_stream_epoch": "1" },
  "scope": { "cgroup_allowlist": ["4242"] },
  "workloads": [{ "cgroup_id": "4242", "workload_id": "wl-synthetic-0001", "synthetic": true }]
}
```

## Contracts

- Process event v1.1 ([schema](../../packages/contracts/schemas/sensor/process-event.v1.schema.json)) adds three optional fields: `workload` (`id`, `resolution_method`), `config_version` and `time_uncertainty_ns`. A 1.0 reader ignores them in a 1.1 record and rejects them in a 1.0 record.
- Health v1.0 ([schema](../../packages/contracts/schemas/sensor/health.v1.schema.json)): state, degraded reasons, hook reports and reconciled counters. Example: [`fixtures/sensor/health/degraded.synthetic.v1.json`](../../packages/contracts/fixtures/sensor/health/degraded.synthetic.v1.json).
- Golden stream: [`fixtures/sensor/normalized/mock-stream.v1.jsonl`](../../packages/contracts/fixtures/sensor/normalized/mock-stream.v1.jsonl) is the pipeline's exact output for the main fixture. The C++ test compares it byte for byte and Vitest validates it against the schema.

Contract rules: `null` means unknown, never a guessed value; 64-bit integers are decimal strings; monotonic time is separate from UTC and not comparable across boots. An empty `comm` or cgroup 0 in a wire record is reported as unknown (`null`).

## Layout

```text
include/agentforge/sensor/   public headers (interfaces above, ids, error, result, config, sequence, queue, pipeline, health)
  wire/                      raw_event_v1.h (C layout) and parser.hpp
src/                         implementations (nlohmann-json is a private dependency)
mock/                        agentforge::sensor_mock: MockEventSource, FaultPlan, wire encoder (tests and benchmarks only)
tests/                       GoogleTest: 0B contract and loader tests, tests/unit (one file per component), tests/property
fuzz/                        libFuzzer harnesses, corpus replay driver, corpus generator, generated seed corpus
bench/                       Google Benchmark microbenchmarks (optional)
```

## Build, test, fuzz and benchmark

Prerequisites, presets and the lab workflow are in [DEVELOPMENT.md](../../DEVELOPMENT.md).

```bash
export VCPKG_ROOT="$HOME/vcpkg"
cmake --preset dev && cmake --build --preset dev && ctest --preset dev    # 164 tests, label "portable"

# Benchmarks: Release build with the optional 'benchmarks' vcpkg feature (Google Benchmark)
cmake --preset bench && cmake --build --preset bench
./build/bench/native/forge-sensor/bench/forge_sensor_bench --benchmark_repetitions=5 --benchmark_report_aggregates_only=true

# Fuzzing (Linux, LLVM Clang 18 with libFuzzer; run under setarch -R)
CC=clang-18 CXX=clang++-18 cmake --preset fuzz && cmake --build --preset fuzz
setarch "$(uname -m)" -R ./build/fuzz/native/forge-sensor/fuzz/fuzz_raw_event_parser -max_total_time=60 \
  "$(mktemp -d)" native/forge-sensor/fuzz/corpus/raw_event
```

- Harnesses: `fuzz_raw_event_parser` (corpus `raw_event`), `fuzz_config_loader` (`config`) and `fuzz_fixture_loader` (`fixture`). Give libFuzzer a scratch directory first so new inputs never land in the checked-in corpus.
- Every harness also builds on every platform as `forge_sensor_replay_<name>`, which ctest runs over the corpus (`FuzzCorpusReplay.*`).
- The corpus is generated: `forge_sensor_corpus_generator --write native/forge-sensor/fuzz/corpus`. The `FuzzCorpus.MatchesGenerator` test fails when the files differ from the generator.
- Golden files are regenerated with `AGENTFORGE_UPDATE_GOLDEN=1 ctest --preset dev -R 'GoldenStream|SharedFixture'`. Review the diff: a golden change is a contract change.
- Benchmark numbers describe the portable core on the machine that ran them. They are not sensor performance claims ([evidence](../../docs/evidence/phase-1a/README.md)).

Results on 2026-12-07 are in the [Phase 1A evidence](../../docs/evidence/phase-1a/README.md).

## Rules for changes

- C++20 without compiler extensions or named modules (CON-018, DEC-0B-07). RAII and move-only handles; no raw owning pointers; no exceptions across interfaces; bounded buffers and queues.
- Format with clang-format 18 and lint with clang-tidy 18 (repository `.clang-format` and `.clang-tidy`). `tests/.clang-tidy` relaxes checks for GoogleTest code, with reasons.
- Portable sources include no operating-system headers (`scripts/check-native-portability.sh`, run in CI). Linux-only code goes under `native/forge-sensor/ebpf/` and `native/forge-sensor/linux/` behind `AGENTFORGE_ENABLE_EBPF` and the `linux-integration` preset. Never add a macOS kernel collector, real or simulated.
- A contract change starts in `packages/contracts` and must pass its drift check. Update the C++ types, the fixtures and the expectations in the same change. Error-code enums (`ErrorCode`, `ParseErrorCode`, `ConfigErrorCode`, `FixtureErrorCode`) are append-only.
