#include "ingest_client.hpp"

#include <algorithm>
#include <deque>
#include <limits>
#include <utility>
#include <variant>

#include "agentforge/evidence/canonical.hpp"
#include "agentforge/evidence/encoding.hpp"
#include "arguments.hpp"
#include "signed_files.hpp"
#include "wire_client.hpp"

namespace agentforge::forensics {
namespace {

using evidence::JsonValue;
using evidence::to_decimal;
using SteadyClock = std::chrono::steady_clock;

constexpr std::uint64_t kMostBatches = 1'000'000;
constexpr std::uint64_t kLargestWindow = 1024;
constexpr std::uint64_t kLongestPatienceMs = 3'600'000;

[[nodiscard]] std::optional<transport::BatchV1> synthetic_batch(
    const transport::StreamIdentity& stream, std::uint64_t first, std::uint32_t records) {
  const auto batch_id = transport::RandomId::generate();
  if (!batch_id) {
    return std::nullopt;
  }
  transport::BatchV1 batch;
  batch.batch_id = batch_id.value();
  batch.stream = stream;
  batch.first_sequence = first;
  batch.last_sequence = first + records - 1;
  batch.events.reserve(records);
  for (auto sequence = first; sequence <= batch.last_sequence; ++sequence) {
    batch.events.push_back({.sequence = sequence, .json = synthetic_event(stream, sequence)});
  }
  return batch;
}

/// One run over one connection.
class Run {
 public:
  Run(std::unique_ptr<sensor::transport::Connection> connection, const IngestClientOptions& options)
      : client_(std::move(connection)), options_(&options) {}

  [[nodiscard]] IngestReport take() {
    if (start()) {
      const auto began = SteadyClock::now();
      send_all();
      report_.took = SteadyClock::now() - began;
    }
    client_.close();
    return std::move(report_);
  }

 private:
  struct OnItsWay {
    transport::RandomId batch_id;
    SteadyClock::time_point sent_at;
  };

  bool fail(std::string why) {
    report_.failure = std::move(why);
    return false;
  }

  bool start() {
    auto& stream = report_.stream;
    stream.collector_id = options_->collector_id;
    stream.boot_id = synthetic_boot();
    stream.stream_epoch = options_->stream_epoch;
    if (options_->stream_nonce.has_value()) {
      stream.stream_nonce = *options_->stream_nonce;
    } else if (const auto nonce = transport::RandomId::generate(); nonce) {
      stream.stream_nonce = nonce.value();
    } else {
      return fail("no random numbers");
    }
    if (!client_.greet(stream)) {
      return fail("HELLO could not be sent");
    }
    const auto answer = client_.receive(options_->patience);
    if (!answer.has_value()) {
      return fail(silence());
    }
    const auto* welcome = std::get_if<transport::HelloAckV1>(&*answer);
    if (welcome == nullptr) {
      return fail(describe(*answer));
    }
    report_.held_before = welcome->highest_contiguous_sequence;
    report_.held_after = report_.held_before;
    if (options_->records > welcome->limits.max_batch_events) {
      return fail("the service takes fewer records in a batch");
    }
    return true;
  }

  void send_all() {
    auto next = report_.held_before.value_or(0) + 1;
    for (std::uint32_t sent = 0; sent < options_->batches; ++sent) {
      // Made before the clock starts.
      const auto batch = synthetic_batch(report_.stream, next, options_->records);
      if (!batch.has_value()) {
        static_cast<void>(fail("no random numbers"));
        return;
      }
      const auto frame = transport::encode_message(*batch);
      if (!frame) {
        static_cast<void>(fail("a batch could not be made"));
        return;
      }
      while (on_their_way_.size() >= options_->window) {
        if (!await_answer()) {
          return;
        }
      }
      on_their_way_.push_back({.batch_id = batch->batch_id, .sent_at = SteadyClock::now()});
      if (!client_.send_raw(frame.value())) {
        // An ERROR may say why.
        static_cast<void>(await_answer());
        if (report_.failure.empty()) {
          static_cast<void>(fail("a batch could not be sent"));
        }
        return;
      }
      report_.bytes += frame.value().size();
      next += options_->records;
    }
    while (!on_their_way_.empty()) {
      if (!await_answer()) {
        return;
      }
    }
  }

  bool await_answer() {
    const auto answer = client_.receive(options_->patience);
    const auto read_at = SteadyClock::now();
    if (!answer.has_value()) {
      return fail(silence());
    }
    const auto* ack = std::get_if<transport::AckV1>(&*answer);
    if (ack == nullptr) {
      return fail(describe(*answer));
    }
    if (on_their_way_.empty() || ack->batch_id != on_their_way_.front().batch_id) {
      return fail("an answer out of order");
    }
    report_.latencies.emplace_back(read_at - on_their_way_.front().sent_at);
    on_their_way_.pop_front();
    if (ack->status != transport::AckStatus::rejected && !ack->durable) {
      return fail("an answer that is not durable");
    }
    report_.held_after = ack->highest_contiguous_sequence;
    switch (ack->status) {
      case transport::AckStatus::accepted:
        ++report_.accepted;
        break;
      case transport::AckStatus::duplicate:
        ++report_.duplicate;
        break;
      case transport::AckStatus::rejected:
        ++report_.rejected[std::string(ack->reason.has_value() ? transport::to_string(*ack->reason)
                                                               : "unknown")];
        break;
    }
    return true;
  }

