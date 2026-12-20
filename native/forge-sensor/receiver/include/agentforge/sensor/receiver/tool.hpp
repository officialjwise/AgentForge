#pragma once

// The forge-sensor-test-receiver tool as library code (Phase 1D): command-line parsing and the run
// loop. The executable's main only builds the TLS listener (ListenerFactory) and calls tool_main(),
// so everything else is tested here without sockets. Loopback addresses only: this receiver is a
// development and test tool, never a network service (ADR-0023 decision 13).

#include <atomic>
#include <chrono>
#include <cstddef>
#include <cstdint>
#include <functional>
#include <memory>
#include <ostream>
#include <span>
#include <string>
#include <string_view>

#include "agentforge/sensor/clock.hpp"
#include "agentforge/sensor/receiver/session.hpp"
#include "agentforge/sensor/result.hpp"
#include "agentforge/sensor/spool/file_system.hpp"
#include "agentforge/sensor/transport/connection.hpp"
#include "agentforge/sensor/transport/protocol_v1.hpp"

namespace agentforge::sensor::receiver {

inline constexpr std::string_view kToolName = "forge-sensor-test-receiver";

/// Exit statuses of the tool (kCrashExitCode, 86, when the crash hook's point was reached).
inline constexpr int kExitOk = 0;
inline constexpr int kExitUsage = 2;
inline constexpr int kExitConfiguration = 3;
inline constexpr int kExitListener = 4;
inline constexpr int kExitRuntime = 5;

struct ToolOptions {
  /// Numeric loopback address: 127.0.0.0/8 or ::1.
  std::string listen_host{"127.0.0.1"};
  /// 0 lets the system choose; the chosen port is printed and written to port_file.
  std::uint16_t listen_port{0};
  /// PEM files for the TLS listener; passed through to the ListenerFactory unread.
  std::string ca_file;
  std::string cert_file;
  std::string key_file;
  std::string enrollment_file;
  std::string state_directory;
  std::size_t max_sessions{4};
  transport::ServerLimits limits;
  std::chrono::milliseconds hello_timeout{10000};
  std::uint64_t max_collector_bytes{std::uint64_t{1} * 1024 * 1024 * 1024};
  std::uint64_t max_segment_bytes{std::uint64_t{16} * 1024 * 1024};
  /// 0: run until a stop signal.
  std::chrono::seconds run_duration{0};
  /// Written atomically (0600) at the end: Receiver::summary_json(). Empty: none.
  std::string summary_file;
  /// Written atomically (0600) once listening: the port number and a newline. Empty: none.
  std::string port_file;
  /// TEST-ONLY (session.hpp). The tool's crash modes are exit_process (default) and pause.
  TestHooks hooks;
};

struct ParseOutcome {
  ToolOptions options;
  /// --help was given; nothing else was checked.
  bool help{false};
};

/// Parses the arguments after the program name. Fails with invalid_argument, naming the option.
[[nodiscard]] Result<ParseOutcome> parse_command_line(std::span<const std::string_view> arguments);
[[nodiscard]] std::string usage();

/// True for a numeric IPv4 address in 127.0.0.0/8 (canonical dotted decimal) and for "::1".
/// Host names, "localhost" included, are refused: resolution could leave the loopback interface.
[[nodiscard]] bool is_loopback_address(std::string_view host) noexcept;

/// Builds the listener (in the executable: the TLS 1.3 listener bound to listen_host:listen_port
/// with ca_file, cert_file and key_file).
using ListenerFactory =
    std::function<Result<std::unique_ptr<transport::Listener>, transport::ConnectionError>(
        const ToolOptions&)>;

/// Runs the receiver: reads the enrollment file, opens the store, builds the listener, writes the
/// port file, serves until `stop_requested` becomes true or run_duration passes, then writes the
/// summary file and prints the summary to `out`. Diagnostics go to `err`. Returns an exit status
/// (kExitOk, kExitConfiguration, kExitListener, kExitRuntime or kCrashExitCode).
[[nodiscard]] int run_tool(const ToolOptions& options, const ListenerFactory& make_listener,
                           const std::atomic<bool>& stop_requested, std::ostream& out,
                           std::ostream& err);
/// The same with an injected file system and clock (tests).
[[nodiscard]] int run_tool(const ToolOptions& options, const ListenerFactory& make_listener,
                           const std::atomic<bool>& stop_requested, std::ostream& out,
                           std::ostream& err, spool::SpoolFileSystem& file_system,
                           const Clock& clock);

/// Installs SIGINT and SIGTERM handlers (std::signal) that set the returned flag; nullptr when a
/// handler could not be installed. For main only.
[[nodiscard]] const std::atomic<bool>* install_stop_signal_handlers() noexcept;

/// The whole tool for main(): parses argv, prints usage on --help or a usage error, installs the
/// stop signal handlers and calls run_tool() with the POSIX file system and the system clock.
[[nodiscard]] int tool_main(std::span<const std::string_view> arguments,
                            const ListenerFactory& make_listener, std::ostream& out,
                            std::ostream& err);

}  // namespace agentforge::sensor::receiver
