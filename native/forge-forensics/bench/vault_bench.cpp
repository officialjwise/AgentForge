// Measures the development vault on the disk of this machine: how long a batch takes from its
// submission until it may be acknowledged, how many records that makes per second, what the vault
// stores for them, and how long it takes to open a vault of that size.
//
//   loopback  forge-ingestd's own code behind TLS 1.3 on 127.0.0.1, one collector, unsigned batches
//             of transport 1.0. The time is from before a batch is written until its durable ACK is
//             read, with one batch on its way.
//   signed    signed batch files through the library, as `forge-evidence ingest` reads them: the
//             time to decode, verify and store a batch, without a network.
//
// Every repetition starts with a new vault, which is removed afterwards. All events are synthetic.
// The numbers describe one machine with one disk; they are no capacity claim.

#include <algorithm>
#include <atomic>
#include <chrono>
#include <cstdint>
#include <exception>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <iterator>
#include <memory>
#include <sstream>
#include <stdexcept>
#include <string>
#include <string_view>
#include <system_error>
#include <thread>
#include <utility>
#include <variant>
#include <vector>

#include "agentforge/evidence/canonical.hpp"
#include "agentforge/evidence/encoding.hpp"
#include "agentforge/evidence/json.hpp"
#include "agentforge/evidence/signature.hpp"
#include "agentforge/forensics/ingestor.hpp"
#include "agentforge/sensor/tls/dev_pki.hpp"
#include "agentforge/sensor/tls/tls.hpp"
#include "arguments.hpp"
#include "ingest_client.hpp"
#include "ingestd_tool.hpp"
#include "opened_vault.hpp"
#include "signed_files.hpp"
#include "tls_endpoints.hpp"

namespace agentforge::forensics {
namespace {

namespace fs = std::filesystem;
using evidence::JsonValue;
using SteadyClock = std::chrono::steady_clock;
using namespace std::chrono_literals;

constexpr std::string_view kProgram = "forge-vault-bench";
constexpr std::string_view kCollector = "col-bench";
constexpr std::string_view kTenant = "tnt_01j0000000e008000000000001";
constexpr std::string_view kDevelopmentActor = "usr_01j0000000e008000000000009";
/// What a batch of 100 records needs on the disk at most, its signed file included, and what has to
/// stay free.
constexpr std::uint64_t kBytesPerRecord = std::uint64_t{6} * 1024;
constexpr std::uint64_t kFreeAfterwards = std::uint64_t{2} << 30U;
constexpr std::uint64_t kQuota = std::uint64_t{64} << 30U;

struct BenchOptions {
  std::string directory;
  bool is_signed = false;
  std::uint32_t batches = 100;
  std::uint32_t records = 100;
  std::uint32_t repetitions = 3;
  SyncMode sync_mode = SyncMode::full;
};

struct Failure : std::runtime_error {
  using std::runtime_error::runtime_error;
};

/// The value, or the end of the program: a benchmark that went wrong has no result.
template <typename T>
[[nodiscard]] T need(VaultResult<T> result, std::string_view what) {
  if (!result) {
    throw Failure(std::string(what) + ": " + std::string(to_string(result.error().code)) + ": " +
                  result.error().detail);
  }
  return std::move(result).value();
}

[[nodiscard]] std::int64_t microseconds(std::chrono::nanoseconds time) {
  return std::chrono::duration_cast<std::chrono::microseconds>(time).count();
}

/// The smallest time that `percent` of all times do not exceed (nearest rank).
[[nodiscard]] std::int64_t percentile(const std::vector<std::chrono::nanoseconds>& sorted,
                                      std::size_t percent) {
  const auto rank = (sorted.size() * percent + 99) / 100;
  return microseconds(sorted[rank == 0 ? 0 : rank - 1]);
}

[[nodiscard]] std::int64_t median(std::vector<std::chrono::nanoseconds> times) {
  std::ranges::sort(times);
  return percentile(times, 50);
}

/// The distribution, and the medians of the first and last tenth, which show whether a batch gets
/// slower as the vault grows.
[[nodiscard]] JsonValue describe(const std::vector<std::chrono::nanoseconds>& times) {
  auto sorted = times;
  std::ranges::sort(sorted);
  const auto tenth = static_cast<std::ptrdiff_t>(std::max<std::size_t>(times.size() / 10, 1));
  return JsonValue::object({{"p50", percentile(sorted, 50)},
                            {"p95", percentile(sorted, 95)},
                            {"p99", percentile(sorted, 99)},
                            {"max", microseconds(sorted.back())},
                            {"first_tenth_p50", median({times.begin(), times.begin() + tenth})},
                            {"last_tenth_p50", median({times.end() - tenth, times.end()})}});
}

[[nodiscard]] std::uint64_t bytes_below(const fs::path& directory) {
  std::uint64_t bytes = 0;
  for (const auto& entry : fs::recursive_directory_iterator(directory)) {
    if (entry.is_regular_file()) {
      bytes += entry.file_size();
    }
  }
  return bytes;
}

/// A directory of one repetition, made by this program and removed by it.
class Workspace {
 public:
  explicit Workspace(fs::path path) : path_(std::move(path)) {
    if (!fs::create_directory(path_)) {
      throw Failure("exists already: " + path_.string());
    }
    fs::permissions(path_, fs::perms::owner_all, fs::perm_options::replace);
  }
  Workspace(const Workspace&) = delete;
  Workspace& operator=(const Workspace&) = delete;
  Workspace(Workspace&&) = delete;
  Workspace& operator=(Workspace&&) = delete;
  ~Workspace() {
    std::error_code ignored;
    fs::remove_all(path_, ignored);
  }
  [[nodiscard]] std::string at(std::string_view name) const { return (path_ / name).string(); }

