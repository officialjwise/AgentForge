#pragma once

#include <cstdint>
#include <optional>
#include <span>
#include <string>
#include <string_view>

namespace agentforge::provenance {

/// How far a relation is established (ADR-0007, FR-FOR-007).
enum class Relation : std::uint8_t { observed, corroborated, inferred, unknown };
enum class Confidence : std::uint8_t { high, medium, low, none };
[[nodiscard]] std::string_view to_string(Relation relation) noexcept;
[[nodiscard]] std::string_view to_string(Confidence confidence) noexcept;

/// What the supporting records say about a relation.
enum class Claim : std::uint8_t {
  stated,      // They state the relation itself.
  by_rule,     // A documented rule concludes it from what they state.
  unresolved,  // They name something that the evidence at hand does not show.
};

/// One record behind a relation.
struct Support {
  std::string evidence_id;
  std::string source_id;
  std::string source_type;
  std::optional<std::string> collector_id;
  bool is_verified = false;
};

struct Judgement {
  Relation relation = Relation::unknown;
  Confidence confidence = Confidence::none;
  friend bool operator==(const Judgement&, const Judgement&) = default;
};

/// The rules of version kRulesVersion:
///  - unresolved: unknown, whatever supports it.
///  - Without a verified record: inferred at most, with low confidence.
///  - by_rule: inferred, with the confidence of the rule. More records do not raise it.
///  - stated: observed, or corroborated when two verified records come from independent sources.
/// Independent sources differ in source, kind of source and collector, and both collectors are
/// known. Two streams of one sensor do not corroborate each other. No rule looks at how close in
/// time two records are.
[[nodiscard]] Judgement judge(Claim claim, Confidence rule_confidence,
                              std::span<const Support> supports);

}  // namespace agentforge::provenance
