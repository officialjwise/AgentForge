#pragma once

// Shared helpers for the Phase 1A unit tests: the synthetic boot, a clock that maps the main
// fixture's monotonic times to its UTC times, wire records and a pipeline assembly.

#include <chrono>
#include <cstddef>
#include <cstdint>
#include <cstdlib>
#include <filesystem>
#include <fstream>
#include <memory>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include <variant>
#include <vector>

#include <gtest/gtest.h>

#include "agentforge/sensor/clock.hpp"
#include "agentforge/sensor/event_sink.hpp"
#include "agentforge/sensor/event_source.hpp"
#include "agentforge/sensor/health.hpp"
#include "agentforge/sensor/health_reporter.hpp"
#include "agentforge/sensor/ids.hpp"
#include "agentforge/sensor/mock/mock_event_source.hpp"
#include "agentforge/sensor/mock/wire_encoder.hpp"
#include "agentforge/sensor/normalizer.hpp"
#include "agentforge/sensor/pipeline.hpp"
#include "agentforge/sensor/wire/parser.hpp"
#include "agentforge/sensor/workload_resolver.hpp"
#include "test_support.hpp"

namespace agentforge::sensor::test {

inline constexpr std::string_view kCollector = "synthetic-collector-0001";
/// 2026-01-01T00:00:00Z: the main fixture's UTC at monotonic zero.
inline constexpr std::int64_t kFixtureUtcAtZeroNs = 1'767'225'600'000'000'000;

inline BootId boot(std::uint8_t last) {
  std::array<std::uint8_t, BootId::kByteLength> bytes{};
  bytes[6] = 0x40;  // version 4
  bytes[8] = 0x80;  // RFC 4122 variant
  bytes[15] = last;
  return BootId{bytes};
}

inline std::filesystem::path main_fixture() {
  return sensor_fixtures_dir() / "process-exec-exit.synthetic.v1.jsonl";
}

/// Clock at monotonic `now`, UTC aligned with the main fixture.
inline std::unique_ptr<FakeClock> fixture_clock(std::uint64_t now = 2'000'000'000,
                                                TimeUncertainty uncertainty = {}) {
  return std::make_unique<FakeClock>(
      boot(1), now, UtcTime{kFixtureUtcAtZeroNs + static_cast<std::int64_t>(now)}, uncertainty);
}

/// A valid exec record as the parser returns it.
inline wire::ParsedEvent sample_exec() {
  wire::ParsedEvent event;
  event.type = EventType::process_exec;
  event.kernel_seq = 7;
  event.monotonic_ns = 1'000'050'000;
  event.cpu = 3;
  event.pid = 4100;
  event.tid = 4100;
  event.ppid = 4000;
  event.uid = 1000;
  event.gid = 1000;
  event.start_time_ns = 1'000'000'000;
  event.parent_start_time_ns = 900'000'000;
  event.cgroup_id = 4242;
  event.comm = *decltype(event.comm)::from("syn-shell");
  event.filename = *decltype(event.filename)::from("/opt/synthetic/bin/syn-shell");
  return event;
}

inline wire::ParsedEvent sample_exit() {
  wire::ParsedEvent event = sample_exec();
  event.type = EventType::process_exit;
  event.monotonic_ns = 1'900'000'000;
  event.gid = 0;
  event.filename = {};
  event.exit_code = 3;
  return event;
}

/// A successful create-for-write open of a synthetic path by the process of sample_exec().
inline wire::ParsedEvent sample_file_open() {
  wire::ParsedEvent event;
  event.record_class = wire::RecordClass::file;
  event.kernel_seq = 8;
  event.monotonic_ns = 1'100'000'000;
  event.cpu = 1;
  event.pid = 4100;
  event.tid = 4101;
  event.uid = 1000;
  event.start_time_ns = 1'000'000'000;
  event.cgroup_id = 4242;
  event.comm = *decltype(event.comm)::from("syn-shell");
  wire::ParsedFile file;
  file.operation = wire::FileOperation::open;
  file.dirfd = AF_RAW_DIRFD_CWD;
  file.result = 0;
  file.flags = 01101;  // O_WRONLY | O_CREAT | O_TRUNC, the same value in both ABIs
  file.mode = 0644;
  file.abi = AF_RAW_ABI_LINUX_ARM;
  file.path.text = *decltype(file.path.text)::from("/srv/synthetic/work/alpha.txt");
  event.detail = file;
  return event;
}

/// A failed unlink (ENOENT) relative to a directory descriptor.
inline wire::ParsedEvent sample_file_unlink() {
  wire::ParsedEvent event = sample_file_open();
  event.kernel_seq = 9;
  event.monotonic_ns = 1'200'000'000;
  wire::ParsedFile file;
  file.operation = wire::FileOperation::unlink;
  file.dirfd = 7;
  file.result = -2;
  file.abi = AF_RAW_ABI_LINUX_ARM;
  file.path.text = *decltype(file.path.text)::from("missing.txt");
  event.detail = file;
  return event;
}

inline wire::ParsedEvent sample_file_rename() {
  wire::ParsedEvent event = sample_file_open();
  event.kernel_seq = 10;
  event.monotonic_ns = 1'300'000'000;
  wire::ParsedFile file;
  file.operation = wire::FileOperation::rename;
  file.abi = AF_RAW_ABI_LINUX_ARM;
  file.flags = 1;  // RENAME_NOREPLACE
  file.path.text = *decltype(file.path.text)::from("/srv/synthetic/work/alpha.txt");
  file.new_path.text = *decltype(file.new_path.text)::from("/srv/synthetic/work/beta.txt");
  event.detail = file;
  return event;
}

/// A loopback TCP connect by the process of sample_exec(); the source port is not assigned yet.
inline wire::ParsedEvent sample_tcp_connect() {
  wire::ParsedEvent event;
  event.record_class = wire::RecordClass::network;
  event.kernel_seq = 11;
  event.monotonic_ns = 1'400'000'000;
  event.cpu = 0;
  event.pid = 4100;
  event.tid = 4100;
  event.uid = 1000;
  event.start_time_ns = 1'000'000'000;
  event.cgroup_id = 4242;
  event.comm = *decltype(event.comm)::from("syn-shell");
  wire::ParsedNetwork network;
  network.operation = wire::NetworkOperation::tcp_connect;
  network.family = AF_RAW_FAMILY_IPV4;
  network.src_addr = {127, 0, 0, 1};
  network.dst_addr = {127, 0, 0, 1};
  network.src_port = 0;
  network.dst_port = 18080;
  network.old_state = AF_RAW_TCP_CLOSE;
  network.new_state = AF_RAW_TCP_SYN_SENT;
  network.attribution = AF_RAW_ATTRIBUTION_PROCESS_CONTEXT;
  network.socket_cookie = 9001;
  event.detail = network;
  return event;
}

inline wire::ParsedEvent sample_tcp_established() {
  wire::ParsedEvent event = sample_tcp_connect();
  event.kernel_seq = 12;
  event.monotonic_ns = 1'400'100'000;
  auto& network = std::get<wire::ParsedNetwork>(event.detail);
  network.operation = wire::NetworkOperation::tcp_established;
  network.src_port = 40000;
  network.old_state = AF_RAW_TCP_SYN_SENT;
  network.new_state = AF_RAW_TCP_ESTABLISHED;
  network.attribution = AF_RAW_ATTRIBUTION_SOCKET_MAP;
  return event;
}

inline wire::ParsedEvent sample_tcp_close() {
  wire::ParsedEvent event = sample_tcp_established();
  event.kernel_seq = 13;
  event.monotonic_ns = 1'500'000'000;
  auto& network = std::get<wire::ParsedNetwork>(event.detail);
  network.operation = wire::NetworkOperation::tcp_close;
  network.old_state = AF_RAW_TCP_FIN_WAIT2;
  network.new_state = AF_RAW_TCP_CLOSE;
  return event;
}

/// The workload map of the main fixture: cgroup 4242 is the synthetic workload.
inline std::vector<WorkloadMapping> fixture_workloads() {
  return {WorkloadMapping{CgroupId{4242}, "wl-synthetic-0001", true}};
}

/// Everything a pipeline test needs, owned in one place.
struct PipelineRig {
  std::unique_ptr<FakeClock> clock = fixture_clock();
  std::unique_ptr<mock::MockEventSource> source;
  std::unique_ptr<StaticWorkloadResolver> resolver;
  std::unique_ptr<ProcessNormalizer> normalizer;
  std::unique_ptr<EventSink> sink;
  // The default InMemorySink, or nullptr when the test supplied its own sink.
  InMemorySink* memory_sink{nullptr};
  RecordingHealthReporter reporter;
  std::unique_ptr<SensorPipeline> pipeline;

