#pragma once

#include <cstdint>

#include "agentforge/sensor/event.hpp"
#include "agentforge/sensor/event_source.hpp"
#include "agentforge/sensor/result.hpp"
#include "agentforge/sensor/wire/parser.hpp"

/// Writes valid raw_event_v1 records, so that tests, fixtures, fuzz corpora and the mock source
/// exercise the same parser as live operation. Test support only; never linked into a collector.
namespace agentforge::sensor::mock {

/// Encodes a parsed-form event as a wire record: parse_raw_event(encode(e)) == e for every event
/// the parser can produce. The record type follows event.detail when it holds a file or network
/// part, else event.type; header.size is set; header.flags is derived from the truncation and
/// read-failure fields (event.flags is not copied).
[[nodiscard]] RawRecord encode(const wire::ParsedEvent& event) noexcept;

/// Converts a validated contract event (for example from a fixture) to its wire form. The wire
/// carries no gid, filename or tid for fixture records: gid is 0, the filename empty, tid = pid.
/// Fails with invalid_argument when comm exceeds the 15 bytes the wire field holds.
[[nodiscard]] Result<wire::ParsedEvent> to_wire_form(const ProcessEventV1& event,
                                                     std::uint64_t kernel_seq,
                                                     std::uint32_t cpu = 0);

}  // namespace agentforge::sensor::mock
