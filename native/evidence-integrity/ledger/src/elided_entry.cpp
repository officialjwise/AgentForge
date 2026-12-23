#include "agentforge/evidence/ledger/elided_entry.hpp"

#include <algorithm>
#include <cstddef>
#include <limits>
#include <string>
#include <string_view>
#include <utility>

#include "agentforge/evidence/canonical.hpp"
#include "agentforge/evidence/encoding.hpp"
#include "agentforge/evidence/ids.hpp"
#include "decode.hpp"

namespace agentforge::evidence::ledger {
namespace {

constexpr std::size_t kSaltDigits = 32;
constexpr std::string_view kCustodyIdPrefix = "cus";

bool is_lower_hex(std::string_view text) noexcept {
  return std::ranges::all_of(
      text, [](char c) { return (c >= '0' && c <= '9') || (c >= 'a' && c <= 'f'); });
}

}  // namespace

bool has_blinding_value(LogKind kind, const JsonValue& body) {
  if (kind != LogKind::evidence && kind != LogKind::custody) {
    return false;
  }
  const auto* member = body.find(kind == LogKind::evidence ? "salt" : "custody_id");
  const auto* text = member == nullptr ? nullptr : member->if_string();
  if (text == nullptr) {
    return false;
  }
  return kind == LogKind::evidence ? text->size() == kSaltDigits && is_lower_hex(*text)
                                   : parse_id(kCustodyIdPrefix, *text).has_value();
}

Result<ElidedEntry> elide_entry(LogKind kind, const LogEntry& entry) {
  if (!has_blinding_value(kind, entry.body)) {
    return fail<ElidedEntry>(ErrorCode::invalid_argument,
                             "elide_entry: the body has no value that hides it");
  }
  return Result<ElidedEntry>::success(
      ElidedEntry{entry.log_id, entry.position, entry.prev_entry_hash, entry.body_hash});
}

Result<std::string> encode_elided_entry(const ElidedEntry& entry) {
  if (!detail::is_simple_id(entry.log_id) || entry.position == 0) {
    return fail<std::string>(ErrorCode::invalid_argument,
                             "encode_elided_entry: invalid log or position");
  }
  return canonicalize(JsonValue::object({
      {"entry_version", "1"},
      {"elided", true},
      {"ledger_id", entry.log_id},
      {"position", to_decimal(entry.position)},
      {"prev_entry_hash", entry.prev_entry_hash.to_string()},
      {"body_hash", entry.body_hash.to_string()},
  }));
}

Result<ElidedEntry> decode_elided_entry(std::string_view line) {
  auto parsed = parse_json(line);
  if (!parsed) {
    return Result<ElidedEntry>::failure(std::move(parsed).error());
  }
  const detail::ObjectReader r(parsed.value(), "elided_entry");
  if (auto ok = r.expect_members(
          {"entry_version", "elided", "ledger_id", "position", "prev_entry_hash", "body_hash"});
      !ok) {
    return Result<ElidedEntry>::failure(std::move(ok).error());
  }
  auto version = r.string("entry_version");
  if (!version || version.value() != "1") {
    return r.failure<ElidedEntry>("entry_version", "\"1\"");
  }
  auto elided = r.boolean("elided");
  if (!elided || !elided.value()) {
    return r.failure<ElidedEntry>("elided", "true");
  }
  auto id = r.string("ledger_id");
  auto position = r.decimal_u64("position");
  auto previous = r.hash("prev_entry_hash");
  auto body = r.hash("body_hash");
  if (!id || !position || !previous || !body) {
    return fail<ElidedEntry>(ErrorCode::invalid_record,
                             "elided_entry: a member has the wrong type");
  }
  ElidedEntry entry{std::move(id).value(), position.value(), previous.value(), body.value()};
  auto canonical = encode_elided_entry(entry);
  if (!canonical || canonical.value() != line) {
    return fail<ElidedEntry>(ErrorCode::invalid_record,
                             "elided_entry: invalid ledger_id or position, or not canonical");
  }
  return Result<ElidedEntry>::success(std::move(entry));
}

LinkCheck check_elided_entry(std::string_view log_id, const LogHead& head,
                             const ElidedEntry& entry) noexcept {
  if (entry.log_id != log_id) {
    return LinkCheck::wrong_log;
  }
  if (head.position == std::numeric_limits<std::uint64_t>::max() ||
      entry.position != head.position + 1) {
    return LinkCheck::wrong_position;
  }
  return entry.prev_entry_hash == head.entry_hash ? LinkCheck::ok : LinkCheck::chain_break;
}

Result<LogHead> head_after(LogKind kind, const ElidedEntry& entry) {
  auto hash = entry_hash(kind, entry.prev_entry_hash, entry.body_hash);
  if (!hash) {
    return Result<LogHead>::failure(std::move(hash).error());
  }
  return Result<LogHead>::success(LogHead{entry.position, hash.value()});
}

}  // namespace agentforge::evidence::ledger
