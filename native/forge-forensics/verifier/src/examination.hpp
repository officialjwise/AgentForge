#pragma once

#include <string>
#include <string_view>

#include "agentforge/evidence/keys.hpp"
#include "agentforge/forensics/verifier/trust_file.hpp"
#include "agentforge/forensics/verifier/verifier.hpp"
#include "contents.hpp"
#include "contracts.hpp"
#include "findings.hpp"

namespace agentforge::forensics::verifier {

/// What every check works with.
struct Examination {
  const Contents* contents = nullptr;
  const TrustFile* trust = nullptr;
  const Contracts* contracts = nullptr;
  const Options* options = nullptr;
  Findings* findings = nullptr;

  [[nodiscard]] evidence::SignatureContext context(
      const std::optional<evidence::ExistenceProof>& existence) const {
    return {.mode = evidence::VerificationMode::historical,
            .verification_time_utc = options->verification_time_utc,
            .existence = existence};
  }
  /// Policy v1 checks what a key is for, and not whose it is. Without this, any trusted collector
  /// could sign for another one.
  void check_owner(const std::string& subject, std::string_view key_id, evidence::KeyOwnerType type,
                   std::string_view owner_id) const {
    const auto* key = trust->keys.find(key_id);
    if (key == nullptr) {
      return;  // The signature item says so.
    }
    if (key->owner_type != type || key->owner_id != owner_id) {
      findings->failed(subject, "key_owner", ReasonCode::field_mismatch,
                       "the trusted key belongs to another owner");
      return;
    }
    findings->verified(subject, "key_owner", ReasonCode::fields_match);
  }
};

[[nodiscard]] inline bool is_good(const evidence::VerificationItem& item) noexcept {
  return item.status == VerificationStatus::verified || item.status == VerificationStatus::warning;
}

}  // namespace agentforge::forensics::verifier
