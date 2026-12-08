// forge-sensor-mock-collector (Phase 1D): the collector delivery composition driven by the mock
// source, for loopback runs and process-level crash tests on any POSIX host. It replays a
// synthetic fixture through the real pipeline, the encrypted spool, the sender and TLS 1.3 with
// mutual authentication to a receiver. Every event is synthetic (the source labels itself
// synthetic_fixture): nothing this tool sends is live evidence.
//
//   forge-sensor-mock-collector --config FILE --fixture FILE [--repeat N] [--boot-id UUID]
//       [--drain-timeout-ms N] [--summary FILE] [--ready-file FILE]
//
// Exit codes: 0 the spool drained to the receiver; 3 records remain in the spool when the drain
// timeout passed (not lost: the next run sends them); 2 usage; 4 setup failed (configuration, TLS
// files, spool, pipeline); 5 the run failed. No signal handling: SIGTERM or SIGKILL end the process
// at once, which is what the crash tests need (records not yet in the spool are then lost, and the
// stream ends without sensor_stop).

#include <chrono>
#include <cstddef>
#include <cstdint>
#include <exception>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <memory>
#include <optional>
#include <string>
#include <string_view>
#include <system_error>
#include <utility>
#include <vector>

#include <nlohmann/json.hpp>

#include "agentforge/sensor/clock.hpp"
#include "agentforge/sensor/collector/delivery_runtime.hpp"
#include "agentforge/sensor/config.hpp"
#include "agentforge/sensor/health.hpp"
#include "agentforge/sensor/health_reporter.hpp"
#include "agentforge/sensor/ids.hpp"
#include "agentforge/sensor/mock/fault_plan.hpp"
#include "agentforge/sensor/mock/mock_event_source.hpp"
#include "agentforge/sensor/normalizer.hpp"
#include "agentforge/sensor/pipeline.hpp"
#include "agentforge/sensor/sender/sender.hpp"
#include "agentforge/sensor/spool/file_system.hpp"
#include "agentforge/sensor/transport/backoff.hpp"
#include "agentforge/sensor/transport/batcher.hpp"
#include "agentforge/sensor/workload_resolver.hpp"

