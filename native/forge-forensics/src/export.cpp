#include "agentforge/forensics/export.hpp"

#include <algorithm>
#include <cstdint>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

#include "agentforge/evidence/access/case_scope.hpp"
#include "agentforge/evidence/access/errors.hpp"
#include "agentforge/evidence/access/scope_registration.hpp"
#include "agentforge/evidence/canonical.hpp"
#include "agentforge/evidence/encoding.hpp"
#include "agentforge/evidence/hash.hpp"
#include "agentforge/evidence/ids.hpp"
#include "agentforge/forensics/custody.hpp"
#include "agentforge/forensics/ids.hpp"
#include "agentforge/forensics/object_store.hpp"
#include "agentforge/forensics/release.hpp"
#include "directories.hpp"
#include "export_files.hpp"
#include "export_plan.hpp"

namespace agentforge::forensics {
namespace {

namespace access = evidence::access;
namespace exports = evidence::exports;
using access::AccessErrorCode;
using evidence::JsonValue;

constexpr std::string_view kCaseIdPrefix = "case";

[[nodiscard]] VaultResult<void> check_request(const ExportRequest& request) {
  const bool valid =
      evidence::parse_id(kCaseIdPrefix, request.case_id) && !request.reason.empty() &&
      is_valid_reason(request.reason) &&
      (request.approval_id.empty() || is_approval_id(request.approval_id)) &&
      std::ranges::all_of(request.evidence_ids, [](const std::string& evidence_id) {
        return evidence::parse_id(evidence::kEvidenceIdPrefix, evidence_id).has_value();
      });
  return valid ? VaultResult<void>::success()
               : vault_fail<void>(VaultErrorCode::invalid_argument,
                                  "an export names a case, records and a reason");
}

/// Where the bundle goes, or why not there.
[[nodiscard]] VaultResult<std::string> choose_directory(const Vault& vault,
                                                        const std::string& stated) {
  using Chosen = VaultResult<std::string>;
  auto& files = vault.files();
  auto directory = settle_path(files, stated);
  if (!directory) {
    return directory;
  }
  const auto status = files.status(directory.value());
  if (!status) {
    return Chosen::failure(status.error());
  }
  if (status.value().exists) {
    return vault_fail<std::string>(VaultErrorCode::already_exists,
                                   "an export makes its own directory: " + directory.value());
  }
  if (auto outside = refuse_git_checkout(files, parent_of(directory.value())); !outside) {
    return Chosen::failure(outside.error());
  }
  for (const auto& own : {vault.layout().root(), vault.config().keystore_directory,
                          vault.config().anchor_directory}) {
    if (directories_overlap(directory.value(), own)) {
      return vault_fail<std::string>(VaultErrorCode::unsafe_path,
                                     "an export does not go into a directory of the vault");
    }
  }
  return directory;
}

/// Puts one file in its place. Its name is durable only when the directory is.
[[nodiscard]] VaultResult<void> write_file(VaultFileSystem& files, const std::string& path,
                                           std::string_view content) {
  auto file = files.create_file(path);
  if (!file) {
    return VaultResult<void>::failure(file.error());
  }
  if (auto written = file.value()->append(evidence::as_bytes(content)); !written) {
    return written;
  }
  return file.value()->sync();
}

[[nodiscard]] VaultResult<void> write_bundle(VaultFileSystem& files, const std::string& directory,
                                             const std::vector<BundleFile>& bundle,
                                             std::string_view manifest) {
  if (auto created = files.create_directory(directory); !created) {
    return created;
  }
  if (auto synced = files.sync_directory(parent_of(directory)); !synced) {
    return synced;
  }
  const auto acquired = join_path(directory, kAcquiredDirectory);
  const bool has_acquired = std::ranges::any_of(bundle, [](const BundleFile& file) {
    return file.entry.path.starts_with(kAcquiredDirectory);
  });
  if (has_acquired) {
    if (auto created = files.create_directory(acquired); !created) {
      return created;
    }
  }
  for (const auto& file : bundle) {
    if (auto written = write_file(files, join_path(directory, file.entry.path), file.content);
        !written) {
      return written;
    }
  }
  if (has_acquired) {
    if (auto synced = files.sync_directory(acquired); !synced) {
      return synced;
    }
  }
  if (auto synced = files.sync_directory(directory); !synced) {
    return synced;
  }
  return write_new_file(files, directory, std::string(kManifestName), evidence::as_bytes(manifest));
}

/// One export from its checks to its outcome. The tenant's lock is held for its whole life.
class ExportCall {
 public:
  using Outcome = VaultResult<ExportOutcome>;

  ExportCall(TenantStore& store, const ExportRequest& request, const Actor& actor,
             const ExportLimits& limits)
      : store_(&store), request_(&request), actor_(&actor), limits_(&limits) {}

