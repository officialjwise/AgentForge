#include "agentforge/sensor/redaction.hpp"

#include <algorithm>
#include <cstddef>
#include <optional>
#include <set>
#include <string>
#include <string_view>
#include <utility>

#include "agentforge/sensor/normalizer.hpp"

namespace agentforge::sensor {
namespace {

bool is_identifier(std::string_view text) noexcept {
  return !text.empty() && text.size() <= 128 &&
         std::all_of(text.begin(), text.end(), [](char character) {
           return (character >= 'A' && character <= 'Z') ||
                  (character >= 'a' && character <= 'z') ||
                  (character >= '0' && character <= '9') || character == '.' || character == '_' ||
                  character == '-';
         });
}

// True when a "/"-separated component of `path` equals `component`.
bool has_component(std::string_view path, std::string_view component) noexcept {
  std::size_t start = 0;
  while (start <= path.size()) {
    const std::size_t end = std::min(path.find('/', start), path.size());
    if (path.substr(start, end - start) == component) {
      return true;
    }
    start = end + 1;
  }
  return false;
}

// A rule prefix: absolute, no empty, "." or ".." component, no trailing slash except "/" itself,
// valid UTF-8 without control characters.
bool is_well_formed_prefix(std::string_view prefix) noexcept {
  if (prefix.empty() || prefix.size() > kMaxRedactionPrefixBytes || prefix.front() != '/') {
    return false;
  }
  if (prefix == "/") {
    return true;
  }
  if (prefix.back() == '/' || prefix.find("//") != std::string_view::npos) {
    return false;
  }
  if (has_component(prefix, ".") || has_component(prefix, "..")) {
    return false;
  }
  if (std::any_of(prefix.begin(), prefix.end(), [](char character) {
        return static_cast<unsigned char>(character) < 0x20U || character == 0x7F;
      })) {
    return false;
  }
  return is_valid_utf8(prefix);
}

// `path` is `prefix` or lies below it at a component boundary.
bool is_at_or_below(std::string_view path, std::string_view prefix) noexcept {
  if (prefix == "/") {
    return !path.empty() && path.front() == '/';
  }
  if (!path.starts_with(prefix)) {
    return false;
  }
  return path.size() == prefix.size() || path[prefix.size()] == '/';
}

// Removes an incomplete UTF-8 sequence from the end of a path that was cut at a byte limit.
std::string_view without_incomplete_tail(std::string_view text) noexcept {
  // A sequence is at most four bytes, so at most three trailing bytes can belong to a cut one.
  std::string_view candidate = text;
  for (std::size_t removed = 0; removed <= 3; ++removed) {
    if (is_valid_utf8(candidate)) {
      return candidate;
    }
    if (candidate.empty()) {
      break;
    }
    candidate.remove_suffix(1);
  }
  return text;
}

RedactedPath dropped() {
  RedactedPath result;
  result.drop_event = true;
  result.applied = PathRedaction::redacted;
  return result;
}

RedactedPath written(std::string text, PathRedaction applied) {
  RedactedPath result;
  result.text = std::move(text);
  result.applied = applied;
  return result;
}

RedactedPath unavailable() {
  RedactedPath result;
  result.applied = PathRedaction::unavailable;
  return result;
}

}  // namespace

std::string_view to_string(RedactionAction action) noexcept {
  const auto index = static_cast<std::size_t>(action);
  return index < kRedactionActionNames.size() ? kRedactionActionNames[index]
                                              : std::string_view{"unknown"};
}

std::optional<RedactionAction> parse_redaction_action(std::string_view text) noexcept {
  for (std::size_t index = 0; index < kRedactionActionNames.size(); ++index) {
    if (kRedactionActionNames[index] == text) {
      return static_cast<RedactionAction>(index);
    }
  }
  return std::nullopt;
}

std::string_view to_string(PathRedaction redaction) noexcept {
  const auto index = static_cast<std::size_t>(redaction);
  return index < kPathRedactionNames.size() ? kPathRedactionNames[index]
                                            : std::string_view{"unknown"};
}

RedactionPolicy redact_everything_policy() {
  RedactionPolicy policy;
  policy.policy_version = "builtin-redact-all-1";
  policy.default_action = RedactionAction::prefix_only;
  return policy;
}

Result<void> validate(const RedactionPolicy& policy) {
  if (!is_identifier(policy.policy_version)) {
    return fail<void>(ErrorCode::invalid_argument,
                      "policy_version must be 1 to 128 characters of [A-Za-z0-9._-]");
  }
  if (policy.rules.size() > kMaxRedactionRules) {
    return fail<void>(ErrorCode::invalid_argument, "a redaction policy has at most 64 rules");
  }
  if (policy.default_action == RedactionAction::verbatim) {
    return fail<void>(ErrorCode::invalid_argument,
                      "default_action must be prefix_only or drop_event");
  }
  std::set<std::string_view> seen;
  for (const RedactionRule& rule : policy.rules) {
    if (!is_well_formed_prefix(rule.prefix)) {
      return fail<void>(ErrorCode::invalid_argument,
                        "a rule prefix must be an absolute path without '.', '..' or empty "
                        "components and without a trailing slash");
    }
    if (static_cast<std::size_t>(rule.action) >= kRedactionActionNames.size()) {
      return fail<void>(ErrorCode::invalid_argument, "unknown rule action");
    }
    if (!seen.insert(rule.prefix).second) {
      return fail<void>(ErrorCode::invalid_argument, "a rule prefix is listed twice");
    }
  }
  return Result<void>::success();
}

PathRedactor::PathRedactor(RedactionPolicy policy) : policy_(std::move(policy)) {
  if (!validate(policy_).has_value()) {
    std::string version = std::move(policy_.policy_version);
    policy_ = redact_everything_policy();
    if (is_identifier(version)) {
      policy_.policy_version = std::move(version);
    }
  }
}

RedactedPath PathRedactor::apply(std::string_view requested_path, bool truncated,
                                 bool available) const {
  const bool drop_by_default = policy_.default_action == RedactionAction::drop_event;
  if (!available) {
    return drop_by_default ? dropped() : unavailable();
  }
  const RedactionRule* matched = nullptr;
  const bool matchable = !requested_path.empty() && requested_path.front() == '/' &&
                         !has_component(requested_path, "..");
  if (matchable) {
    for (const RedactionRule& rule : policy_.rules) {
      if (is_at_or_below(requested_path, rule.prefix)) {
        matched = &rule;
        break;
      }
    }
  }
  if (matched == nullptr) {
    return drop_by_default ? dropped()
                           : written(std::string(kRedactedMarker), PathRedaction::redacted);
  }
  switch (matched->action) {
    case RedactionAction::drop_event:
      return dropped();
    case RedactionAction::prefix_only: {
      // Only the rule's own text is written, so the path's encoding does not matter.
      if (requested_path.size() == matched->prefix.size()) {
        return written(matched->prefix, PathRedaction::prefix_only);
      }
      std::string text = matched->prefix;
      if (text.back() != '/') {
        text.push_back('/');
      }
      text += kRedactedMarker;
      return written(std::move(text), PathRedaction::prefix_only);
    }
    case RedactionAction::verbatim:
      break;
  }
  const std::string_view text =
      truncated ? without_incomplete_tail(requested_path) : requested_path;
  if (!is_valid_utf8(text)) {
    return unavailable();
  }
  return written(std::string(text), PathRedaction::verbatim);
}

}  // namespace agentforge::sensor
