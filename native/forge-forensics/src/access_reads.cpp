#include "access_reads.hpp"

#include <algorithm>
#include <array>
#include <cstdint>
#include <iterator>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

#include "agentforge/evidence/canonical.hpp"
#include "agentforge/evidence/encoding.hpp"
#include "agentforge/forensics/envelope_builder.hpp"
#include "agentforge/forensics/object_store.hpp"
#include "agentforge/forensics/placement.hpp"
#include "agentforge/forensics/retention.hpp"

namespace agentforge::forensics {
namespace {

namespace access = evidence::access;
using access::AccessErrorCode;
using evidence::JsonValue;

/// Everything in a response but its entries: the names, the identifiers and the cursor.
constexpr std::size_t kFrameBytes = 4'096;

[[nodiscard]] ReadResult refuse(AccessErrorCode code, std::string detail) {
  return ReadResult::failure({.code = code, .detail = std::move(detail)});
}
[[nodiscard]] ReadResult refuse(const VaultError& error) {
  return ReadResult::failure(refusal_of(error));
}

[[nodiscard]] std::string_view case_id_of(const ReadView& view) {
  return view.of_case == nullptr ? std::string_view() : view.of_case->registered.case_id;
}

// ---- Pages ------------------------------------------------------------------------------------

/// The part of a log that the rest of a list covers: after < position <= until.
struct Window {
  std::uint64_t after = 0;
  std::uint64_t until = 0;
};

constexpr std::size_t kBoundBytes = 32;
constexpr std::size_t kNumberBytes = 8;
constexpr unsigned kByteBits = 8;

/// What a cursor belongs to. It is not a secret and grants nothing: the scope is applied to every
/// page anew, whatever the cursor says.
[[nodiscard]] VaultResult<evidence::Sha256Digest> list_bound(const ReadView& view,
                                                             std::string_view operation,
                                                             JsonValue filters) {
  const auto version =
      view.of_case == nullptr ? 0 : view.of_case->registered.versions.back().version;
  const auto text =
      evidence::canonicalize(JsonValue::object({{"tenant_id", view.store->tenant_id()},
                                                {"case_id", case_id_of(view)},
                                                {"scope_version", evidence::to_decimal(version)},
                                                {"operation", operation},
                                                {"filters", std::move(filters)}}));
  return text ? object_hash(evidence::as_bytes(text.value()))
              : VaultResult<evidence::Sha256Digest>::failure(
                    vault_error(VaultErrorCode::internal_error, "list", text.error()));
}

void put_number(evidence::Bytes& bytes, std::uint64_t number) {
  for (std::size_t index = kNumberBytes; index > 0; --index) {
    bytes.push_back(static_cast<std::uint8_t>(number >> (kByteBits * (index - 1))));
  }
}

[[nodiscard]] std::uint64_t take_number(evidence::ByteView bytes) {
  std::uint64_t number = 0;
  for (const auto byte : bytes.first(kNumberBytes)) {
    number = (number << kByteBits) | byte;
  }
  return number;
}

[[nodiscard]] std::string encode_cursor(const evidence::Sha256Digest& bound, const Window& rest) {
  const auto view = bound.view();
  evidence::Bytes bytes(view.begin(), view.end());
  put_number(bytes, rest.after);
  put_number(bytes, rest.until);
  return evidence::to_base64url(bytes);
}

/// nullopt: not a cursor of this list, or one that names entries that do not exist.
[[nodiscard]] std::optional<Window> decode_cursor(const std::string& cursor,
                                                  const evidence::Sha256Digest& bound,
                                                  std::uint64_t head) {
  const auto bytes = evidence::from_base64url(cursor);
  if (!bytes || bytes.value().size() != kBoundBytes + 2 * kNumberBytes) {
    return std::nullopt;
  }
  const evidence::ByteView view(bytes.value());
  const Window rest{.after = take_number(view.subspan(kBoundBytes)),
                    .until = take_number(view.subspan(kBoundBytes + kNumberBytes))};
  if (!std::ranges::equal(view.first(kBoundBytes), bound.view()) || rest.after > rest.until ||
      rest.until > head) {
    return std::nullopt;
  }
  return rest;
}

/// The entries of one page. It is full at the limit of the query or of the document.
class Page {
 public:
  Page(std::int64_t limit, const evidence::Sha256Digest& bound, const Window& window)
      : limit_(static_cast<std::size_t>(limit)), bound_(bound), window_(window) {}

