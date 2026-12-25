#pragma once

#include <cstddef>
#include <cstdint>
#include <optional>
#include <string>
#include <string_view>
#include <vector>

#include "agentforge/evidence/hash.hpp"
#include "agentforge/evidence/json.hpp"
#include "agentforge/evidence/manifest.hpp"
#include "agentforge/evidence/source_record.hpp"
#include "agentforge/evidence/time.hpp"
#include "agentforge/forensics/error.hpp"

/// Evidence envelopes from source records (FR-EVD-001, ADR-0026, ADR-0040 section 5). An envelope
/// repeats what the source stated and adds what ingestion assigned. What is not known is null.
namespace agentforge::forensics {

/// Goes up when the mapping changes. Every batch_commit names the version that built its envelopes.
inline constexpr std::uint64_t kEnvelopeBuilderVersion = 1;

inline constexpr std::string_view kAuthenticatedByMtls = "mtls_enrolled_collector";
inline constexpr std::string_view kNotAuthenticated = "none";

/// What holds for every record of a batch.
struct BatchFacts {
  std::string tenant_id;
  std::string collector_id;
  /// Unset for an unsigned batch. Its envelopes then say `unverified`.
  std::optional<evidence::SignedManifest> manifest;
  std::string batch_id;
  std::string ingest_authentication{kNotAuthenticated};
  evidence::UtcTime ingest_time;
};

/// The envelope of one record. `leaf_index` counts from 0 in the batch.
[[nodiscard]] VaultResult<evidence::JsonValue> build_envelope(const BatchFacts& facts,
                                                              const evidence::SourceRecord& record,
                                                              const evidence::Sha256Digest& hash,
                                                              std::string_view evidence_id,
                                                              std::uint64_t leaf_index);

/// One record as the vault stores it.
struct StoredRecord {
  evidence::JsonValue envelope;
  /// The source record's salt. With it the record, and so its hash, follows from the envelope
  /// alone, also after the original bytes were disposed of.
  std::string record_salt;
};

/// The derived object of a batch: one line per record in leaf order, then one line with the signed
/// manifest. Each line is canonical JSON and ends with a newline.
struct DerivedBatch {
  std::string batch_id;
  std::optional<evidence::SignedManifest> manifest;
  std::vector<StoredRecord> records;
};
[[nodiscard]] VaultResult<std::string> encode_derived_batch(const DerivedBatch& batch);
/// Strict. log_corrupt when the bytes are not a derived object: the caller has checked their hash,
/// so the vault itself would have written them.
[[nodiscard]] VaultResult<DerivedBatch> decode_derived_batch(std::string_view bytes);

/// The source record an envelope was built from. log_corrupt when a member it needs is missing.
[[nodiscard]] VaultResult<evidence::SourceRecord> source_record_of(const StoredRecord& stored);

}  // namespace agentforge::forensics
