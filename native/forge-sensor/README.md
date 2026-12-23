# forge-sensor

Records cited: decisions above DEC-1D-95, and register entries that the published register does not hold, are recorded in coordination records not yet published.

ForgeSensor is AgentForge's native runtime acquisition module. Its design is in [CLAUDE.md](../../CLAUDE.md), section 8, [ADR-0007](../../docs/adr/ADR-0007-evidence-semantics-and-integrity.md) (including the sequence-semantics addendum) and [ADR-0008](../../docs/adr/ADR-0008-native-linux-target-and-validation-lab.md). This directory holds the **portable core delivered in Phase 1A** and, since **Phase 1B**, the **Linux eBPF process source**: BPF programs for process execution and exit, a libbpf loader and the lab harness ([prompts/01b-linux-ebpf-process-events.md](../../prompts/01b-linux-ebpf-process-events.md), [ADR-0014](../../docs/adr/ADR-0014-sensor-privilege-model-and-process-hooks.md)). **Phase 1C** adds file and network metadata: two optional hook groups, the path redaction policy and the coverage report ([prompts/01c-file-network-metadata.md](../../prompts/01c-file-network-metadata.md), [ADR-0015](../../docs/adr/ADR-0015-file-and-network-metadata-hooks.md)). **Phase 1D** (in progress) adds workload attribution, lifecycle events and the delivery path: an encrypted durable spool, transport protocol v1 over TLS 1.3 with mutual authentication, the sender, a loopback development receiver and the collector composition ([prompts/01d-transport-spool-health.md](../../prompts/01d-transport-spool-health.md), [ADR-0023](../../docs/adr/ADR-0023-sensor-transport-protocol-and-spool.md)).

