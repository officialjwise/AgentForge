#include "export_files.hpp"

#include <algorithm>
#include <cstddef>
#include <cstdint>
#include <iterator>
#include <optional>
#include <set>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

#include "agentforge/evidence/access/case_scope.hpp"
#include "agentforge/evidence/canonical.hpp"
#include "agentforge/evidence/encoding.hpp"
#include "agentforge/evidence/ids.hpp"
#include "agentforge/evidence/keys.hpp"
#include "agentforge/evidence/manifest.hpp"
#include "agentforge/evidence/merkle.hpp"
#include "agentforge/evidence/source_record.hpp"
#include "agentforge/forensics/envelope_builder.hpp"
#include "agentforge/forensics/ids.hpp"
#include "agentforge/forensics/object_store.hpp"
#include "agentforge/forensics/placement.hpp"
#include "export_redaction.hpp"
#include "merkle_paths.hpp"

namespace agentforge::forensics {
namespace {

constexpr std::string_view kAcquiredObject = "acquired_object";

namespace exports = evidence::exports;
using evidence::JsonValue;
using evidence::Sha256Digest;

[[nodiscard]] VaultResult<void> pass_on(const VaultError& error) {
  return VaultResult<void>::failure(error);
}
[[nodiscard]] VaultResult<void> own_mistake(std::string_view what, const evidence::Error& error) {
  return pass_on(vault_error(VaultErrorCode::internal_error, what, error));
}

[[nodiscard]] std::string text_of(const JsonValue& object, std::string_view name) {
  const auto* member = object.find(name);
  const auto* text = member == nullptr ? nullptr : member->if_string();
  return text == nullptr ? std::string() : *text;
}

/// The one path of a file with this role.
[[nodiscard]] std::string path_of(std::string_view role, const Sha256Digest& hash) {
  if (role == kAcquiredObject) {
    return std::string(kAcquiredDirectory) + "/" + evidence::to_hex(hash.bytes);
  }
  const auto roles = exports::file_roles();
  const auto found = std::ranges::find(roles, role, &exports::FileRole::name);
  return found == roles.end() ? std::string() : std::string(found->path);
}

class BundleBuilder {
 public:
  BundleBuilder(const ExportedRecords& records, std::uint64_t room)
      : records_(&records), store_(records.store), room_(room) {}

  [[nodiscard]] VaultResult<void> build() {
    if (records_->mode == exports::ExportMode::redacted) {
      if (auto prepared = prepare_redaction(); !prepared) {
        return prepared;
      }
    }
    for (const auto& exported : records_->batches) {
      if (auto added = add_batch(exported); !added || is_too_large()) {
        return added;
      }
    }
    if (auto added =
            add_line(evidence::access::case_scope_to_json(records_->of_case->scope()), case_scope_);
        !added) {
      return added;
    }
    if (auto added = add_keys(); !added) {
      return added;
    }
    auto excerpts = write_excerpts(*records_, {.evidence = &evidence_ledger_,
                                               .custody = &custody_ledger_,
                                               .checkpoints = &checkpoints_,
                                               .receipts = &receipts_});
    if (!excerpts) {
      return pass_on(excerpts.error());
    }
    contents_.excerpts = std::move(excerpts).value();
    return is_too_large() ? VaultResult<void>::success() : close();
  }
  [[nodiscard]] bool is_too_large() const {
    return room_ == 0 || contents_.originals.size() > kMaxOriginals ||
           withheld_count_ > kMaxWithheld;
  }
  [[nodiscard]] BundleContents take() && { return std::move(contents_); }

 private:
  /// Everything but the bytes of a batch is lines of canonical JSON.
  [[nodiscard]] static VaultResult<void> add_line(const JsonValue& value, LineSink& lines) {
    const auto text = evidence::canonicalize(value);
    if (!text) {
      return own_mistake("a line of the bundle", text.error());
    }
    lines.add(text.value());
    return VaultResult<void>::success();
  }