  [[nodiscard]] const Window& window() const noexcept { return window_; }

  /// false: no room. The next page begins with this entry.
  [[nodiscard]] VaultResult<bool> add(JsonValue entry, std::uint64_t position) {
    const auto text = evidence::canonicalize(entry);
    if (!text) {
      return VaultResult<bool>::failure(
          vault_error(VaultErrorCode::internal_error, "list", text.error()));
    }
    const auto size = text.value().size() + 1;
    if (entries_.size() == limit_ || bytes_ + size > kMaxResponseBytes - kFrameBytes) {
      if (entries_.empty()) {
        return vault_fail<bool>(VaultErrorCode::internal_error, "an entry larger than a response");
      }
      stop_after(position - 1);
      return VaultResult<bool>::success(false);
    }
    bytes_ += size;
    entries_.push_back(std::move(entry));
    return VaultResult<bool>::success(true);
  }
  /// Entries up to here were looked at, and there may be more.
  void stop_after(std::uint64_t position) { stopped_at_ = position; }

  [[nodiscard]] JsonValue close(std::string_view name) && {
    JsonValue cursor(nullptr);
    if (stopped_at_.has_value()) {
      cursor = encode_cursor(bound_, {.after = *stopped_at_, .until = window_.until});
    }
    return JsonValue::object({{name, std::move(entries_)}, {"next_cursor", std::move(cursor)}});
  }