 private:
  fs::path path_;
};

struct Measured {
  std::vector<std::chrono::nanoseconds> times;
  std::chrono::nanoseconds took{0};
  std::uint64_t bytes_received = 0;
};

class Bench {
 public:
  explicit Bench(const BenchOptions& options) : options_(&options) {}

  [[nodiscard]] JsonValue repetition(std::uint32_t number) {
    const Workspace workspace(fs::path(options_->directory) / ("run-" + std::to_string(number)));
    const auto measured = options_->is_signed ? run_signed(workspace) : run_loopback(workspace);
    if (measured.times.size() != options_->batches) {
      throw Failure("not every batch was accepted");
    }
    const auto stored = bytes_below(workspace.at("vault"));
    const auto opening = open_again(workspace);
    const auto records = std::uint64_t{options_->batches} * options_->records;
    const auto took = std::max<std::int64_t>(microseconds(measured.took), 1);
    return JsonValue::object(
        {{"repetition", std::int64_t{number}},
         {"took_ms", took / 1000},
         {"records_per_second",
          static_cast<std::int64_t>(records * 1'000'000 / static_cast<std::uint64_t>(took))},
         {"batch_us", describe(measured.times)},
         {"bytes_received", evidence::to_decimal(measured.bytes_received)},
         {"bytes_stored", evidence::to_decimal(stored)},
         {"open_ms", microseconds(opening) / 1000}});
  }

 private:
  void make_vault(const Workspace& workspace, const CollectorEnrollment& collector) {
    InitRequest request;
    request.root = workspace.at("vault");
    request.config.vault_id = "bench-vault";
    request.config.development_actor_id = kDevelopmentActor;
    request.config.keystore_directory = workspace.at("keys");
    request.config.anchor_directory = workspace.at("anchors");
    request.config.sync_mode = options_->sync_mode;
    request.config.accept_unsigned = !options_->is_signed;
    const auto files = make_posix_file_system(options_->sync_mode);
    static_cast<void>(need(init_vault(*files, std::move(request), sources_.get()), "vault"));
    const auto opened = open(workspace);
    // The development default of 2 GiB would stop the largest run.
    auto policy = default_vault_policy();
    policy.vault_bytes = kQuota;
    static_cast<void>(
        need(opened.vault->set_policy(policy, opened.vault->tool_user(),
                                      {.reason = "a benchmark", .change_ref = "BENCH"}),
             "policy"));
    static_cast<void>(
        need(enroll_collector(*opened.vault, collector, opened.vault->tool_user(),
                              {.reason = "a benchmark with synthetic events", .change_ref = ""}),
             "enrollment"));
  }
  [[nodiscard]] OpenedVault open(const Workspace& workspace) {
    return need(open_vault(workspace.at("vault"), sources_.get(), this_tool(kProgram)), "open");
  }
  /// What a program needs before it can do anything: recovery, and every log verified.
  [[nodiscard]] std::chrono::nanoseconds open_again(const Workspace& workspace) {
    const auto began = SteadyClock::now();
    const auto opened = open(workspace);
    const auto ingestor = need(Ingestor::open(*opened.vault), "open");
    const auto took = SteadyClock::now() - began;
    if (!ingestor->blocked().empty()) {
      throw Failure("the vault does not verify");
    }
    return took;
  }

