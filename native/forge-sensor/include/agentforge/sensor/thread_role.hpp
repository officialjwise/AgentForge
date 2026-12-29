#pragma once

#include <functional>
#include <string_view>

namespace agentforge::sensor {

/// The roles of the threads a collector starts. At most 15 characters, so a Linux thread name
/// holds each one whole.
inline constexpr std::string_view kProducerThreadRole = "producer";
inline constexpr std::string_view kConsumerThreadRole = "consumer";
inline constexpr std::string_view kSenderThreadRole = "sender";
inline constexpr std::string_view kBridgeThreadRole = "bridge";

/// Called once on each thread the owner of the option starts, before the thread does any work, with
/// its role. For diagnosis (1D-P): a platform tool names the thread, so that CPU time can be
/// attributed to a role. Empty by default, and then nothing is called. What it throws is ignored.
using ThreadStartHook = std::function<void(std::string_view role)>;

inline void announce_thread(const ThreadStartHook& hook, std::string_view role) noexcept {
  if (!hook) {
    return;
  }
  try {
    hook(role);
  } catch (...) {  // NOLINT(bugprone-empty-catch): diagnosis never stops a collector's thread
  }
}

}  // namespace agentforge::sensor
