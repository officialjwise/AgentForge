#include "agentforge/forensics/ids.hpp"

#include <cstddef>
#include <cstdint>
#include <string>
#include <string_view>
#include <vector>

#include <gtest/gtest.h>

#include "agentforge/evidence/ids.hpp"
#include "agentforge/evidence/testing.hpp"
#include "support.hpp"

namespace agentforge::forensics {
namespace {

using evidence::kEvidenceIdPrefix;
using testing::why;

/// An identifier whose bytes are all `fill`, the last ones excepted.
[[nodiscard]] std::string id_ending_in(std::uint8_t fill, std::vector<std::uint8_t> last) {
  evidence::Uuid uuid{};
  uuid.fill(fill);
  for (std::size_t index = 0; index < last.size(); ++index) {
    uuid[uuid.size() - last.size() + index] = last[index];
  }
  return evidence::format_id(kEvidenceIdPrefix, uuid);
}

TEST(ConsecutiveIdsTest, FollowTheLastOneWhenTheClockWentBack) {
  evidence::testing::SequentialIdGenerator generator;
  // Later than anything the generator makes, and one short of a carry over two bytes.
  const auto last = id_ending_in(0x7F, {0x01, 0xFF, 0xFE});
  const auto made = consecutive_ids(generator, kEvidenceIdPrefix, last, 3);
  ASSERT_TRUE(made) << why(made);
  EXPECT_EQ(made.value(), (std::vector<std::string>{id_ending_in(0x7F, {0x01, 0xFF, 0xFF}),
                                                    id_ending_in(0x7F, {0x02, 0x00, 0x00}),
                                                    id_ending_in(0x7F, {0x02, 0x00, 0x01})}));
}

TEST(ConsecutiveIdsTest, StartAtTheGeneratedOneWhenItIsLater) {
  evidence::testing::SequentialIdGenerator generator;
  evidence::testing::SequentialIdGenerator same;
  const auto generated = evidence::format_id(kEvidenceIdPrefix, same.next().value());
  const auto first = consecutive_ids(generator, kEvidenceIdPrefix, "", 2);
  ASSERT_TRUE(first) << why(first);
  EXPECT_EQ(first.value().front(), generated);
  EXPECT_LT(first.value().front(), first.value().back());

  const auto later = evidence::format_id(kEvidenceIdPrefix, same.next().value());
  const auto second = consecutive_ids(generator, kEvidenceIdPrefix, id_ending_in(0, {1}), 1);
  ASSERT_TRUE(second) << why(second);
  EXPECT_EQ(second.value().front(), later);
}

TEST(ConsecutiveIdsTest, AreNeverMadeUpWhenNoneIsLeft) {
  evidence::testing::SequentialIdGenerator generator;
  const auto refused = [&generator](std::string_view after, std::size_t count) {
    const auto made = consecutive_ids(generator, kEvidenceIdPrefix, after, count);
    return !made && made.error().code == VaultErrorCode::internal_error;
  };
  EXPECT_TRUE(refused(id_ending_in(0xFF, {}), 1));
  EXPECT_FALSE(refused(id_ending_in(0xFF, {0xFE}), 1));
  EXPECT_TRUE(refused(id_ending_in(0xFF, {0xFE}), 2)) << "one is left";
  EXPECT_TRUE(refused("evd_not-an-identifier", 1));
}

}  // namespace
}  // namespace agentforge::forensics