  [[nodiscard]] static CollectorEnrollment collector() {
    CollectorEnrollment request;
    request.collector_id = kCollector;
    request.tenant_id = kTenant;
    request.source_ids = {std::string(kCollector)};
    return request;
  }

  [[nodiscard]] Measured run_loopback(const Workspace& workspace) {
    const auto pki = workspace.at("pki");
    sensor::tls::dev_pki::Options certificates;
    certificates.output_directory = pki;
    certificates.collector_ids = {std::string(kCollector)};
    if (!sensor::tls::dev_pki::generate(certificates)) {
      throw Failure("no certificates");
    }
    const auto name = pki + "/collector-" + std::string(kCollector);
    const auto key = sensor::tls::certificate_key_sha256(name + ".crt");
    if (!key) {
      throw Failure("no certificate key");
    }
    auto enrolled = collector();
    enrolled.certificate_spki_sha256 = key.value();
    make_vault(workspace, enrolled);

    IngestdOptions service;
    service.root = workspace.at("vault");
    service.ca_file = pki + "/ca.crt";
    service.certificate_file = pki + "/receiver.crt";
    service.key_file = pki + "/receiver.key";
    service.port_file = workspace.at("port");
    std::atomic<bool> stop{false};
    std::atomic<bool> ended{false};
    auto status = ExitStatus::run;
    std::ostringstream out;
    std::ostringstream err;
    std::thread serving([&] {
      status = run_ingestd(service, listen_with_tls, stop, out, err);
      ended.store(true);
    });
    while (!ended.load() && !fs::exists(service.port_file)) {
      std::this_thread::sleep_for(1ms);
    }
    IngestReport report;
    if (!ended.load()) {
      report = send(service);
    }
    stop.store(true);
    serving.join();
    if (status != ExitStatus::ok || !report.failure.empty() || report.duplicate != 0) {
      throw Failure("the run failed: " + report.failure + err.str());
    }
    return {
        .times = std::move(report.latencies), .took = report.took, .bytes_received = report.bytes};
  }
  [[nodiscard]] IngestReport send(const IngestdOptions& service) const {
    IngestClientOptions client;
    client.host = service.listen_host;
    std::ifstream(service.port_file) >> client.port;
    client.collector_id = kCollector;
    client.ca_file = service.ca_file;
    const auto name = fs::path(service.ca_file).parent_path() / "collector-";
    client.certificate_file = name.string() + std::string(kCollector) + ".crt";
    client.key_file = name.string() + std::string(kCollector) + ".key";
    client.batches = options_->batches;
    client.records = options_->records;
    IngestReport failed;
    failed.failure = "no connection";
    const auto connector = connect_with_tls(client);
    if (!connector) {
      return failed;
    }
    auto connection = connector.value()->connect(10s);
    return connection ? send_synthetic_batches(std::move(connection).value(), client) : failed;
  }

  [[nodiscard]] Measured run_signed(const Workspace& workspace) {
    SignedFilesOptions wanted;
    wanted.directory = workspace.at("batches");
    wanted.collector_id = kCollector;
    wanted.source_id = kCollector;
    wanted.batches = options_->batches;
    wanted.records = options_->records;
    const auto batches = need(write_signed_files(wanted, sources_.get()), "signed batches");

    auto enrolled = collector();
    enrolled.certificate_spki_sha256 = std::string(64, 'b');  // Nothing connects.
    const auto key = evidence::from_base64url(batches.public_key);
    auto public_key = evidence::Ed25519PublicKey::from_raw(key.value());
    enrolled.signing_keys.push_back(std::move(public_key).value());
    make_vault(workspace, enrolled);

    const auto opened = open(workspace);
    const auto ingestor = need(Ingestor::open(*opened.vault), "open");
    const Submitter submitter{.collector_id = std::string(kCollector),
                              .session_id = std::string(32, '0'),
                              .authentication = std::string(kNotAuthenticated),
                              .certificate_spki_sha256 = ""};
    Measured measured;
    for (const auto& path : batches.files) {
      std::ifstream file(path, std::ios::binary);
      std::string received{std::istreambuf_iterator<char>(file), std::istreambuf_iterator<char>()};
      measured.bytes_received += received.size();
      const auto began = SteadyClock::now();
      auto read = read_signed_batch(received);
      auto* submission = std::get_if<Submission>(&read);
      if (submission == nullptr) {
        throw Failure("a batch could not be read");
      }
      const auto outcome = need(ingestor->ingest(submitter, std::move(*submission)), "ingestion");
      const auto time = SteadyClock::now() - began;
      if (outcome.status != IngestStatus::accepted) {
        throw Failure("a batch was not accepted: " + outcome.reason);
      }
      measured.times.push_back(time);
      // Between batches, as the service does: its time counts for the throughput only.
      static_cast<void>(need_done(ingestor->checkpoint(false)));
      measured.took += SteadyClock::now() - began;
    }
    static_cast<void>(need_done(ingestor->checkpoint(true)));
    return measured;
  }
  static bool need_done(const VaultResult<void>& result) {
    if (!result) {
      throw Failure("checkpoint: " + result.error().detail);
    }
    return true;
  }

