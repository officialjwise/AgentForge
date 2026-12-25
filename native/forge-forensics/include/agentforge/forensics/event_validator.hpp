#pragma once

#include <memory>
#include <string>
#include <string_view>
#include <utility>

#include "agentforge/evidence/json.hpp"
#include "agentforge/forensics/error.hpp"

namespace agentforge::forensics {

/// Checks events and envelopes against the contract schemas this program was built with
/// (FR-EVD-001).
class EventValidator {
 public:
  /// The schemas are compiled at the first call and shared by every validator after it.
  [[nodiscard]] static VaultResult<EventValidator> create();

  /// Does the registry of event types name a schema for this type? Events of another type are
  /// stored and never called validated.
  [[nodiscard]] bool knows(std::string_view event_type) const;
  /// Empty when the event fits the schema of the minor version it states, or its type is not known
  /// here. Otherwise the place and the rule, without anything the event says. What the schemas
  /// leave to their readers is checked too: that a time exists, that a number fits 64 bits, that
  /// a task name has at most 16 bytes. A later minor version than this program knows may
  /// have members it does not know: they stay in the event, and the known ones are checked.
  [[nodiscard]] std::string check_event(std::string_view event_type,
                                        const evidence::JsonValue& event) const;
  /// The same for an envelope against envelope.v1.
  [[nodiscard]] std::string check_envelope(const evidence::JsonValue& envelope) const;

 private:
  struct Schemas;
  explicit EventValidator(std::shared_ptr<const Schemas> schemas) : schemas_(std::move(schemas)) {}
  [[nodiscard]] static VaultResult<std::shared_ptr<const Schemas>> compile();

  std::shared_ptr<const Schemas> schemas_;
};

}  // namespace agentforge::forensics
