#pragma once

#include <map>
#include <string>
#include <string_view>

#include "agentforge/evidence/json.hpp"
#include "agentforge/evidence/result.hpp"
#include "agentforge/forensics/event_validator.hpp"
#include "json_schema.hpp"

namespace agentforge::forensics::verifier {

/// How a document fits its contract.
struct Fit {
  /// False: this program does not know the type, so nothing was checked.
  bool known = true;
  /// Empty when it fits. Otherwise the place and the rule, without anything the document says.
  std::string problem;
};

/// The contract schemas this program was built with, for everything in a bundle that the strict
/// decoders of evidence-integrity do not cover.
class Contracts {
 public:
  [[nodiscard]] static evidence::Result<Contracts> create();

  /// The body of an entry of the evidence ledger, by its entry_type.
  [[nodiscard]] Fit check_ledger_body(const evidence::JsonValue& body) const;
  /// A whole line of the custody ledger, its details by its action.
  [[nodiscard]] Fit check_custody_line(const evidence::JsonValue& line) const;
  [[nodiscard]] Fit check_event(std::string_view event_type,
                                const evidence::JsonValue& event) const;
  [[nodiscard]] Fit check_envelope(const evidence::JsonValue& envelope) const;

 private:
  using Definitions = std::map<std::string, detail::JsonSchema, std::less<>>;

  Contracts(EventValidator events, Definitions bodies, detail::JsonSchema custody,
            Definitions details)
      : events_(std::move(events)),
        bodies_(std::move(bodies)),
        custody_(std::move(custody)),
        details_(std::move(details)) {}

  EventValidator events_;
  Definitions bodies_;
  detail::JsonSchema custody_;
  Definitions details_;
};

}  // namespace agentforge::forensics::verifier
