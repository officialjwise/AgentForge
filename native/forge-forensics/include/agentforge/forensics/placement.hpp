#pragma once

#include <cstdint>
#include <optional>
#include <string>
#include <vector>

#include "agentforge/evidence/hash.hpp"
#include "agentforge/evidence/source_record.hpp"
#include "agentforge/forensics/envelope_builder.hpp"
#include "agentforge/forensics/error.hpp"
#include "agentforge/forensics/ledger_state.hpp"
#include "agentforge/forensics/object_store.hpp"
#include "agentforge/forensics/submission.hpp"

/// Where a checked batch belongs in what the vault already holds (ADR-0040 section 7): is it new,
/// known, a restatement, or a contradiction, and what does it say about gaps and epochs?
namespace agentforge::forensics {

/// A contradiction between a submission and stored evidence. The ledger names both sides and never
/// decides which one is right.
struct Conflict {
  /// Unset: the batch_id is held with other content. Set: this sequence has two records.
  std::optional<std::uint64_t> sequence;
  evidence::Sha256Digest held_hash;
  evidence::Sha256Digest offered_hash;
};

struct NewGap {
  SequenceRange range;
  bool declared = false;
};

struct GapFill {
  SequenceRange range;
  std::uint64_t gap_position = 0;
  bool links_verified = false;
};

/// What to record about the link from one epoch to an earlier one.
struct LinkChange {
  evidence::StreamKey stream;
  EpochLink link;
  std::optional<StreamTail> held;
};

struct Placement {
  enum class Kind : std::uint8_t {
    new_batch,
    /// An unsigned batch that only states losses.
    without_records,
    duplicate,
    /// Other bytes for sequences that are all held, without a contradiction.
    restated,
    refused,
  };
  Kind kind = Kind::new_batch;

  // new_batch.
  std::vector<NewGap> gaps;
  std::vector<GapFill> fills;
  std::vector<LinkChange> links;

  // new_batch and without_records: the nonce this epoch began with, when this run has another.
  std::optional<std::string> reused_nonce;

  // duplicate: one position. restated: the commits that hold the range, in order of sequence.
  std::vector<std::uint64_t> held_positions;

  // refused.
  Refused refused;
  std::optional<Conflict> conflict;
};

/// Reads the records the vault stored for a batch. log_corrupt when they do not match the ledger.
[[nodiscard]] VaultResult<DerivedBatch> read_held(const ObjectStore& derived,
                                                  const HeldBatch& batch);

/// Decides from the ledger's state, and from stored records where a hash is not enough. Changes
/// nothing. `received` is the address of the submission's bytes. The caller holds the tenant's
/// lock from here to the append that follows from the answer.
[[nodiscard]] VaultResult<Placement> place(const CheckedBatch& batch,
                                           const evidence::Sha256Digest& received,
                                           const LedgerState& ledger, const ObjectStore& derived);

}  // namespace agentforge::forensics
