#pragma once

#include <cstdint>
#include <map>
#include <string>
#include <string_view>
#include <vector>

#include "agentforge/evidence/json.hpp"
#include "agentforge/provenance/coverage.hpp"
#include "agentforge/provenance/interval.hpp"
#include "agentforge/provenance/record.hpp"

namespace agentforge::provenance {

/// What both documents say about their own origin: engine, versions, input and how much of it.
[[nodiscard]] evidence::JsonValue header_to_json(const Input& input);
/// The source_kind that the event states: "not_stated" when there is none, and "not_readable" when
/// it is not a name.
[[nodiscard]] std::string source_kind_of(const Record& record);
/// Records that are not excluded, by their source_kind. Apart, because anybody can write an
/// unverified record that states another kind.
struct SourceKinds {
  std::map<std::string, std::uint64_t> verified;
  std::map<std::string, std::uint64_t> unverifiable;
};
[[nodiscard]] SourceKinds source_kinds_of(const Input& input);
[[nodiscard]] evidence::JsonValue interval_to_json(const Interval& interval);
[[nodiscard]] evidence::JsonValue coverage_to_json(const std::vector<Annotation>& annotations);
[[nodiscard]] evidence::JsonValue texts_to_json(const std::vector<std::string>& texts);

}  // namespace agentforge::provenance
