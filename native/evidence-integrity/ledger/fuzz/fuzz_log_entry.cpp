// Fuzz harness: the reader of the vault's chained logs, which a verifier runs over files it does
// not trust. Each input is one line of a segment, read as an entry of every kind of log.
//
//   1. A decoded entry encodes to exactly the line it came from: one entry has one spelling.
//   2. An entry that continues a log carries the hashes that follow from its own body.
//   3. The entry is accepted only at its own position, after its own predecessor.
//
// Any violation aborts, which libFuzzer and the replay report.

#include <array>
#include <cstddef>
#include <cstdint>
#include <cstdlib>
#include <string_view>

#include "agentforge/evidence/ledger/log_entry.hpp"
#include "agentforge/evidence/signature.hpp"
#include "agentforge/evidence/testing.hpp"

namespace agentforge::evidence::ledger {
namespace {

// The key that signed the golden logs, which are the seeds.
constexpr std::string_view kKeyLabel = "vault-custody-a";
constexpr std::array kKinds{LogKind::evidence, LogKind::custody, LogKind::rejections,
                            LogKind::registry};

void require(bool condition) {
  if (!condition) {
    std::abort();
  }
}

void check_link(LogKind kind, const LogEntry& entry) {
  require(entry.position >= 1);
  const LogHead before{entry.position - 1, entry.prev_entry_hash};
  const auto link = check_entry(kind, entry.log_id, before, entry);
  require(link.has_value());
  if (link.value() == LinkCheck::ok) {
    const auto body = body_hash(kind, entry.body);
    require(body.has_value() && body.value() == entry.body_hash);
    const auto hash = entry_hash(kind, entry.prev_entry_hash, entry.body_hash);
    require(hash.has_value() && hash.value() == entry.entry_hash);
  }
  // After itself, the entry repeats a position and names another predecessor.
  const auto repeated = check_entry(kind, entry.log_id, entry.head(), entry);
  require(repeated.has_value() && repeated.value() == LinkCheck::wrong_position);
}

void fuzz_one(LogKind kind, std::string_view line) {
  const auto entry = decode_entry(kind, line);
  if (!entry) {
    return;
  }
  const auto again = encode_entry(kind, entry.value());
  require(again.has_value() && again.value() == line);
  require(entry.value().signature.has_value() == is_signed(kind));
  check_link(kind, entry.value());
  if (is_signed(kind)) {
    static const auto key = testing::test_key(kKeyLabel).public_key().value();
    const auto& signature = entry.value().signature;
    const auto verified = verify_entry_signature(
        kind, entry.value(), signature.has_value() ? signature->key_id : "", key);
    require(verified.has_value());
  }
}

}  // namespace
}  // namespace agentforge::evidence::ledger

// NOLINTNEXTLINE(readability-identifier-naming): libFuzzer entry point.
extern "C" int LLVMFuzzerTestOneInput(const std::uint8_t* data, std::size_t size) {
  using namespace agentforge::evidence::ledger;  // NOLINT(google-build-using-namespace)
  // NOLINTNEXTLINE(cppcoreguidelines-pro-type-reinterpret-cast): bytes viewed as text.
  const std::string_view line(reinterpret_cast<const char*>(data), size);
  for (const auto kind : kKinds) {
    fuzz_one(kind, line);
  }
  return 0;
}
