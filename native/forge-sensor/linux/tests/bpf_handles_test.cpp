// RAII handle tests that need no kernel: null-safe deleters and move-only ownership.

#include "agentforge/sensor/linux/bpf_handles.hpp"

#include <type_traits>
#include <utility>

#include <gtest/gtest.h>

namespace agentforge::sensor::linux_adapter {
namespace {

static_assert(!std::is_copy_constructible_v<RingBufferHandle>);
static_assert(!std::is_copy_constructible_v<BpfLinkHandle>);
static_assert(!std::is_copy_constructible_v<BpfObjectHandle>);
static_assert(std::is_nothrow_move_constructible_v<BpfObjectHandle>);

TEST(BpfHandles, EmptyHandlesDestroySafely) {
  { const RingBufferHandle ring; }
  { const BpfLinkHandle link; }
  { const BpfObjectHandle object; }
  RingBufferDeleter{}(nullptr);
  BpfLinkDeleter{}(nullptr);
  BpfObjectDeleter{}(nullptr);
  SUCCEED();
}

TEST(BpfHandles, MovedFromHandlesAreEmpty) {
  BpfLinkHandle first;
  BpfLinkHandle second = std::move(first);
  EXPECT_EQ(first.get(), nullptr);  // NOLINT(bugprone-use-after-move,clang-analyzer-cplusplus.Move)
  EXPECT_EQ(second.get(), nullptr);
}

}  // namespace
}  // namespace agentforge::sensor::linux_adapter
