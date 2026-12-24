#pragma once

#include <atomic>
#include <chrono>
#include <cstdint>
#include <functional>
#include <memory>
#include <ostream>
#include <span>
#include <string>
#include <string_view>

#include "agentforge/forensics/error.hpp"
#include "agentforge/sensor/result.hpp"
#include "agentforge/sensor/transport/connection.hpp"
#include "service.hpp"

/// forge-ingestd: the vault's ingestion service as a program. It listens on the loopback interface
/// only. Everything but the listener is here, so it runs in tests without a socket.
namespace agentforge::forensics {

inline constexpr std::string_view kIngestdName = "forge-ingestd";

/// The exit status of the program is a contract for scripts.
enum class ExitStatus : std::uint8_t {
  ok = 0,
  usage = 2,
  /// The vault or the settings cannot be used.
  configuration = 3,
  listener = 4,
  /// The service ended with an error.
  run = 5,
};

struct IngestdOptions {
  std::string root;
  std::string listen_host{"127.0.0.1"};
  /// 0: the system chooses, and `port_file` and the log say which.
  std::uint16_t listen_port = 0;
  std::string ca_file;
  std::string certificate_file;
  std::string key_file;
  std::string port_file;
  /// 0: until a signal.
  std::chrono::seconds run_for{0};
  /// Serve a vault that flushes for the death of a process only. A collector deletes from its spool
  /// what the service calls durable, so such a vault is served only when the operator says so.
  bool serve_process_crash_only = false;
  ServiceSettings service;
};

[[nodiscard]] VaultResult<IngestdOptions> parse_ingestd(std::span<const std::string_view> given);
[[nodiscard]] std::string ingestd_usage();

using ListenerFactory =
    std::function<sensor::Result<std::unique_ptr<sensor::transport::Listener>,
                                 sensor::transport::ConnectionError>(const IngestdOptions&)>;

/// Opens the vault, serves until `stop` is set, and closes it. `out` gets one JSON object per
/// line: the state at the start, what recovery did, the address, problems, and the totals.
[[nodiscard]] ExitStatus run_ingestd(const IngestdOptions& options,
                                     const ListenerFactory& make_listener,
                                     const std::atomic<bool>& stop, std::ostream& out,
                                     std::ostream& err);

/// main() without the listener: reads the arguments and stops at SIGINT and SIGTERM.
[[nodiscard]] ExitStatus ingestd_main(std::span<const std::string_view> arguments,
                                      const ListenerFactory& make_listener, std::ostream& out,
                                      std::ostream& err);

}  // namespace agentforge::forensics
