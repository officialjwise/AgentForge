#pragma once

#include <functional>
#include <map>
#include <optional>
#include <string>
#include <string_view>
#include <vector>

#include "agentforge/evidence/manifest.hpp"
#include "agentforge/evidence/source_record.hpp"
#include "checkpoints.hpp"
#include "examination.hpp"
#include "logs.hpp"

namespace agentforge::forensics::verifier {

/// Why a manifest withholds an original: some records of its batch do not belong to the export.
inline constexpr std::string_view kPartlyOutsideExport = "partly_outside_export";

/// Everything the bundle says about one batch.
struct BatchView {
  /// Unset for an unsigned batch.
  const evidence::SignedManifest* manifest = nullptr;
  /// What the evidence ledger shows of it. Null where its entry is elided or missing.
  const AcceptedBatch* accepted = nullptr;
  const CommittedBatch* committed = nullptr;
  /// The signature of the manifest and the owner of its key are good.
  bool is_authentic = false;
  bool has_original = false;
  /// Why the original is not in the bundle, by the export manifest. Empty when it does not say.
  std::string withheld;
  /// The records of the original, in the order of the batch.
  std::vector<evidence::SourceRecord> records;
};
using BatchViews = std::map<std::string, BatchView, std::less<>>;

/// Joins the manifests, the ledger, the custody records and the original bytes of every batch.
[[nodiscard]] BatchViews check_batches(const Examination& examination, const EvidenceLog& log,
                                       const CustodyLog& custody, const Checkpoints& checkpoints);

/// The manifests that a trusted collector signed, each once.
[[nodiscard]] std::vector<evidence::SignedManifest> authentic_manifests(
    const Examination& examination, const EvidenceLog& log, const Checkpoints& checkpoints);

[[nodiscard]] std::string batch_subject(std::string_view batch_id);

}  // namespace agentforge::forensics::verifier
