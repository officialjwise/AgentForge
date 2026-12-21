#pragma once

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

}  // namespace agentforge::evidence