  const BenchOptions* options_;
  SystemSources sources_;
};

[[nodiscard]] std::string usage() {
  return "usage: " + std::string(kProgram) +
         " --directory DIR [--case loopback|signed] [--batches N]\n"
         "         [--records N] [--repetitions N] [--sync full|process_crash_only]\n\n"
         "DIR does not exist yet. Prints one JSON object per line: the setup, then every\n"
         "repetition. Times are in microseconds unless the name says otherwise.\n";
}

[[nodiscard]] BenchOptions parse(std::span<const std::string_view> given) {
  const auto arguments =
      need(Arguments::parse(given, {.options = {"--directory", "--case", "--batches", "--records",
                                                "--repetitions", "--sync"},
                                    .repeated = {},
                                    .flags = {}}),
           "arguments");
  BenchOptions options;
  options.directory = need(arguments.required("--directory"), "arguments");
  const auto number = [&arguments](std::string_view name, std::uint32_t fallback,
                                   std::uint32_t high) {
    return static_cast<std::uint32_t>(need(arguments.number(name, fallback, 1, high), "arguments"));
  };
  options.batches = number("--batches", options.batches, 10'000);
  options.records = number("--records", options.records, 500);
  options.repetitions = number("--repetitions", options.repetitions, 100);
  const auto what = arguments.text("--case", "loopback");
  const auto sync = arguments.text("--sync", "full");
  if (!arguments.words().empty() || (what != "loopback" && what != "signed") ||
      (sync != "full" && sync != "process_crash_only")) {
    throw Failure("arguments: not understood");
  }
  options.is_signed = what == "signed";
  options.sync_mode = sync == "full" ? SyncMode::full : SyncMode::process_crash_only;
  return options;
}

void print(const JsonValue& value) {
  std::cout << evidence::canonicalize(value).value() << '\n' << std::flush;
}

void run(const BenchOptions& options) {
  if (!fs::create_directory(options.directory)) {
    throw Failure("--directory must be a new directory in one that exists");
  }
  const auto files = make_posix_file_system(options.sync_mode);
  const auto volume = need(files->volume(options.directory), "volume");
  const auto needed = std::uint64_t{options.batches} * options.records * kBytesPerRecord;
  if (volume.available_bytes < needed + kFreeAfterwards) {
    throw Failure("not enough free space for a vault of this size");
  }
  print(JsonValue::object({{"case", options.is_signed ? "signed" : "loopback"},
                           {"batches", std::int64_t{options.batches}},
                           {"records_per_batch", std::int64_t{options.records}},
                           {"repetitions", std::int64_t{options.repetitions}},
                           {"sync_mode", to_string(options.sync_mode)},
                           {"file_system", volume.type},
                           {"build_type", AGENTFORGE_BUILD_TYPE},
                           {"compiler", AGENTFORGE_COMPILER}}));
  Bench bench(options);
  for (std::uint32_t number = 1; number <= options.repetitions; ++number) {
    print(bench.repetition(number));
  }
  fs::remove(options.directory);
}

}  // namespace
}  // namespace agentforge::forensics

int main(int argc, char** argv) {
  try {
    const auto arguments = agentforge::forensics::arguments_of(argc, argv);
    agentforge::forensics::run(agentforge::forensics::parse(arguments));
    return 0;
  } catch (const std::exception& error) {
    std::cerr << agentforge::forensics::kProgram << ": " << error.what() << "\n\n"
              << agentforge::forensics::usage();
  }
  return 1;
}