  [[nodiscard]] Outcome run(std::string directory) {
    outcome_.directory = std::move(directory);
    auto export_id = new_id(*store_->vault().sources().ids, kExportIdPrefix);
    if (!export_id) {
      return Outcome::failure(export_id.error());
    }
    outcome_.export_id = std::move(export_id).value();

    of_case_ = store_->custody().state().find_case(request_->case_id);
    if (of_case_ == nullptr) {
      return reject();
    }
    // The development tool states no scope of its own: it means the registered one.
    const auto& last = of_case_->registered.versions.back();
    if (const auto check =
            access::check_request_scope(&of_case_->registered, store_->tenant_id(), last.version,
                                        last.digest, of_case_->scope().purpose);
        check.refusal.has_value()) {
      return refuse(check.refusal->code);
    }
    const auto records = choose_records(*store_, *of_case_, request_->mode, request_->evidence_ids);
    if (!records) {
      return Outcome::failure(records.error());
    }
    const auto& chosen = records.value();
    if (!chosen.has_value() || store_->ledger().log().head().position == 0) {
      return refuse(AccessErrorCode::not_found);
    }
    // A reader trusts the ledger as far as a checkpoint reaches.
    if (store_->ledger().state().uncovered_since().has_value()) {
      if (auto written = store_->write_checkpoint(now()); !written) {
        return Outcome::failure(written.error());
      }
    }
    auto contents = build_contents(*chosen, limits_->bundle_bytes);
    if (!contents) {
      return Outcome::failure(contents.error());
    }
    const auto& bundle = contents.value();
    if (!bundle.has_value()) {
      return refuse(AccessErrorCode::limit_exceeded);
    }
    outcome_.evidence_count = chosen->record_count();
    outcome_.batch_count = chosen->batches.size();
    return release(*bundle);
  }

 private:
  [[nodiscard]] evidence::UtcTime now() const { return store_->vault().sources().clock->now_utc(); }

  // ---- Records --------------------------------------------------------------------------------

  [[nodiscard]] CustodyEntry entry_of(std::string_view action) const {
    CustodyEntry entry;
    entry.action = action;
    entry.actor = *actor_;
    entry.case_id = request_->case_id;
    entry.purpose = of_case_->scope().purpose;
    entry.reason = request_->reason;
    entry.approval_id = request_->approval_id;
    return entry;
  }
  [[nodiscard]] CustodyEntry export_entry(std::string_view phase, JsonValue manifest_hash) const {
    auto entry = entry_of("export");
    entry.phase = phase;
    entry.details = JsonValue::object({{"export_id", outcome_.export_id},
                                       {"mode", exports::to_string(request_->mode)},
                                       {"manifest_hash", std::move(manifest_hash)}});
    return entry;
  }

  [[nodiscard]] Outcome refuse(AccessErrorCode code) {
    auto entry = export_entry("release_refused", nullptr);
    entry.outcome_code = to_string(code);
    const auto stored = store_->custody().append({std::move(entry)});
    if (!stored) {
      return Outcome::failure(stored.error());
    }
    outcome_.refusal = to_string(code);
    outcome_.custody_id = custody_id_of(stored.value().front().entry);
    return Outcome::success(std::move(outcome_));
  }
  /// Of a case the tenant does not have there is no custody.
  [[nodiscard]] Outcome reject() {
    Refusal entry;
    entry.channel = kAccessChannel;
    entry.reason = to_string(AccessErrorCode::case_not_registered);
    entry.detail = "an export of no such case";
    if (const auto recorded = store_->rejections().record(entry, now()); !recorded) {
      store_->note_rejections_problem(recorded.error());  // The refusal stands all the same.
    }
    outcome_.refusal = entry.reason;
    return Outcome::success(std::move(outcome_));
  }

  // ---- The bundle -----------------------------------------------------------------------------

