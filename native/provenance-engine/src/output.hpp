#pragma once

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
[[nodiscard]] evidence::JsonValue interval_to_json(const Interval& interval);
[[nodiscard]] evidence::JsonValue coverage_to_json(const std::vector<Annotation>& annotations);
[[nodiscard]] evidence::JsonValue texts_to_json(const std::vector<std::string>& texts);

}  // namespace agentforge::provenance