 private:
  std::size_t limit_;
  evidence::Sha256Digest bound_;
  Window window_;
  evidence::JsonArray entries_;
  std::size_t bytes_ = 0;
  std::optional<std::uint64_t> stopped_at_;
};

[[nodiscard]] evidence::Result<Page, access::AccessRefusal> open_page(
    const ReadView& view, std::string_view operation, JsonValue filters, std::int64_t limit,
    const std::optional<std::string>& cursor, std::uint64_t head) {
  using Opened = evidence::Result<Page, access::AccessRefusal>;
  const auto bound = list_bound(view, operation, std::move(filters));
  if (!bound) {
    return Opened::failure(refusal_of(bound.error()));
  }
  std::optional<Window> window = Window{.after = 0, .until = head};
  if (cursor.has_value()) {
    window = decode_cursor(*cursor, bound.value(), head);
  }
  if (!window.has_value()) {
    return Opened::failure(
        {.code = AccessErrorCode::cursor_invalid, .detail = "not a cursor of this list"});
  }
  return Opened::success(Page(limit, bound.value(), *window));
}

// ---- Evidence ---------------------------------------------------------------------------------

[[nodiscard]] bool in_scope(const ReadView& view, const HeldBatch& batch,
                            std::string_view evidence_id) {
  return view.of_case == nullptr ||
         scope_contains(view.of_case->scope(), {.tenant_id = view.store->tenant_id(),
                                                .source_id = batch.stream.source_id,
                                                .evidence_id = evidence_id,
                                                .ingest_time_utc = batch.accepted_at_utc});
}

[[nodiscard]] std::string text_of(const JsonValue& object, std::string_view name) {
  const auto* member = object.find(name);
  const auto* text = member == nullptr ? nullptr : member->if_string();
  return text == nullptr ? std::string() : *text;
}

/// Its entries follow batch_accepted directly.
[[nodiscard]] std::uint64_t position_of(const HeldBatch& batch, std::size_t index) {
  return batch.accepted_position + 1 + index;
}

[[nodiscard]] JsonValue evidence_item(const HeldBatch& batch, std::uint64_t position,
                                      JsonValue envelope, const JsonValue& retention) {
  return JsonValue::object({{"ledger_position", evidence::to_decimal(position)},
                            {"envelope", std::move(envelope)},
                            {"verification_policy_version", batch.verification_policy_version},
                            {"retention", retention}});
}

[[nodiscard]] JsonValue retention_json(const ReadView& view, const HeldBatch& batch) {
  const auto retention = retention_of(*view.store, batch, view.now, case_id_of(view));
  evidence::JsonArray holds;
  for (const auto& hold : retention.hold_custody_ids) {
    holds.emplace_back(hold);
  }
  return JsonValue::object({{"state", to_string(retention.state)},
                            {"policy_version", evidence::to_decimal(retention.policy_version)},
                            {"hold_custody_ids", std::move(holds)}});
}

[[nodiscard]] JsonValue texts_or_null(const std::vector<std::string>& texts) {
  if (texts.empty()) {
    return nullptr;
  }
  evidence::JsonArray items;
  for (const auto& text : texts) {
    items.emplace_back(text);
  }
  return items;
}

[[nodiscard]] JsonValue time_or_null(const std::optional<evidence::UtcTime>& time) {
  return time.has_value() ? JsonValue(evidence::format_utc(*time)) : JsonValue(nullptr);
}

/// An empty list in a query means that everything matches.
[[nodiscard]] bool matches(const std::vector<std::string>& wanted, std::string_view text) {
  return wanted.empty() || std::ranges::binary_search(wanted, text);
}

[[nodiscard]] bool may_match(const ReadView& view, const access::EvidenceListQuery& query,
                             const HeldBatch& batch) {
  const auto& at = batch.accepted_at_utc;
  return (view.of_case == nullptr || scope_touches(view.of_case->scope(), batch)) &&
         matches(query.source_ids, batch.stream.source_id) &&
         (!query.ingest_from_utc.has_value() || at >= *query.ingest_from_utc) &&
         (!query.ingest_until_utc.has_value() || at < *query.ingest_until_utc);
}

/// Adds what matches of one batch. false: the page is full.
[[nodiscard]] VaultResult<bool> add_batch(const ReadView& view,
                                          const access::EvidenceListQuery& query,
                                          const HeldBatch& batch, Page& page,
                                          std::vector<std::string>& evidence_ids) {
  auto derived = read_held(view.store->derived(), batch);
  if (!derived) {
    return VaultResult<bool>::failure(derived.error());
  }
  const auto retention = retention_json(view, batch);
  auto& records = derived.value().records;
  for (std::size_t index = 0; index < records.size(); ++index) {
    const auto position = position_of(batch, index);
    auto& envelope = records[index].envelope;
    auto evidence_id = text_of(envelope, "evidence_id");
    if (position <= page.window().after || !in_scope(view, batch, evidence_id) ||
        !matches(query.event_types, text_of(envelope, "event_type"))) {
      continue;
    }
    auto added = page.add(evidence_item(batch, position, std::move(envelope), retention), position);
    if (!added || !added.value()) {
      return added;
    }
    evidence_ids.push_back(std::move(evidence_id));
  }
  return VaultResult<bool>::success(true);
}

// ---- Custody ----------------------------------------------------------------------------------

/// A record as the interface shows it. Of one that belongs to no case, a reader of a case does not
/// learn the count or the reason: both could speak of evidence outside the case.
[[nodiscard]] JsonValue custody_entry(const LogEntry& entry, bool for_a_case) {
  const auto& body = entry.body;
  const auto copy = [](const JsonValue* object, std::string_view name) {
    const auto* member = object == nullptr ? nullptr : object->find(name);
    return member == nullptr ? JsonValue(nullptr) : *member;
  };
  const auto* accessed = body.find("access");
  const auto* details = body.find("details");
  const auto action = text_of(body, "action");
  const bool foreign = for_a_case && copy(&body, "case_id").is_null();
  return JsonValue::object({
      {"custody_id", copy(&body, "custody_id")},
      {"ledger_position", evidence::to_decimal(entry.position)},
      {"entry_hash", entry.entry_hash.to_string()},
      {"recorded_at_utc", copy(&body, "recorded_at_utc")},
      {"action", action},
      {"phase", copy(&body, "phase")},
      {"actor", copy(&body, "actor")},
      {"access_id", copy(accessed, "access_id")},
      {"attempt", copy(accessed, "attempt")},
      {"operation", copy(accessed, "operation")},
      {"decision_id", copy(accessed, "decision_id")},
      {"approval_id", copy(&body, "approval_id")},
      {"purpose", copy(&body, "purpose")},
      {"reason", foreign ? JsonValue(nullptr) : copy(&body, "reason")},
      {"outcome_code", copy(&body, "outcome_code")},
      {"evidence_count", foreign ? JsonValue(nullptr) : copy(&body, "evidence_count")},
      {"evidence_ids", action == "access" ? copy(details, "evidence_ids") : JsonValue(nullptr)},
  });
}

/// Positions of the records about one evidence record: its accesses in this case, what happened to
/// the batch that holds it, and the holds of this case.
[[nodiscard]] std::vector<std::uint64_t> positions_about(const ReadView& view,
                                                         const HeldBatch& batch,
                                                         std::string_view evidence_id) {
  const auto& custody = view.store->custody().state();
  auto positions = custody.records_of_evidence(evidence_id, case_id_of(view));
  std::ranges::copy(custody.records_of_object(batch.acquired.hash), std::back_inserter(positions));
  for (const auto& hold : custody.holds()) {
    if (view.of_case == nullptr || hold.case_id == case_id_of(view)) {
      std::ranges::copy(hold.records, std::back_inserter(positions));
    }
  }
  std::ranges::sort(positions);
  const auto repeated = std::ranges::unique(positions);
  positions.erase(repeated.begin(), repeated.end());
  return positions;
}

}  // namespace

access::AccessRefusal refusal_of(const VaultError& error) {
  const auto answer = [&error] {
    switch (error.code) {
      case VaultErrorCode::lock_timeout:
        return AccessErrorCode::lock_timeout;
      case VaultErrorCode::vault_format_unsupported:
        return AccessErrorCode::vault_format_unsupported;
      case VaultErrorCode::writer_stopped:
        return AccessErrorCode::custody_unavailable;
      case VaultErrorCode::log_corrupt:
      case VaultErrorCode::log_truncated:
      case VaultErrorCode::log_tail_damaged:
      case VaultErrorCode::log_changed:
      case VaultErrorCode::registry_invalid:
      case VaultErrorCode::recovery_needed:
      case VaultErrorCode::anchor_invalid:
      case VaultErrorCode::vault_incomplete:
      case VaultErrorCode::vault_format_invalid:
      case VaultErrorCode::config_invalid:
      case VaultErrorCode::keystore_invalid:
        return AccessErrorCode::vault_unverified;
      default:
        return AccessErrorCode::internal_error;
    }
  }();
  return {.code = answer,
          .detail = std::string(to_string(error.code)) + ": " + error.detail,
          .registered_scope_version = std::nullopt};
}

VaultResult<const HeldBatch*> batch_in_scope(const ReadView& view, std::string_view evidence_id) {
  using Answer = VaultResult<const HeldBatch*>;
  const auto* batch = view.store->ledger().state().batch_of_evidence(evidence_id);
  if (batch == nullptr || !in_scope(view, *batch, evidence_id)) {
    return Answer::success(nullptr);
  }
  // The range of a batch says where the identifier would be. Its entries say whether it exists.
  const auto refs = view.store->ledger().log().read_run(batch->first_ref, batch->last_ref);
  if (!refs) {
    return Answer::failure(refs.error());
  }
  const bool there = std::ranges::any_of(refs.value(), [evidence_id](const LogEntry& entry) {
    return text_of(entry.body, "evidence_id") == evidence_id;
  });
  return Answer::success(there ? batch : nullptr);
}

ReadResult list_evidence(const ReadView& view, const access::EvidenceListQuery& query) {
  if (view.of_case != nullptr &&
      !std::ranges::includes(view.of_case->scope().source_ids, query.source_ids)) {
    return refuse(AccessErrorCode::scope_outside_case, "a source the case does not list");
  }
  const auto& ledger = view.store->ledger();
  auto page =
      open_page(view, "evidence.list",
                JsonValue::object({{"source_ids", texts_or_null(query.source_ids)},
                                   {"event_types", texts_or_null(query.event_types)},
                                   {"ingest_from_utc", time_or_null(query.ingest_from_utc)},
                                   {"ingest_until_utc", time_or_null(query.ingest_until_utc)}}),
                query.limit, query.cursor, ledger.log().head().position);
  if (!page) {
    return ReadResult::failure(page.error());
  }
  const auto& batches = ledger.state().batches();
  const auto window = page.value().window();
  std::vector<std::string> evidence_ids;
  std::size_t batches_read = 0;
  auto batch = std::ranges::upper_bound(batches, window.after, {}, &HeldBatch::commit_position);
  for (; batch != batches.end() && batch->commit_position <= window.until; ++batch) {
    if (!may_match(view, query, *batch)) {
      continue;
    }
    if (batches_read++ == view.batches_per_page) {
      page.value().stop_after(std::max(window.after, batch->accepted_position));
      break;
    }
    const auto more = add_batch(view, query, *batch, page.value(), evidence_ids);
    if (!more) {
      return refuse(more.error());
    }
    if (!more.value()) {
      break;
    }
  }
  return ReadResult::success(
      {.result = std::move(page).value().close("items"), .evidence_ids = std::move(evidence_ids)});
}

ReadResult get_evidence(const ReadView& view, const access::EvidenceGetQuery& query) {
  const auto batch = batch_in_scope(view, query.evidence_id);
  if (!batch) {
    return refuse(batch.error());
  }
  if (batch.value() == nullptr) {
    return refuse(AccessErrorCode::not_found, "no such record in scope");
  }
  auto derived = read_held(view.store->derived(), *batch.value());
  if (!derived) {
    return refuse(derived.error());
  }
  auto& records = derived.value().records;
  const auto record = std::ranges::find(records, query.evidence_id, [](const StoredRecord& stored) {
    return text_of(stored.envelope, "evidence_id");
  });
  if (record == records.end()) {
    return refuse({.code = VaultErrorCode::log_corrupt,
                   .detail = "a derived object without a record its ledger names"});
  }
  const auto position =
      position_of(*batch.value(), static_cast<std::size_t>(record - records.begin()));
  return ReadResult::success(
      {.result = JsonValue::object(
           {{"item", evidence_item(*batch.value(), position, std::move(record->envelope),
                                   retention_json(view, *batch.value()))}}),
       .evidence_ids = std::vector{query.evidence_id}});
}

ReadResult custody_history(const ReadView& view, const access::CustodyHistoryQuery& query) {
  const auto& custody = view.store->custody();
  const HeldBatch* batch = nullptr;
  if (query.evidence_id.has_value()) {
    const auto found = batch_in_scope(view, *query.evidence_id);
    if (!found) {
      return refuse(found.error());
    }
    batch = found.value();
    if (batch == nullptr) {
      return refuse(AccessErrorCode::not_found, "no such record in scope");
    }
  }
  auto page = open_page(view, "custody.history",
                        JsonValue::object({{"evidence_id", query.evidence_id.has_value()
                                                               ? JsonValue(*query.evidence_id)
                                                               : JsonValue(nullptr)}}),
                        query.limit, query.cursor, custody.log().head().position);
  if (!page) {
    return ReadResult::failure(page.error());
  }
  const auto window = page.value().window();
  std::vector<std::uint64_t> positions;
  if (batch != nullptr) {
    positions = positions_about(view, *batch, *query.evidence_id);
  } else if (view.of_case != nullptr) {
    positions = view.of_case->records;
  }
  const bool every_record = batch == nullptr && view.of_case == nullptr;
  const auto next_after = [&](std::uint64_t position) -> std::optional<std::uint64_t> {
    if (every_record) {
      return position + 1;
    }
    const auto next = std::ranges::upper_bound(positions, position);
    return next == positions.end() ? std::nullopt : std::optional(*next);
  };
  for (auto position = next_after(window.after); position.has_value() && *position <= window.until;
       position = next_after(*position)) {
    const auto stored =
        custody.log().read(custody.state().locations()[static_cast<std::size_t>(*position - 1)]);
    if (!stored) {
      return refuse(stored.error());
    }
    if (const auto case_id = text_of(stored.value().body, "case_id");
        view.of_case != nullptr && !case_id.empty() && case_id != case_id_of(view)) {
      continue;  // Another case's. Nothing shows that it was passed over.
    }
    const auto added =
        page.value().add(custody_entry(stored.value(), view.of_case != nullptr), *position);
    if (!added) {
      return refuse(added.error());
    }
    if (!added.value()) {
      break;
    }
  }
  return ReadResult::success(
      {.result = std::move(page).value().close("entries"), .evidence_ids = std::nullopt});
}

}  // namespace agentforge::forensics
