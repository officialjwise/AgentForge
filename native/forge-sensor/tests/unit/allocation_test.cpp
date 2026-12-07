// The hot path from raw record to parsed event allocates nothing on the heap (NFR-SEN-007).
// Global operator new is replaced for this test binary to count allocations per thread; other
// tests are unaffected apart from the counting.

#include <cstddef>
#include <cstdlib>
#include <new>

#include <gtest/gtest.h>

#include "agentforge/sensor/mock/wire_encoder.hpp"
#include "agentforge/sensor/wire/parser.hpp"
#include "sensor_harness.hpp"

namespace {
thread_local std::size_t allocations = 0;
}  // namespace

// NOLINTBEGIN(*-no-malloc, *-owning-memory): counting replacement of the global allocator.
void* operator new(std::size_t size) {
  ++allocations;
  if (void* memory = std::malloc(size == 0 ? 1 : size)) {
    return memory;
  }
  throw std::bad_alloc();
}
void operator delete(void* memory) noexcept { std::free(memory); }
void operator delete(void* memory, std::size_t /*size*/) noexcept { std::free(memory); }
// NOLINTEND(*-no-malloc, *-owning-memory)

namespace agentforge::sensor {
namespace {

TEST(Allocation, ParsingARecordDoesNotAllocate) {
  const RawRecord exec = mock::encode(test::sample_exec());
  const RawRecord exit = mock::encode(test::sample_exit());
  RawRecord corrupt = exec;
  corrupt.bytes[0] = std::byte{0};
  const std::size_t before = allocations;
  for (int round = 0; round < 1000; ++round) {
    const auto a = wire::parse_raw_event(exec.view());
    const auto b = wire::parse_raw_event(exit.view());
    const auto c = wire::parse_raw_event(corrupt.view());
    ASSERT_TRUE(a.has_value() && b.has_value() && !c.has_value());
  }
  EXPECT_EQ(allocations - before, 0U);
}

}  // namespace
}  // namespace agentforge::sensor
