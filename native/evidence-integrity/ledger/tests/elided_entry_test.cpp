#include "agentforge/evidence/ledger/elided_entry.hpp"

#include <cstdint>
#include <limits>
#include <optional>
#include <string>
#include <string_view>
#include <utility>

#include <gtest/gtest.h>

#include "agentforge/evidence/json.hpp"
#include "agentforge/evidence/ledger/log_entry.hpp"
#include "agentforge/evidence/testing.hpp"

namespace agentforge::evidence::ledger {
namespace {

constexpr std::string_view kTenant = "tnt_01h455vb4pex5vsknk084sn02q";

std::string id_of(LogKind kind) {
  return kind == LogKind::registry ? log_id(kind, "vault-1", std::nullopt).value()
                                   : log_id(kind, "vault-1", kTenant).value();
}

/// The first entry of a log, signed where the log requires it.
LogEntry first_entry(LogKind kind) {
  auto body = JsonValue::object({{"salt", "00112233445566778899aabbccddeeff"},
                                 {"custody_id", "cus_01h455vb4pex5vsknk084sn02q"},
                                 {"secret", "case notes"}});
  const auto id = id_of(kind);
  auto entry = next_entry(kind, id, empty_log(id).value(), std::move(body)).value();
  return is_signed(kind) ? sign_entry(kind, std::move(entry), testing::test_key("ledger")).value()
                         : entry;
}

TEST(ElidedEntries, KeepTheChainAndNothingOfTheBody) {
  for (const auto kind : {LogKind::evidence, LogKind::custody}) {
    const auto entry = first_entry(kind);
    const auto elided = elide_entry(kind, entry).value();
    EXPECT_EQ(head_after(kind, elided).value(), entry.head());
    const auto line = encode_elided_entry(elided).value();
    EXPECT_EQ(line.find("secret"), std::string::npos);
    EXPECT_EQ(line.find("signature"), std::string::npos);
    EXPECT_EQ(line.find('\n'), std::string::npos);
    EXPECT_EQ(decode_elided_entry(line).value(), elided);
  }
}

TEST(ElidedEntries, AreRefusedWhereTheHashWouldDiscloseTheBody) {
  const auto elides = [](LogKind kind, std::string_view member, JsonValue value) {
    auto entry = first_entry(kind);
    entry.body.set(std::string(member), std::move(value));
    return elide_entry(kind, entry).has_value();
  };
  EXPECT_TRUE(elides(LogKind::evidence, "salt", "ffeeddccbbaa99887766554433221100"));
  EXPECT_FALSE(elides(LogKind::evidence, "salt", "ffeeddccbbaa9988776655443322110"));
  EXPECT_FALSE(elides(LogKind::evidence, "salt", "ffeeddccbbaa998877665544332211000"));
  EXPECT_FALSE(elides(LogKind::evidence, "salt", "FFEEDDCCBBAA99887766554433221100"));
  EXPECT_FALSE(elides(LogKind::evidence, "salt", "fgeeddccbbaa99887766554433221100"));
  EXPECT_FALSE(elides(LogKind::evidence, "salt", nullptr));
  EXPECT_FALSE(elides(LogKind::custody, "custody_id", "cus_01h455vb4pex5vsknk084sn02"));
  EXPECT_FALSE(elides(LogKind::custody, "custody_id", "acc_01h455vb4pex5vsknk084sn02q"));
  EXPECT_FALSE(elides(LogKind::custody, "custody_id", nullptr));
  // No excerpt contains the rejection log or the registry log, whatever the body holds.
  for (const auto kind : {LogKind::rejections, LogKind::registry}) {
    EXPECT_FALSE(elide_entry(kind, first_entry(kind)).has_value());
  }
}

TEST(ElidedEntries, AreCheckedAgainstTheHeadBeforeThem) {
  const auto id = id_of(LogKind::evidence);
  const auto head = empty_log(id).value();
  const auto elided = elide_entry(LogKind::evidence, first_entry(LogKind::evidence)).value();
  EXPECT_EQ(check_elided_entry(id, head, elided), LinkCheck::ok);
  EXPECT_EQ(check_elided_entry(id_of(LogKind::custody), head, elided), LinkCheck::wrong_log);
  EXPECT_EQ(check_elided_entry(id, head_after(LogKind::evidence, elided).value(), elided),
            LinkCheck::wrong_position);
  auto later = elided;
  later.position = 2;
  EXPECT_EQ(check_elided_entry(id, head, later), LinkCheck::wrong_position) << "one is missing";
  auto other = head;
  other.entry_hash.bytes[0] ^= 1U;
  EXPECT_EQ(check_elided_entry(id, other, elided), LinkCheck::chain_break);
  // Nothing follows the last position, not even an entry whose position wrapped around to 0.
  auto wrapped = elided;
  wrapped.position = 0;
  const LogHead full{std::numeric_limits<std::uint64_t>::max(), elided.prev_entry_hash};
  EXPECT_EQ(check_elided_entry(id, full, wrapped), LinkCheck::wrong_position);
}

TEST(ElidedEntries, TheHeadDependsOnTheKindOfLog) {
  const auto elided = elide_entry(LogKind::evidence, first_entry(LogKind::evidence)).value();
  EXPECT_NE(head_after(LogKind::evidence, elided).value(),
            head_after(LogKind::custody, elided).value());
}

TEST(ElidedEntries, DecodingIsStrict) {
  const auto line =
      encode_elided_entry(elide_entry(LogKind::evidence, first_entry(LogKind::evidence)).value())
          .value();
  const auto replaced = [&line](std::string_view from, std::string_view to) {
    auto text = line;
    const auto at = text.find(from);
    EXPECT_NE(at, std::string::npos) << from;
    return at == std::string::npos ? text : text.replace(at, from.size(), to);
  };
  EXPECT_TRUE(decode_elided_entry(line).has_value());
  EXPECT_FALSE(decode_elided_entry("").has_value());
  EXPECT_FALSE(decode_elided_entry("[]").has_value());
  EXPECT_FALSE(decode_elided_entry(line + "\n").has_value());
  EXPECT_FALSE(decode_elided_entry(replaced("{", "{ ")).has_value());
  EXPECT_FALSE(decode_elided_entry(replaced("{", R"({"body":{},)")).has_value());
  EXPECT_FALSE(decode_elided_entry(replaced(R"("elided":true)", R"("elided":false)")).has_value());
  EXPECT_FALSE(decode_elided_entry(replaced(R"("elided":true,)", "")).has_value());
  EXPECT_FALSE(decode_elided_entry(replaced(R"("position":"1")", R"("position":"0")")).has_value());
  EXPECT_FALSE(decode_elided_entry(replaced(R"("entry_version":"1")", R"("entry_version":"2")"))
                   .has_value());
  EXPECT_FALSE(decode_elided_entry(replaced("sha256:", "sha512:")).has_value());
  EXPECT_FALSE(decode_elided_entry(replaced("evidence:vault-1", "evidence vault-1")).has_value());
  // An entry with its body is not an elided entry, and the other way round.
  const auto entry = first_entry(LogKind::evidence);
  EXPECT_FALSE(decode_elided_entry(encode_entry(LogKind::evidence, entry).value()).has_value());
  EXPECT_FALSE(decode_entry(LogKind::evidence, line).has_value());
  EXPECT_FALSE(encode_elided_entry(ElidedEntry{}).has_value());
}

}  // namespace
}  // namespace agentforge::evidence::ledger