  [[nodiscard]] exports::ExportManifest manifest_of(const BundleContents& contents) const {
    const auto& vault = store_->vault();
    const auto& last = of_case_->registered.versions.back();
    exports::ExportManifest manifest;
    manifest.export_id = outcome_.export_id;
    manifest.vault_id = vault.config().vault_id;
    manifest.tenant_id = store_->tenant_id();
    manifest.case_id = request_->case_id;
    manifest.scope_version = last.version;
    manifest.scope_digest = last.digest;
    manifest.purpose = of_case_->scope().purpose;
    manifest.reason = request_->reason;
    if (!request_->approval_id.empty()) {
      manifest.approval_id = request_->approval_id;
    }
    manifest.actor = {.type = std::string(to_string(actor_->type)),
                      .id = actor_->id,
                      .authentication = actor_->authentication};
    manifest.mode = request_->mode;
    manifest.selection = request_->evidence_ids.empty()
                             ? exports::ExportSelection::whole_case
                             : exports::ExportSelection::selected_records;
    manifest.redaction_policy = contents.redaction_policy;
    manifest.created_at_utc = now();
    manifest.tool_name = vault.tool().name;
    manifest.tool_version = vault.tool().version;
    manifest.evidence_count = outcome_.evidence_count;
    manifest.batch_count = outcome_.batch_count;
    manifest.withheld = contents.withheld;
    manifest.evidence_excerpt = contents.excerpts.evidence;
    manifest.custody_excerpt = contents.excerpts.custody;
    for (const auto& file : contents.files) {
      manifest.files.push_back(file.entry);
    }
    manifest.key_id = vault.keys().exports.key_id;
    manifest.alg = evidence::kAlgEd25519;
    // In either mode the custody records and the manifest's own names are as they were given, and
    // the manifest says so in a form that a program can read.
    const auto parts = exports::parts_not_redacted();
    manifest.not_redacted.assign(parts.begin(), parts.end());
    manifest.schema_minor = exports::kExportManifestMinor;
    return manifest;
  }

  /// The custody records first. When they are durable, the bundle may leave the vault.
  [[nodiscard]] Outcome release(const BundleContents& contents) {
    const auto failed = [](const evidence::Error& error) {
      return Outcome::failure(
          vault_error(VaultErrorCode::internal_error, "the export manifest", error));
    };
    const auto signed_manifest = exports::sign_export_manifest(
        manifest_of(contents), store_->vault().keys().exports.private_key);
    if (!signed_manifest) {
      return failed(signed_manifest.error());
    }
    const auto hash = exports::export_manifest_hash(signed_manifest.value().manifest);
    if (!hash) {
      return failed(hash.error());
    }
    outcome_.manifest_hash = hash.value();
    auto document =
        evidence::canonicalize(exports::signed_export_manifest_to_json(signed_manifest.value()));
    if (!document) {
      return failed(document.error());
    }

    std::vector<CustodyEntry> entries;
    if (contents.derived.has_value()) {
      auto derived = entry_of("derivative_creation");
      derived.evidence_count = outcome_.evidence_count;
      derived.object_hashes = {contents.derived->file_hash};
      derived.details = JsonValue::object({{"transformation", contents.derived->transformation},
                                           {"export_id", outcome_.export_id}});
      entries.push_back(std::move(derived));
    }
    auto attempt = export_entry("release_attempted", hash.value().to_string());
    attempt.evidence_count = outcome_.evidence_count;
    attempt.object_hashes = contents.originals;
    std::ranges::sort(attempt.object_hashes);
    entries.push_back(std::move(attempt));
    const auto stored = store_->custody().append(entries);
    if (!stored) {
      return Outcome::failure(stored.error());
    }
    const auto& released = stored.value().back().entry;
    outcome_.custody_id = custody_id_of(released);

    const auto written = write_bundle(store_->vault().files(), outcome_.directory, contents.files,
                                      std::move(document).value() + "\n");
    if (!written) {
      auto error = written.error();
      error.detail = "the bundle in " + outcome_.directory + " is not complete: " + error.detail;
      if (const auto recorded = record_outcome(*store_, released.position, kReleaseFailed,
                                               to_string(error.code), *actor_);
          !recorded) {
        error.detail += "; and its custody record: " + recorded.error().detail;
      }
      return Outcome::failure(std::move(error));
    }
    if (const auto recorded =
            record_outcome(*store_, released.position, kReleaseCompleted, "ok", *actor_);
        !recorded) {
      return Outcome::failure(recorded.error());
    }
    return Outcome::success(std::move(outcome_));
  }

  TenantStore* store_;
  const ExportRequest* request_;
  const Actor* actor_;
  const ExportLimits* limits_;
  const CaseRecord* of_case_ = nullptr;
  ExportOutcome outcome_;
};

}  // namespace

VaultResult<ExportOutcome> export_case(TenantStore& store, const ExportRequest& request,
                                       const Actor& actor, const ExportLimits& limits) {
  using Outcome = VaultResult<ExportOutcome>;
  if (auto valid = check_request(request); !valid) {
    return Outcome::failure(valid.error());
  }
  auto directory = choose_directory(store.vault(), request.directory);
  if (!directory) {
    return Outcome::failure(directory.error());
  }
  const auto lock = store.lock_current();
  if (!lock) {
    return Outcome::failure(lock.error());
  }
  // What another process wrote may be readable and not durable yet.
  if (auto synced = store.ledger().sync(); !synced) {
    return Outcome::failure(synced.error());
  }
  if (auto synced = store.custody().sync(); !synced) {
    return Outcome::failure(synced.error());
  }
  return ExportCall(store, request, actor, limits).run(std::move(directory).value());
}

}  // namespace agentforge::forensics
