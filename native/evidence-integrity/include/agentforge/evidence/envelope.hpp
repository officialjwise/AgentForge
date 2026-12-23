#pragma once

#include <cstdint>
#include <optional>
#include <vector>

#include "agentforge/evidence/hash.hpp"
#include "agentforge/evidence/json.hpp"
#include "agentforge/evidence/result.hpp"
#include "agentforge/evidence/source_record.hpp"
#include "agentforge/evidence/verification.hpp"

namespace agentforge::evidence {

/// H(envelope, canonical(envelope)): the digest 2B ledger entries use for a stored envelope.
[[nodiscard]] Result<Sha256Digest> envelope_hash(const JsonValue& envelope);

/// Checks an evidence envelope v1 against the source record it was built from (2B ingestion does
/// this on every record; the full field-level contract is the JSON Schema
/// packages/contracts/schemas/evidence/envelope.v1.schema.json). Subject "envelope:<evidence_id>":
///   content_hash  verified hash_matches when envelope.content_hash equals the recomputed
///                 H(source-record, canonical(record)); failed hash_mismatch otherwise
///   source_fields verified fields_match when the source-asserted fields (source_id,
///                 stream_epoch, source_sequence, boot_id, predecessor_hash, event_type, and
///                 metadata, which must equal the record's event in canonical form) equal the
///                 record's; failed field_mismatch naming the first that differs
///   tenant        failed malformed when metadata contains a tenant_id or tenant member at any
///                 depth (FR-EVD-002); verified fields_match otherwise
/// Fails (invalid_record) when the envelope lacks the fields these checks read.
[[nodiscard]] Result<std::vector<VerificationItem>> check_envelope_against_record(
    const JsonValue& envelope, const SourceRecord& record);

/// A source's error bound in nanoseconds as the envelope's milliseconds: rounded up and at least
/// 1, so the envelope never states a tighter bound than the source did. Zero is not a defensible
/// bound and gives nullopt: the envelope then carries null with a reason, never 1 ms.
[[nodiscard]] std::optional<std::uint64_t> uncertainty_ms_from_ns(
    std::uint64_t nanoseconds) noexcept;

/// Checks the time fields of an envelope v1 against a ForgeSensor record (event types "sensor."):
/// the envelope may repeat what the signed event states and nothing more (owner decision 2 of
/// 2026-12-21: no invented timestamp, no ingestion time in place of a source time, and a bound
/// only on the timestamp it describes). Check "source_times", subject "envelope:<evidence_id>":
/// verified fields_match, or failed field_mismatch naming the first rule broken:
///   observed_time_utc             the event's observed_time_utc in canonical form, and null when
///                                 the event's is null or absent
///   monotonic_time_ns             the event's monotonic_ns, and null when it has none
///   observed_time_uncertainty_ms  null, or the event's time_uncertainty_ns through
///                                 uncertainty_ms_from_ns; always null when the event states no
///                                 bound, a zero bound or no observed time
///   event_time_utc                null, or equal to observed_time_utc: sensor events state no
///                                 separate event time (whether a hook timestamp counts as the
///                                 event time is open under DC-SEN-049)
///   time_uncertainty_ms           the bound on event_time_utc: null when that is null, and
///                                 otherwise null or equal to observed_time_uncertainty_ms
/// failed malformed when the event's own time members cannot be read. For any other event type
/// the event layout is not known here and no item is returned. Fails (invalid_record) when the
/// envelope lacks the members these checks read. Provisional with the envelope's clock fields
/// (DEC-1D-120).
[[nodiscard]] Result<std::vector<VerificationItem>> check_envelope_times(
    const JsonValue& envelope, const SourceRecord& record);

/// What the value checks accept beyond the envelope schema. The default is the strict answer.
struct EnvelopeValuePolicy {
  /// Raw capture is authorized for this record. Only then may raw_object_ref be set (FR-EVD-006).
  bool raw_capture_authorized = false;
};

/// Checks what the envelope schema 1.0 cannot refuse (ADR-0026 section 1A). It is an acceptance
/// check: 2B ingestion runs it before it stores an envelope. Decoding and verification never call
/// it, so a record that is already signed or stored stays readable and verifiable. Subject
/// "envelope:<evidence_id>":
///   placeholders   failed malformed, naming the first field that holds a value standing in for
///                  "unknown", which is null (FR-EVD-007); verified fields_match otherwise
///   raw_reference  failed malformed when raw_object_ref is set and raw capture is not authorized
///                  (FR-EVD-006); verified fields_match otherwise
///
/// Placeholders, matched against the whole value only:
///   times          the zero of a clock format (1970-01-01, 1900-01-01, 1601-01-01 or 0001-01-01,
///                  at exactly 00:00:00Z) and the last second of the year 9999
///   identifiers    the words unknown, none, null, nil, undefined, n/a and - in any case; a UUID
///                  of only 0 or only f; a TypeID whose suffix is only 0; 16 or more zeros and
///                  nothing else, with or without "sha256:"
///   pid and uid    4294967295, which Linux reserves for "none"
/// Not placeholders: a member whose contract lists the word (clock_source, clock_sync_state,
/// actor.type, identity_resolution_method, ingest_authentication and provenance_confidence are
/// not read, and redaction_policy_version may be "none"); the number 0 and the text "0"; a wrong
/// but running clock, for example 1970-01-01T00:00:07Z; and metadata, which is the source's
/// signed statement and has its own schema.
/// Fails (invalid_record) when the envelope lacks a member these checks read.
[[nodiscard]] Result<std::vector<VerificationItem>> check_envelope_values(
    const JsonValue& envelope, const EnvelopeValuePolicy& policy = {});

}  // namespace agentforge::evidence