  [[nodiscard]] InMemorySink& memory() const { return *memory_sink; }
};

inline PipelineOptions default_options() {
  PipelineOptions options;
  options.collector_id = std::string{kCollector};
  options.config_version = "test-config-1";
  options.poll_timeout = std::chrono::milliseconds{5};
  options.health_interval = std::chrono::milliseconds{1000};
  return options;
}

/// Builds a pipeline over the main fixture. `sink` defaults to an InMemorySink.
inline std::unique_ptr<PipelineRig> make_rig(
    mock::FaultPlan plan = {}, PipelineOptions options = default_options(),
    std::unique_ptr<EventSink> sink = nullptr,
    const std::optional<std::vector<CgroupId>>& allowlist = {}) {
  auto rig = std::make_unique<PipelineRig>();
  mock::MockHooks hooks;
  FakeClock* clock = rig->clock.get();
  hooks.on_boot_change = [clock] { clock->reboot(boot(2), 1'000'000); };
  auto source = mock::MockEventSource::from_fixture(main_fixture(), std::move(plan), hooks);
  if (!source.has_value()) {
    return nullptr;
  }
  rig->source = std::move(source).value();
  rig->resolver = std::make_unique<StaticWorkloadResolver>(fixture_workloads(), allowlist);
  rig->normalizer =
      std::make_unique<ProcessNormalizer>(*rig->clock, *rig->resolver, options.config_version);
  if (sink) {
    rig->sink = std::move(sink);
  } else {
    auto memory = std::make_unique<InMemorySink>();
    rig->memory_sink = memory.get();
    rig->sink = std::move(memory);
  }
  auto pipeline = SensorPipeline::create(
      std::move(options), SensorPipeline::Parts{*rig->source, *rig->normalizer, *rig->sink,
                                                *rig->clock, rig->reporter});
  if (!pipeline.has_value()) {
    return nullptr;
  }
  rig->pipeline = std::move(pipeline).value();
  return rig;
}

// Set AGENTFORGE_UPDATE_GOLDEN=1 to rewrite a golden file from the current output; review the
// diff before committing it.
inline bool update_golden(const std::filesystem::path& path, const std::string& content) {
  const char* flag = std::getenv("AGENTFORGE_UPDATE_GOLDEN");  // NOLINT(concurrency-mt-unsafe)
  if (flag == nullptr || std::string_view{flag} != "1") {
    return false;
  }
  std::ofstream output(path, std::ios::binary | std::ios::trunc);
  output << content;
  return static_cast<bool>(output);
}

/// The reconciliation equations of health.hpp, for a pipeline that is stopped or idle.
inline void expect_reconciled(const StageCounters& counters) {
  EXPECT_EQ(counters.source.received, counters.parser.rejected + counters.parser.accepted);
  EXPECT_EQ(counters.parser.accepted,
            counters.normalizer.filtered + counters.normalizer.dropped_by_policy +
                counters.normalizer.failed + counters.normalizer.normalized);
  // Lifecycle records (1.3) are sequenced like events; lifecycle_generated is 0 without them.
  EXPECT_EQ(counters.normalizer.normalized + counters.lifecycle_generated,
            counters.sequenced + counters.sequence_exhausted_drops);
  const auto& queue = counters.queue;
  EXPECT_EQ(counters.sequenced,
            queue.pushed + queue.dropped_newest + queue.block_timeouts + queue.rejected_closed);
  EXPECT_EQ(queue.pushed, queue.popped + queue.dropped_oldest + queue.cleared + queue.depth);
  EXPECT_EQ(queue.popped, counters.sink.submitted);
  EXPECT_EQ(counters.sink.submitted, counters.sink.accepted + counters.sink.rejected);
  std::uint64_t by_code = 0;
  for (const auto count : counters.parser.rejected_by_code) {
    by_code += count;
  }
  EXPECT_EQ(by_code, counters.parser.rejected);
  EXPECT_LE(queue.high_watermark, queue.capacity);
}

}  // namespace agentforge::sensor::test
