#include "contracts.hpp"

#include <optional>
#include <utility>

#include "agentforge/evidence/canonical.hpp"
#include "embedded_logs.hpp"
#include "json_reading.hpp"

namespace agentforge::forensics::verifier {
namespace {

using evidence::ErrorCode;
using evidence::JsonValue;
using Definitions = std::map<std::string, detail::JsonSchema, std::less<>>;

/// A mistake of the build, never of a bundle.
template <typename T>
[[nodiscard]] evidence::Result<T> broken(std::string what) {
  return evidence::fail<T>(ErrorCode::internal_error, "a built-in contract: " + std::move(what));
}

/// One schema for each line of a registry: the definition of `document` that its member `names`
/// states.
[[nodiscard]] evidence::Result<Definitions> compile_registry(std::string_view document,
                                                             std::string_view registry,
                                                             std::string_view list,
                                                             std::string_view names) {
  const auto schema = evidence::parse_json(document);
  const auto lines = evidence::parse_json(registry);
  const auto* definitions = schema ? schema.value().find("$defs") : nullptr;
  const auto* entries = lines ? lines.value().find(list) : nullptr;
  if (definitions == nullptr || entries == nullptr || entries->if_object() == nullptr) {
    return broken<Definitions>(std::string(list));
  }
  Definitions compiled;
  for (const auto& [name, line] : *entries->if_object()) {
    const auto text = evidence::canonicalize(
        JsonValue::object({{"$ref", "#/$defs/" + text_of(line, names)}, {"$defs", *definitions}}));
    if (!text) {
      return broken<Definitions>(name);
    }
    auto definition = detail::JsonSchema::compile(text.value());
    if (!definition) {
      return broken<Definitions>(name + ": " + definition.error().detail);
    }
    compiled.emplace(name, std::move(definition).value());
  }
  return evidence::Result<Definitions>::success(std::move(compiled));
}

[[nodiscard]] Fit fit_of(const Definitions& definitions, std::string_view type,
                         const JsonValue& value) {
  const auto found = definitions.find(type);
  return found == definitions.end()
             ? Fit{.known = false, .problem = {}}
             : Fit{.known = true, .problem = found->second.check(value).value_or("")};
}

}  // namespace

evidence::Result<Contracts> Contracts::create() {
  auto events = EventValidator::create();
  if (!events) {
    return broken<Contracts>(events.error().detail);
  }
  auto bodies = compile_registry(embedded_ledger_entry_schema(), embedded_ledger_entry_types(),
                                 "entry_types", "body");
  if (!bodies) {
    return evidence::Result<Contracts>::failure(std::move(bodies).error());
  }
  auto details = compile_registry(embedded_custody_record_schema(), embedded_custody_actions(),
                                  "actions", "details");
  if (!details) {
    return evidence::Result<Contracts>::failure(std::move(details).error());
  }
  auto custody = detail::JsonSchema::compile(embedded_custody_record_schema());
  if (!custody) {
    return broken<Contracts>(custody.error().detail);
  }
  return evidence::Result<Contracts>::success(
      Contracts(std::move(events).value(), std::move(bodies).value(), std::move(custody).value(),
                std::move(details).value()));
}

Fit Contracts::check_ledger_body(const JsonValue& body) const {
  return fit_of(bodies_, text_of(body, "entry_type"), body);
}

Fit Contracts::check_custody_line(const JsonValue& line) const {
  if (auto problem = custody_.check(line); problem.has_value()) {
    return {.known = true, .problem = std::move(*problem)};
  }
  const auto* body = line.find("body");
  const auto* stated = body == nullptr ? nullptr : body->find("details");
  return stated == nullptr ? Fit{.known = true, .problem = "details missing"}
                           : fit_of(details_, text_of(*body, "action"), *stated);
}

Fit Contracts::check_event(std::string_view event_type, const JsonValue& event) const {
  return events_.knows(event_type)
             ? Fit{.known = true, .problem = events_.check_event(event_type, event)}
             : Fit{.known = false, .problem = {}};
}

Fit Contracts::check_envelope(const JsonValue& envelope) const {
  return {.known = true, .problem = events_.check_envelope(envelope)};
}

}  // namespace agentforge::forensics::verifier
