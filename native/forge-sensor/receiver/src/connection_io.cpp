#include "connection_io.hpp"

#include <algorithm>
#include <array>
#include <chrono>
#include <cstddef>
#include <cstdint>

#include "files.hpp"

namespace agentforge::sensor::receiver::detail {
namespace {

constexpr std::size_t kMaxDiscardedBytes = std::size_t{4} << 20U;
constexpr std::size_t kDiscardChunkBytes = 4096;

}  // namespace

bool write_message(transport::Connection& connection, const transport::MessageV1& message,
                   std::chrono::milliseconds timeout) {
  const auto encoded = transport::encode_message(message);
  if (!encoded) {
    return false;
  }
  return connection.write_all(bytes_of(encoded.value()), timeout).has_value();
}

void discard_input(transport::Connection& connection, std::chrono::milliseconds limit) {
  if (limit.count() <= 0) {
    return;
  }
  const auto deadline = std::chrono::steady_clock::now() + limit;
  std::array<std::uint8_t, kDiscardChunkBytes> buffer{};
  std::size_t discarded = 0;
  while (discarded < kMaxDiscardedBytes) {
    const auto now = std::chrono::steady_clock::now();
    if (now >= deadline) {
      return;
    }
    const auto left =
        std::max(std::chrono::duration_cast<std::chrono::milliseconds>(deadline - now),
                 std::chrono::milliseconds(1));
    auto read = connection.read_some(buffer, left);
    if (!read) {
      return;
    }
    discarded += read.value();
  }
}

}  // namespace agentforge::sensor::receiver::detail
