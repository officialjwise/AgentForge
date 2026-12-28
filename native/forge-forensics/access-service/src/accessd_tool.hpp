#pragma once

#include <atomic>
#include <chrono>
#include <cstddef>
#include <cstdint>
#include <functional>
#include <istream>
#include <memory>
#include <ostream>
#include <span>
#include <string>
#include <string_view>

#include "access_frame.hpp"
#include "access_service.hpp"
#include "agentforge/forensics/error.hpp"
#include "evidence_tool.hpp"
#include "local_channel.hpp"

/// forge-accessd as a program: `serve` keeps a vault open behind a local socket, `call` is what a
/// service starts for one request in place of `forge-evidence access`, and `status` asks a running
/// service what state it is in. Everything but the socket itself is here, so it runs in tests.
namespace agentforge::forensics {

struct AccessdOptions {
  std::string root;
  std::string socket;
  /// The one local user whose requests are served. Everyone else is turned away before a byte of
  /// a request counts.
  std::uint32_t allowed_user = 0;
  AccessServiceOptions service;
  /// Requests that may wait for the thread that owns the vault. One more is refused at once.
  std::size_t queue = 16;
  /// How often, while nobody asks, the service reads what other processes appended.
  std::chrono::milliseconds upkeep_every{1000};
  /// 0: until a signal.
  std::chrono::seconds run_for{0};
};

using ListenLocal =
    std::function<VaultResult<std::unique_ptr<LocalListener>>(const std::string& path)>;
using ConnectLocal =
    std::function<VaultResult<std::unique_ptr<LocalConnection>>(const std::string& path)>;

[[nodiscard]] VaultResult<AccessdOptions> parse_accessd_serve(
    std::span<const std::string_view> given, std::uint32_t this_user);
[[nodiscard]] std::string accessd_usage();

/// Opens the vault, listens, verifies everything and serves until `stop` is set. `out` gets one
/// JSON object per line. Exit status: 0 ok, 2 usage, 3 the vault or the settings cannot be used,
/// 4 the socket, 5 the service ended with an error.
[[nodiscard]] int run_accessd(const AccessdOptions& options, const ListenLocal& listen,
                              const std::atomic<bool>& stop, std::ostream& out, std::ostream& err);

/// One request from `in` to the service at `socket`, and its response document to `out`. The
/// return value is the exit code of evidence-access-v1 section 7. 2 without a document: nothing
/// listens there, which is a matter of configuration. 1: the reply did not arrive whole, so how
/// far the vault came is not known, and nothing is written to `out`.
[[nodiscard]] ToolStatus call_accessd(const std::string& socket, FrameKind kind,
                                      std::chrono::seconds wait, const ConnectLocal& connect,
                                      std::istream& in, std::ostream& out, std::ostream& err);

/// main() without the socket: reads the arguments, and for `serve` stops at SIGINT and SIGTERM.
[[nodiscard]] int accessd_main(std::span<const std::string_view> arguments,
                               const ListenLocal& listen, const ConnectLocal& connect,
                               std::uint32_t this_user, std::istream& in, std::ostream& out,
                               std::ostream& err);

}  // namespace agentforge::forensics
