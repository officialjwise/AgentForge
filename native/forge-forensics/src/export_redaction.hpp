#pragma once

#include <cstdint>
#include <map>
#include <string>
#include <string_view>

#include "agentforge/evidence/exports/export_manifest.hpp"
#include "agentforge/evidence/json.hpp"
#include "agentforge/forensics/error.hpp"
#include "agentforge/forensics/event_validator.hpp"

namespace agentforge::forensics {

/// Derives the envelopes of a redacted export (ADR-0040 section 10A). The rules are the last policy
/// of packages/contracts/schemas/evidence/export-redaction.json, taken in when CMake runs. What the
/// policy does not name is left out.
class ExportRedaction {
 public:
  [[nodiscard]] static VaultResult<ExportRedaction> create();

  [[nodiscard]] const evidence::exports::RedactionPolicyRef& policy() const noexcept {
    return policy_;
  }
  /// The transformation member of every derived envelope.
  [[nodiscard]] evidence::JsonValue transformation() const;

  /// The derived envelope under an identifier of its own. log_corrupt when `envelope` is not one
  /// the vault stores; internal_error when the result does not fit its contracts.
  [[nodiscard]] VaultResult<evidence::JsonValue> derive(const evidence::JsonValue& envelope,
                                                        std::string_view evidence_id) const;

 private:
  enum class Rule : std::uint8_t { keep, remove, mask };
  struct Rules {
    /// By the path of the member. "[]" stands for every item of an array.
    std::map<std::string, Rule, std::less<>> members;
    /// The members that say so when another one was removed or masked.
    std::map<std::string, std::string, std::less<>> marks;

    /// Does a rule name something inside this member?
    [[nodiscard]] bool reach_into(std::string_view path) const;
  };
  explicit ExportRedaction(EventValidator validator) : validator_(std::move(validator)) {}
  [[nodiscard]] static VaultResult<Rules> read_rules(const evidence::JsonValue& value);
  [[nodiscard]] VaultResult<void> read_policy(const evidence::JsonValue& policy);

  /// The members of `object` that a rule names, under the names they have below `path`.
  [[nodiscard]] static evidence::JsonValue redact(const evidence::JsonObject& object,
                                                  const std::string& path, const Rules& rules);
  [[nodiscard]] static evidence::JsonValue redact_array(const evidence::JsonArray& array,
                                                        const std::string& path,
                                                        const Rules& rules);

  EventValidator validator_;
  evidence::exports::RedactionPolicyRef policy_;
  std::string name_;
  Rules envelope_;
  std::map<std::string, Rules, std::less<>> metadata_;
};

}  // namespace agentforge::forensics
