#include "agentforge/evidence/access/case_scope.hpp"

#include <algorithm>
#include <cstddef>
#include <functional>
#include <string>
#include <string_view>
#include <utility>

#include "access_decode.hpp"
#include "agentforge/evidence/canonical.hpp"
#include "decode.hpp"

namespace agentforge::evidence::access {
namespace {

constexpr std::size_t kMaxScopeEntries = 256;

Result<void> invalid(const char* what) {
  return Result<void>::failure(Error{ErrorCode::invalid_record, what});
}

bool strictly_ascending(const std::vector<std::string>& values) {
  return std::ranges::adjacent_find(values, std::greater_equal<>{}) == values.end();
}

Result<void> check_ranges(const std::vector<EvidenceRange>& ranges) {
  const std::string* previous_last = nullptr;
  for (const auto& range : ranges) {
    if (!is_id(kEvidenceIdPrefix, range.first_evidence_id) ||
        !is_id(kEvidenceIdPrefix, range.last_evidence_id)) {
      return invalid("case_scope.scope.evidence_ranges: expected evidence IDs");
    }
    if (range.last_evidence_id < range.first_evidence_id) {
      return invalid("case_scope.scope.evidence_ranges: a range ends before it starts");
    }
    if (previous_last != nullptr && range.first_evidence_id <= *previous_last) {
      return invalid("case_scope.scope.evidence_ranges: not sorted or overlapping");
    }
    previous_last = &range.last_evidence_id;
  }
  return Result<void>::success();
}

Result<void> check_case_scope(const CaseScope& scope) {
  if (!is_id(kTenantIdPrefix, scope.tenant_id) || !is_id(kCaseIdPrefix, scope.case_id)) {
    return invalid("case_scope: invalid tenant_id or case_id");
  }
  if (scope.scope_version == 0) {
    return invalid("case_scope.scope_version: at least 1");
  }
  if (!detail::is_snake_name(scope.purpose)) {
    return invalid("case_scope.purpose: not a snake_case name");
  }
  if (scope.source_ids.empty() || scope.source_ids.size() > kMaxScopeEntries ||
      !std::ranges::all_of(scope.source_ids, detail::is_simple_id)) {
    return invalid("case_scope.scope.source_ids: expected 1 to 256 simple identifiers");
  }
  if (!strictly_ascending(scope.source_ids)) {
    return invalid("case_scope.scope.source_ids: not sorted or not unique");
  }
  if (scope.ingest_from_utc.has_value() && scope.ingest_until_utc.has_value() &&
      *scope.ingest_until_utc <= *scope.ingest_from_utc) {
    return invalid("case_scope.scope: ingest_until_utc is not after ingest_from_utc");
  }
  if (scope.evidence_ranges.size() > kMaxScopeEntries) {
    return invalid("case_scope.scope.evidence_ranges: more than 256 ranges");
  }
  return check_ranges(scope.evidence_ranges);
}

Result<CaseStatus> parse_status(std::string_view text) {
  for (const auto status : {CaseStatus::open, CaseStatus::closed, CaseStatus::revoked}) {
    if (text == to_string(status)) {
      return Result<CaseStatus>::success(status);
    }
  }
  return fail<CaseStatus>(ErrorCode::invalid_record, "case_scope.status: not a known status");
}

Result<std::vector<EvidenceRange>> decode_ranges(const JsonValue& value) {
  using Ranges = std::vector<EvidenceRange>;
  if (value.is_null()) {
    return Result<Ranges>::success({});
  }
  const auto* items = value.if_array();
  if (items == nullptr || items->empty()) {
    return fail<Ranges>(ErrorCode::invalid_record,
                        "case_scope.scope.evidence_ranges: expected null or a non-empty array");
  }
  Ranges ranges;
  for (const auto& item : *items) {
    const detail::ObjectReader r(item, "case_scope.scope.evidence_ranges[]");
    if (auto ok = r.expect_members({"first_evidence_id", "last_evidence_id"}); !ok) {
      return Result<Ranges>::failure(std::move(ok).error());
    }
    auto first = r.string("first_evidence_id");
    auto last = r.string("last_evidence_id");
    if (!first || !last) {
      return fail<Ranges>(ErrorCode::invalid_record,
                          "case_scope.scope.evidence_ranges: a member has the wrong type");
    }
    ranges.push_back({std::move(first).value(), std::move(last).value()});
  }
  return Result<Ranges>::success(std::move(ranges));
}

// The "scope" member, into `scope`.
Result<void> decode_selector(const JsonValue& value, CaseScope& scope) {
  const detail::ObjectReader r(value, "case_scope.scope");
  if (auto ok = r.expect_members(
          {"source_ids", "ingest_from_utc", "ingest_until_utc", "evidence_ranges"});
      !ok) {
    return ok;
  }
  auto sources = string_array(r, "source_ids");
  if (!sources) {
    return Result<void>::failure(std::move(sources).error());
  }
  auto from = r.nullable_time("ingest_from_utc");
  if (!from) {
    return Result<void>::failure(std::move(from).error());
  }
  auto until = r.nullable_time("ingest_until_utc");
  if (!until) {
    return Result<void>::failure(std::move(until).error());
  }
  auto ranges = decode_ranges(r.member("evidence_ranges"));
  if (!ranges) {
    return Result<void>::failure(std::move(ranges).error());
  }
  scope.source_ids = std::move(sources).value();
  scope.ingest_from_utc = from.value();
  scope.ingest_until_utc = until.value();
  scope.evidence_ranges = std::move(ranges).value();
  return Result<void>::success();
}

}  // namespace

std::string_view to_string(CaseStatus status) noexcept {
  switch (status) {
    case CaseStatus::open:
      return "open";
    case CaseStatus::closed:
      return "closed";
    case CaseStatus::revoked:
      return "revoked";
  }
  return "unknown";
}

JsonValue case_scope_to_json(const CaseScope& scope) {
  JsonArray sources;
  for (const auto& source : scope.source_ids) {
    sources.emplace_back(source);
  }
  JsonValue ranges(nullptr);
  if (!scope.evidence_ranges.empty()) {
    JsonArray items;
    for (const auto& range : scope.evidence_ranges) {
      items.push_back(JsonValue::object({{"first_evidence_id", range.first_evidence_id},
                                         {"last_evidence_id", range.last_evidence_id}}));
    }
    ranges = JsonValue(std::move(items));
  }
  return JsonValue::object({
      {"case_scope_version", "1"},
      {"tenant_id", scope.tenant_id},
      {"case_id", scope.case_id},
      {"scope_version", to_decimal(scope.scope_version)},
      {"status", to_string(scope.status)},
      {"purpose", scope.purpose},
      {"scope", JsonValue::object({
                    {"source_ids", JsonValue(std::move(sources))},
                    {"ingest_from_utc", detail::nullable_time_json(scope.ingest_from_utc)},
                    {"ingest_until_utc", detail::nullable_time_json(scope.ingest_until_utc)},
                    {"evidence_ranges", std::move(ranges)},
                })},
  });
}

Result<CaseScope> decode_case_scope(const JsonValue& value) {
  const detail::ObjectReader r(value, "case_scope");
  if (auto ok = r.expect_members({"case_scope_version", "tenant_id", "case_id", "scope_version",
                                  "status", "purpose", "scope"});
      !ok) {
    return Result<CaseScope>::failure(std::move(ok).error());
  }
  auto format = r.string("case_scope_version");
  if (!format || format.value() != "1") {
    return r.failure<CaseScope>("case_scope_version", "\"1\"");
  }
  auto tenant = r.string("tenant_id");
  auto case_id = r.string("case_id");
  auto version = r.decimal_u64("scope_version");
  auto status_text = r.string("status");
  auto purpose = r.string("purpose");
  if (!tenant || !case_id || !version || !status_text || !purpose) {
    return fail<CaseScope>(ErrorCode::invalid_record, "case_scope: a member has the wrong type");
  }
  auto status = parse_status(status_text.value());
  if (!status) {
    return Result<CaseScope>::failure(std::move(status).error());
  }
  CaseScope scope;
  scope.tenant_id = std::move(tenant).value();
  scope.case_id = std::move(case_id).value();
  scope.scope_version = version.value();
  scope.status = status.value();
  scope.purpose = std::move(purpose).value();
  if (auto ok = decode_selector(r.member("scope"), scope); !ok) {
    return Result<CaseScope>::failure(std::move(ok).error());
  }
  if (auto ok = check_case_scope(scope); !ok) {
    return Result<CaseScope>::failure(std::move(ok).error());
  }
  return Result<CaseScope>::success(std::move(scope));
}

Result<std::string> canonical_case_scope(const CaseScope& scope) {
  if (auto ok = check_case_scope(scope); !ok) {
    return Result<std::string>::failure(std::move(ok).error());
  }
  return canonicalize(case_scope_to_json(scope));
}

Result<Sha256Digest> case_scope_digest(const CaseScope& scope) {
  auto canonical = canonical_case_scope(scope);
  if (!canonical) {
    return Result<Sha256Digest>::failure(std::move(canonical).error());
  }
  return tagged_hash(HashTag::case_scope, std::string_view{canonical.value()});
}

bool scope_contains(const CaseScope& scope, const ScopedRecord& record) noexcept {
  if (record.tenant_id != scope.tenant_id) {
    return false;
  }
  if (!std::ranges::binary_search(scope.source_ids, record.source_id, std::less<>{})) {
    return false;
  }
  if (scope.ingest_from_utc.has_value() && record.ingest_time_utc < *scope.ingest_from_utc) {
    return false;
  }
  if (scope.ingest_until_utc.has_value() && record.ingest_time_utc >= *scope.ingest_until_utc) {
    return false;
  }
  return scope.evidence_ranges.empty() ||
         std::ranges::any_of(scope.evidence_ranges, [&](const EvidenceRange& range) {
           return record.evidence_id >= range.first_evidence_id &&
                  record.evidence_id <= range.last_evidence_id;
         });
}

}  // namespace agentforge::evidence::access
