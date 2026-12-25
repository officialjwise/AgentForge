#pragma once

#include <chrono>
#include <cstddef>
#include <cstdint>
#include <functional>
#include <map>
#include <memory>
#include <optional>
#include <ostream>
#include <span>
#include <string>
#include <string_view>
#include <vector>

#include "agentforge/evidence/json.hpp"
#include "agentforge/forensics/error.hpp"
#include "agentforge/sensor/result.hpp"
#include "agentforge/sensor/transport/connection.hpp"
#include "agentforge/transport/protocol_v1.hpp"
#include "ingestd_tool.hpp"

/// forge-ingest-test-client: a collector of synthetic events, to try the ingestion service and to
/// measure it. It keeps no spool, so it is no example of a real collector. With --signed-files it
/// writes signed batches instead: see signed_files.hpp.
namespace agentforge::forensics {

inline constexpr std::string_view kIngestClientName = "forge-ingest-test-client";

struct IngestClientOptions {
  std::string host;
  std::uint16_t port = 0;
  std::string server_name{"localhost"};
  std::string ca_file;
  std::string certificate_file;
  std::string key_file;

  /// What the client certificate names.
  std::string collector_id;
  std::uint64_t stream_epoch = 1;
  /// The run of the stream. Unset: a new one. With the nonce of an earlier run it goes on where
  /// the service holds that run.
  std::optional<transport::RandomId> stream_nonce;
  std::uint32_t batches = 10;
  std::uint32_t records = 100;
  /// Batches on their way at the same time. With 1, every latency is that of one batch alone.
  std::uint32_t window = 1;
  /// How long to wait for an answer before giving up.
  std::chrono::milliseconds patience{30'000};
};

[[nodiscard]] VaultResult<IngestClientOptions> parse_ingest_client(
    std::span<const std::string_view> given);
[[nodiscard]] std::string ingest_client_usage();

/// The boot every synthetic event names.
inline constexpr std::string_view kSyntheticBootId = "00000000-0000-4000-8000-000000000001";
[[nodiscard]] transport::BootId synthetic_boot() noexcept;
/// A process that never existed: the smallest event the vault takes, as canonical JSON.
[[nodiscard]] std::string synthetic_event(const transport::StreamIdentity& stream,
                                          std::uint64_t sequence);

/// What came back.
struct IngestReport {
  transport::StreamIdentity stream;
  /// How far the service held the stream before this run.
  std::optional<std::uint64_t> held_before;
  std::optional<std::uint64_t> held_after;
  std::uint64_t accepted = 0;
  std::uint64_t duplicate = 0;
  std::map<std::string, std::uint64_t> rejected;
  std::uint64_t bytes = 0;
  std::chrono::nanoseconds took{0};
  /// From before a batch is written until its answer is read. In the order of the batches.
  std::vector<std::chrono::nanoseconds> latencies;
  /// An ERROR of the service, or what else ended the run early. Empty: every batch was answered.
  std::string failure;
};
[[nodiscard]] evidence::JsonValue to_json(const IngestReport& report);

/// Sends the batches over one connection and closes it.
[[nodiscard]] IngestReport send_synthetic_batches(
    std::unique_ptr<sensor::transport::Connection> connection, const IngestClientOptions& options);

using ConnectorFactory =
    std::function<sensor::Result<std::unique_ptr<sensor::transport::Connector>,
                                 sensor::transport::ConnectionError>(const IngestClientOptions&)>;
/// Prints the report as one JSON object. ExitStatus::run when a batch was refused or not answered.
[[nodiscard]] ExitStatus ingest_client_main(std::span<const std::string_view> arguments,
                                            const ConnectorFactory& make_connector,
                                            std::ostream& out, std::ostream& err);

}  // namespace agentforge::forensics
