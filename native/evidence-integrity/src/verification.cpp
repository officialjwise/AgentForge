#include "agentforge/evidence/verification.hpp"

#include <algorithm>
#include <array>
#include <cstddef>
#include <cstdint>
#include <string>
#include <tuple>
#include <utility>
#include <vector>

#include "agentforge/evidence/canonical.hpp"

namespace agentforge::evidence {

std::string_view to_string(VerificationStatus status) noexcept {
  const auto index = static_cast<std::size_t>(status);
  return index < kVerificationStatusNames.size() ? kVerificationStatusNames[index] : "unknown";
}

std::string_view to_string(ReasonCode reason) noexcept {
  const auto index = static_cast<std::size_t>(reason);
  return index < kReasonCodeNames.size() ? kReasonCodeNames[index] : "unknown";
}

std::string_view to_string(Verdict verdict) noexcept {
  switch (verdict) {
    case Verdict::pass:
      return "pass";
    case Verdict::fail:
      return "fail";
    case Verdict::incomplete:
      return "incomplete";
  }
  return "unknown";
}

Verdict decide_verdict(const std::vector<VerificationItem>& items, bool allow_warnings) noexcept {
  if (items.empty()) {
    return Verdict::incomplete;
  }
  bool unverifiable = false;
  bool warning = false;
  bool absent = false;  // records known to be absent, or possibly absent after an unclean end
  for (const auto& item : items) {
    absent = absent || item.reason == ReasonCode::sequence_gap_declared ||
             item.reason == ReasonCode::sequence_gap_undeclared ||
             item.reason == ReasonCode::stream_end_unclean;
    switch (item.status) {
      case VerificationStatus::failed:
        return Verdict::fail;
      case VerificationStatus::unverifiable:
        unverifiable = true;
        break;
      case VerificationStatus::warning:
        warning = true;
        break;
      case VerificationStatus::verified:
        break;
    }
  }
  // A gap, declared or not, means records are absent, and an unclean end means the tail is
  // unknown: never a pass, whatever the caller allows.
  if (absent || unverifiable || (warning && !allow_warnings)) {
    return Verdict::incomplete;
  }
  return Verdict::pass;
}

VerificationReport make_report(ReportContext context, std::vector<VerificationItem> items) {
  std::sort(items.begin(), items.end(),
            [](const VerificationItem& left, const VerificationItem& right) {
              return std::tie(left.subject, left.check, left.status, left.reason, left.detail) <
                     std::tie(right.subject, right.check, right.status, right.reason, right.detail);
            });
  VerificationReport report;
  report.verdict = decide_verdict(items, context.allow_warnings);
  report.context = std::move(context);
  report.items = std::move(items);
  return report;
}

VerificationReport make_report(ReportContext context, std::vector<VerificationItem> items,
                               std::vector<ScopeVerdict> scopes) {
  VerificationReport report = make_report(std::move(context), std::move(items));
  std::sort(scopes.begin(), scopes.end(), [](const ScopeVerdict& left, const ScopeVerdict& right) {
    return left.scope < right.scope;
  });
  report.scopes = std::move(scopes);
  return report;
}

namespace {

JsonValue counts_to_json(const std::array<std::int64_t, 4>& counts) {
  return JsonValue::object({
      {"verified", counts[0]},
      {"warning", counts[1]},
      {"unverifiable", counts[2]},
      {"failed", counts[3]},
  });
}

}  // namespace

JsonValue report_to_json(const VerificationReport& report) {
  std::array<std::int64_t, 4> counts{};
  JsonArray items;
  items.reserve(report.items.size());
  for (const auto& item : report.items) {
    counts.at(static_cast<std::size_t>(item.status)) += 1;
    items.push_back(JsonValue::object({
        {"subject", item.subject},
        {"check", item.check},
        {"status", to_string(item.status)},
        {"reason", to_string(item.reason)},
        {"detail", item.detail},
    }));
  }
  const auto& context = report.context;
  JsonValue json = JsonValue::object({
      {"report_version", "1"},
      {"profile", kCanonicalProfileId},
      {"policy", JsonValue::object({
                     {"policy_version", context.policy_version},
                     {"allow_test_keys", context.allow_test_keys},
                     {"unknown_key_outcome", context.unknown_key_outcome},
                     {"allow_non_independent_anchors", context.allow_non_independent_anchors},
                     {"allow_warnings", context.allow_warnings},
                 })},
      {"inputs", JsonValue::object({
                     {"mode", context.mode},
                     {"verification_time_utc", context.verification_time_utc.has_value()
                                                   ? JsonValue(*context.verification_time_utc)
                                                   : JsonValue(nullptr)},
                 })},
      {"items", JsonValue(std::move(items))},
      {"summary", counts_to_json(counts)},
      {"verdict", to_string(report.verdict)},
  });
  if (report.scopes.has_value()) {
    JsonArray scopes;
    scopes.reserve(report.scopes->size());
    for (const auto& scope : *report.scopes) {
      scopes.push_back(JsonValue::object({
          {"scope", scope.scope},
          {"verdict", to_string(scope.verdict)},
          {"summary", counts_to_json(scope.counts)},
      }));
    }
    json.set("scopes", JsonValue(std::move(scopes)));
  }
  return json;
}

Result<std::string> canonical_report(const VerificationReport& report) {
  return canonicalize_unbounded(report_to_json(report));
}

}  // namespace agentforge::evidence
