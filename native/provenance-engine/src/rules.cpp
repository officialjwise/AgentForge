#include "agentforge/provenance/rules.hpp"

#include <algorithm>
#include <set>
#include <tuple>

namespace agentforge::provenance {
namespace {

/// An unknown collector may be any other one, so it shows no independence.
[[nodiscard]] bool differ(const std::optional<std::string>& left,
                          const std::optional<std::string>& right) {
  return left.has_value() && right.has_value() && *left != *right;
}

[[nodiscard]] bool has_independent_pair(std::span<const Support> supports) {
  using Origin = std::tuple<std::string, std::string, std::optional<std::string>>;
  std::set<Origin> origins;
  for (const auto& support : supports) {
    if (support.is_verified) {
      origins.emplace(support.source_id, support.source_type, support.collector_id);
    }
  }
  return std::ranges::any_of(origins, [&origins](const Origin& one) {
    return std::ranges::any_of(origins, [&one](const Origin& other) {
      return std::get<0>(one) != std::get<0>(other) && std::get<1>(one) != std::get<1>(other) &&
             differ(std::get<2>(one), std::get<2>(other));
    });
  });
}

}  // namespace

std::string_view to_string(Relation relation) noexcept {
  switch (relation) {
    case Relation::observed:
      return "observed";
    case Relation::corroborated:
      return "corroborated";
    case Relation::inferred:
      return "inferred";
    case Relation::unknown:
      break;
  }
  return "unknown";
}

std::string_view to_string(Confidence confidence) noexcept {
  switch (confidence) {
    case Confidence::high:
      return "high";
    case Confidence::medium:
      return "medium";
    case Confidence::low:
      return "low";
    case Confidence::none:
      break;
  }
  return "none";
}

Judgement judge(Claim claim, Confidence rule_confidence, std::span<const Support> supports) {
  if (claim == Claim::unresolved || supports.empty()) {
    return {.relation = Relation::unknown, .confidence = Confidence::none};
  }
  if (std::ranges::none_of(supports, &Support::is_verified)) {
    return {.relation = Relation::inferred, .confidence = Confidence::low};
  }
  if (claim == Claim::by_rule) {
    return {.relation = Relation::inferred, .confidence = rule_confidence};
  }
  return {.relation = has_independent_pair(supports) ? Relation::corroborated : Relation::observed,
          .confidence = Confidence::high};
}

}  // namespace agentforge::provenance