namespace {

namespace sensor = agentforge::sensor;
namespace fs = std::filesystem;
using Json = nlohmann::json;

constexpr int kExitDrained = 0;
constexpr int kExitUsage = 2;
constexpr int kExitNotDrained = 3;
constexpr int kExitSetup = 4;
constexpr int kExitRun = 5;
constexpr std::uint64_t kMaxRepeat = 10'000'000;
constexpr std::uint64_t kMaxDrainMs = 600'000;
constexpr std::chrono::hours kIdleTimeout{24};
constexpr std::string_view kDefaultBootId = "a5a5a5a5-0000-4000-8000-00000000d001";
constexpr std::string_view kSummaryFormat = "agentforge.sensor.mock_collector_summary";

struct Options {
  std::string config;
  std::string fixture;
  std::string summary;
  std::string ready_file;
  std::uint64_t repeat{1};
  std::string boot_id{kDefaultBootId};
  std::chrono::milliseconds drain_timeout{10'000};
};

void usage(std::ostream& out) {
  out << "usage: forge-sensor-mock-collector --config FILE --fixture FILE [--repeat N]\n"
         "           [--boot-id UUID] [--drain-timeout-ms N] [--summary FILE] [--ready-file FILE]\n"
         "  --config FILE          configuration 1.3: source \"mock\", spool and delivery "
         "sections\n"
         "  --fixture FILE         synthetic fixture of process events to replay\n"
         "  --repeat N             replays of the fixture, 1 to 10000000 (default 1)\n"
         "  --boot-id UUID         boot ID of the synthetic stream (default "
      << kDefaultBootId
      << ")\n"
         "  --drain-timeout-ms N   wait for the spool to drain, 0 to 600000 (default 10000)\n"
         "  --summary FILE         write the JSON summary here at the end (0600)\n"
         "  --ready-file FILE      created once the pipeline runs\n"
         "exit: 0 drained, 3 records left in the spool, 2 usage, 4 setup failed, 5 run failed\n";
}

std::optional<std::uint64_t> parse_number(std::string_view text, std::uint64_t max) {
  if (text.empty() || text.size() > 20) {
    return std::nullopt;
  }
  std::uint64_t value = 0;
  for (const char digit : text) {
    if (digit < '0' || digit > '9') {
      return std::nullopt;
    }
    const auto next = static_cast<std::uint64_t>(digit - '0');
    if (value > (max - next) / 10) {
      return std::nullopt;
    }
    value = value * 10 + next;
  }
  return value;
}

std::optional<Options> parse_arguments(const std::vector<std::string_view>& arguments) {
  Options options;
  for (std::size_t index = 0; index < arguments.size(); ++index) {
    const std::string_view name = arguments[index];
    if (name == "--help" || name == "-h") {
      usage(std::cout);
      return std::nullopt;
    }
    if (index + 1 >= arguments.size()) {
      std::cerr << "forge-sensor-mock-collector: " << name << " needs a value\n";
      return std::nullopt;
    }
    const std::string_view value = arguments[++index];
    if (name == "--config") {
      options.config = value;
    } else if (name == "--fixture") {
      options.fixture = value;
    } else if (name == "--summary") {
      options.summary = value;
    } else if (name == "--ready-file") {
      options.ready_file = value;
    } else if (name == "--boot-id") {
      options.boot_id = value;
    } else if (name == "--repeat") {
      const auto repeat = parse_number(value, kMaxRepeat);
      if (!repeat || *repeat == 0) {
        std::cerr << "forge-sensor-mock-collector: --repeat is 1 to " << kMaxRepeat << "\n";
        return std::nullopt;
      }
      options.repeat = *repeat;
    } else if (name == "--drain-timeout-ms") {
      const auto drain = parse_number(value, kMaxDrainMs);
      if (!drain) {
        std::cerr << "forge-sensor-mock-collector: --drain-timeout-ms is 0 to " << kMaxDrainMs
                  << "\n";
        return std::nullopt;
      }
      options.drain_timeout = std::chrono::milliseconds{*drain};
    } else {
      std::cerr << "forge-sensor-mock-collector: unknown option " << name << "\n";
      return std::nullopt;
    }
  }
  if (options.config.empty() || options.fixture.empty()) {
    std::cerr << "forge-sensor-mock-collector: --config and --fixture are required\n";
    return std::nullopt;
  }
  return options;
}

// Writes `text` to `path` with owner-only permissions: a temporary file in the same directory,
// then a rename, so a reader never sees half a summary.
bool write_private_file(const std::string& path, const std::string& text) {
  const fs::path target(path);
  const fs::path temporary = target.string() + ".tmp";
  {
    std::ofstream out(temporary, std::ios::binary | std::ios::trunc);
    if (!out) {
      return false;
    }
    std::error_code error;
    fs::permissions(temporary, fs::perms::owner_read | fs::perms::owner_write,
                    fs::perm_options::replace, error);
    if (error) {
      return false;
    }
    out << text;
    if (!out.flush()) {
      return false;
    }
  }
  std::error_code error;
  fs::rename(temporary, target, error);
  return !error;
}

Json summary_of(const sensor::collector::DeliveryRuntime& runtime,
                const sensor::HealthSnapshot& snapshot, const std::string& collector_id,
                bool drained) {
  const sensor::sender::SenderStatus status = runtime.sender_status();
  Json summary = Json::object();
  summary["format"] = kSummaryFormat;
  summary["version"] = 1;
  summary["synthetic"] = true;
  summary["collector_id"] = collector_id;
  summary["boot_id"] = snapshot.boot_id.to_string();
  summary["stream_epoch"] = snapshot.stream_epoch;
  summary["last_sequence"] =
      snapshot.last_sequence.has_value() ? Json(*snapshot.last_sequence) : Json();
  summary["drained"] = drained;
  summary["sender"] = Json{{"connect_attempts", status.connect_attempts},
                           {"sessions", status.sessions},
                           {"reconnects", status.reconnects},
                           {"batches_sent", status.batches_sent},
                           {"loss_batches_sent", status.loss_batches_sent},
                           {"durable_acks", status.durable_acks},
                           {"non_durable_acks", status.non_durable_acks},
                           {"duplicates", status.duplicates},
                           {"settled_by_coverage", status.settled_by_coverage},
                           {"retryable_rejections", status.retryable_rejections},
                           {"quarantined", status.quarantined},
                           {"quarantined_events", status.quarantined_events},
                           {"unsendable_records", status.unsendable_records},
                           {"settle_failures", status.settle_failures},
                           {"pending_records", status.pending_records}};
  const auto& health = runtime.health();
  const auto spool_loss = health.spool_loss();
  const auto transport_loss = health.transport_loss();
  summary["loss"] =
      Json{{"spool", spool_loss.has_value() ? Json(*spool_loss) : Json()},
           {"transport", transport_loss.has_value() ? Json(*transport_loss) : Json()}};
  summary["degraded_reasons"] = health.degraded_reasons();
  return summary;
}

int run(const Options& options) {
  auto loaded = sensor::load_sensor_config(options.config);
  if (!loaded.has_value()) {
    std::cerr << "forge-sensor-mock-collector: the configuration is not valid ("
              << loaded.error().size() << " problems)\n";
    for (const auto& problem : loaded.error()) {
      std::cerr << "  " << problem.path << ": " << problem.message << "\n";
    }
    return kExitSetup;
  }
  const sensor::SensorConfig config = std::move(loaded).value();
  if (config.source != sensor::SourceSelection::mock) {
    std::cerr << "forge-sensor-mock-collector: the configuration's source must be \"mock\"\n";
    return kExitSetup;
  }
  const auto boot = sensor::BootId::parse(options.boot_id);
  if (!boot.has_value()) {
    std::cerr << "forge-sensor-mock-collector: --boot-id is not a UUID\n";
    return kExitUsage;
  }

  const sensor::SystemClock clock(*boot);
  const std::unique_ptr<sensor::spool::SpoolFileSystem> file_system =
      sensor::spool::make_posix_file_system();
  sensor::transport::RandomBatchIdSource ids;
  sensor::transport::OpenSslRandomSource random;
  auto opened =
      sensor::collector::DeliveryRuntime::open(config, {*file_system, clock, ids, random, nullptr});
  if (!opened.has_value()) {
    std::cerr << "forge-sensor-mock-collector: " << opened.error().message << "\n";
    return kExitSetup;
  }
  sensor::collector::DeliveryRuntime& runtime = *opened.value();
  auto pipeline_options = runtime.pipeline_options(sensor::PipelineOptions::from_config(config));
  if (!pipeline_options.has_value()) {
    std::cerr << "forge-sensor-mock-collector: " << pipeline_options.error().message << "\n";
    return kExitSetup;
  }

  sensor::mock::FaultPlan plan;
  plan.repeat = static_cast<std::size_t>(options.repeat);
  auto source = sensor::mock::MockEventSource::from_fixture(options.fixture, plan);
  if (!source.has_value()) {
    std::cerr << "forge-sensor-mock-collector: the fixture does not load (" << source.error().size()
              << " errors)\n";
    return kExitSetup;
  }
  sensor::StaticWorkloadResolver resolver({}, std::nullopt);
  sensor::ProcessNormalizer normalizer(clock, resolver, config.config_version);
  sensor::RecordingHealthReporter reporter;
  auto pipeline = sensor::SensorPipeline::create(
      std::move(pipeline_options).value(),
      sensor::SensorPipeline::Parts{*source.value(), normalizer, runtime.sink(), clock, reporter,
                                    &runtime.health()});
  if (!pipeline.has_value()) {
    std::cerr << "forge-sensor-mock-collector: " << pipeline.error().message << "\n";
    return kExitSetup;
  }
  if (auto started = runtime.start(); !started.has_value()) {
    std::cerr << "forge-sensor-mock-collector: " << started.error().message << "\n";
    return kExitSetup;
  }
  if (auto started = pipeline.value()->start(); !started.has_value()) {
    std::cerr << "forge-sensor-mock-collector: the pipeline did not start: "
              << started.error().message << "\n";
    runtime.stop();
    return kExitSetup;
  }
  if (!options.ready_file.empty() && !write_private_file(options.ready_file, "running\n")) {
    std::cerr << "forge-sensor-mock-collector: cannot write the ready file\n";
  }

  const bool idle = pipeline.value()->wait_until_idle(kIdleTimeout);
  pipeline.value()->stop();
  const sensor::HealthSnapshot snapshot = pipeline.value()->snapshot();
  const bool drained = idle && runtime.drain(options.drain_timeout);
  runtime.stop();
  const Json summary = summary_of(runtime, snapshot, config.collector_id, drained);
  if (auto closed = runtime.close(); !closed.has_value()) {
    std::cerr << "forge-sensor-mock-collector: closing the spool failed: " << closed.error().message
              << "\n";
  }
  std::cout << summary.dump() << "\n";
  if (!options.summary.empty() && !write_private_file(options.summary, summary.dump() + "\n")) {
    std::cerr << "forge-sensor-mock-collector: cannot write the summary file\n";
    return kExitRun;
  }
  if (!idle) {
    std::cerr << "forge-sensor-mock-collector: the pipeline did not finish the replay\n";
    return kExitRun;
  }
  return drained ? kExitDrained : kExitNotDrained;
}

}  // namespace

int main(int argc, char** argv) {
  try {
    std::vector<std::string_view> arguments;
    for (int index = 1; index < argc; ++index) {
      arguments.emplace_back(
          argv[index]);  // NOLINT(cppcoreguidelines-pro-bounds-pointer-arithmetic)
    }
    const auto options = parse_arguments(arguments);
    if (!options.has_value()) {
      return arguments.empty() || (arguments.front() != "--help" && arguments.front() != "-h")
                 ? kExitUsage
                 : kExitDrained;
    }
    return run(*options);
  } catch (const std::exception& error) {
    std::cerr << "forge-sensor-mock-collector: " << error.what() << "\n";
  } catch (...) {
    std::cerr << "forge-sensor-mock-collector: unexpected failure\n";
  }
  return kExitRun;
}