  [[nodiscard]] VaultResult<void> prepare_redaction() {
    auto redaction = ExportRedaction::create();
    if (!redaction) {
      return pass_on(redaction.error());
    }
    auto ids = consecutive_ids(*store_->vault().sources().ids, evidence::kEvidenceIdPrefix,
                               store_->ledger().state().last_evidence_id(),
                               static_cast<std::size_t>(records_->record_count()));
    if (!ids) {
      return pass_on(ids.error());
    }
    derived_ids_ = std::move(ids).value();
    contents_.redaction_policy = redaction.value().policy();
    redaction_ = std::move(redaction).value();
    return VaultResult<void>::success();
  }

  [[nodiscard]] VaultResult<void> add_batch(const ExportedBatch& exported) {
    const auto derived = read_held(store_->derived(), *exported.batch);
    if (!derived) {
      return pass_on(derived.error());
    }
    const auto& batch = derived.value();
    if (const auto& manifest = batch.manifest; manifest.has_value()) {
      if (auto added = add_proofs(exported, batch, *manifest); !added) {
        return added;
      }
    }
    if (const auto& redaction = redaction_; redaction.has_value()) {
      return add_redacted(exported, batch, *redaction);
    }
    const bool has_original = records_->has_original(exported);
    for (const auto leaf : exported.leaves) {
      const auto& record = batch.records[leaf];
      if (auto added = add_line(record.envelope, envelopes_); !added) {
        return added;
      }
      if (has_original) {
        continue;
      }
      const auto source = source_record_of(record);
      if (!source) {
        return pass_on(source.error());
      }
      if (auto added = add_line(evidence::source_record_to_json(source.value()), source_records_);
          !added) {
        return added;
      }
    }
    if (has_original) {
      return add_original(*exported.batch);
    }
    withhold(exported.batch->disposed() ? "original_disposed" : "partly_outside_export",
             batch.batch_id);
    return VaultResult<void>::success();
  }

  /// The signed manifest of a batch, and for each exported record the proof that it is in it.
  [[nodiscard]] VaultResult<void> add_proofs(const ExportedBatch& exported,
                                             const DerivedBatch& batch,
                                             const evidence::SignedManifest& manifest) {
    signing_keys_.insert(manifest.manifest.key_id);
    if (auto added = add_line(evidence::signed_manifest_to_json(manifest), manifests_); !added) {
      return added;
    }
    std::vector<Sha256Digest> hashes;
    hashes.reserve(batch.records.size());
    for (const auto& record : batch.records) {
      const auto hash = evidence::parse_hash_string(text_of(record.envelope, "content_hash"));
      if (!hash) {
        return own_mistake("content_hash", hash.error());
      }
      hashes.push_back(hash.value());
    }
    const auto paths = MerklePaths::build(hashes);
    if (!paths) {
      return own_mistake("the Merkle tree of a batch", paths.error());
    }
    for (const auto leaf : exported.leaves) {
      const auto line = JsonValue::object(
          {{"proof_line_version", "1"},
           {"evidence_id", text_of(batch.records[leaf].envelope, "evidence_id")},
           {"batch_id", batch.batch_id},
           {"proof", evidence::inclusion_proof_to_json(paths.value().proof(leaf))}});
      if (auto added = add_line(line, proofs_); !added) {
        return added;
      }
    }
    return VaultResult<void>::success();
  }

  [[nodiscard]] VaultResult<void> add_redacted(const ExportedBatch& exported,
                                               const DerivedBatch& batch,
                                               const ExportRedaction& redaction) {
    for (const auto leaf : exported.leaves) {
      const auto derived =
          redaction.derive(batch.records[leaf].envelope, derived_ids_[next_derived_++]);
      if (!derived) {
        return pass_on(derived.error());
      }
      if (auto added = add_line(derived.value(), envelopes_); !added) {
        return added;
      }
    }
    return VaultResult<void>::success();
  }

