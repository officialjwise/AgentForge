// The operations' parameters: decoding by the definitions that operations.json names.

#include <algorithm>
#include <array>
#include <cstddef>
#include <cstdint>
#include <functional>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

#include "access_decode.hpp"
#include "agentforge/evidence/access/access_request.hpp"
#include "decode.hpp"

namespace agentforge::evidence::access {
namespace {

constexpr std::int64_t kMaxAttempt = 1000;
constexpr std::size_t kMaxCursorBytes = 1024;
constexpr std::size_t kMaxRecordedIds = 100;

Result<AccessQuery> invalid(const char* what) {
  return fail<AccessQuery>(ErrorCode::invalid_record, what);
}

template <typename T>
Result<AccessQuery> pass_error(Result<T>&& result) {
  return Result<AccessQuery>::failure(std::move(result).error());
}

bool strictly_ascending(const std::vector<std::string>& values) {
  return std::ranges::adjacent_find(values, std::greater_equal<>{}) == values.end();
}

bool is_cursor(std::string_view text) {
  return !text.empty() && text.size() <= kMaxCursorBytes && std::ranges::all_of(text, [](char c) {
    return (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c == '_' ||
           c == '-';
  });
}

// Two to four snake_case parts joined by dots.
bool is_event_type(std::string_view text) {
  std::size_t parts = 0;
  while (true) {
    const auto dot = text.find('.');
    if (!detail::is_snake_name(text.substr(0, dot))) {
      return false;
    }
    ++parts;
    if (dot == std::string_view::npos) {
      return parts >= 2 && parts <= 4;
    }
    text.remove_prefix(dot + 1);
  }
}

struct Page {
  std::int64_t limit = 0;
  std::optional<std::string> cursor;
};

Result<Page> decode_page(const detail::ObjectReader& r) {
  auto limit = r.integer("limit", 1, kMaxPageSize);
  if (!limit) {
    return Result<Page>::failure(std::move(limit).error());
  }
  auto cursor = r.nullable_string("cursor");
  if (!cursor) {
    return Result<Page>::failure(std::move(cursor).error());
  }
  std::optional<std::string> text = std::move(cursor).value();
  if (text.has_value() && !is_cursor(*text)) {
    return r.failure<Page>("cursor", "a cursor or null");
  }
  return Result<Page>::success(Page{limit.value(), std::move(text)});
}

// Null, or a non-empty, sorted, unique array of at most `maximum` strings that all satisfy `valid`.
Result<std::vector<std::string>> nullable_filter(const detail::ObjectReader& r,
                                                 std::string_view name, std::size_t maximum,
                                                 bool (*valid)(std::string_view)) {
  using Strings = std::vector<std::string>;
  if (r.member(name).is_null()) {
    return Result<Strings>::success({});
  }
  auto values = string_array(r, name);
  if (!values) {
    return values;
  }
  const auto& items = values.value();
  if (items.empty() || items.size() > maximum || !std::ranges::all_of(items, valid) ||
      !strictly_ascending(items)) {
    return r.failure<Strings>(name, "null or a sorted, unique, non-empty array");
  }
  return values;
}

Result<AccessQuery> decode_evidence_list(const JsonValue& value) {
  const detail::ObjectReader r(value, "query");
  if (auto ok = r.expect_members(
          {"limit", "cursor", "source_ids", "event_types", "ingest_from_utc", "ingest_until_utc"});
      !ok) {
    return pass_error(std::move(ok));
  }
  auto page = decode_page(r);
  if (!page) {
    return pass_error(std::move(page));
  }
  auto sources = nullable_filter(r, "source_ids", 256, detail::is_simple_id);
  if (!sources) {
    return pass_error(std::move(sources));
  }
  auto types = nullable_filter(r, "event_types", 64, is_event_type);
  if (!types) {
    return pass_error(std::move(types));
  }
  auto from = r.nullable_time("ingest_from_utc");
  if (!from) {
    return pass_error(std::move(from));
  }
  auto until = r.nullable_time("ingest_until_utc");
  if (!until) {
    return pass_error(std::move(until));
  }
  const std::optional<UtcTime> lower = from.value();
  const std::optional<UtcTime> upper = until.value();
  if (lower.has_value() && upper.has_value() && *upper <= *lower) {
    return invalid("query.ingest_until_utc: not after ingest_from_utc");
  }
  return Result<AccessQuery>::success(
      EvidenceListQuery{page.value().limit, std::move(page.value().cursor),
                        std::move(sources).value(), std::move(types).value(), lower, upper});
}

Result<AccessQuery> decode_evidence_get(const JsonValue& value) {
  const detail::ObjectReader r(value, "query");
  if (auto ok = r.expect_members({"evidence_id"}); !ok) {
    return pass_error(std::move(ok));
  }
  auto id = r.string("evidence_id");
  if (!id || !is_id(kEvidenceIdPrefix, id.value())) {
    return invalid("query.evidence_id: expected an evidence ID");
  }
  return Result<AccessQuery>::success(EvidenceGetQuery{std::move(id).value()});
}

Result<AccessQuery> decode_custody_history(const JsonValue& value) {
  const detail::ObjectReader r(value, "query");
  if (auto ok = r.expect_members({"limit", "cursor", "evidence_id"}); !ok) {
    return pass_error(std::move(ok));
  }
  auto page = decode_page(r);
  if (!page) {
    return pass_error(std::move(page));
  }
  auto id = r.nullable_string("evidence_id");
  if (!id) {
    return pass_error(std::move(id));
  }
  std::optional<std::string> record = std::move(id).value();
  if (record.has_value() && !is_id(kEvidenceIdPrefix, *record)) {
    return invalid("query.evidence_id: expected an evidence ID or null");
  }
  return Result<AccessQuery>::success(
      CustodyHistoryQuery{page.value().limit, std::move(page.value().cursor), std::move(record)});
}

Result<std::optional<VersionRange>> decode_superseded(const JsonValue& value) {
  using Range = std::optional<VersionRange>;
  if (value.is_null()) {
    return Result<Range>::success(std::nullopt);
  }
  const detail::ObjectReader r(value, "query.resolution.superseded");
  if (auto ok = r.expect_members({"first", "last"}); !ok) {
    return Result<Range>::failure(std::move(ok).error());
  }
  auto first = r.decimal_u64("first");
  auto last = r.decimal_u64("last");
  if (!first || !last || first.value() == 0 || last.value() < first.value()) {
    return fail<Range>(ErrorCode::invalid_record,
                       "query.resolution.superseded: expected an ascending range from 1");
  }
  return Result<Range>::success(VersionRange{first.value(), last.value()});
}

Result<std::optional<ScopeResolution>> decode_resolution(const JsonValue& value) {
  using Resolution = std::optional<ScopeResolution>;
  if (value.is_null()) {
    return Result<Resolution>::success(std::nullopt);
  }
  const detail::ObjectReader r(value, "query.resolution");
  if (auto ok = r.expect_members({"conflict_id", "superseded", "decision_id"}); !ok) {
    return Result<Resolution>::failure(std::move(ok).error());
  }
  auto conflict = r.string("conflict_id");
  auto decision = r.string("decision_id");
  if (!conflict || !decision || !is_id(kConflictIdPrefix, conflict.value()) ||
      !is_id(kDecisionIdPrefix, decision.value())) {
    return fail<Resolution>(ErrorCode::invalid_record,
                            "query.resolution: expected a conflict ID and a decision ID");
  }
  auto superseded = decode_superseded(r.member("superseded"));
  if (!superseded) {
    return Result<Resolution>::failure(std::move(superseded).error());
  }
  return Result<Resolution>::success(ScopeResolution{
      std::move(conflict).value(), superseded.value(), std::move(decision).value()});
}

Result<AccessQuery> decode_case_scope_register(const JsonValue& value) {
  const detail::ObjectReader r(value, "query");
  if (auto ok = r.expect_members({"case_scope", "resolution"}); !ok) {
    return pass_error(std::move(ok));
  }
  auto scope = decode_case_scope(r.member("case_scope"));
  if (!scope) {
    return pass_error(std::move(scope));
  }
  auto resolution = decode_resolution(r.member("resolution"));
  if (!resolution) {
    return pass_error(std::move(resolution));
  }
  return Result<AccessQuery>::success(
      CaseScopeRegisterQuery{std::move(scope).value(), std::move(resolution).value()});
}

// An operation without parameters: an empty object, and nothing in it is overlooked.
template <typename Query>
Result<AccessQuery> decode_empty(const JsonValue& value) {
  const detail::ObjectReader r(value, "query");
  if (auto ok = r.expect_members({}); !ok) {
    return pass_error(std::move(ok));
  }
  return Result<AccessQuery>::success(Query{});
}

Result<AccessQuery> decode_record_access(const JsonValue& value) {
  const detail::ObjectReader r(value, "query");
  if (auto ok = r.expect_members({"evidence_ids", "access_kind", "occurred_at_utc"}); !ok) {
    return pass_error(std::move(ok));
  }
  auto ids = string_array(r, "evidence_ids");
  if (!ids) {
    return pass_error(std::move(ids));
  }
  const auto& items = ids.value();
  if (items.empty() || items.size() > kMaxRecordedIds || !strictly_ascending(items) ||
      !std::ranges::all_of(items,
                           [](const std::string& id) { return is_id(kEvidenceIdPrefix, id); })) {
    return invalid("query.evidence_ids: expected 1 to 100 sorted, unique evidence IDs");
  }
  auto kind = r.string("access_kind");
  if (!kind || !detail::is_snake_name(kind.value())) {
    return invalid("query.access_kind: not a snake_case name");
  }
  auto time = r.time("occurred_at_utc");
  if (!time) {
    return pass_error(std::move(time));
  }
  return Result<AccessQuery>::success(
      CustodyRecordAccessQuery{std::move(ids).value(), std::move(kind).value(), time.value()});
}

Result<AccessQuery> decode_record_outcome(const JsonValue& value) {
  const detail::ObjectReader r(value, "query");
  if (auto ok = r.expect_members(
          {"target_access_id", "target_attempt", "phase", "outcome_code", "observed_at_utc"});
      !ok) {
    return pass_error(std::move(ok));
  }
  auto target = r.string("target_access_id");
  if (!target || !is_id(kAccessIdPrefix, target.value())) {
    return invalid("query.target_access_id: expected an access ID");
  }
  auto attempt = r.integer("target_attempt", 1, kMaxAttempt);
  if (!attempt) {
    return pass_error(std::move(attempt));
  }
  auto phase = r.string("phase");
  if (!phase || (phase.value() != "release_failed" && phase.value() != "outcome_indeterminate")) {
    return invalid("query.phase: the control plane states a failure or an unknown outcome only");
  }
  auto code = r.string("outcome_code");
  if (!code || !detail::is_snake_name(code.value())) {
    return invalid("query.outcome_code: not a snake_case name");
  }
  auto time = r.time("observed_at_utc");
  if (!time) {
    return pass_error(std::move(time));
  }
  return Result<AccessQuery>::success(CustodyRecordOutcomeQuery{
      std::move(target).value(), attempt.value(),
      phase.value() == "release_failed" ? ReportedPhase::release_failed
                                        : ReportedPhase::outcome_indeterminate,
      std::move(code).value(), time.value()});
}

struct OperationDecoder {
  std::string_view operation;
  Result<AccessQuery> (*decode)(const JsonValue&);
};

constexpr std::array<OperationDecoder, 8> kDecoders{{
    {"evidence.list", decode_evidence_list},
    {"evidence.get", decode_evidence_get},
    {"custody.history", decode_custody_history},
    {"case_scope.register", decode_case_scope_register},
    {"case_scope.get", decode_empty<CaseScopeGetQuery>},
    {"case_scope.confirm_sources", decode_empty<CaseScopeConfirmSourcesQuery>},
    {"custody.record_access", decode_record_access},
    {"custody.record_outcome", decode_record_outcome},
}};

}  // namespace

std::optional<Result<AccessQuery>> decode_access_query(std::string_view operation,
                                                       const JsonValue& query) {
  const auto* found = std::ranges::find(kDecoders, operation, &OperationDecoder::operation);
  if (found == kDecoders.end()) {
    return std::nullopt;
  }
  return found->decode(query);
}

}  // namespace agentforge::evidence::access
