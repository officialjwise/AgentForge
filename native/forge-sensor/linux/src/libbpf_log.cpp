#include "libbpf_log.hpp"

#include <array>
#include <cstdarg>
#include <cstddef>
#include <cstdio>
#include <mutex>
#include <string>
#include <string_view>

#include <bpf/libbpf.h>

namespace agentforge::sensor::linux_adapter::detail {
namespace {

constexpr std::string_view kTruncated = "\n[libbpf log truncated]\n";

struct CaptureState {
  std::mutex mutex;
  bool active{false};
  bool truncated{false};
  std::size_t max_bytes{0};
  std::string text;
  libbpf_print_fn_t previous{nullptr};
};

CaptureState& state() {
  static CaptureState instance;
  return instance;
}

// The format attribute tells the compiler that `format` is a printf format supplied by libbpf, so
// the vsnprintf call below is checked as a forwarding call (-Wformat-nonliteral).
// NOLINTNEXTLINE(cert-dcl50-cpp): libbpf's print callback is a C variadic interface.
__attribute__((format(printf, 2, 0))) int capture_print(enum libbpf_print_level level,
                                                        const char* format, va_list arguments) {
  if (level == LIBBPF_DEBUG) {
    return 0;
  }
  std::array<char, 1024> line{};
  // NOLINTNEXTLINE(cppcoreguidelines-pro-type-vararg,clang-analyzer-valist.Uninitialized)
  const int written = std::vsnprintf(line.data(), line.size(), format, arguments);
  if (written <= 0) {
    return 0;
  }
  const std::size_t length = static_cast<std::size_t>(written) < line.size()
                                 ? static_cast<std::size_t>(written)
                                 : line.size() - 1;
  CaptureState& capture = state();
  const std::lock_guard lock(capture.mutex);
  if (!capture.active || capture.truncated) {
    return 0;
  }
  if (capture.text.size() + length > capture.max_bytes) {
    capture.text.append(kTruncated);
    capture.truncated = true;
    return 0;
  }
  capture.text.append(line.data(), length);
  return 0;
}

}  // namespace

LibbpfLogCapture::LibbpfLogCapture(std::size_t max_bytes) {
  CaptureState& capture = state();
  const std::lock_guard lock(capture.mutex);
  capture.active = true;
  capture.truncated = false;
  capture.max_bytes = max_bytes;
  capture.text.clear();
  capture.previous = libbpf_set_print(capture_print);
}

LibbpfLogCapture::~LibbpfLogCapture() {
  CaptureState& capture = state();
  const std::lock_guard lock(capture.mutex);
  capture.active = false;
  // Restoring a previous callback of null would silence libbpf entirely; keep ours (it drops text
  // while inactive) unless another one was installed before.
  if (capture.previous != nullptr) {
    libbpf_set_print(capture.previous);
  }
}

std::string LibbpfLogCapture::text() const {
  CaptureState& capture = state();
  const std::lock_guard lock(capture.mutex);
  return capture.text;
}

}  // namespace agentforge::sensor::linux_adapter::detail
