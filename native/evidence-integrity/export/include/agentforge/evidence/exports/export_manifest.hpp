#pragma once

#include <cstddef>
#include <cstdint>
#include <optional>
#include <span>
#include <string>
#include <string_view>
#include <vector>

#include "agentforge/evidence/exports/excerpt.hpp"
#include "agentforge/evidence/hash.hpp"
#include "agentforge/evidence/json.hpp"
#include "agentforge/evidence/keys.hpp"
#include "agentforge/evidence/result.hpp"
#include "agentforge/evidence/signature.hpp"
#include "agentforge/evidence/time.hpp"
#include "agentforge/evidence/verification.hpp"

namespace agentforge::evidence::exports {

/// full: original envelopes and what they were derived from. redacted: envelopes derived by a
/// redaction policy, and no source material.
enum class ExportMode : std::uint8_t { full, redacted };

[[nodiscard]] std::string_view to_string(ExportMode mode) noexcept;

/// Whether the bundle covers every record of the case, or only the records that were asked for.
enum class ExportSelection : std::uint8_t { whole_case, selected_records };

[[nodiscard]] std::string_view to_string(ExportSelection selection) noexcept;

/// One line of packages/contracts/schemas/evidence/export-contents.json.
struct FileRole {
  std::string_view name;
  std::string_view path;           // "{hash}" stands for the hex digits of the file's hash.
  std::optional<ExportMode> only;  // The mode the role is limited to, or nullopt for both.
  bool required = false;
};

/// The known roles in registry order. A test compares them with the registry file.
[[nodiscard]] std::span<const FileRole> file_roles() noexcept;

struct ExportActor {
  std::string type;  // user, service or vault.
  std::string id;
  std::string authentication;
};

struct RedactionPolicyRef {
  std::string policy_id;
  std::uint64_t policy_version = 0;
  Sha256Digest policy_hash;
};

struct WithheldBatches {
  std::string reason;
  std::uint64_t batch_count = 0;
  /// Which ones, sorted. Empty in a manifest of schema 1.0, which only counts them.
  std::vector<std::string> batch_ids;
};

struct ExportFile {
  std::string path;
  std::string role;
  std::uint64_t bytes = 0;
  Sha256Digest file_hash;  // H(raw-object, bytes).
};

/// What a manifest of schema 1.2 can name in not_redacted, sorted: the parts of a bundle that are
/// as they were written whatever the mode. custody_records: every custody record of the bundle,
/// with the actors, reasons and identifiers it names. manifest_names: the manifest's own actor,
/// purpose, reason and approval_id.
[[nodiscard]] std::span<const std::string_view> parts_not_redacted() noexcept;

/// The newest minor version of schema v1 that this library writes and reads.
inline constexpr std::uint64_t kExportManifestMinor = 2;

inline constexpr std::size_t kMaxExportFiles = 4096;
inline constexpr std::size_t kMaxWithheldBatchIds = 16'384;  // For each reason.

/// Export manifest v1 (packages/contracts/schemas/evidence/export-manifest.v1.schema.json), whose
/// description lists every rule that check_export_manifest() enforces.
struct ExportManifest {
  std::string export_id;
  std::string vault_id;
  std::string tenant_id;
  std::string case_id;
  std::uint64_t scope_version = 0;
  Sha256Digest scope_digest;
  std::string purpose;
  std::string reason;
  std::optional<std::string> approval_id;
  ExportActor actor;
  ExportMode mode = ExportMode::redacted;
  ExportSelection selection = ExportSelection::selected_records;
  std::optional<RedactionPolicyRef> redaction_policy;
  UtcTime created_at_utc;
  std::string tool_name;
  std::string tool_version;
  std::uint64_t evidence_count = 0;
  std::uint64_t batch_count = 0;
  std::vector<WithheldBatches> withheld;
  Excerpt evidence_excerpt;
  Excerpt custody_excerpt;
  std::vector<ExportFile> files;
  std::string key_id;
  std::string alg;
  /// Schema 1.2: the parts that no redaction touched, from parts_not_redacted(), sorted. Empty in a
  /// manifest of schema 1.0 or 1.1, which does not say. An empty list here does not mean that
  /// everything was redacted.
  std::vector<std::string> not_redacted;
  /// Schema 1.2: the minor version of schema v1 that the manifest was written to, 2 or later. Unset
  /// in a manifest of schema 1.0 or 1.1, which has no such member. A reader refuses a later minor
  /// than it knows, and says so.
  std::optional<std::uint64_t> schema_minor;
};

/// Everything a schema can and cannot express, on a manifest in memory (invalid_record, with the
/// rule that failed). Encoding, hashing and signing call it, so no invalid manifest is signed.
[[nodiscard]] Result<void> check_export_manifest(const ExportManifest& manifest);

[[nodiscard]] JsonValue export_manifest_to_json(const ExportManifest& manifest);
/// Strict decoding, then check_export_manifest().
[[nodiscard]] Result<ExportManifest> decode_export_manifest(const JsonValue& value);
[[nodiscard]] Result<std::string> canonical_export_manifest(const ExportManifest& manifest);
/// H(export-manifest, canonical(manifest)): what the custody record of the export names.
[[nodiscard]] Result<Sha256Digest> export_manifest_hash(const ExportManifest& manifest);

struct SignedExportManifest {
  ExportManifest manifest;
  SignatureValue signature;
};

/// Signs under sig/export-manifest. Fails when the manifest names another key.
[[nodiscard]] Result<SignedExportManifest> sign_export_manifest(ExportManifest manifest,
                                                                const Ed25519PrivateKey& key);
[[nodiscard]] JsonValue signed_export_manifest_to_json(const SignedExportManifest& value);
/// Strict; the signature's key_id and alg must equal the manifest's. Verifies no signature.
[[nodiscard]] Result<SignedExportManifest> decode_signed_export_manifest(const JsonValue& value);

/// The signature under policy v1, by a trusted key with the purpose export_signing. `trust` never
/// comes from the bundle. Subject "export:<export_id>".
[[nodiscard]] Result<VerificationItem> verify_export_signature(const SignedExportManifest& value,
                                                               const VerificationPolicy& policy,
                                                               const KeyRegistry& trust,
                                                               const SignatureContext& context);

}  // namespace agentforge::evidence::exports
