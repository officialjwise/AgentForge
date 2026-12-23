#include "export_redaction.hpp"

#include <algorithm>
#include <array>
#include <optional>
#include <string>
#include <string_view>
#include <utility>

#include "agentforge/evidence/canonical.hpp"
#include "agentforge/evidence/encoding.hpp"
#include "agentforge/forensics/object_store.hpp"
#include "embedded_schemas.hpp"

namespace agentforge::forensics {
namespace {

using evidence::JsonValue;

/// What stands for a text that was replaced, and what the member beside it then says.
constexpr std::string_view kMasked = "<redacted>";
constexpr std::string_view kRedacted = "redacted";

template <typename T>
[[nodiscard]] VaultResult<T> bad_policy(std::string_view what) {
  return vault_fail<T>(VaultErrorCode::internal_error,
                       "the export redaction policy: " + std::string(what));
}

[[nodiscard]] std::string text_of(const JsonValue& object, std::string_view name) {
  const auto* member = object.find(name);
  const auto* text = member == nullptr ? nullptr : member->if_string();
  return text == nullptr ? std::string() : *text;
}

[[nodiscard]] std::string below(const std::string& path, std::string_view name) {
  return path.empty() ? std::string(name) : path + "." + std::string(name);
}

/// A value without members of its own. A rule for one path never lets a whole object pass.
[[nodiscard]] bool is_plain(const JsonValue& value) {
  if (const auto* items = value.if_array(); items != nullptr) {
    return std::ranges::none_of(*items, [](const JsonValue& item) {
      return item.if_object() != nullptr || item.if_array() != nullptr;
    });
  }
  return value.if_object() == nullptr;
}

[[nodiscard]] JsonValue masked(const JsonValue& value) {
  const auto* text = value.if_string();
  if (text == nullptr) {
    return {};
  }
  return text->empty() ? value : JsonValue(kMasked);
}

}  // namespace

bool ExportRedaction::Rules::reach_into(std::string_view path) const {
  const auto next = members.lower_bound(path);
  return next != members.end() && next->first.size() > path.size() &&
         std::string_view(next->first).starts_with(path) &&
         (next->first[path.size()] == '.' || next->first[path.size()] == '[');
}

VaultResult<ExportRedaction::Rules> ExportRedaction::read_rules(const JsonValue& value) {
  constexpr std::array<std::pair<std::string_view, Rule>, 3> kLists{
      {{"keep", Rule::keep}, {"remove", Rule::remove}, {"mask", Rule::mask}}};
  Rules rules;
  for (const auto& [name, rule] : kLists) {
    const auto* list = value.find(name);
    const auto* paths = list == nullptr ? nullptr : list->if_array();
    if (paths == nullptr) {
      return bad_policy<Rules>(name);
    }
    for (const auto& path : *paths) {
      const auto* text = path.if_string();
      if (text == nullptr || !rules.members.emplace(*text, rule).second) {
        return bad_policy<Rules>("a member without exactly one rule");
      }
    }
  }
  if (const auto* marks = value.find("mark"); marks != nullptr && marks->if_object() != nullptr) {
    for (const auto& [name, removed] : *marks->if_object()) {
      const auto* text = removed.if_string();
      if (text == nullptr) {
        return bad_policy<Rules>("mark");
      }
      rules.marks.emplace(name, *text);
    }
  }
  return VaultResult<Rules>::success(std::move(rules));
}

VaultResult<void> ExportRedaction::read_policy(const JsonValue& policy) {
  const auto canonical = evidence::canonicalize(policy);
  const auto version = evidence::parse_decimal_u64(text_of(policy, "policy_version"));
  const auto* envelope = policy.find("envelope");
  const auto* metadata = policy.find("metadata");
  if (!canonical || !version || envelope == nullptr || metadata == nullptr ||
      metadata->if_object() == nullptr) {
    return bad_policy<void>("its form");
  }
  const auto hash = object_hash(evidence::as_bytes(canonical.value()));
  if (!hash) {
    return VaultResult<void>::failure(hash.error());
  }
  policy_ = {.policy_id = text_of(policy, "policy_id"),
             .policy_version = version.value(),
             .policy_hash = hash.value()};
  name_ = text_of(policy, "transformation");
  auto rules = read_rules(*envelope);
  if (!rules) {
    return VaultResult<void>::failure(rules.error());
  }
  envelope_ = std::move(rules).value();
  for (const auto& [event_type, stated] : *metadata->if_object()) {
    auto of_type = read_rules(stated);
    if (!of_type) {
      return VaultResult<void>::failure(of_type.error());
    }
    metadata_.emplace(event_type, std::move(of_type).value());
  }
  return VaultResult<void>::success();
}

VaultResult<ExportRedaction> ExportRedaction::create() {
  auto validator = EventValidator::create();
  if (!validator) {
    return VaultResult<ExportRedaction>::failure(validator.error());
  }
  const auto registry = evidence::parse_json(detail::embedded_export_redaction());
  const auto* policies = registry ? registry.value().find("policies") : nullptr;
  if (policies == nullptr || policies->if_array() == nullptr || policies->if_array()->empty()) {
    return bad_policy<ExportRedaction>("not in the registry");
  }
  ExportRedaction redaction(std::move(validator).value());
  if (auto read = redaction.read_policy(policies->if_array()->back()); !read) {
    return VaultResult<ExportRedaction>::failure(read.error());
  }
  return VaultResult<ExportRedaction>::success(std::move(redaction));
}

JsonValue ExportRedaction::transformation() const {
  return JsonValue::object(
      {{"name", name_},
       {"version", policy_.policy_id + ":" + evidence::to_decimal(policy_.policy_version)}});
}

JsonValue ExportRedaction::redact_array(const evidence::JsonArray& array, const std::string& path,
                                        const Rules& rules) {
  evidence::JsonArray items;
  for (const auto& item : array) {
    if (const auto* object = item.if_object(); object != nullptr) {
      items.push_back(redact(*object, path + "[]", rules));
    }
  }
  return items;
}

JsonValue ExportRedaction::redact(const evidence::JsonObject& object, const std::string& path,
                                  const Rules& rules) {
  evidence::JsonObject result;
  for (const auto& [name, value] : object) {
    const auto place = below(path, name);
    if (const auto rule = rules.members.find(place); rule != rules.members.end()) {
      if (rule->second == Rule::keep && is_plain(value)) {
        result.push_back({name, value});
      } else if (rule->second == Rule::mask) {
        result.push_back({name, masked(value)});
      } else if (rule->second == Rule::remove) {
        result.push_back({name, nullptr});
      }
    } else if (rules.reach_into(place)) {
      if (const auto* members = value.if_object(); members != nullptr) {
        result.push_back({name, redact(*members, place, rules)});
      } else if (const auto* items = value.if_array(); items != nullptr) {
        result.push_back({name, redact_array(*items, place, rules)});
      } else if (value.is_null()) {
        result.push_back({name, nullptr});
      }
    }
  }
  return result;
}

VaultResult<JsonValue> ExportRedaction::derive(const JsonValue& envelope,
                                               std::string_view evidence_id) const {
  const auto* members = envelope.if_object();
  const auto* event = envelope.find("metadata");
  const auto original = text_of(envelope, "evidence_id");
  const auto event_type = text_of(envelope, "event_type");
  if (members == nullptr || event == nullptr || event->if_object() == nullptr || original.empty()) {
    return vault_fail<JsonValue>(VaultErrorCode::log_corrupt, "not an envelope");
  }
  auto metadata = JsonValue::object({});
  if (const auto rules = metadata_.find(event_type); rules != metadata_.end()) {
    metadata = redact(*event->if_object(), "", rules->second);
    for (const auto& [mark, removed] : rules->second.marks) {
      const auto* before = event->find(removed);
      if (before != nullptr && !before->is_null()) {
        metadata.set(mark, kRedacted);
      }
    }
  }
  auto derived = redact(*members, "", envelope_);
  derived.set("evidence_id", evidence_id);
  derived.set("metadata", std::move(metadata));
  derived.set("derived_from", JsonValue::array({JsonValue(original)}));
  derived.set("transformation", transformation());
  auto problem = validator_.check_envelope(derived);
  if (problem.empty()) {
    problem = validator_.check_event(event_type, *derived.find("metadata"));
  }
  if (!problem.empty()) {
    return vault_fail<JsonValue>(VaultErrorCode::internal_error, "a derived envelope: " + problem);
  }
  return VaultResult<JsonValue>::success(std::move(derived));
}

}  // namespace agentforge::forensics
