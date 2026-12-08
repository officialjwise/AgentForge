// The hot path from raw record to parsed event allocates nothing on the heap (NFR-SEN-008).
//
// This file is its own executable (forge_sensor_allocation_test) because it replaces the global
// allocator. Every non-aligned form of operator new and delete is replaced, so each allocation and
// its release go through the same malloc/free pair. Replacing only some forms breaks under
// AddressSanitizer: the runtime's nothrow operator new would pair with this file's delete and be
// reported as an alloc-dealloc mismatch. Aligned forms stay with the runtime, as a matched pair.

#include <cstddef>
#include <cstdlib>
#include <new>

#include <gtest/gtest.h>

#include "agentforge/sensor/mock/wire_encoder.hpp"
#include "agentforge/sensor/wire/parser.hpp"
#include "sensor_harness.hpp"

namespace {
thread_local std::size_t allocations = 0;

void* counted_allocate(std::size_t size) noexcept {
  ++allocations;
  return std::malloc(size == 0 ? 1 : size);  // NOLINT(*-no-malloc, *-owning-memory)
}
}  // namespace

// NOLINTBEGIN(*-no-malloc, *-owning-memory): counting replacement of the global allocator.
void* operator new(std::size_t size) {
  if (void* memory = counted_allocate(size)) {
    return memory;
  }
  throw std::bad_alloc();
}
void* operator new[](std::size_t size) {
  if (void* memory = counted_allocate(size)) {
    return memory;
  }
  throw std::bad_alloc();
}
void* operator new(std::size_t size, const std::nothrow_t& /*tag*/) noexcept {
  return counted_allocate(size);
}
void* operator new[](std::size_t size, const std::nothrow_t& /*tag*/) noexcept {
  return counted_allocate(size);
}
void operator delete(void* memory) noexcept { std::free(memory); }
void operator delete[](void* memory) noexcept { std::free(memory); }
void operator delete(void* memory, std::size_t /*size*/) noexcept { std::free(memory); }
void operator delete[](void* memory, std::size_t /*size*/) noexcept { std::free(memory); }
void operator delete(void* memory, const std::nothrow_t& /*tag*/) noexcept { std::free(memory); }
void operator delete[](void* memory, const std::nothrow_t& /*tag*/) noexcept { std::free(memory); }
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

TEST(Allocation, ParsingFileAndNetworkRecordsDoesNotAllocate) {
  // The largest record (a rename with two paths) included: the parsed event lives on the stack.
  const RawRecord open = mock::encode(test::sample_file_open());
  const RawRecord unlink = mock::encode(test::sample_file_unlink());
  const RawRecord rename = mock::encode(test::sample_file_rename());
  const RawRecord connect = mock::encode(test::sample_tcp_connect());
  const RawRecord close = mock::encode(test::sample_tcp_close());
  RawRecord corrupt = connect;
  corrupt.bytes[offsetof(af_raw_tcp_state, family)] = std::byte{9};
  const std::size_t before = allocations;
  for (int round = 0; round < 1000; ++round) {
    const auto a = wire::parse_raw_event(open.view());
    const auto b = wire::parse_raw_event(unlink.view());
    const auto c = wire::parse_raw_event(rename.view());
    const auto d = wire::parse_raw_event(connect.view());
    const auto e = wire::parse_raw_event(close.view());
    const auto f = wire::parse_raw_event(corrupt.view());
    ASSERT_TRUE(a.has_value() && b.has_value() && c.has_value() && d.has_value() && e.has_value() &&
                !f.has_value());
  }
  EXPECT_EQ(allocations - before, 0U);
}

}  // namespace
}  // namespace agentforge::sensor
