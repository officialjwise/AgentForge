#pragma once

#include <optional>
#include <string>
#include <string_view>
#include <vector>

#include "agentforge/evidence/access/case_scope.hpp"
#include "agentforge/evidence/checkpoint.hpp"
#include "agentforge/evidence/exports/export_manifest.hpp"
#include "agentforge/evidence/json.hpp"
#include "agentforge/evidence/keys.hpp"
#include "agentforge/evidence/manifest.hpp"
#include "agentforge/evidence/merkle.hpp"
#include "agentforge/evidence/source_record.hpp"
#include "agentforge/forensics/bundle/bundle.hpp"
#include "contracts.hpp"
#include "findings.hpp"

namespace agentforge::forensics::verifier {

/// A line of inclusion-proofs.jsonl.
struct ProofLine {
  std::string evidence_id;
  std::string batch_id;
  evidence::InclusionProof proof;
};

/// The bytes of a batch as the vault received them.
struct Original {
  evidence::Sha256Digest hash;
  std::string_view bytes;
};

/// A bundle, decoded. A part that could not be read is missing here and has a failed item.
struct Contents {
  evidence::exports::SignedExportManifest manifest;
  std::optional<evidence::access::CaseScope> scope;
  /// Lines of the two logs, views into the bundle.
  std::vector<std::string_view> evidence_log;
  std::vector<std::string_view> custody_log;
  std::vector<evidence::SignedCheckpoint> checkpoints;
  std::vector<evidence::AnchorReceipt> receipts;
  std::vector<evidence::KeyRecord> key_records;
  std::vector<evidence::SignedManifest> batch_manifests;
  std::vector<ProofLine> proofs;
  /// Original envelopes in a full bundle, derived ones in a redacted one.
  std::vector<evidence::JsonValue> envelopes;
  std::vector<evidence::SourceRecord> source_records;
  std::vector<Original> originals;

  [[nodiscard]] const evidence::exports::ExportManifest& stated() const {
    return manifest.manifest;
  }
  [[nodiscard]] bool is_redacted() const {
    return stated().mode == evidence::exports::ExportMode::redacted;
  }
  [[nodiscard]] std::string subject() const { return "export:" + stated().export_id; }
};

/// Compares the directory with its signed list and decodes every file. nullopt: there is no
/// manifest to start from, and the findings say why.
[[nodiscard]] std::optional<Contents> read_contents(const bundle::Bundle& bundle,
                                                    const Contracts& contracts, Findings& findings);

/// The records of a signed batch as the vault received it: the first line holds the signed
/// manifest, every other one a source record.
struct SignedOriginal {
  evidence::SignedManifest manifest;
  std::vector<evidence::SourceRecord> records;
};
/// nullopt when the bytes are no such document.
[[nodiscard]] std::optional<SignedOriginal> read_signed_original(std::string_view bytes);

}  // namespace agentforge::forensics::verifier
