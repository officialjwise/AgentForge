#pragma once

#include <cstdint>
#include <optional>
#include <string>
#include <vector>

#include "agentforge/evidence/json.hpp"
#include "agentforge/provenance/record.hpp"

namespace agentforge::provenance {

/// Something about what was collected and not about what happened. None of these proves that
/// nothing else is missing.
struct Annotation {
  std::string type;
  StreamId stream;
  /// Where in the stream. Both unset when it concerns the stream as a whole.
  std::optional<std::uint64_t> first_sequence;
  std::optional<std::uint64_t> last_sequence;
  std::optional<std::string> evidence_id;
  /// Of the records that this was told from.
  Standing standing = Standing::unverifiable;
  evidence::JsonValue details;
};

/// By stream, place, type and evidence ID. The types:
///   stream_start_missing  the first number at hand is not 1
///   stream_end_unknown    no contract carries a statement about the end of a stream yet
///   gap                   numbers that are not at hand, with the reason where one is known
///   loss_declared         a loss marker of the collector
///   loss_counted          the last cumulative loss counts of the stream, when one is not zero
///   coverage_stated       the hooks and their status at the start of the collector
///   coverage_change       a hook that changed its status
///   heartbeat_missing     a silence of more than twice the usual time between heartbeats
///   heartbeat_absent      no usual time can be told: fewer than four heartbeats
///   unverified_records    records of the stream that could not be verified
///   stream_excluded       every record of the stream failed a check
/// Gaps and silences of a stream are told from its verified records alone when it has any. Others
/// never fill a gap: it says for how many of its numbers there is such a record. What they state
/// themselves, for example a loss, is listed with their standing.
[[nodiscard]] std::vector<Annotation> describe_coverage(const Input& input);

[[nodiscard]] evidence::JsonValue annotation_to_json(const Annotation& annotation);

}  // namespace agentforge::provenance