The source label comes from `EventSource::kind()`, never from the record, so a normalizer cannot relabel a source. The mock is `synthetic_fixture`; only `LibbpfProcessSource` reports `live_kernel`, and only after its hooks attached. A failed start produces no event and nothing is substituted. A passing portable test says nothing about live kernel behavior; live results come only from the authorized lab ([evidence](../../docs/evidence/phase-1b/README.md)).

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
| BPF programs `ebpf/af_process.bpf.c`: `tp_btf/sched_process_exec` and `tp_btf/sched_process_exit`, kernel cgroup allowlist, ring buffer, per-CPU kernel counters | Implemented (Phase 1B); live results in the lab evidence | FR-SEN-005, FR-SEN-006, FR-SEN-007 |
| `LibbpfProcessSource` (`linux/`): RAII libbpf handles, fail-closed start, required and optional hooks, backpressure, loss accounting | Implemented (Phase 1B) | FR-SEN-004, FR-SEN-007, FR-SEN-008 |
| `LinuxClock` (boot ID, `CLOCK_MONOTONIC`, UTC mapping and uncertainty) and capability reading | Implemented (Phase 1B) | FR-SEN-006, FR-SEN-009, FR-SEN-017 |
| `forge_sensor_smoke` (lab harness and owner demonstration) and portable `forge_sensor_lab_check` | Implemented (Phase 1B; lab only) | prompt 01b section 6 |
| Wire record types 16 to 18 (file open, unlink, rename) and 32 to 34 (TCP connect, established, close), parser, `FileNetNormalizer`, address scope, errno and flag names | Implemented (Phase 1C) | FR-SEN-024, FR-SEN-025 |
| Path redaction policy (`redaction.hpp`): `verbatim`, `prefix_only`, `drop_event`; applied in the normalizer | Implemented (Phase 1C) | FR-SEN-026 |
| Coverage report (`coverage_report.hpp`) in the capability report and health | Implemented (Phase 1C) | FR-SEN-027 |
| BPF programs `ebpf/af_file.bpf.c` (`tp_btf/sys_enter`, `tp_btf/sys_exit`) and `ebpf/af_net.bpf.c` (`tp_btf/inet_sock_set_state`), loaded by `LibbpfProcessSource` as hook groups `off`, `optional` or `required` | Verified within the lab scope (Phase 1C, owner acceptance DEC-1C-30; PR #11, merge `eb0289d`); live lab runs and owner demonstration PASS at `d85dfbe` on `6.8.0-155-generic` `aarch64` ([evidence](../../docs/evidence/phase-1c/README.md)); bursts of file calls overrun the default ring buffer, every loss counted (DC-SEN-023) | FR-SEN-010, FR-SEN-024, FR-SEN-025, FR-SEN-028, NFR-SEN-011 |
| Lab workload `af_lab_workload`, checker modes `file-net`, `file-net-overflow`, raw record capture | Implemented (Phase 1C; lab only) | NFR-PRV-003, DEC-1C-06 |
| Workload registry and `CgroupWorkloadResolver`; lifecycle events and heartbeats; health 1.3; binary digest | In progress (Phase 1D, PR #17): portable and CI tests | FR-SEN-011, FR-SEN-012 |
| Transport protocol v1 (`transport/`), encrypted durable spool (`spool/`), TLS 1.3 with mutual authentication and `forge-dev-pki` (`tls/`), sender (`sender/`), development receiver (`receiver/`) and the export of its log (`forge-sensor-receiver-export`), delivery output (`delivery/`), collector composition (`collector/`) | In progress (Phase 1D, PR #17): portable, CI and loopback tests; no live run with delivery yet ([ADR-0023](../../docs/adr/ADR-0023-sensor-transport-protocol-and-spool.md)) | FR-SEN-012 |
| Lab harness delivery runs (`tests/lab/run-exec-exit-smoke.sh --delivery`, `tests/lab/run-file-net.sh --delivery`, `tests/lab/delivery-lib.sh`) and the checker's delivery checks | In progress (Phase 1D, PR #17): the delivery steps tested with the mock collector (`delivery-lib.test.sh`); not run in the lab yet | FR-SEN-012 |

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
- **Stop record (DC-SEN-036).** With lifecycle events on, the producer first has the consumer submit every queued event and seal the sink (`EventSink::seal`), within `drain_deadline`, and only then writes `sensor_stop`, so that its loss counts every event before it. The delivery output's sink then stores the final records (`loss_marker`, `hook_status_change`, `sensor_stop`) from a 16 KiB spool reserve that ordinary batches never use, so they are stored even when the spool is full. If the drain misses its deadline, the run writes no `sensor_stop` (rather than one whose loss is incomplete), the stream ends as after a crash, and health reports `stop_drain_timeout`. Stopping takes at most two drain deadlines plus the sink's own calls; a sink call blocked in the kernel (for example an fsync on a failing device) is not interrupted.
- **Threads.** `std::thread` with atomic stop flags. `std::jthread` is not used because the LLVM 18 libc++ that clang-tidy uses on the Mac lacks it without `-fexperimental-library` (DEC-1A-11).

## Wire layout and parser

`include/agentforge/sensor/wire/raw_event_v1.h` is plain C so the Phase 1B eBPF program can share it. Fixed-size, little-endian records: a 32-byte header, then an exec record (360 bytes in all) or an exit record (96 bytes); since Phase 1C also a file open or unlink record (360 bytes), a file rename record (616 bytes) and a TCP state record (128 bytes), in the type ranges version 1 had reserved (DEC-1C-10). `static_assert` checks sizes and offsets in C and C++, and `tests/unit/wire_layout_c.c` compiles it as C. Versioning rules are in [API conventions](../../docs/api/conventions.md), section 4.8.

The parser (`wire/parser.hpp`) copies fields with `memcpy` after checking the record length, size field, magic, version, type, reserved bits, padding, NUL-terminated strings and flags. It returns one of 14 stable `ParseErrorCode` values and never allocates (checked by `allocation_test`). The exec filename is parsed but never emitted; argv and environment are not in the layout at all (`privacy_test`).

## File and network metadata (Phase 1C)

What is observed, and only for tasks in an allowlisted cgroup ([ADR-0015](../../docs/adr/ADR-0015-file-and-network-metadata-hooks.md)):

| Operation | Hook | Reported | Not reported |
|---|---|---|---|
| File open | `openat`, `openat2` (x86-64 also `open`, `creat`) through `tp_btf/sys_enter` and `sys_exit` | `dirfd`, requested path, flags (names and raw value), mode, result (`ok` or errno name), process key, `tid` | The descriptor returned, file content, later reads and writes |
| File unlink | `unlinkat` (x86-64 also `unlink`) | `dirfd`, requested path, flags, result | |
| File rename | `renameat`, `renameat2` (x86-64 also `rename`) | Both `dirfd` values and requested paths, flags, result | |
| TCP connect, established, close | `tp_btf/inet_sock_set_state` | Family, addresses, ports, old and new state, `addr_scope`, `socket_cookie`, `attribution` (`process_context` for the connect, `socket_map` afterwards) | Payload, inbound connections, UDP, the errno of a failed connect |

Never observed, and listed as such in every coverage report (`not_observed`, 18 identifiers): file content; read and write calls and their data; operations on descriptors; `mmap`; `io_uring`; `splice`, `sendfile` and `copy_file_range`; resolved paths; other path system calls (truncate, link, mkdir, chmod and so on); 32-bit (compat) system calls; inbound TCP; the errno of a failed connect; UDP; Unix sockets; raw and packet sockets; packet payloads; TLS content; DNS names; HTTP metadata. A missing event is not proof that nothing happened. What is deferred, blocked or prohibited among these is tracked in the [deferred capabilities register](../../docs/planning/deferred-capabilities.md).

- **Paths are as requested.** Not resolved, possibly relative, at most 255 bytes (`path_truncated` when cut), read when the call returns. `path_resolution` is always `unresolved_requested`.
- **Redaction policy** (`agentforge.sensor.redaction_policy` 1.0, [schema](../../packages/contracts/schemas/sensor/redaction-policy.v1.schema.json)): ordered prefix rules, first match decides. `verbatim` writes the path, `prefix_only` writes the rule's prefix and `<redacted>`, `drop_event` drops the event (counted as `dropped_by_policy`). The default for unmatched paths is `prefix_only` (the whole path becomes `<redacted>`) or `drop_event`, never `verbatim`. Without a policy everything is redacted. A relative path matches no rule. Paths are never hashed. The policy runs in the normalizer, before the queue; every file event carries `redaction_policy_version` and `path_redaction`.
- **Hook groups** (configuration 1.1, `collection`): `file` and `network` are `off` (default), `optional` or `required`. A required group that cannot load or attach fails the start closed; an optional one is reported in health (`hook_unavailable`) and coverage while the rest runs. `file_open_mode` is `all` or `write_intent_only` (opens without `O_WRONLY`, `O_RDWR`, `O_CREAT`, `O_TRUNC` or `O_APPEND` are skipped in the kernel and counted).
- **Attribution of TCP events.** The process is recorded once, when the socket enters SYN_SENT in the connecting task's context, in a bounded LRU map keyed by the socket cookie. Later transitions take it from the map; a socket that is not in the map is counted (`net_unattributed`) and not reported.
- **Counters.** Health 1.2 adds `kernel_groups`: the file group's two identities (entry half and exit half), the network group's identity, the shared sequence allocation, recursion misses and map occupancy. `seq_allocated` equals the records emitted plus the records lost at the ring buffer, over all groups.
- **Delivery capacity (measured limitation, DC-SEN-023).** Loss is accounted, not prevented. On the 2 vCPU lab guest a burst of open calls from an allowlisted task (20 000 in about 18 ms) overruns the default 256 KiB ring buffer, about 700 file records of 360 bytes: 91 % of the records were lost in the Phase 1C timing run and 36 900 in the owner demonstration, every one counted (`rb_reserve_failed`) and reconciled. The rate the sensor sustains without loss is not measured yet (investigation in Phase 1D). Records lost after the last delivered record of a CPU leave no sequence gap; only the kernel counters show them.
- **Captured live records as regression fixtures.** `tests/data/live-kernel/` holds the 25 raw kernel records of each Phase 1C `file-net` run at `d85dfbe` (synthetic paths only) and a golden field dump per run; `tests/unit/live_kernel_records_test.cpp` parses them, compares the fields, re-encodes them byte for byte and checks that they stay synthetic. Regenerate the dumps with `AGENTFORGE_UPDATE_GOLDEN=1` only after reviewing a parser change.

## Configuration

`config.hpp` parses a strict JSON document (`schema` `agentforge.sensor.config`, version `1.0` to `1.3`, at most 64 KiB). 1.1 adds `collection` and `redaction_policy` (see the Phase 1C section above); 1.2 adds `pipeline.lifecycle_events`, `pipeline.heartbeat_interval_ms` and the workload registry keys (`workload_class`, `cgroup_path`, `workspace_id`, `run_id`); 1.3 adds the delivery output (below). A key from a newer minor is an unknown key in a document that declares an older one. Unknown keys, duplicate keys, wrong types and out-of-range values are errors, reported with a JSON path and a stable `ConfigErrorCode`. A `production` profile refuses the mock source. `PipelineOptions::from_config` turns a configuration into pipeline options. Example:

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

### Delivery output (configuration 1.3, Phase 1D)

The delivery output is opt-in: it exists only when a 1.3 document has both a `spool` and a `delivery` section (one without the other is an error). Without them nothing changes: the JSON-lines output stays the default, and the ring buffer, queue, collection and loss settings are the same with or without delivery. The [`delivery/`](delivery/README.md) library assembles it. The defaults below are proposals; their resource costs, failure semantics and open points are set out for the owner in the [configuration 1.3 review](../../docs/operations/collector-config-1.3-review.md).

| Key | Default | Range and rules |
| --- | --- | --- |
| `spool.directory` | required | Absolute path of the collector state directory (spool segments, spool key, commit state, stream epoch record); no empty, `.` or `..` segment, at most 4096 bytes. Created with mode 0700 when missing. |
| `spool.budget_bytes` | 67108864 (64 MiB) | 32768 to 2^40; at least `segment_bytes` + 24576 (two loss-marker slots and the 16 KiB terminal reserve of the final records, DC-SEN-036). |
| `spool.segment_bytes` | 4194304 (4 MiB) | 8192 to 64 MiB; at least `max_payload_bytes` + 4096. |
| `spool.max_payload_bytes` | 1048576 (1 MiB) | 4096 to 16 MiB; at least `delivery.batch_max_bytes`. |
| `spool.sync_mode` | `every_batch` | `every_batch` (fsync before an append returns) or `interval`. The production profile requires `every_batch`. |
| `spool.sync_interval_ms` | 1000 | 1 to 60000; only with `sync_mode` `interval`. |
| `spool.max_quarantine_bytes` | 1048576 (1 MiB) | 0 to 1 GiB. Bounds record copies and whole quarantined segments; a damaged segment that does not fit fails the open (P-2). See the configuration 1.3 review. |
| `delivery.host`, `delivery.server_name` | required | Host name or IP address literal: 1 to 253 characters of `[A-Za-z0-9.:-]`, not starting or ending with `.` or `-`. |
| `delivery.port` | required | 1 to 65535. |
| `delivery.ca_file`, `delivery.cert_file`, `delivery.key_file` | required | Absolute paths, as for `spool.directory`. |
| `delivery.batch_max_events` | 1000 | 1 to 100000. |
| `delivery.batch_max_bytes` | 524288 (512 KiB) | 4096 to 1048575; at most `spool.max_payload_bytes`. |
| `delivery.batch_max_delay_ms` | 200 | 1 to 60000: the age at which an open batch is closed. |
| `delivery.in_flight_window` | 16 | 1 to 1024. |
| `delivery.backoff_base_ms`, `delivery.backoff_cap_ms` | 500, 30000 | 1 ms to 24 h each; base at most cap. |
| `delivery.backoff_factor` | 2 | 1 to 10. |
| `delivery.connect_timeout_ms`, `delivery.handshake_timeout_ms` | 5000, 5000 | 100 to 300000. |
| `delivery.heartbeat_interval_ms` | 10000 | 1000 to 60000. |

```json
{
  "schema": "agentforge.sensor.config",
  "schema_version": "1.3",
  "config_version": "dev-2",
  "collector_id": "synthetic-collector-0001",
  "profile": "development",
  "source": { "kind": "mock" },
  "spool": { "directory": "/var/lib/agentforge/sensor" },
  "delivery": {
    "host": "receiver.synthetic.test",
    "port": 7443,
    "server_name": "receiver.synthetic.test",
    "ca_file": "/etc/agentforge/sensor/ca.pem",
    "cert_file": "/etc/agentforge/sensor/collector.pem",
    "key_file": "/etc/agentforge/sensor/collector.key"
  }
}
```

## Contracts

- Process event v1.1 ([schema](../../packages/contracts/schemas/sensor/process-event.v1.schema.json)) adds three optional fields: `workload` (`id`, `resolution_method`), `config_version` and `time_uncertainty_ns`. A 1.0 reader ignores them in a 1.1 record and rejects them in a 1.0 record.
- Health v1.1 ([schema](../../packages/contracts/schemas/sensor/health.v1.schema.json)): state, degraded reasons, hook reports and reconciled counters; 1.1 adds optional `kernel_counters` (`null` for sources without them). Example: [`fixtures/sensor/health/degraded.synthetic.v1.json`](../../packages/contracts/fixtures/sensor/health/degraded.synthetic.v1.json).
- Golden stream: [`fixtures/sensor/normalized/mock-stream.v1.jsonl`](../../packages/contracts/fixtures/sensor/normalized/mock-stream.v1.jsonl) is the pipeline's exact output for the main fixture. The C++ test compares it byte for byte and Vitest validates it against the schema.

- Capability report v1.1 ([schema](../../packages/contracts/schemas/sensor/capability-report.v1.schema.json)): what one host offered at one start (kernel, BTF, hooks, maps, effective capabilities, libbpf and bpftool versions, start result). An observation, never a support guarantee. 1.1 adds the optional `coverage`, `hook_groups` and `redaction_policy_version`.
- File event v1.0 ([schema](../../packages/contracts/schemas/sensor/file-event.v1.schema.json)) and network event v1.0 ([schema](../../packages/contracts/schemas/sensor/network-event.v1.schema.json)): separate contracts that share the identity block of the process contract (DEC-1C-09). The process contract stays at 1.1.
- Health v1.2 adds the optional `kernel_groups`, `coverage` and `counters.normalizer.dropped_by_policy` (DEC-1C-15). Sensor configuration 1.1 adds `collection` and an inline `redaction_policy` (DEC-1C-17).
- Fixtures: [`fixtures/sensor/file-net/`](../../packages/contracts/fixtures/sensor/file-net/) (synthetic paths under one test root, loopback and documentation addresses) and [`fixtures/sensor/redaction/`](../../packages/contracts/fixtures/sensor/redaction/).

Contract rules: `null` means unknown, never a guessed value; 64-bit integers are decimal strings; monotonic time is separate from UTC and not comparable across boots. An empty `comm` or cgroup 0 in a wire record is reported as unknown (`null`).

## Layout

```text
include/agentforge/sensor/   public headers (interfaces above, ids, error, result, config, sequence, queue, pipeline, health)
  wire/                      raw_event_v1.h (C layout) and parser.hpp
src/                         implementations (nlohmann-json is a private dependency)
mock/                        agentforge::sensor_mock: MockEventSource, FaultPlan, wire encoder (tests and benchmarks only)
transport/                   agentforge::sensor_transport: batcher, backoff, stream tracker, connection interfaces; framing
                             and the protocol v1 codec are in ../event-processing, forwarded by headers here;
  testing/                   in-memory connections (MemoryNetwork) for tests
spool/                       agentforge::sensor_spool: the encrypted durable spool (segments, commit state, quarantine)
tls/                         agentforge::sensor_tls: TLS 1.3 connector and listener with mutual authentication;
                             forge-dev-pki; see tls/README.md
sender/                      agentforge::sensor_sender: drains the spool to the receiver; see sender/README.md
receiver/                    agentforge::sensor_receiver and forge-sensor-test-receiver (loopback development
                             receiver, not an ingestion endpoint); see receiver/README.md
delivery/                    agentforge::sensor_delivery: the opt-in delivery output (SpoolSink, stream epoch store,
                             delivery health), configuration 1.3; see delivery/README.md
collector/                   agentforge::sensor_collector: the one-process composition (DeliveryRuntime),
                             forge-sensor-mock-collector and the process-level crash test; see collector/README.md
loopback/                    end-to-end tests of spool, sender, TLS, receiver and collector over 127.0.0.1
tests/                       GoogleTest: 0B contract and loader tests, tests/unit (one file per component), tests/property
fuzz/                        libFuzzer harnesses, corpus replay driver, corpus generator, generated seed corpus
bench/                       Google Benchmark microbenchmarks (optional)
tools/                       portable lab checker (forge_sensor_lab_check) and its library: lab_check (process runs),
                             lab_check_file_net (file and network runs), lab_tools (pretty lines, reconciliation, raw capture)
ebpf/                        BPF programs (C, CO-RE): af_process, af_file, af_net; af_common.bpf.h (shared maps),
                             af_process_abi.h (counters), test-only attach probe; Linux + AGENTFORGE_ENABLE_EBPF
linux/                       Linux adapter: capabilities, LinuxClock (always on Linux); LibbpfProcessSource with hook groups,
                             skeleton glue (process_skeleton.cpp, group_skeletons.cpp), libbpf log
  tools/                     forge_sensor_smoke (eBPF build only); af_lab_workload (synthetic lab workload, no privilege)
  tests/                     labels "linux" (clock, capabilities) and "ebpf" (handles, source without privileges)
tests/lab/                   lab harness scripts, synthetic and control workloads, expectations
```

## Linux eBPF build and lab runs

- Prerequisites (lab: Ubuntu 24.04, Clang 18, libbpf 1.3, libelf, bpftool 7.4; [linux-validation.md](../../docs/operations/linux-validation.md)). Generate the kernel header first, non-root, into the build tree: `bash scripts/verify-ebpf-env.sh --generate-vmlinux --output-dir build/linux-integration/generated`. CMake never generates it and fails with that command when it is missing.
- Build: `cmake --preset linux-integration && cmake --build --preset linux-integration --parallel 1 && ctest --preset linux-integration`. The BPF objects are compiled with `clang -target bpf -D__TARGET_ARCH_<arm64|x86>` and stripped of DWARF (BTF kept); `bpftool gen skeleton` writes one skeleton header per object (`af_process`, `af_file`, `af_net`) into the build tree. Since 1C the objects are compiled with `-mcpu=v3` (atomic sequence allocation; kernel 5.12 or later). Nothing generated is committed.
- Privileges ([ADR-0014](../../docs/adr/ADR-0014-sensor-privilege-model-and-process-hooks.md)): the loader needs exactly CAP_BPF and CAP_PERFMON and runs as the non-root user under `sudo setpriv` in the lab. It refuses root and CAP_SYS_ADMIN. Nothing is pinned; everything is released when the process exits.
- Kernel data read: PID, TGID, UID, GID, cgroup ID, task and parent start times, parent TGID, the 16-byte command name and the exit status. Not read: the exec filename, argv, environment, file contents (DEC-1B-06).
- Lab runs and the two-terminal owner demonstration: [linux-validation.md section 11.6](../../docs/operations/linux-validation.md#116-phase-1b-live-runs-authorized-lab-only) and [DEVELOPMENT.md section 9.8](../../DEVELOPMENT.md).
- Phase 1C lab runs (`tests/lab/run-file-net.sh`: `file-net`, `file-net-overflow`, `file-net-timing`) and the three-terminal owner demonstration (`tests/lab/prepare-file-net-demo.sh`): [linux-validation.md section 11.7](../../docs/operations/linux-validation.md#117-phase-1c-live-runs-authorized-lab-only) and [DEVELOPMENT.md section 9.9](../../DEVELOPMENT.md). The privileges are unchanged: CAP_BPF and CAP_PERFMON.
- UTC uncertainty (`time_uncertainty_ns`, printed as `+/-...us`): the spread of the UTC, monotonic, UTC sampling plus the kernel's `adjtimex` maximum error (`maxerror`, read-only query). The kernel adds 500 µs to `maxerror` every second until the time daemon corrects the clock, so the bound grows between corrections and drops after one. On `agentforge-lab` (`systemd-timesyncd`, 34-minute poll) it was ±59 ms to ±404 ms on 2026-12-08 while the measured offset was under 1 ms; it can approach about 1 s just before a poll. It bounds the UTC mapping only: ordering within one boot uses `monotonic_ns` and the sequence. Validated runs and evidence report it as observed; nothing narrows it artificially ([Phase 1B evidence](../../docs/evidence/phase-1b/README.md) section 7).
- Health while starting: before the hooks attach they are `not_attempted`, and the Phase 1A rule (FR-SEN-020) counts any hook that is not `attached` as `hook_unavailable`. The first health record of every start is therefore `state: starting` with `degraded_reasons: ["hook_unavailable"]`; the record after a successful attach is `running` without it. Read `degraded_reasons` together with `state` and the hook reports. Whether `starting` should report pending hooks differently is an open decision for 1D.

## Build, test, fuzz and benchmark

Prerequisites, presets and the lab workflow are in [DEVELOPMENT.md](../../DEVELOPMENT.md).

```bash
export VCPKG_ROOT="$HOME/vcpkg"
cmake --preset dev && cmake --build --preset dev && ctest --preset dev    # 793 tests on the Mac at c303dc5, label "portable"

# Benchmarks: Release build with the optional 'benchmarks' vcpkg feature (Google Benchmark)
cmake --preset bench && cmake --build --preset bench
./build/bench/native/forge-sensor/bench/forge_sensor_bench --benchmark_repetitions=5 --benchmark_report_aggregates_only=true

# Fuzzing (Linux, LLVM Clang 18 with libFuzzer; run under setarch -R)
CC=clang-18 CXX=clang++-18 cmake --preset fuzz && cmake --build --preset fuzz
setarch "$(uname -m)" -R ./build/fuzz/native/forge-sensor/fuzz/fuzz_raw_event_parser -max_total_time=60 \
  "$(mktemp -d)" native/forge-sensor/fuzz/corpus/raw_event
```

- Harnesses: `fuzz_raw_event_parser` (corpus `raw_event`), `fuzz_config_loader` (`config`), `fuzz_fixture_loader` (`fixture`) and, since Phase 1D, `fuzz_frame_decoder` (`frame`), `fuzz_protocol_message` (`protocol_message`) and `fuzz_spool_segment` (`corpus-spool/segment`, generated by `forge_sensor_spool_corpus_generator`). Give libFuzzer a scratch directory first so new inputs never land in the checked-in corpus.
- Every harness also builds on every platform as `forge_sensor_replay_<name>`, which ctest runs over the corpus (`FuzzCorpusReplay.*`).
- The corpus is generated: `forge_sensor_corpus_generator --write native/forge-sensor/fuzz/corpus`. The `FuzzCorpus.MatchesGenerator` test fails when the files differ from the generator.
- Golden files are regenerated with `AGENTFORGE_UPDATE_GOLDEN=1 ctest --preset dev -R 'GoldenStream|SharedFixture'`. Review the diff: a golden change is a contract change.
- Benchmark numbers describe the portable core on the machine that ran them. They are not sensor performance claims ([evidence](../../docs/evidence/phase-1a/README.md)).

Results on 2026-12-07 are in the [Phase 1A evidence](../../docs/evidence/phase-1a/README.md).

## Rules for changes

- C++20 without compiler extensions or named modules (CON-018, DEC-0B-07). RAII and move-only handles; no raw owning pointers; no exceptions across interfaces; bounded buffers and queues.
- Format with clang-format 18 and lint with clang-tidy 18 (repository `.clang-format` and `.clang-tidy`). `tests/.clang-tidy` and `linux/tests/.clang-tidy` relax checks for GoogleTest code, with reasons.
- Portable sources include no operating-system headers (`scripts/check-native-portability.sh`, run in CI). Linux-only code goes under `native/forge-sensor/ebpf/` and `native/forge-sensor/linux/` behind `AGENTFORGE_ENABLE_EBPF` and the `linux-integration` preset. Never add a macOS kernel collector, real or simulated.
- A contract change starts in `packages/contracts` and must pass its drift check. Update the C++ types, the fixtures and the expectations in the same change. Error-code enums (`ErrorCode`, `ParseErrorCode`, `ConfigErrorCode`, `FixtureErrorCode`) are append-only.
