#include "agentforge/evidence/ledger/log_entry.hpp"

#include <array>
#include <cstddef>
#include <cstdint>
#include <limits>
#include <optional>
#include <set>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

#include <gtest/gtest.h>

#include "agentforge/evidence/hash.hpp"
#include "agentforge/evidence/json.hpp"
#include "agentforge/evidence/keys.hpp"
#include "agentforge/evidence/signature.hpp"
#include "agentforge/evidence/testing.hpp"

namespace agentforge::evidence::ledger {
namespace {

constexpr std::string_view kVault = "vault-1";
constexpr std::string_view kTenant = "tnt_01h455vb4pex5vsknk084sn02q";
constexpr std::string_view kOtherTenant = "tnt_01h455vb4pex5vsknk084sn02r";
constexpr std::array kKinds{LogKind::evidence, LogKind::custody, LogKind::rejections,
                            LogKind::registry};

std::string id_of(LogKind kind, std::string_view tenant = kTenant) {
  auto id =
      kind == LogKind::registry ? log_id(kind, kVault, std::nullopt) : log_id(kind, kVault, tenant);
  EXPECT_TRUE(id.has_value());
  return std::move(id).value();
}

/// With the random value of both kinds of ledger: next_entry() refuses a body without it.
JsonValue body(std::int64_t n) {
  return JsonValue::object({{"entry_type", "synthetic"},
                            {"salt", "00112233445566778899aabbccddeeff"},
                            {"custody_id", "cus_01h455vb4pex5vsknk084sn02q"},
                            {"n", n},
                            {"note", "a\nb"}});
}

/// A log of `count` entries, signed where the log requires it.
std::vector<LogEntry> make_log(LogKind kind, std::int64_t count,
                               std::string_view tenant = kTenant) {
  const auto id = id_of(kind, tenant);
  const auto key = testing::test_key("ledger");
  auto head = empty_log(id).value();
  std::vector<LogEntry> entries;
  for (std::int64_t n = 1; n <= count; ++n) {
    auto entry = next_entry(kind, id, head, body(n));
    EXPECT_TRUE(entry.has_value());
    if (is_signed(kind)) {
      entry = sign_entry(kind, std::move(entry).value(), key);
      EXPECT_TRUE(entry.has_value());
    }
    head = entry.value().head();
    entries.push_back(std::move(entry).value());
  }
  return entries;
}

/// The first finding when a verifier walks the entries from an empty log.
LinkCheck walk(LogKind kind, const std::vector<LogEntry>& entries) {
  const auto id = id_of(kind);
  auto head = empty_log(id).value();
  for (const auto& entry : entries) {
    const auto checked = check_entry(kind, id, head, entry);
    EXPECT_TRUE(checked.has_value());
    if (checked.value() != LinkCheck::ok) {
      return checked.value();
    }
    head = entry.head();
  }
  return LinkCheck::ok;
}

TEST(LogId, NamesKindVaultAndTenant) {
  EXPECT_EQ(id_of(LogKind::evidence), "evidence:vault-1:tnt_01h455vb4pex5vsknk084sn02q");
  EXPECT_EQ(id_of(LogKind::custody), "custody:vault-1:tnt_01h455vb4pex5vsknk084sn02q");
  EXPECT_EQ(id_of(LogKind::rejections), "rejections:vault-1:tnt_01h455vb4pex5vsknk084sn02q");
  EXPECT_EQ(log_id(LogKind::rejections, kVault, std::nullopt).value(),
            "rejections:vault-1:unattributed");
  EXPECT_EQ(id_of(LogKind::registry), "registry:vault-1");
}

TEST(LogId, RefusesWhatCouldNameAnotherLog) {
  EXPECT_FALSE(log_id(LogKind::evidence, kVault, std::nullopt).has_value());
  EXPECT_FALSE(log_id(LogKind::custody, kVault, std::nullopt).has_value());
  EXPECT_FALSE(log_id(LogKind::registry, kVault, kTenant).has_value());
  EXPECT_FALSE(log_id(LogKind::rejections, kVault, "unattributed").has_value());
  EXPECT_FALSE(log_id(LogKind::evidence, kVault, "case_01h455vb4pex5vsknk084sn02q").has_value());
  EXPECT_FALSE(log_id(LogKind::registry, "", std::nullopt).has_value());
  EXPECT_FALSE(log_id(LogKind::registry, "v/1", std::nullopt).has_value());
  EXPECT_FALSE(log_id(LogKind::registry, "v:unattributed", std::nullopt).has_value());
  EXPECT_TRUE(log_id(LogKind::registry, std::string(kMaxVaultIdLength, 'v'), std::nullopt));
  EXPECT_FALSE(log_id(LogKind::registry, std::string(kMaxVaultIdLength + 1, 'v'), std::nullopt));
}

TEST(LogHashes, EveryLogHasItsOwnGenesisBodyAndEntryHashes) {
  std::set<Sha256Digest> digests;
  const Sha256Digest zero;
  for (const auto kind : kKinds) {
    digests.insert(genesis_hash(id_of(kind)).value());
    digests.insert(body_hash(kind, body(1)).value());
    digests.insert(entry_hash(kind, zero, zero).value());
  }
  digests.insert(genesis_hash(id_of(LogKind::evidence, kOtherTenant)).value());
  EXPECT_EQ(digests.size(), 3 * kKinds.size() + 1);
}

TEST(LogHashes, EntryHashCoversPredecessorThenBodyHash) {
  Sha256Digest first;
  Sha256Digest second;
  first.bytes.fill(1);
  second.bytes.fill(2);
  Bytes joined(first.bytes.begin(), first.bytes.end());
  joined.insert(joined.end(), second.bytes.begin(), second.bytes.end());
  EXPECT_EQ(entry_hash(LogKind::evidence, first, second).value(),
            tagged_hash(HashTag::ledger_entry, ByteView{joined}).value());
  EXPECT_NE(entry_hash(LogKind::evidence, first, second).value(),
            entry_hash(LogKind::evidence, second, first).value());
}

TEST(LogEntries, ALogBuiltHereIsAccepted) {
  for (const auto kind : kKinds) {
    const auto entries = make_log(kind, 4);
    EXPECT_EQ(walk(kind, entries), LinkCheck::ok) << to_string(kind);
    EXPECT_EQ(entries.back().position, 4U);
  }
}

TEST(LogEntries, NextEntryRefusesAnInvalidBodyLogOrPosition) {
  const auto id = id_of(LogKind::evidence);
  const auto head = empty_log(id).value();
  EXPECT_FALSE(next_entry(LogKind::evidence, id, head, "text").has_value());
  EXPECT_FALSE(next_entry(LogKind::evidence, "no spaces", head, body(1)).has_value());
  auto full = head;
  full.position = std::numeric_limits<std::uint64_t>::max();
  EXPECT_FALSE(next_entry(LogKind::evidence, id, full, body(1)).has_value());
  EXPECT_FALSE(empty_log("").has_value());
}

TEST(LogEntries, ALedgerBodyNeedsItsRandomValue) {
  const auto accepts = [](LogKind kind, JsonValue value) {
    const auto id = id_of(kind);
    return next_entry(kind, id, empty_log(id).value(), std::move(value)).has_value();
  };
  const auto with = [](std::string_view name, JsonValue value) {
    auto changed = body(1);
    changed.set(name, std::move(value));
    return changed;
  };
  const JsonValue bare = JsonValue::object({{"entry_type", "synthetic"}});
  EXPECT_FALSE(accepts(LogKind::evidence, bare));
  EXPECT_FALSE(accepts(LogKind::custody, bare));
  EXPECT_FALSE(accepts(LogKind::evidence, with("salt", "0011")));
  EXPECT_FALSE(accepts(LogKind::evidence, with("salt", "00112233445566778899AABBCCDDEEFF")));
  EXPECT_FALSE(accepts(LogKind::evidence, with("salt", nullptr)));
  EXPECT_FALSE(accepts(LogKind::custody, with("custody_id", "case_01h455vb4pex5vsknk084sn02q")));
  // Each ledger needs its own; no excerpt contains the other two logs.
  EXPECT_TRUE(accepts(LogKind::evidence, with("custody_id", nullptr)));
  EXPECT_TRUE(accepts(LogKind::custody, with("salt", nullptr)));
  EXPECT_TRUE(accepts(LogKind::rejections, bare));
  EXPECT_TRUE(accepts(LogKind::registry, bare));
}

TEST(LogEntries, FindsMissingRepeatedAndReorderedEntries) {
  const auto log = make_log(LogKind::evidence, 4);
  EXPECT_EQ(walk(LogKind::evidence, {log[0], log[2], log[3]}), LinkCheck::wrong_position);
  EXPECT_EQ(walk(LogKind::evidence, {log[0], log[0]}), LinkCheck::wrong_position);
  EXPECT_EQ(walk(LogKind::evidence, {log[1], log[0]}), LinkCheck::wrong_position);
  // Renumbering after a removal hides the hole but not the missing predecessor.
  auto renumbered = log[2];
  renumbered.position = 2;
  EXPECT_EQ(walk(LogKind::evidence, {log[0], renumbered}), LinkCheck::chain_break);
}

TEST(LogEntries, ATruncatedLogIsStillAValidLog) {
  // The chain alone cannot show that the newest entries are missing: that needs a signed or
  // externally anchored head (ADR-0026). This test pins the limitation.
  auto log = make_log(LogKind::evidence, 4);
  log.pop_back();
  EXPECT_EQ(walk(LogKind::evidence, log), LinkCheck::ok);
}

TEST(LogEntries, FindsAnAlteredBodyAndAlteredHashes) {
  auto log = make_log(LogKind::evidence, 3);
  log[1].body.set("n", std::int64_t{99});
  EXPECT_EQ(walk(LogKind::evidence, log), LinkCheck::body_hash_mismatch);
  // With the body hash corrected as well, the entry hash no longer follows.
  log[1].body_hash = body_hash(LogKind::evidence, log[1].body).value();
  EXPECT_EQ(walk(LogKind::evidence, log), LinkCheck::entry_hash_mismatch);
  // With both corrected, the next entry names a predecessor that is gone.
  log[1].entry_hash =
      entry_hash(LogKind::evidence, log[1].prev_entry_hash, log[1].body_hash).value();
  EXPECT_EQ(walk(LogKind::evidence, log), LinkCheck::chain_break);
}

TEST(LogEntries, EntriesOfAnotherLogAreRefused) {
  const auto other_tenant = make_log(LogKind::evidence, 1, kOtherTenant);
  EXPECT_EQ(walk(LogKind::evidence, other_tenant), LinkCheck::wrong_log);
  // Relabelled, the entry still names the other log's genesis.
  auto relabelled = other_tenant.front();
  relabelled.log_id = id_of(LogKind::evidence);
  EXPECT_EQ(walk(LogKind::evidence, {relabelled}), LinkCheck::chain_break);
  // With the right predecessor, the tags of the other kind of log still differ.
  auto custody = make_log(LogKind::custody, 1).front();
  custody.log_id = id_of(LogKind::evidence);
  custody.prev_entry_hash = genesis_hash(custody.log_id).value();
  EXPECT_EQ(walk(LogKind::evidence, {custody}), LinkCheck::body_hash_mismatch);
}

TEST(LogLines, RoundTripIsExactAndOneLine) {
  for (const auto kind : kKinds) {
    for (const auto& entry : make_log(kind, 3)) {
      const auto line = encode_entry(kind, entry);
      ASSERT_TRUE(line.has_value());
      EXPECT_EQ(line.value().find('\n'), std::string::npos);
      const auto decoded = decode_entry(kind, line.value());
      ASSERT_TRUE(decoded.has_value());
      EXPECT_EQ(encode_entry(kind, decoded.value()).value(), line.value());
      EXPECT_EQ(decoded.value().head(), entry.head());
    }
  }
}

TEST(LogLines, DecodingIsStrict) {
  const auto line = encode_entry(LogKind::evidence, make_log(LogKind::evidence, 1).front()).value();
  const auto replaced = [&line](std::string_view from, std::string_view to) {
    auto text = line;
    const auto at = text.find(from);
    EXPECT_NE(at, std::string::npos) << from;
    return at == std::string::npos ? text : text.replace(at, from.size(), to);
  };
  EXPECT_FALSE(decode_entry(LogKind::evidence, "").has_value());
  EXPECT_FALSE(decode_entry(LogKind::evidence, "[]").has_value());
  EXPECT_FALSE(decode_entry(LogKind::evidence, line + "\n").has_value());
  EXPECT_FALSE(decode_entry(LogKind::evidence, line.substr(0, line.size() - 1)).has_value());
  EXPECT_FALSE(decode_entry(LogKind::evidence, replaced("{", "{ ")).has_value());
  EXPECT_FALSE(decode_entry(LogKind::evidence, replaced("{", R"({"a":1,)")).has_value());
  EXPECT_FALSE(decode_entry(LogKind::evidence, replaced(R"("position":"1")", R"("position":"0")")));
  EXPECT_FALSE(decode_entry(LogKind::evidence, replaced(R"("position":"1")", R"("position":1)")));
  EXPECT_FALSE(decode_entry(LogKind::evidence,
                            replaced(R"("entry_version":"1")", R"("entry_version":"2")")));
  EXPECT_FALSE(decode_entry(LogKind::evidence, replaced("sha256:", "sha512:")).has_value());
  // A signed log requires the signature, and an unsigned log refuses one.
  EXPECT_FALSE(decode_entry(LogKind::custody, line).has_value());
  const auto signed_line =
      encode_entry(LogKind::custody, make_log(LogKind::custody, 1).front()).value();
  EXPECT_FALSE(decode_entry(LogKind::evidence, signed_line).has_value());
}

// What the recovery of a vault relies on (ADR-0040 section 6): a line that a crash cut short, or
// that changed on disk, is never taken for an entry.
TEST(LogLines, ACutLineIsNeverAnEntry) {
  for (const auto kind : kKinds) {
    const auto line = encode_entry(kind, make_log(kind, 1).front()).value();
    for (std::size_t length = 0; length < line.size(); ++length) {
      EXPECT_FALSE(decode_entry(kind, line.substr(0, length)).has_value()) << length;
    }
    EXPECT_FALSE(decode_entry(kind, line + line).has_value());
    EXPECT_FALSE(decode_entry(kind, line + std::string(1, '\0')).has_value());
  }
}

TEST(LogLines, AChangedByteIsAlwaysFound) {
  const auto public_key = testing::test_key("ledger").public_key().value();
  const auto key_id = derive_key_id(kAlgEd25519, public_key).value();
  for (const auto kind : kKinds) {
    const auto id = id_of(kind);
    const auto head = empty_log(id).value();
    const auto line = encode_entry(kind, make_log(kind, 1).front()).value();
    for (std::size_t at = 0; at < line.size(); ++at) {
      for (const char mask : {'\x01', '\x20', '\x7F'}) {
        auto changed = line;
        changed[at] = static_cast<char>(changed[at] ^ mask);
        const auto entry = decode_entry(kind, changed);
        const bool intact =
            entry.has_value() &&
            check_entry(kind, id, head, entry.value()).value() == LinkCheck::ok &&
            (!is_signed(kind) ||
             verify_entry_signature(kind, entry.value(), key_id, public_key).value());
        EXPECT_FALSE(intact) << to_string(kind) << " byte " << at;
      }
    }
  }
}

TEST(LogSignatures, OnlySignedLogsCarryThem) {
  const auto key = testing::test_key("ledger");
  auto unsigned_entry = make_log(LogKind::evidence, 1).front();
  EXPECT_FALSE(sign_entry(LogKind::evidence, unsigned_entry, key).has_value());
  auto custody = make_log(LogKind::custody, 1).front();
  custody.signature.reset();
  EXPECT_FALSE(encode_entry(LogKind::custody, custody).has_value());
}

TEST(LogSignatures, BindTheEntryTheKeyAndTheLogKind) {
  const auto public_key = testing::test_key("ledger").public_key().value();
  const auto other_key = testing::test_key("other").public_key().value();
  const auto key_id = derive_key_id(kAlgEd25519, public_key).value();
  const auto verified = [](LogKind kind, const LogEntry& entry, std::string_view id,
                           const Ed25519PublicKey& key) {
    const auto result = verify_entry_signature(kind, entry, id, key);
    EXPECT_TRUE(result.has_value());
    return result.has_value() && result.value();
  };
  const auto entries = make_log(LogKind::custody, 2);
  EXPECT_TRUE(verified(LogKind::custody, entries[0], key_id, public_key));
  EXPECT_FALSE(verified(LogKind::custody, entries[0], key_id, other_key));
  EXPECT_FALSE(verified(LogKind::custody, entries[0], "another-key", public_key));
  // The same signature is worth nothing on another entry or in another signed log.
  auto moved = entries[1];
  moved.signature = entries[0].signature;
  EXPECT_FALSE(verified(LogKind::custody, moved, key_id, public_key));
  EXPECT_FALSE(verified(LogKind::registry, entries[0], key_id, public_key));
  EXPECT_FALSE(verified(LogKind::evidence, entries[0], key_id, public_key));
  auto malformed = entries[0];
  malformed.signature->value = "not base64url!";
  EXPECT_FALSE(verified(LogKind::custody, malformed, key_id, public_key));
}

}  // namespace
}  // namespace agentforge::evidence::ledger
