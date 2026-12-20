#pragma once

// Shared by fuzz_spool_segment.cpp and spool_corpus_generator.cpp: the fixed collector ID and key
// of the spool fuzz inputs. The key is a public test constant, never a real spool key.

#include <array>
#include <cstdint>

#include "agentforge/sensor/spool/format.hpp"

namespace agentforge::sensor::spool::fuzzing {

inline constexpr const char* kCollectorId = "fuzz-collector";

inline std::array<std::uint8_t, kKeyBytes> fixed_key_bytes() {
  std::array<std::uint8_t, kKeyBytes> bytes{};
  bytes.fill(0x42);
  return bytes;
}

}  // namespace agentforge::sensor::spool::fuzzing
