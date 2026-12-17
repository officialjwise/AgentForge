// Spool (Phase 1D) on the local disk of the machine running the benchmark: append with an fsync
// per batch (the default), append with interval sync (fsync at most once per second), and reading
// unacknowledged records back (decrypt and authenticate). AES-256-GCM is on in every case.
//
// The numbers describe this machine's disk and file system (F_FULLFSYNC on macOS, fsync on Linux);
// they are not sensor performance claims. The state directory is a fresh directory under the
// system temporary directory, removed afterwards.

#include <chrono>
#include <cstddef>
#include <cstdint>
#include <filesystem>
#include <memory>
#include <random>
#include <string>
#include <system_error>
#include <utility>
#include <vector>

#include <benchmark/benchmark.h>

#include "agentforge/sensor/spool/file_system.hpp"
#include "agentforge/sensor/spool/spool.hpp"

namespace {

namespace spool = agentforge::sensor::spool;

class TemporaryDirectory {
 public:
  TemporaryDirectory() {
    std::random_device device;
    path_ = std::filesystem::temp_directory_path() /
            ("agentforge-spool-bench-" + std::to_string(device()) + std::to_string(device()));
  }
  TemporaryDirectory(const TemporaryDirectory&) = delete;
  TemporaryDirectory& operator=(const TemporaryDirectory&) = delete;
  TemporaryDirectory(TemporaryDirectory&&) = delete;
  TemporaryDirectory& operator=(TemporaryDirectory&&) = delete;
  ~TemporaryDirectory() {
    std::error_code ignored;
    std::filesystem::remove_all(path_, ignored);
  }
  [[nodiscard]] std::string string() const { return path_.string(); }

 private:
  std::filesystem::path path_;
};

spool::SpoolOptions bench_options(const std::string& directory, spool::SyncMode mode) {
  spool::SpoolOptions options;
  options.directory = directory;
  options.collector_id = "bench-collector";
  options.sync_mode = mode;
  options.max_payload_bytes = std::size_t{256} * 1024;
  options.segment_bytes = std::uint64_t{4} * 1024 * 1024;
  options.budget_bytes = std::uint64_t{256} * 1024 * 1024;
  return options;
}

spool::BatchInput batch(std::uint64_t number, const std::vector<std::uint8_t>& payload) {
  spool::BatchInput input;
  for (std::size_t index = 0; index < 8; ++index) {
    input.batch_id.bytes[8 + index] = static_cast<std::uint8_t>(number >> (8U * (7 - index)));
  }
  input.stream_epoch = 1;
  input.first_sequence = number * 64;
  input.last_sequence = input.first_sequence + 63;
  input.event_count = 64;
  input.created_monotonic_ns = number;
  input.payload = payload;
  return input;
}

// Settles everything appended so far, so the budget is never reached (not timed).
void drain(spool::Spool& instance) {
  spool::SpoolCursor cursor;
  for (;;) {
    auto records = instance.read_pending(cursor, 256);
    if (!records || records.value().empty()) {
      return;
    }
    for (const auto& record : records.value()) {
      static_cast<void>(instance.acknowledge(record.meta.id, true));
    }
  }
}

void append_benchmark(benchmark::State& state, spool::SyncMode mode) {
  const TemporaryDirectory directory;
  const auto file_system = spool::make_posix_file_system();
  auto opened = spool::Spool::open(bench_options(directory.string(), mode), *file_system);
  if (!opened) {
    state.SkipWithError(opened.error().message);
    return;
  }
  auto& instance = *opened.value();
  const std::vector<std::uint8_t> payload(static_cast<std::size_t>(state.range(0)), 0x5A);
  std::uint64_t number = 0;
  for (auto iteration : state) {
    static_cast<void>(iteration);  // the loop variable carries no data
    auto appended = instance.append(batch(++number, payload));
    if (!appended || appended.value().outcome != spool::AppendOutcome::stored) {
      state.SkipWithError("append failed or dropped");
      return;
    }
    if (number % 512 == 0) {
      state.PauseTiming();
      drain(instance);
      state.ResumeTiming();
    }
  }
  static_cast<void>(instance.close());
  state.SetItemsProcessed(static_cast<std::int64_t>(state.iterations()));
  state.SetBytesProcessed(static_cast<std::int64_t>(state.iterations()) * state.range(0));
}

void BM_SpoolAppendFsyncEveryBatch(benchmark::State& state) {
  append_benchmark(state, spool::SyncMode::every_batch);
}
BENCHMARK(BM_SpoolAppendFsyncEveryBatch)->Arg(4096)->Arg(std::int64_t{64} * 1024)->UseRealTime();

void BM_SpoolAppendIntervalSync(benchmark::State& state) {
  append_benchmark(state, spool::SyncMode::interval);
}
BENCHMARK(BM_SpoolAppendIntervalSync)->Arg(4096)->Arg(std::int64_t{64} * 1024)->UseRealTime();

// Reads back (and authenticates) 256 unacknowledged records per iteration.
void BM_SpoolReadBack(benchmark::State& state) {
  const TemporaryDirectory directory;
  const auto file_system = spool::make_posix_file_system();
  auto opened = spool::Spool::open(bench_options(directory.string(), spool::SyncMode::interval),
                                   *file_system);
  if (!opened) {
    state.SkipWithError(opened.error().message);
    return;
  }
  auto& instance = *opened.value();
  const std::vector<std::uint8_t> payload(static_cast<std::size_t>(state.range(0)), 0x5A);
  constexpr std::uint64_t kRecords = 256;
  for (std::uint64_t number = 1; number <= kRecords; ++number) {
    if (!instance.append(batch(number, payload))) {
      state.SkipWithError("append failed");
      return;
    }
  }
  static_cast<void>(instance.flush());
  for (auto iteration : state) {
    static_cast<void>(iteration);  // the loop variable carries no data
    spool::SpoolCursor cursor;
    auto records = instance.read_pending(cursor, kRecords);
    if (!records || records.value().size() != kRecords) {
      state.SkipWithError("read back failed");
      return;
    }
    benchmark::DoNotOptimize(records);
  }
  const auto items =
      static_cast<std::int64_t>(state.iterations()) * static_cast<std::int64_t>(kRecords);
  state.SetItemsProcessed(items);
  state.SetBytesProcessed(items * state.range(0));
}
BENCHMARK(BM_SpoolReadBack)->Arg(4096)->Arg(std::int64_t{64} * 1024)->UseRealTime();

}  // namespace
