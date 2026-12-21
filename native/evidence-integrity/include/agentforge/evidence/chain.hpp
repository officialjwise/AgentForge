#pragma once

#include <cstdint>
#include <map>
#include <optional>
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
/// previous_epoch must match the end of that epoch's last manifest (epoch_link_mismatch when the
/// manifests reach beyond the record it names, or name another hash at that sequence); when the
/// manifests supplied end before that record, the numbers between are a gap in the earlier epoch
/// (check "epoch_link", sequence_gap_undeclared or sequence_gap_declared), never a mismatch; a
/// declared first epoch is verified (first_epoch_declared); source_state_lost, or a previous epoch
/// with no manifests supplied, is unverifiable (epoch_link_missing).
[[nodiscard]] Result<std::vector<VerificationItem>> verify_manifest_chains(
    std::span<const SignedManifest> manifests, const DeclaredLosses& declared);

/// What a source says about how one of its streams ended (ADR-0026 section 5). This is the
/// verifier's typed input, independent of the wire: a caller derives it from signed statements of
/// the source (a stream-end record, the next epoch's first manifest) once a contract version
/// carries them. Under the 1.0 contracts nothing does, and every stream is `not_reported`.
enum class StreamEndState : std::uint8_t {
  clean,         // the source states that the run was closed in order
  unclean,       // the source found the run not closed: records may be missing after the last held
  unknown,       // the source cannot establish either
  not_reported,  // the source's contract version carries no such statement (legacy)
};

/// The record a source signed as the last of an epoch: a signed upper bound of the stream.
struct FinalRecord {
  std::uint64_t sequence = 0;
  Sha256Digest record_hash;
};

struct StreamEnd {
  StreamEndState state = StreamEndState::not_reported;
  std::optional<FinalRecord> final_record;
};

/// At most one statement per stream. Two different statements about one stream are the caller's
/// to report as a contradiction before calling.
using DeclaredStreamEnds = std::map<StreamKey, StreamEnd>;

/// Checks how each stream ended (check "stream_end", subject "stream:<source_id>/<epoch>"), for
/// every stream among the records, the manifests and the statements.
///
/// With a final record at sequence s:
///   verified      stream_end_verified      the named record is held (or a manifest ends on it)
///                                          and nothing is held above it
///   failed        record_after_stream_end  a record, or a manifest, above s
///   failed        stream_end_mismatch      another record at s, or a manifest ending at s with
///                                          another last_record_hash
///   warning       sequence_gap_declared    the numbers from the highest position held up to s
///   unverifiable  sequence_gap_undeclared  are absent (covered by declared losses, or not)
/// Without one, the tail of the stream is not bounded by anything the source signed:
///   warning       stream_end_unclean       state unclean: a possible loss with no range and no
///                                          count. The verdict is incomplete whatever the policy
///                                          allows for other warnings (owner decision, 2026-12-21)
///   unverifiable  stream_end_unknown       state unknown
///   warning       stream_end_not_reported  no statement for the stream (it may still be running),
///                                          a legacy source, or a clean shutdown that names no
///                                          final record. An ordinary warning: incomplete unless
///                                          the policy allows warnings
/// A missing end statement alone never proves a loss or a crash, and an unclean end is never
/// turned into a range or a count. invalid_argument: a final record with sequence 0, or a final
/// record together with not_reported.
[[nodiscard]] Result<std::vector<VerificationItem>> verify_stream_ends(
    std::span<const SourceRecord> records, std::span<const SignedManifest> manifests,
    const DeclaredStreamEnds& ends, const DeclaredLosses& declared);

/// Record chains, manifest chains, epoch links and stream ends together, with one verdict per
/// scope as well as the items for the whole report.
struct StreamVerification {
  std::vector<VerificationItem> items;
  /// Sorted by scope name.
  std::vector<ScopeVerdict> scopes;
};

/// Scopes (owner decision 1, 2026-12-21: an incomplete epoch does not lower a later epoch that
/// verifies on its own evidence, and a known failure is never downgraded):
///   "stream:<source_id>/<epoch>"      the stream's record_chain, manifest_chain and stream_end
///                                     items; a failed epoch_link item of its own first manifest;
///                                     and an epoch_link gap item of a later epoch that shows
///                                     records of this epoch absent
///   "continuity:<source_id>/<epoch>"  the epoch_link item into that epoch
/// An unverifiable or incomplete link stays in its continuity scope. Each scope's verdict follows
/// decide_verdict over its own items. The verdict of the whole report is decide_verdict over every
/// item, so one failed item anywhere still gives `fail`, and one incomplete scope gives
/// `incomplete` for the whole set. An item can belong to two scopes; scope counts are not a
/// partition of the report's summary.
[[nodiscard]] Result<StreamVerification> verify_streams(std::span<const SourceRecord> records,
                                                        std::span<const SignedManifest> manifests,
                                                        const DeclaredLosses& declared,
                                                        const DeclaredStreamEnds& ends,
                                                        bool allow_warnings);

}  // namespace agentforge::evidence
