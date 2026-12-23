#include "agentforge/evidence/exports/excerpt.hpp"

#include <cstddef>
#include <cstdint>
#include <span>
#include <string>
#include <string_view>
#include <utility>

#include "agentforge/evidence/encoding.hpp"
#include "agentforge/evidence/ledger/elided_entry.hpp"
#include "decode.hpp"

namespace agentforge::evidence::exports {
namespace {

using ledger::LinkCheck;
using ledger::LogHead;
using ledger::LogKind;

ExcerptCheck from_link(LinkCheck check) noexcept {
  switch (check) {
    case LinkCheck::ok:
      return ExcerptCheck::ok;
    case LinkCheck::wrong_log:
      return ExcerptCheck::wrong_log;
    case LinkCheck::wrong_position:
      return ExcerptCheck::wrong_position;
    case LinkCheck::chain_break:
      return ExcerptCheck::chain_break;
    case LinkCheck::body_hash_mismatch:
      return ExcerptCheck::body_hash_mismatch;
    case LinkCheck::entry_hash_mismatch:
      break;
  }
  return ExcerptCheck::entry_hash_mismatch;
}

struct Step {
  ExcerptCheck check = ExcerptCheck::ok;
  LogHead head;
  bool elided = false;
};

Result<Step> step(LogKind kind, const std::string& log_id, const LogHead& head,
                  std::string_view line) {
  if (const auto elided = ledger::decode_elided_entry(line); elided) {
    const auto link = ledger::check_elided_entry(log_id, head, elided.value());
    if (link != LinkCheck::ok) {
      return Result<Step>::success(Step{from_link(link), head, true});
    }
    auto after = ledger::head_after(kind, elided.value());
    if (!after) {
      return Result<Step>::failure(std::move(after).error());
    }
    return Result<Step>::success(Step{ExcerptCheck::ok, after.value(), true});
  }
  const auto entry = ledger::decode_entry(kind, line);
  if (!entry) {
    return Result<Step>::success(Step{ExcerptCheck::not_an_entry, head, false});
  }
  auto link = ledger::check_entry(kind, log_id, head, entry.value());
  if (!link) {
    return Result<Step>::failure(std::move(link).error());
  }
  return Result<Step>::success(Step{from_link(link.value()), entry.value().head(), false});
}

}  // namespace

JsonValue excerpt_to_json(const Excerpt& excerpt) {
  return JsonValue::object({
      {"ledger_id", excerpt.log_id},
      {"after_position", to_decimal(excerpt.after.position)},
      {"after_entry_hash", excerpt.after.entry_hash.to_string()},
      {"last_position", to_decimal(excerpt.last.position)},
      {"last_entry_hash", excerpt.last.entry_hash.to_string()},
      {"elided_count", to_decimal(excerpt.elided_count)},
  });
}

Result<Excerpt> decode_excerpt(const JsonValue& value) {
  const detail::ObjectReader r(value, "export_manifest.excerpts[]");
  if (auto ok = r.expect_members({"ledger_id", "after_position", "after_entry_hash",
                                  "last_position", "last_entry_hash", "elided_count"});
      !ok) {
    return Result<Excerpt>::failure(std::move(ok).error());
  }
  auto id = r.string("ledger_id");
  auto after = r.decimal_u64("after_position");
  auto after_hash = r.hash("after_entry_hash");
  auto last = r.decimal_u64("last_position");
  auto last_hash = r.hash("last_entry_hash");
  auto elided = r.decimal_u64("elided_count");
  if (!id || !after || !after_hash || !last || !last_hash || !elided) {
    return fail<Excerpt>(ErrorCode::invalid_record,
                         "export_manifest.excerpts[]: a member has the wrong type");
  }
  if (last.value() <= after.value()) {
    return r.failure<Excerpt>("last_position", "a position after after_position");
  }
  if (elided.value() > last.value() - after.value()) {
    return r.failure<Excerpt>("elided_count", "at most the number of lines");
  }
  if (after.value() == 0) {
    const auto genesis = ledger::genesis_hash(id.value());
    if (!genesis || genesis.value() != after_hash.value()) {
      return r.failure<Excerpt>("after_entry_hash", "the log's genesis hash at position 0");
    }
  }
  return Result<Excerpt>::success(
      Excerpt{std::move(id).value(), LogHead{after.value(), after_hash.value()},
              LogHead{last.value(), last_hash.value()}, elided.value()});
}

std::string_view to_string(ExcerptCheck check) noexcept {
  switch (check) {
    case ExcerptCheck::ok:
      return "ok";
    case ExcerptCheck::not_an_entry:
      return "not_an_entry";
    case ExcerptCheck::wrong_log:
      return "wrong_log";
    case ExcerptCheck::wrong_position:
      return "wrong_position";
    case ExcerptCheck::chain_break:
      return "chain_break";
    case ExcerptCheck::body_hash_mismatch:
      return "body_hash_mismatch";
    case ExcerptCheck::entry_hash_mismatch:
      return "entry_hash_mismatch";
    case ExcerptCheck::wrong_end:
      return "wrong_end";
    case ExcerptCheck::wrong_elided_count:
      return "wrong_elided_count";
  }
  return "unknown";
}

Result<ExcerptFinding> check_excerpt(LogKind kind, const Excerpt& excerpt,
                                     std::span<const std::string> lines) {
  auto head = excerpt.after;
  std::uint64_t elided = 0;
  for (std::size_t index = 0; index < lines.size(); ++index) {
    auto next = step(kind, excerpt.log_id, head, lines[index]);
    if (!next) {
      return Result<ExcerptFinding>::failure(std::move(next).error());
    }
    if (next.value().check != ExcerptCheck::ok) {
      return Result<ExcerptFinding>::success(ExcerptFinding{next.value().check, index});
    }
    head = next.value().head;
    if (next.value().elided) {
      ++elided;
    }
  }
  auto check = ExcerptCheck::ok;
  if (head != excerpt.last) {
    check = ExcerptCheck::wrong_end;
  } else if (elided != excerpt.elided_count) {
    check = ExcerptCheck::wrong_elided_count;
  }
  return Result<ExcerptFinding>::success(ExcerptFinding{check, lines.size()});
}

}  // namespace agentforge::evidence::exports
