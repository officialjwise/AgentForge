#pragma once

#include <cstddef>
#include <iterator>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

#include "agentforge/evidence/verification.hpp"

namespace agentforge::forensics::verifier {

using evidence::ReasonCode;
using evidence::VerificationStatus;

/// Collects the items of a report. Their order does not matter: the report sorts them.
class Findings {
 public:
  void add(evidence::VerificationItem item) { items_.push_back(std::move(item)); }
  void add(std::vector<evidence::VerificationItem> items) {
    std::move(items.begin(), items.end(), std::back_inserter(items_));
  }
  void verified(std::string subject, std::string check, ReasonCode reason,
                std::string detail = "") {
    add({std::move(subject), std::move(check), VerificationStatus::verified, reason,
         std::move(detail)});
  }
  void warn(std::string subject, std::string check, ReasonCode reason, std::string detail) {
    add({std::move(subject), std::move(check), VerificationStatus::warning, reason,
         std::move(detail)});
  }
  void unverifiable(std::string subject, std::string check, ReasonCode reason, std::string detail) {
    add({std::move(subject), std::move(check), VerificationStatus::unverifiable, reason,
         std::move(detail)});
  }
  void failed(std::string subject, std::string check, ReasonCode reason, std::string detail) {
    add({std::move(subject), std::move(check), VerificationStatus::failed, reason,
         std::move(detail)});
  }
  /// One property of many things: every problem was added on its own, and this says how many had
  /// none. Nothing when there was nothing to check.
  void tally(std::string subject, std::string check, ReasonCode reason, std::size_t good,
             std::string_view what) {
    if (good > 0) {
      verified(std::move(subject), std::move(check), reason,
               std::to_string(good) + " " + std::string(what));
    }
  }

  [[nodiscard]] std::vector<evidence::VerificationItem> take() && { return std::move(items_); }

 private:
  std::vector<evidence::VerificationItem> items_;
};

}  // namespace agentforge::forensics::verifier
