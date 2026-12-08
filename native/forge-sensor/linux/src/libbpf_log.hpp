#pragma once

#include <cstddef>
#include <string>

namespace agentforge::sensor::linux_adapter::detail {

/// Captures libbpf's warning and info output (including a verifier log on a load failure) into a
/// bounded buffer while it is alive, instead of letting libbpf print to stderr. Debug output is
/// discarded. One capture at a time per process: a second one only sees text written while it is
/// the active capture. libbpf output never contains event data.
class LibbpfLogCapture {
 public:
  static constexpr std::size_t kDefaultMaxBytes = std::size_t{16} * 1024;

  explicit LibbpfLogCapture(std::size_t max_bytes = kDefaultMaxBytes);
  ~LibbpfLogCapture();
  LibbpfLogCapture(const LibbpfLogCapture&) = delete;
  LibbpfLogCapture& operator=(const LibbpfLogCapture&) = delete;
  LibbpfLogCapture(LibbpfLogCapture&&) = delete;
  LibbpfLogCapture& operator=(LibbpfLogCapture&&) = delete;

  /// The text captured by the active (or last) capture; ends with a truncation marker when the
  /// bound was reached.
  [[nodiscard]] static std::string text();
};

}  // namespace agentforge::sensor::linux_adapter::detail
