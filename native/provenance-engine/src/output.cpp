#include "output.hpp"

#include <algorithm>
#include <cstddef>
#include <cstdint>
#include <map>
#include <optional>
#include <utility>

#include "agentforge/evidence/encoding.hpp"
#include "reading.hpp"

namespace agentforge::provenance {

using evidence::JsonArray;
using evidence::JsonObject;
using evidence::JsonValue;

JsonValue texts_to_json(const std::vector<std::string>& texts) {
  JsonArray result;
  result.reserve(texts.size());
  for (const auto& text : texts) {
    result.emplace_back(text);
  }
  return result;
}

std::string source_kind_of(const Record& record) {
  constexpr std::size_t kLongestName = 64;
  auto kind = text_in(record.event, "source_kind").value_or("not_stated");
  const auto is_letter = [](char c) { return c >= 'a' && c <= 'z'; };
  const bool is_name = !kind.empty() && kind.size() <= kLongestName && is_letter(kind.front()) &&
                       std::ranges::all_of(kind, [&](char c) {
                         return is_letter(c) || (c >= '0' && c <= '9') || c == '_';
                       });
  return is_name ? kind : "not_readable";
}

SourceKinds source_kinds_of(const Input& input) {
  SourceKinds kinds;
  for (const auto& record : input.records) {
    if (record.standing != Standing::excluded) {
      ++(record.standing == Standing::verified ? kinds.verified
                                               : kinds.unverifiable)[source_kind_of(record)];
    }
  }
  return kinds;
}

JsonValue header_to_json(const Input& input) {
  std::map<Standing, std::uint64_t> standings{
      {Standing::verified, 0}, {Standing::unverifiable, 0}, {Standing::excluded, 0}};
  for (const auto& record : input.records) {
    ++standings[record.standing];
  }
  JsonObject records;
  records.reserve(standings.size());
  for (const auto& [standing, count] : standings) {
    records.push_back({std::string(to_string(standing)), evidence::to_decimal(count)});
  }
  const auto counted = [](const std::map<std::string, std::uint64_t>& kinds) {
    JsonObject by_kind;
    by_kind.reserve(kinds.size());
    for (const auto& [kind, count] : kinds) {
      by_kind.push_back({kind, evidence::to_decimal(count)});
    }
    return by_kind;
  };
  // A synthetic event is never to be taken for one that a kernel gave.
  const auto kinds = source_kinds_of(input);
  JsonArray findings;
  findings.reserve(input.findings.size());
  for (const auto& finding : input.findings) {
    findings.push_back(JsonValue::object({{"status", finding.status},
                                          {"reason", finding.reason},
                                          {"count", evidence::to_decimal(finding.count)}}));
  }
  return JsonValue::object(
      {{"engine", JsonValue::object({{"name", kEngineName},
                                     {"version", AGENTFORGE_VERSION},
                                     {"mapping_version", kMappingVersion},
                                     {"rules_version", kRulesVersion}})},
       {"input", JsonValue::object({{"export_id", input.export_id},
                                    {"export_manifest_hash", input.export_manifest_hash},
                                    {"trust_file_hash", input.trust_file_hash},
                                    {"is_redacted", input.is_redacted}})},
       {"verification",
        JsonValue::object({{"verdict", input.verdict}, {"findings", std::move(findings)}})},
       {"records", std::move(records)},
       {"source_kinds", JsonValue::object({{"verified", counted(kinds.verified)},
                                           {"unverifiable", counted(kinds.unverifiable)}})}});
}

JsonValue interval_to_json(const Interval& interval) {
  const auto written = [](const std::optional<evidence::UtcTime>& time) {
    return time.has_value() ? JsonValue(evidence::format_utc(*time)) : JsonValue();
  };
  return JsonValue::object({{"from_utc", written(interval.from)},
                            {"to_utc", written(interval.to)},
                            {"basis", to_string(interval.basis)}});
}

JsonValue coverage_to_json(const std::vector<Annotation>& annotations) {
  JsonArray result;
  result.reserve(annotations.size());
  for (const auto& annotation : annotations) {
    result.push_back(annotation_to_json(annotation));
  }
  return result;
}

}  // namespace agentforge::provenance
