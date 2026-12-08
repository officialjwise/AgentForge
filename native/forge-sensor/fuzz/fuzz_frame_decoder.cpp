// libFuzzer harness: the transport frame reader (Phase 1D). The first input byte chooses the chunk
// size the remaining bytes are fed in (a TLS connection delivers arbitrary chunks); the rest is
// the byte stream. Every completed frame must re-encode to exactly the bytes it was read from, and
// the reader must never consume more than it was given or hold a frame over its limit.

#include <algorithm>
#include <cstddef>
#include <cstdint>
#include <cstdlib>
#include <span>
#include <string>

#include "agentforge/sensor/transport/frame.hpp"

namespace transport = agentforge::sensor::transport;

namespace {

// Aborts unless `frame` is within the reader's limit and encodes to exactly `source`.
void check_reencodes(const transport::Frame& frame, std::uint32_t limit,
                     std::span<const std::uint8_t> source) {
  if (frame.payload.empty() || frame.payload.size() > limit) {
    std::abort();
  }
  const auto encoded = transport::encode_frame(frame.type, frame.payload, limit);
  if (!encoded.has_value() || encoded.value().size() != source.size()) {
    std::abort();
  }
  for (std::size_t index = 0; index < source.size(); ++index) {
    if (static_cast<std::uint8_t>(encoded.value()[index]) != source[index]) {
      std::abort();
    }
  }
}

}  // namespace

// NOLINTNEXTLINE(readability-identifier-naming): the libFuzzer entry point name is fixed.
extern "C" int LLVMFuzzerTestOneInput(const std::uint8_t* data, std::size_t size) {
  if (size == 0) {
    return 0;
  }
  const std::span<const std::uint8_t> input(data, size);
  const std::size_t chunk = static_cast<std::size_t>(input[0]) + 1U;
  const auto stream = input.subspan(1);
  // A small limit keeps the oversized-length paths reachable with short inputs.
  transport::FrameReader reader(transport::kMinFrameLengthLimit);
  std::size_t offset = 0;
  std::size_t frame_start = 0;
  while (offset < stream.size()) {
    const auto piece = stream.subspan(offset, std::min(chunk, stream.size() - offset));
    const auto consumed = reader.feed(piece);
    if (!consumed.has_value()) {
      // Poisoned: every later feed must fail as well.
      if (reader.feed(piece).has_value()) {
        std::abort();
      }
      return 0;
    }
    if (consumed.value() > piece.size()) {
      std::abort();
    }
    offset += consumed.value();
    if (reader.has_frame()) {
      check_reencodes(reader.take(), reader.limit(),
                      stream.subspan(frame_start, offset - frame_start));
      frame_start = offset;
    } else if (consumed.value() == 0) {
      std::abort();  // no progress without a held frame
    }
  }
  return 0;
}