  [[nodiscard]] std::string silence() const {
    return client_.closed() ? "the connection was closed" : "no answer in time";
  }
  [[nodiscard]] static std::string describe(const transport::MessageV1& message) {
    const auto* error = std::get_if<transport::ErrorV1>(&message);
    return error == nullptr
               ? "an unexpected message"
               : "ERROR " + std::string(transport::to_string(error->code)) + ": " + error->detail;
  }

  WireClient client_;
  const IngestClientOptions* options_;
  IngestReport report_;
  std::deque<OnItsWay> on_their_way_;
};

[[nodiscard]] std::string microseconds(std::chrono::nanoseconds time) {
  return to_decimal(static_cast<std::uint64_t>(time.count()) / 1000);
}

/// The nearest rank: the smallest latency that at least `percent` of all do not exceed.
[[nodiscard]] JsonValue summarize(std::vector<std::chrono::nanoseconds> latencies) {
  if (latencies.empty()) {
    return {};
  }
  std::ranges::sort(latencies);
  const auto rank = [&](std::size_t percent) {
    const auto place = (latencies.size() * percent + 99) / 100;
    return microseconds(latencies[std::max<std::size_t>(place, 1) - 1]);
  };
  return JsonValue::object({{"p50", rank(50)},
                            {"p95", rank(95)},
                            {"p99", rank(99)},
                            {"longest", microseconds(latencies.back())}});
}

[[nodiscard]] JsonValue or_null(const std::optional<std::uint64_t>& number) {
  return number.has_value() ? JsonValue(to_decimal(*number)) : JsonValue();
}

}  // namespace

transport::BootId synthetic_boot() noexcept {
  return transport::BootId::parse(kSyntheticBootId).value_or(transport::BootId());
}

std::string synthetic_event(const transport::StreamIdentity& stream, std::uint64_t sequence) {
  const auto event = JsonValue::object({
      {"schema", "agentforge.sensor.process_event"},
      {"schema_version", "1.0"},
      {"event_type", "process_exec"},
      {"source_kind", "synthetic_fixture"},
      {"collector_id", stream.collector_id},
      {"boot_id", stream.boot_id.to_string()},
      {"stream_epoch", to_decimal(stream.stream_epoch)},
      {"sequence", to_decimal(sequence)},
      {"monotonic_ns", to_decimal(1'000'000'000 + sequence)},
      {"observed_time_utc", "2026-03-01T11:59:00Z"},
      {"process",
       JsonValue::object(
           {{"pid", 4100}, {"start_time_ns", "1000000000"}, {"uid", 1000}, {"comm", "syn-shell"}})},
      {"parent", JsonValue()},
      {"cgroup_id", "4242"},
      {"exit_code", JsonValue()},
      {"synthetic_workload_id", "wl-synthetic-0001"},
  });
  return evidence::canonicalize(event).value();
}

JsonValue to_json(const IngestReport& report) {
  auto rejected = JsonValue::object({});
  for (const auto& [reason, count] : report.rejected) {
    rejected.set(reason, to_decimal(count));
  }
  return JsonValue::object({
      {"collector_id", report.stream.collector_id},
      {"stream_epoch", to_decimal(report.stream.stream_epoch)},
      {"stream_nonce", report.stream.stream_nonce.to_hex()},
      {"held_before", or_null(report.held_before)},
      {"held_after", or_null(report.held_after)},
      {"accepted", to_decimal(report.accepted)},
      {"duplicate", to_decimal(report.duplicate)},
      {"rejected", std::move(rejected)},
      {"bytes", to_decimal(report.bytes)},
      {"took_us", microseconds(report.took)},
      {"latency_us", summarize(report.latencies)},
      {"failure", report.failure.empty() ? JsonValue() : JsonValue(report.failure)},
  });
}

IngestReport send_synthetic_batches(std::unique_ptr<sensor::transport::Connection> connection,
                                    const IngestClientOptions& options) {
  return Run(std::move(connection), options).take();
}

VaultResult<IngestClientOptions> parse_ingest_client(std::span<const std::string_view> given) {
  using Parsed = VaultResult<IngestClientOptions>;
  const auto parsed = Arguments::parse(
      given, {.options = {"--connect", "--tls-dir", "--collector", "--server-name", "--epoch",
                          "--nonce", "--batches", "--records", "--window", "--patience-ms"},
              .repeated = {},
              .flags = {}});
  if (!parsed) {
    return Parsed::failure(parsed.error());
  }
  const auto& arguments = parsed.value();
  const auto connect = arguments.required("--connect");
  const auto directory = arguments.required("--tls-dir");
  const auto collector = arguments.required("--collector");
  for (const auto* required : {&connect, &directory, &collector}) {
    if (!*required) {
      return Parsed::failure(required->error());
    }
  }
  const auto address = parse_host_and_port(connect.value());
  if (!address) {
    return Parsed::failure(address.error());
  }
  IngestClientOptions options;
  options.host = address.value().first;
  options.port = address.value().second;
  options.server_name = arguments.text("--server-name", options.server_name);
  options.collector_id = collector.value();
  options.ca_file = directory.value() + "/ca.crt";
  options.certificate_file = directory.value() + "/collector-" + options.collector_id + ".crt";
  options.key_file = directory.value() + "/collector-" + options.collector_id + ".key";
  if (arguments.has("--nonce")) {
    options.stream_nonce = transport::RandomId::parse(arguments.text("--nonce"));
    if (!options.stream_nonce.has_value()) {
      return vault_fail<IngestClientOptions>(VaultErrorCode::invalid_argument,
                                             "--nonce must be 32 lowercase hexadecimal digits");
    }
  }
  const auto epoch = arguments.number("--epoch", options.stream_epoch, 1,
                                      std::numeric_limits<std::uint64_t>::max());
  const auto batches = arguments.number("--batches", options.batches, 1, kMostBatches);
  const auto records =
      arguments.number("--records", options.records, 1, transport::kMaxBatchEventsCeiling);
  const auto window = arguments.number("--window", options.window, 1, kLargestWindow);
  const auto patience = arguments.number(
      "--patience-ms", static_cast<std::uint64_t>(options.patience.count()), 1, kLongestPatienceMs);
  for (const auto* number : {&epoch, &batches, &records, &window, &patience}) {
    if (!*number) {
      return Parsed::failure(number->error());
    }
  }
  options.stream_epoch = epoch.value();
  options.batches = static_cast<std::uint32_t>(batches.value());
  options.records = static_cast<std::uint32_t>(records.value());
  options.window = static_cast<std::uint32_t>(window.value());
  options.patience = std::chrono::milliseconds(patience.value());
  return Parsed::success(std::move(options));
}

std::string ingest_client_usage() {
  return R"(forge-ingest-test-client - sends synthetic events to forge-ingestd over transport 1.0.

Usage: forge-ingest-test-client --connect HOST:PORT --tls-dir DIR --collector ID [options]
       forge-ingest-test-client --signed-files DIR --collector ID [--source ID] [--epoch N]
                                [--batches N] [--records N]

  --tls-dir DIR        ca.crt, collector-ID.crt and collector-ID.key, as forge-dev-pki writes them
  --server-name NAME   the name in the service's certificate (default localhost)
  --batches N          batches to send (default 10)
  --records N          records of each batch (default 100)
  --window N           batches on their way at the same time (default 1)
  --epoch N            stream epoch (default 1)
  --nonce HEX          go on with the stream of an earlier run; its report names the nonce
  --patience-ms N      wait this long for an answer (default 30000)
      --signed-files DIR   connect to nothing: write signed batches to a new directory, for
                       "forge-evidence ingest". The report names the public key to enroll; the
                       private key is not kept
  --source ID          the source of the signed batches (default: the collector)
  --help

Prints one JSON object: what the service answered, and the time from sending each batch to its
answer. Exit status: 0 every batch is held, 2 usage, 4 no connection, 5 a batch was refused or not
answered.
)";
}

ExitStatus ingest_client_main(std::span<const std::string_view> arguments,
                              const ConnectorFactory& make_connector, std::ostream& out,
                              std::ostream& err) {
  if (std::ranges::find(arguments, "--help") != arguments.end()) {
    out << ingest_client_usage();
    return ExitStatus::ok;
  }
  if (std::ranges::any_of(arguments, [](std::string_view argument) {
        return argument.starts_with("--signed-files");
      })) {
    return signed_files_main(arguments, out, err);
  }
  const auto options = parse_ingest_client(arguments);
  if (!options) {
    err << kIngestClientName << ": " << options.error().detail << "\n\n" << ingest_client_usage();
    return ExitStatus::usage;
  }
  const auto connector = make_connector(options.value());
  if (!connector) {
    err << kIngestClientName << ": " << connector.error().message << '\n';
    return ExitStatus::listener;
  }
  auto connection = connector.value()->connect(options.value().patience);
  if (!connection) {
    err << kIngestClientName << ": " << connection.error().message << '\n';
    return ExitStatus::listener;
  }
  const auto report = send_synthetic_batches(std::move(connection).value(), options.value());
  out << evidence::canonicalize(to_json(report)).value() << '\n';
  return report.failure.empty() && report.rejected.empty() ? ExitStatus::ok : ExitStatus::run;
}

}  // namespace agentforge::forensics