  [[nodiscard]] VaultResult<void> add_original(const HeldBatch& batch) {
    contents_.originals.push_back(batch.acquired.hash);
    if (batch.acquired.bytes >= room_) {
      room_ = 0;
      return VaultResult<void>::success();
    }
    room_ -= batch.acquired.bytes;
    const auto bytes =
        store_->acquired().get(batch.acquired.hash, static_cast<std::size_t>(batch.acquired.bytes));
    if (!bytes) {
      return pass_on(bytes.error());
    }
    return add_file(kAcquiredObject, std::string(bytes.value().begin(), bytes.value().end()));
  }
  void withhold(std::string_view reason, const std::string& batch_id) {
    auto& withheld = contents_.withheld;
    auto place = std::ranges::lower_bound(withheld, reason, {}, &exports::WithheldBatches::reason);
    if (place == withheld.end() || place->reason != reason) {
      place = withheld.insert(place,
                              {.reason = std::string(reason), .batch_count = 0, .batch_ids = {}});
    }
    ++place->batch_count;
    auto& ids = place->batch_ids;
    ids.insert(std::ranges::lower_bound(ids, batch_id), batch_id);
    ++withheld_count_;
  }

  /// The keys behind every signature in the bundle, for information. Those of the vault may have
  /// been replaced since a checkpoint was signed, so all of them.
  [[nodiscard]] VaultResult<void> add_keys() {
    for (const auto& [key_id, record] : store_->vault().registry().state().keys()) {
      if (record.owner_type != evidence::KeyOwnerType::vault && !signing_keys_.contains(key_id)) {
        continue;
      }
      if (auto added = add_line(evidence::key_record_to_json(record), keys_); !added) {
        return added;
      }
    }
    return VaultResult<void>::success();
  }

  [[nodiscard]] VaultResult<void> add_file(std::string_view role, std::string content) {
    const auto hash = object_hash(evidence::as_bytes(content));
    if (!hash) {
      return pass_on(hash.error());
    }
    contents_.files.push_back({.entry = {.path = path_of(role, hash.value()),
                                         .role = std::string(role),
                                         .bytes = content.size(),
                                         .file_hash = hash.value()},
                               .content = std::move(content)});
    return VaultResult<void>::success();
  }
  /// The files of lines. One that has none is not in the bundle.
  [[nodiscard]] VaultResult<void> close() {
    const bool is_redacted = redaction_.has_value();
    for (const auto& [role, lines] : std::vector<std::pair<std::string_view, LineSink*>>{
             {"case_scope", &case_scope_},
             {"evidence_ledger", &evidence_ledger_},
             {"custody_ledger", &custody_ledger_},
             {"checkpoints", &checkpoints_},
             {"anchor_receipts", &receipts_},
             {"key_records", &keys_},
             {"batch_manifests", &manifests_},
             {"inclusion_proofs", &proofs_},
             {is_redacted ? "redacted_envelopes" : "envelopes", &envelopes_},
             {"source_records", &source_records_}}) {
      if (lines->text().empty()) {
        continue;
      }
      if (auto added = add_file(role, std::move(*lines).take()); !added) {
        return added;
      }
      if (is_redacted && lines == &envelopes_) {
        contents_.derived = {.file_hash = contents_.files.back().entry.file_hash,
                             .transformation = redaction_->transformation()};
      }
    }
    std::ranges::sort(contents_.files, {},
                      [](const BundleFile& file) -> const std::string& { return file.entry.path; });
    return VaultResult<void>::success();
  }

  const ExportedRecords* records_;
  TenantStore* store_;
  std::uint64_t room_;
  BundleContents contents_;
  std::size_t withheld_count_ = 0;
  std::optional<ExportRedaction> redaction_;
  std::vector<std::string> derived_ids_;
  std::size_t next_derived_ = 0;
  std::set<std::string, std::less<>> signing_keys_;
  LineSink case_scope_{room_};
  LineSink evidence_ledger_{room_};
  LineSink custody_ledger_{room_};
  LineSink checkpoints_{room_};
  LineSink receipts_{room_};
  LineSink keys_{room_};
  LineSink manifests_{room_};
  LineSink proofs_{room_};
  LineSink envelopes_{room_};
  LineSink source_records_{room_};
};

}  // namespace

VaultResult<std::optional<BundleContents>> build_contents(const ExportedRecords& records,
                                                          std::uint64_t room) {
  using Built = VaultResult<std::optional<BundleContents>>;
  BundleBuilder builder(records, room);
  if (auto built = builder.build(); !built) {
    return Built::failure(built.error());
  }
  return builder.is_too_large() ? Built::success(std::nullopt)
                                : Built::success(std::move(builder).take());
}

}  // namespace agentforge::forensics
