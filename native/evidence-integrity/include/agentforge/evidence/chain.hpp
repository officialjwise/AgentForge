#pragma once

#include <cstdint>
#include <map>
#include <span>
#include <vector>

#include "agentforge/evidence/manifest.hpp"
#include "agentforge/evidence/result.hpp"
#include "agentforge/evidence/source_record.hpp"
#include "agentforge/evidence/verification.hpp"

namespace agentforge::evidence {

/// An inclusive range of sequence numbers a source declared lost.
struct LossRange {
  std::uint64_t from = 0;
  std::uint64_t to = 0;
};

using DeclaredLosses = std::map<StreamKey, std::vector<LossRange>>;

/// Ranges declared by ForgeSensor lifecycle loss markers among the records: event_type
/// sensor.lifecycle, lifecycle_type loss_marker, with both from_sequence and to_sequence set. A
/// marker with only a count declares no range, so it cannot cover a specific gap.
[[nodiscard]] DeclaredLosses sensor_loss_ranges(std::span<const SourceRecord> records);

/// Verifies per-stream record chains (FR-FOR-003 layout). Records may be in any order; each
/// stream (source_id, stream_epoch) is checked in sequence order. Items (check "record_chain",
/// subject "record:<source_id>/<epoch>/<sequence>"):
///   verified       first_record_of_epoch  sequence 1 with a null predecessor
///   verified       link_verified          predecessor equals the previous sequence's hash
///   failed         chain_break            predecessor mismatch with no sequence gap, a null
///                                         predecessor after the start, or a predecessor on
///                                         sequence 1
///   warning        sequence_gap_declared  the missing numbers are covered by declared losses
///   unverifiable   sequence_gap_undeclared missing numbers no loss declaration covers
///   warning        duplicate              the same sequence and hash more than once
///   failed         equivocation           the same sequence with different hashes
///   failed         ordering_inconsistent  more than one boot_id in one stream
///   failed         malformed              a record that cannot be canonicalized
/// A chain alone cannot show records missing after its last one: manifests carry last_sequence and
/// last_record_hash for that.
[[nodiscard]] Result<std::vector<VerificationItem>> verify_record_chains(
    std::span<const SourceRecord> records, const DeclaredLosses& declared);

/// Verifies per-stream manifest chains and epoch links (check "manifest_chain" or "epoch_link",
/// subject "manifest:<manifest_hash>"). Within an epoch, manifests are ordered by first_sequence:
/// the first has a null prev_manifest_hash; each later one names the previous manifest's hash
/// (chain_break otherwise), starts after it (equivocation for overlapping ranges or a repeated
/// start with a different manifest; duplicate for the same manifest twice), and its
/// first_predecessor_hash equals the previous manifest's last_record_hash when the sequences are
/// contiguous (chain_break otherwise). Numbers between two manifests are a gap (unverifiable
/// sequence_gap_undeclared, or warning sequence_gap_declared when covered). Epoch links:
/// previous_epoch must match the end of that epoch's last manifest (epoch_link_mismatch); a
/// declared first epoch is verified (first_epoch_declared); source_state_lost, or a previous epoch
/// with no manifests supplied, is unverifiable (epoch_link_missing).
[[nodiscard]] Result<std::vector<VerificationItem>> verify_manifest_chains(
    std::span<const SignedManifest> manifests, const DeclaredLosses& declared);

}  // namespace agentforge::evidence
