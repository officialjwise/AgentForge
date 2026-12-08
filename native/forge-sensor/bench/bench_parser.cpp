// Wire parsing and normalization cost per record, with per-event latency percentiles.

#include <algorithm>
#include <chrono>
#include <cstddef>
#include <cstdint>
#include <optional>
#include <string>
#include <variant>
#include <vector>

#include <benchmark/benchmark.h>

#include "agentforge/sensor/clock.hpp"
#include "agentforge/sensor/event_source.hpp"
#include "agentforge/sensor/mock/wire_encoder.hpp"
#include "agentforge/sensor/normalized_event.hpp"
#include "agentforge/sensor/normalizer.hpp"
#include "agentforge/sensor/redaction.hpp"
#include "agentforge/sensor/wire/parser.hpp"
#include "agentforge/sensor/wire/raw_event_v1.h"
#include "agentforge/sensor/workload_resolver.hpp"

namespace {

namespace sensor = agentforge::sensor;

sensor::wire::ParsedEvent exec_event() {
  sensor::wire::ParsedEvent event;
  event.type = sensor::EventType::process_exec;
  event.kernel_seq = 1;
  event.monotonic_ns = 1'000'050'000;
  event.pid = 4100;
  event.tid = 4100;
  event.ppid = 4000;
  event.uid = 1000;
  event.gid = 1000;
  event.start_time_ns = 1'000'000'000;
  event.parent_start_time_ns = 900'000'000;
  event.cgroup_id = 4242;
  event.comm = decltype(event.comm)::from("syn-shell").value_or(decltype(event.comm){});
  event.filename = decltype(event.filename)::from("/opt/synthetic/bin/syn-shell")
                       .value_or(decltype(event.filename){});
  return event;
}

// Phase 1C records. The paths and addresses are synthetic.
sensor::wire::ParsedEvent file_open_event() {
  sensor::wire::ParsedEvent event;
  event.record_class = sensor::wire::RecordClass::file;
  event.kernel_seq = 2;
  event.monotonic_ns = 1'100'000'000;
  event.pid = 4100;
  event.tid = 4101;
  event.uid = 1000;
  event.start_time_ns = 1'000'000'000;
  event.cgroup_id = 4242;
  event.comm = decltype(event.comm)::from("syn-shell").value_or(decltype(event.comm){});
  sensor::wire::ParsedFile file;
  file.operation = sensor::wire::FileOperation::open;
  file.flags = 01101;  // O_WRONLY | O_CREAT | O_TRUNC
  file.mode = 0644;
  file.abi = AF_RAW_ABI_LINUX_ARM;
  using Text = decltype(file.path.text);
  file.path.text = Text::from("/srv/synthetic/work/alpha.txt").value_or(Text{});
  event.detail = file;
  return event;
}

sensor::wire::ParsedEvent tcp_connect_event() {
  sensor::wire::ParsedEvent event = file_open_event();
  event.record_class = sensor::wire::RecordClass::network;
  event.kernel_seq = 3;
  sensor::wire::ParsedNetwork network;
  network.operation = sensor::wire::NetworkOperation::tcp_connect;
  network.family = AF_RAW_FAMILY_IPV4;
  network.src_addr = {127, 0, 0, 1};
  network.dst_addr = {127, 0, 0, 1};
  network.dst_port = 18080;
  network.old_state = AF_RAW_TCP_CLOSE;
  network.new_state = AF_RAW_TCP_SYN_SENT;
  network.attribution = AF_RAW_ATTRIBUTION_PROCESS_CONTEXT;
  network.socket_cookie = 9001;
  event.detail = network;
  return event;
}

sensor::RedactionPolicy bench_policy() {
  sensor::RedactionPolicy policy;
  policy.policy_version = "bench-policy-1";
  policy.rules = {{"/srv/synthetic/work/private", sensor::RedactionAction::drop_event},
                  {"/srv/synthetic/work", sensor::RedactionAction::verbatim},
                  {"/srv/synthetic", sensor::RedactionAction::prefix_only}};
  policy.default_action = sensor::RedactionAction::prefix_only;
  return policy;
}

void parse_loop(benchmark::State& state, const sensor::RawRecord& record) {
  for (auto iteration : state) {
    static_cast<void>(iteration);  // the loop variable carries no data
    auto parsed = sensor::wire::parse_raw_event(record.view());
    benchmark::DoNotOptimize(parsed);
  }
  state.SetItemsProcessed(static_cast<std::int64_t>(state.iterations()));
  state.SetBytesProcessed(static_cast<std::int64_t>(state.iterations()) * record.length);
}

void BM_ParseFileOpen(benchmark::State& state) {
  parse_loop(state, sensor::mock::encode(file_open_event()));
}
BENCHMARK(BM_ParseFileOpen);

void BM_ParseTcpConnect(benchmark::State& state) {
  parse_loop(state, sensor::mock::encode(tcp_connect_event()));
}
BENCHMARK(BM_ParseTcpConnect);

// Parse, redact (three rules, the second matches), normalize and write the JSON line.
void file_net_to_json(benchmark::State& state, const sensor::wire::ParsedEvent& event) {
  const sensor::RawRecord record = sensor::mock::encode(event);
  const sensor::FakeClock clock(sensor::BootId{}, 2'000'000'000,
                                sensor::UtcTime{1'767'225'602'000'000'000});
  sensor::StaticWorkloadResolver resolver(
      {sensor::WorkloadMapping{sensor::CgroupId{4242}, "wl-synthetic-0001", true}}, std::nullopt);
  sensor::FileNetNormalizer normalizer(clock, resolver, std::string{"bench-1"}, bench_policy());
  const sensor::NormalizationContext context{"bench-collector", sensor::BootId{}, 1,
                                             sensor::SourceKind::synthetic_fixture};
  for (auto iteration : state) {
    static_cast<void>(iteration);  // the loop variable carries no data
    auto parsed = sensor::wire::parse_raw_event(record.view());
    auto normalized = normalizer.normalize(parsed.value(), context);
    auto json = sensor::to_json_line(normalized.value());
    benchmark::DoNotOptimize(json);
  }
  state.SetItemsProcessed(static_cast<std::int64_t>(state.iterations()));
}

void BM_FileOpenToJson(benchmark::State& state) { file_net_to_json(state, file_open_event()); }
BENCHMARK(BM_FileOpenToJson);

void BM_TcpConnectToJson(benchmark::State& state) { file_net_to_json(state, tcp_connect_event()); }
BENCHMARK(BM_TcpConnectToJson);

void BM_ParseExec(benchmark::State& state) {
  const sensor::RawRecord record = sensor::mock::encode(exec_event());
  for (auto iteration : state) {
    static_cast<void>(iteration);  // the loop variable carries no data
    auto parsed = sensor::wire::parse_raw_event(record.view());
    benchmark::DoNotOptimize(parsed);
  }
  state.SetItemsProcessed(static_cast<std::int64_t>(state.iterations()));
  state.SetBytesProcessed(static_cast<std::int64_t>(state.iterations()) * record.length);
}
BENCHMARK(BM_ParseExec);

void BM_ParseRejectBadMagic(benchmark::State& state) {
  sensor::RawRecord record = sensor::mock::encode(exec_event());
  record.bytes[0] = std::byte{0};
  for (auto iteration : state) {
    static_cast<void>(iteration);  // the loop variable carries no data
    auto parsed = sensor::wire::parse_raw_event(record.view());
    benchmark::DoNotOptimize(parsed);
  }
  state.SetItemsProcessed(static_cast<std::int64_t>(state.iterations()));
}
BENCHMARK(BM_ParseRejectBadMagic);

// Parse plus normalize (workload lookup, UTC mapping, strings); the record's JSON is not built.
// Each iteration is timed separately to report per-event p50, p99 and maximum in nanoseconds,
// which include the cost of reading the clock twice.
void BM_ParseAndNormalize(benchmark::State& state) {
  const sensor::RawRecord record = sensor::mock::encode(exec_event());
  const sensor::FakeClock clock(sensor::BootId{}, 2'000'000'000,
                                sensor::UtcTime{1'767'225'602'000'000'000});
  sensor::StaticWorkloadResolver resolver(
      {sensor::WorkloadMapping{sensor::CgroupId{4242}, "wl-synthetic-0001", true}}, std::nullopt);
  sensor::ProcessNormalizer normalizer(clock, resolver, std::string{"bench-1"});
  const sensor::NormalizationContext context{"bench-collector", sensor::BootId{}, 1,
                                             sensor::SourceKind::synthetic_fixture};
  std::vector<double> samples;
  samples.reserve(1U << 20U);
  for (auto iteration : state) {
    static_cast<void>(iteration);  // the loop variable carries no data
    const auto begin = std::chrono::steady_clock::now();
    auto parsed = sensor::wire::parse_raw_event(record.view());
    auto normalized = normalizer.normalize(parsed.value(), context);
    benchmark::DoNotOptimize(normalized);
    const auto end = std::chrono::steady_clock::now();
    if (samples.size() < samples.capacity()) {
      samples.push_back(std::chrono::duration<double, std::nano>(end - begin).count());
    }
  }
  state.SetItemsProcessed(static_cast<std::int64_t>(state.iterations()));
  if (!samples.empty()) {
    std::sort(samples.begin(), samples.end());
    const auto at = [&samples](double quantile) {
      const auto index =
          static_cast<std::size_t>(quantile * static_cast<double>(samples.size() - 1));
      return samples[index];
    };
    state.counters["p50_ns"] = at(0.50);
    state.counters["p99_ns"] = at(0.99);
    state.counters["max_ns"] = samples.back();
  }
}
BENCHMARK(BM_ParseAndNormalize);

void BM_NormalizeToJson(benchmark::State& state) {
  const sensor::RawRecord record = sensor::mock::encode(exec_event());
  const sensor::FakeClock clock(sensor::BootId{}, 2'000'000'000,
                                sensor::UtcTime{1'767'225'602'000'000'000});
  sensor::StaticWorkloadResolver resolver({}, std::nullopt);
  sensor::ProcessNormalizer normalizer(clock, resolver, std::nullopt);
  const sensor::NormalizationContext context{"bench-collector", sensor::BootId{}, 1,
                                             sensor::SourceKind::synthetic_fixture};
  const auto parsed = sensor::wire::parse_raw_event(record.view());
  const auto normalized = normalizer.normalize(parsed.value(), context);
  for (auto iteration : state) {
    static_cast<void>(iteration);  // the loop variable carries no data
    auto json = sensor::to_json_line(normalized.value());
    benchmark::DoNotOptimize(json);
  }
  state.SetItemsProcessed(static_cast<std::int64_t>(state.iterations()));
}
BENCHMARK(BM_NormalizeToJson);

}  // namespace
