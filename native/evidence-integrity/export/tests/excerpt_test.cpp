// Excerpts as properties of synthetic logs. The named findings, one alteration each, are golden
// vectors (fixtures/evidence-export/excerpts).

#include "agentforge/evidence/exports/excerpt.hpp"

#include <cstddef>
#include <cstdint>
#include <limits>
#include <string>
#include <utility>
#include <vector>

#include <gtest/gtest.h>

#include "agentforge/evidence/json.hpp"
#include "agentforge/evidence/ledger/elided_entry.hpp"
#include "agentforge/evidence/ledger/log_entry.hpp"

namespace agentforge::evidence::exports {
namespace {

using ledger::LogKind;

constexpr std::size_t kEntries = 5;

struct Log {
  std::string id;
  std::vector<ledger::LogEntry> entries;
};

Log make_log() {
  Log log{ledger::log_id(LogKind::evidence, "vault-1", "tnt_01h455vb4pex5vsknk084sn02q").value(),
          {}};
  auto head = ledger::empty_log(log.id).value();
  for (std::size_t n = 0; n < kEntries; ++n) {
    auto body = JsonValue::object(
        {{"salt", "00112233445566778899aabbccddeeff"}, {"n", static_cast<std::int64_t>(n)}});
    log.entries.push_back(
        ledger::next_entry(LogKind::evidence, log.id, head, std::move(body)).value());
    head = log.entries.back().head();
  }
  return log;
}

/// Entries `first` to `last` (from 0); bit n of `elided` leaves entry n out.
std::pair<Excerpt, std::vector<std::string>> cut(const Log& log, std::size_t first,
                                                 std::size_t last, unsigned elided) {
  Excerpt excerpt{log.id,
                  first == 0 ? ledger::empty_log(log.id).value() : log.entries[first - 1].head(),
                  log.entries[last].head(), 0};
  std::vector<std::string> lines;
  for (std::size_t n = first; n <= last; ++n) {
    const auto& entry = log.entries[n];
    if (((elided >> n) & 1U) == 0) {
      lines.push_back(ledger::encode_entry(LogKind::evidence, entry).value());
      continue;
    }
    lines.push_back(
        ledger::encode_elided_entry(ledger::elide_entry(LogKind::evidence, entry).value()).value());
    ++excerpt.elided_count;
  }
  return {std::move(excerpt), std::move(lines)};
}

ExcerptFinding find(const Excerpt& excerpt, const std::vector<std::string>& lines) {
  const auto finding = check_excerpt(LogKind::evidence, excerpt, lines);
  EXPECT_TRUE(finding.has_value());
  return finding.has_value() ? finding.value() : ExcerptFinding{ExcerptCheck::not_an_entry, 0};
}

TEST(Excerpts, EveryRangeAndEveryChoiceOfElidedEntriesIsAccepted) {
  const auto log = make_log();
  for (std::size_t first = 0; first < kEntries; ++first) {
    for (std::size_t last = first; last < kEntries; ++last) {
      for (unsigned elided = 0; elided < (1U << kEntries); ++elided) {
        const auto [excerpt, lines] = cut(log, first, last, elided);
        EXPECT_EQ(find(excerpt, lines), (ExcerptFinding{ExcerptCheck::ok, lines.size()}));
        const auto decoded = decode_excerpt(excerpt_to_json(excerpt));
        ASSERT_TRUE(decoded.has_value());
        EXPECT_EQ(decoded.value(), excerpt);
      }
    }
  }
}

TEST(Excerpts, ARemovedOrSwappedLineIsFound) {
  const auto log = make_log();
  for (unsigned elided = 0; elided < (1U << kEntries); ++elided) {
    const auto [excerpt, lines] = cut(log, 0, kEntries - 1, elided);
    for (std::size_t n = 0; n < lines.size(); ++n) {
      auto removed = lines;
      removed.erase(removed.begin() + static_cast<std::ptrdiff_t>(n));
      EXPECT_NE(find(excerpt, removed).check, ExcerptCheck::ok);
      if (n + 1 < lines.size()) {
        auto swapped = lines;
        std::swap(swapped[n], swapped[n + 1]);
        EXPECT_EQ(find(excerpt, swapped), (ExcerptFinding{ExcerptCheck::wrong_position, n}));
      }
    }
  }
}

TEST(Excerpts, AWholeEntryReplacedByItsElidedFormChangesTheCount) {
  // The chain cannot tell the two apart. The signed count does.
  const auto log = make_log();
  const auto [excerpt, lines] = cut(log, 0, kEntries - 1, 0);
  const auto [other, elided] = cut(log, 0, kEntries - 1, 0b00100);
  EXPECT_EQ(find(excerpt, elided), (ExcerptFinding{ExcerptCheck::wrong_elided_count, kEntries}));
  EXPECT_EQ(find(other, lines), (ExcerptFinding{ExcerptCheck::wrong_elided_count, kEntries}));
}

TEST(Excerpts, AnotherKindOfLogIsNotAccepted) {
  const auto log = make_log();
  const auto [excerpt, lines] = cut(log, 0, kEntries - 1, 0b11111);
  const auto finding = check_excerpt(LogKind::custody, excerpt, lines);
  ASSERT_TRUE(finding.has_value());
  EXPECT_EQ(finding.value().check, ExcerptCheck::chain_break);
}

TEST(Excerpts, TheStatementIsChecked) {
  const auto log = make_log();
  const auto good = cut(log, 1, 3, 0b00100).first;
  const auto accepted = [](const Excerpt& excerpt) {
    return decode_excerpt(excerpt_to_json(excerpt)).has_value();
  };
  EXPECT_TRUE(accepted(good));
  auto empty = good;
  empty.last = empty.after;
  empty.elided_count = 0;
  EXPECT_FALSE(accepted(empty));
  auto backwards = good;
  backwards.last.position = 0;
  EXPECT_FALSE(accepted(backwards));
  auto count = good;
  count.elided_count = 3;
  EXPECT_TRUE(accepted(count));
  count.elided_count = 4;
  EXPECT_FALSE(accepted(count));
  auto genesis = good;
  genesis.after.position = 0;
  EXPECT_FALSE(accepted(genesis)) << "position 0 needs the log's genesis hash";
  auto largest = good;
  largest.last.position = std::numeric_limits<std::uint64_t>::max();
  largest.elided_count = largest.last.position - largest.after.position;
  EXPECT_TRUE(accepted(largest));
  auto extra = excerpt_to_json(good);
  extra.set("note", "x");
  EXPECT_FALSE(decode_excerpt(extra).has_value());
  auto number = excerpt_to_json(good);
  number.set("elided_count", 1);
  EXPECT_FALSE(decode_excerpt(number).has_value());
}

}  // namespace
}  // namespace agentforge::evidence::exports
