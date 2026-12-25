#include "agentforge/forensics/event_validator.hpp"

#include <cstdint>
#include <map>
#include <utility>

#include "agentforge/evidence/encoding.hpp"
#include "embedded_schemas.hpp"
#include "json_schema.hpp"

namespace agentforge::forensics {
namespace {

// "1.<minor>", as every versioned contract writes it. 0 when the member is missing or has another
// form: the schema then says so.
[[nodiscard]] std::uint64_t minor_version(const evidence::JsonValue& event) {
  constexpr std::string_view kMajor = "1.";
  const auto* member = event.find("schema_version");
  const auto* text = member == nullptr ? nullptr : member->if_string();
  if (text == nullptr || !text->starts_with(kMajor)) {
    return 0;
  }
  const auto minor = evidence::parse_decimal_u64(std::string_view(*text).substr(kMajor.size()));
  return minor ? minor.value() : 0;
}

// The kernel's name of a task has at most 16 bytes. The schema counts characters.
[[nodiscard]] bool has_oversized_task_name(const evidence::JsonValue& event) {
  constexpr std::size_t kTaskNameBytes = 16;
  const auto* process = event.find("process");
  const auto* name = process == nullptr ? nullptr : process->find("comm");
  const auto* text = name == nullptr ? nullptr : name->if_string();
  return text != nullptr && text->size() > kTaskNameBytes;
}

}  // namespace

struct EventValidator::Schemas {
  /// Every released minor version of an event's schema, by its number.
  using Versions = std::map<std::uint64_t, detail::JsonSchema>;
  std::map<std::string, Versions, std::less<>> events;
  detail::JsonSchema envelope;
};

VaultResult<EventValidator> EventValidator::create() {
  static const auto compiled = compile();
  return compiled ? VaultResult<EventValidator>::success(EventValidator(compiled.value()))
                  : VaultResult<EventValidator>::failure(compiled.error());
}

VaultResult<std::shared_ptr<const EventValidator::Schemas>> EventValidator::compile() {
  using Compiled = VaultResult<std::shared_ptr<const Schemas>>;
  auto schemas = std::make_shared<Schemas>();
  for (const auto& embedded : detail::embedded_event_schemas()) {
    auto schema = detail::JsonSchema::compile(embedded.document);
    if (!schema) {
      return Compiled::failure(std::move(schema).error());
    }
    schemas->events[std::string(embedded.event_type)].emplace(embedded.minor_version,
                                                              std::move(schema).value());
  }
  auto envelope = detail::JsonSchema::compile(detail::embedded_envelope_schema());
  if (!envelope) {
    return Compiled::failure(std::move(envelope).error());
  }
  schemas->envelope = std::move(envelope).value();
  return Compiled::success(std::move(schemas));
}

bool EventValidator::knows(std::string_view event_type) const {
  return schemas_->events.contains(event_type);
}

std::string EventValidator::check_event(std::string_view event_type,
                                        const evidence::JsonValue& event) const {
  const auto found = schemas_->events.find(event_type);
  if (found == schemas_->events.end()) {
    return "";
  }
  if (has_oversized_task_name(event)) {
    return "process.comm: more than 16 bytes";
  }
  const auto& versions = found->second;
  const auto minor = minor_version(event);
  const auto stated = versions.find(minor);
  const auto& newest = *versions.rbegin();
  const auto unknown = minor > newest.first ? detail::UnknownMembers::tolerated
                                            : detail::UnknownMembers::as_schema_says;
  return (stated == versions.end() ? newest.second : stated->second)
      .check(event, unknown)
      .value_or("");
}

std::string EventValidator::check_envelope(const evidence::JsonValue& envelope) const {
  return schemas_->envelope.check(envelope).value_or("");
}

}  // namespace agentforge::forensics
