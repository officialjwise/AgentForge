#pragma once

#include <cstdint>
#include <optional>
#include <vector>

#include "agentforge/evidence/hash.hpp"
#include "agentforge/evidence/keys.hpp"
#include "agentforge/evidence/time.hpp"
#include "examination.hpp"
#include "logs.hpp"

namespace agentforge::forensics::verifier {

/// The checkpoints of the evidence ledger, and what they prove about when something existed.
class Checkpoints {
 public:
  /// Checks the checkpoints, their receipts and the pinned ones, and compares them with both logs.
  [[nodiscard]] static Checkpoints check(const Examination& examination, const EvidenceLog& log,
                                         const CustodyLog& custody);

  /// The oldest anchored checkpoint that covers this entry of the evidence ledger.
  [[nodiscard]] std::optional<evidence::ExistenceProof> existence(std::uint64_t position) const;
  /// The same for an entry of the custody ledger. A checkpoint covers its head only through the
  /// entry that recorded it.
  [[nodiscard]] std::optional<evidence::ExistenceProof> custody_existence(
      std::uint64_t position) const;

 private:
  void add_signatures(const Examination& examination);
  void compare_with_log(const Examination& examination, const EvidenceLog& log);
  static void compare_with_custody(const Examination& examination, const EvidenceLog& log,
                                   const CustodyLog& custody);
  void compare_with_pins(const Examination& examination, const EvidenceLog& log);
  /// The checkpoints on both sides of this position are linked to each other, so this history never
  /// had one there.
  [[nodiscard]] bool has_no_place_for(std::uint64_t position) const;

  struct Held {
    std::uint64_t position = 0;
    evidence::Sha256Digest hash;
    evidence::Sha256Digest head_hash;
    std::optional<evidence::Sha256Digest> previous;
    /// The signature, the ledger and the head are good.
    bool usable = false;
    /// The ledger of the bundle has another entry there, or ends before it.
    bool contradicted = false;
    /// Only with a receipt.
    std::optional<evidence::UtcTime> known_since;
  };
  /// By position.
  std::vector<Held> held_;
  std::vector<WrittenCheckpoint> written_;
};

/// The signature and the owner of every custody entry that is shown.
void check_custody_signatures(const Examination& examination, const CustodyLog& custody,
                              const Checkpoints& checkpoints);

}  // namespace agentforge::forensics::verifier
