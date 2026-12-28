#include "agentforge/forensics/verification.hpp"

#include <algorithm>
#include <map>
#include <optional>
#include <string_view>
#include <utility>

#include "agentforge/evidence/canonical.hpp"
#include "agentforge/evidence/encoding.hpp"
#include "agentforge/evidence/envelope.hpp"
#include "agentforge/evidence/manifest.hpp"
#include "agentforge/evidence/signature.hpp"
#include "agentforge/evidence/source_record.hpp"
#include "agentforge/forensics/custody.hpp"
#include "agentforge/forensics/object_store.hpp"
#include "agentforge/forensics/placement.hpp"
#include "agentforge/forensics/submission.hpp"

namespace agentforge::forensics {
namespace {

using evidence::JsonValue;
using evidence::Sha256Digest;
using evidence::Verdict;

[[nodiscard]] std::string_view text_of(const JsonValue& body, std::string_view name) {
  const auto* member = body.find(name);
  const auto* text = member == nullptr ? nullptr : member->if_string();
  return text == nullptr ? std::string_view() : std::string_view(*text);
}

[[nodiscard]] std::string as_text(const Bytes& bytes) { return {bytes.begin(), bytes.end()}; }

/// Is this an answer about the object, and not a failure to read it?
[[nodiscard]] bool says_altered(const VaultError& error) {
  return error.code == VaultErrorCode::log_corrupt || error.code == VaultErrorCode::not_found;
}

class ObjectCheck {
 public:
  explicit ObjectCheck(TenantStore& store)
      : store_(&store),
        batches_(store.ledger().state().batches().size()),
        arrivals_(store.ledger().state().acquisitions().size()) {}

  /// Checks one more batch, or one more arrival that became none. false: nothing was left of what
  /// the ledger held at the beginning.
  [[nodiscard]] VaultResult<bool> step() {
    const auto& ledger = store_->ledger().state();
    if (next_batch_ < batches_) {
      const auto checked = check_batch(ledger.batches()[next_batch_++]);
      return checked ? VaultResult<bool>::success(true)
                     : VaultResult<bool>::failure(checked.error());
    }
    // What arrived and became no batch of its own: statements of a loss, and ranges sent again in
    // other batches.
    while (next_arrival_ < arrivals_) {
      const auto& arrived = ledger.acquisitions()[next_arrival_++];
      if (ledger.batch(arrived.batch_id) != nullptr) {
        continue;
      }
      const auto size = ledger.named_objects().find(arrived.object);
      const StoredObject object{.hash = arrived.object,
                                .bytes = size == ledger.named_objects().end() ? 0 : size->second};
      const auto read = read_original(arrived.batch_id, object);
      return read ? VaultResult<bool>::success(true) : VaultResult<bool>::failure(read.error());
    }
    return VaultResult<bool>::success(false);
  }
  /// What the steps so far found.
  [[nodiscard]] const ObjectReport& report() const noexcept { return report_; }

 private:
  void problem(const std::string& batch_id, std::string what) {
    ++report_.problem_count;
    if (report_.problems.size() < kMaxListedProblems) {
      report_.problems.push_back({.batch_id = batch_id, .what = std::move(what)});
    }
  }

  /// Empty when the bytes are not those that arrived; the report then says so.
  [[nodiscard]] VaultResult<std::string> read_original(const std::string& batch_id,
                                                       const StoredObject& object) {
    const auto bytes = store_->acquired().get(object.hash, object.bytes);
    if (!bytes) {
      if (!says_altered(bytes.error())) {
        return VaultResult<std::string>::failure(bytes.error());
      }
      problem(batch_id, "the original is missing or its bytes were changed");
      return VaultResult<std::string>::success({});
    }
    ++report_.originals;
    report_.bytes += bytes.value().size();
    return VaultResult<std::string>::success(as_text(bytes.value()));
  }

  [[nodiscard]] VaultResult<void> check_batch(const HeldBatch& batch) {
    using Checked = VaultResult<void>;
    std::string original;
    if (batch.disposed()) {
      ++report_.disposed;
    } else {
      auto read = read_original(batch.batch_id, batch.acquired);
      if (!read) {
        return Checked::failure(read.error());
      }
      original = std::move(read).value();
    }
    const auto stored = read_held(store_->derived(), batch);
    if (!stored) {
      if (!says_altered(stored.error())) {
        return Checked::failure(stored.error());
      }
      problem(batch.batch_id, "the envelopes are missing or their bytes were changed");
      return Checked::success();
    }
    report_.bytes += batch.envelopes.bytes;
    if (auto checked = check_envelopes(batch, stored.value()); !checked) {
      return checked;
    }
    if (!batch.manifest_hash.has_value()) {
      ++report_.unsigned_batches;
      return Checked::success();
    }
    return check_signed(batch, stored.value(), original);
  }

  /// Each envelope against its own entry in the ledger.
  [[nodiscard]] VaultResult<void> check_envelopes(const HeldBatch& batch,
                                                  const DerivedBatch& stored) {
    const auto entries = store_->ledger().log().read_run(batch.first_ref, batch.last_ref);
    if (!entries) {
      return VaultResult<void>::failure(entries.error());
    }
    // Annotations can stand between two references.
    std::vector<const JsonValue*> references;
    for (const auto& entry : entries.value()) {
      if (text_of(entry.body, "entry_type") == "envelope_ref") {
        references.push_back(&entry.body);
      }
    }
    if (references.size() != stored.records.size()) {
      problem(batch.batch_id, "the ledger has another number of envelopes");
      return VaultResult<void>::success();
    }
    std::uint64_t matching = 0;
    for (std::size_t index = 0; index < references.size(); ++index) {
      matching += agrees(*references[index], stored.records[index]) ? 1U : 0U;
    }
    report_.envelopes += matching;
    if (matching != references.size()) {
      problem(batch.batch_id, std::to_string(references.size() - matching) +
                                  " envelopes are not those the ledger names");
    }
    return VaultResult<void>::success();
  }

  [[nodiscard]] static bool agrees(const JsonValue& reference, const StoredRecord& stored) {
    const auto envelope = evidence::envelope_hash(stored.envelope);
    const auto record = source_record_of(stored);
    const auto content = record ? evidence::source_record_hash(record.value())
                                : evidence::Result<Sha256Digest>::failure({});
    return envelope && content &&
           envelope.value().to_string() == text_of(reference, "envelope_hash") &&
           content.value().to_string() == text_of(reference, "content_hash") &&
           text_of(stored.envelope, "evidence_id") == text_of(reference, "evidence_id");
  }

  /// The signature and the Merkle root, over what is stored now.
  [[nodiscard]] VaultResult<void> check_signed(const HeldBatch& batch, const DerivedBatch& stored,
                                               std::string& original) {
    const auto& kept = stored.manifest;
    if (!kept.has_value() || !names(*kept, batch)) {
      problem(batch.batch_id, "the stored manifest is not the one the ledger names");
      return VaultResult<void>::success();
    }
    if (!original.empty()) {
      const auto received = read_signed_batch(original);
      const auto* submission = std::get_if<Submission>(&received);
      if (submission == nullptr || !submission->manifest.has_value() ||
          !names(*submission->manifest, batch)) {
        problem(batch.batch_id, "the original does not hold the manifest the ledger names");
      }
    }
    const auto* key = store_->vault().registry().state().key(kept->manifest.key_id);
    const auto canonical = evidence::canonical_manifest(kept->manifest);
    const auto signature = evidence::from_base64url(kept->signature.value);
    if (key == nullptr || !canonical || !signature ||
        kept->signature.key_id != kept->manifest.key_id ||
        kept->signature.alg != kept->manifest.alg) {
      problem(batch.batch_id, "the signature cannot be checked: no such key, or not a signature");
      return VaultResult<void>::success();
    }
    const auto holds =
        evidence::verify_in_domain(key->public_key, evidence::SignatureTag::batch_manifest,
                                   canonical.value(), signature.value());
    if (!holds) {
      return vault_fail<void>(VaultErrorCode::internal_error, "the signature check");
    }
    if (!holds.value() || !root_holds(*kept, stored)) {
      problem(batch.batch_id, "the signature does not hold for the stored records");
      return VaultResult<void>::success();
    }
    ++report_.signatures;
    return VaultResult<void>::success();
  }

  [[nodiscard]] static bool names(const evidence::SignedManifest& manifest,
                                  const HeldBatch& batch) {
    const auto hash = evidence::manifest_hash(manifest.manifest);
    return hash && hash.value() == batch.manifest_hash;
  }

  /// Everything verify_batch checks beside the signature: the fields, the hashes, the chain and
  /// the Merkle root.
  [[nodiscard]] static bool root_holds(const evidence::SignedManifest& manifest,
                                       const DerivedBatch& stored) {
    std::vector<evidence::SourceRecord> records;
    records.reserve(stored.records.size());
    for (const auto& item : stored.records) {
      auto record = source_record_of(item);
      if (!record) {
        return false;
      }
      records.push_back(std::move(record).value());
    }
    const auto items = evidence::verify_batch(manifest, records, {}, {}, {});
    return items && std::ranges::none_of(items.value(), [](const auto& item) {
             return item.check != "signature" &&
                    item.status == evidence::VerificationStatus::failed;
           });
  }

  TenantStore* store_;
  std::size_t batches_;
  std::size_t arrivals_;
  std::size_t next_batch_ = 0;
  std::size_t next_arrival_ = 0;
  ObjectReport report_;
};

[[nodiscard]] VaultResult<void> all_steps(ObjectCheck& check) {
  for (;;) {
    const auto more = check.step();
    if (!more) {
      return VaultResult<void>::failure(more.error());
    }
    if (!more.value()) {
      return VaultResult<void>::success();
    }
  }
}

/// Does the error say something about the stored evidence, and what?
[[nodiscard]] std::optional<Verdict> verdict_of(const VaultError& error) {
  switch (error.code) {
    case VaultErrorCode::log_corrupt:
    case VaultErrorCode::log_truncated:
    case VaultErrorCode::log_changed:
    case VaultErrorCode::anchor_invalid:
    case VaultErrorCode::registry_invalid:
      return Verdict::fail;
    case VaultErrorCode::log_tail_damaged:
    case VaultErrorCode::recovery_needed:
      return Verdict::incomplete;
    default:
      return std::nullopt;
  }
}

[[nodiscard]] JsonValue describe(const LogHead& head) {
  return JsonValue::object({{"entries", evidence::to_decimal(head.position)},
                            {"entry_hash", head.entry_hash.to_string()}});
}

[[nodiscard]] JsonValue describe(const ObjectReport& objects) {
  evidence::JsonArray problems;
  for (const auto& problem : objects.problems) {
    problems.push_back(
        JsonValue::object({{"batch_id", problem.batch_id}, {"problem", problem.what}}));
  }
  return JsonValue::object({
      {"originals", evidence::to_decimal(objects.originals)},
      {"originals_disposed", evidence::to_decimal(objects.disposed)},
      {"envelopes", evidence::to_decimal(objects.envelopes)},
      {"signatures", evidence::to_decimal(objects.signatures)},
      {"unsigned_batches", evidence::to_decimal(objects.unsigned_batches)},
      {"bytes", evidence::to_decimal(objects.bytes)},
      {"problem_count", evidence::to_decimal(objects.problem_count)},
      {"problems", std::move(problems)},
  });
}

/// The logs of an open store, and how far a checkpoint outside the vault reaches.
void describe_logs(TenantStore& store, JsonValue& report) {
  const auto& ledger = store.ledger();
  report.set("logs",
             JsonValue::object({{"evidence", describe(ledger.log().head())},
                                {"custody", describe(store.custody().log().head())},
                                {"rejections", describe(store.rejections().log().head())}}));
  const auto& anchored = store.anchored();
  const auto covered = anchored.has_value() ? anchored->head().position : 0;
  report.set("anchored_entries", evidence::to_decimal(covered));
  report.set("entries_after_the_anchor",
             evidence::to_decimal(ledger.log().head().position - covered));
}

}  // namespace

VaultResult<ObjectReport> verify_objects(TenantStore& store) {
  ObjectCheck check(store);
  const auto checked = all_steps(check);
  return checked ? VaultResult<ObjectReport>::success(check.report())
                 : VaultResult<ObjectReport>::failure(checked.error());
}

namespace {

using Verified = VaultResult<TenantVerification>;

[[nodiscard]] JsonValue new_report(const Vault& vault, const std::string& tenant_id) {
  return JsonValue::object({
      {"report", "agentforge.vault_verification"},
      {"report_version", "1"},
      {"tool", JsonValue::object({{"name", vault.tool().name}, {"version", vault.tool().version}})},
      {"vault_id", vault.config().vault_id},
      {"tenant_id", tenant_id},
      {"began_at_utc", evidence::format_utc(vault.sources().clock->now_utc())},
      {"logs", JsonValue(nullptr)},
      {"anchored_entries", JsonValue(nullptr)},
      {"entries_after_the_anchor", JsonValue(nullptr)},
      {"objects", JsonValue(nullptr)},
      {"error", JsonValue(nullptr)},
  });
}

/// Takes over the report as it is.
[[nodiscard]] VaultResult<void> close_report(JsonValue& report, Verdict verdict,
                                             TenantVerification& result) {
  report.set("verdict", evidence::to_string(verdict));
  auto text = evidence::canonicalize(report);
  if (!text) {
    return VaultResult<void>::failure(
        vault_error(VaultErrorCode::internal_error, "report", text.error()));
  }
  result.verdict = verdict;
  result.report = std::move(text).value();
  return VaultResult<void>::success();
}

/// The verdict on what an open store holds, its report and its custody record. `objects` is null
/// when only the logs were verified. The caller holds the tenant's lock.
[[nodiscard]] Verified conclude(TenantStore& store, const ObjectReport* objects, const Actor& actor,
                                JsonValue report) {
  TenantVerification result;
  auto verdict = Verdict::pass;
  if (objects != nullptr) {
    report.set("objects", describe(*objects));
    verdict = objects->verified() ? Verdict::pass : Verdict::fail;
  }
  if (auto finished = close_report(report, verdict, result); !finished) {
    return Verified::failure(finished.error());
  }
  const auto hash = object_hash(evidence::as_bytes(result.report));
  if (!hash) {
    return Verified::failure(hash.error());
  }
  CustodyEntry entry;
  entry.action = "verification";
  entry.actor = actor;
  entry.details = JsonValue::object(
      {{"report_hash", hash.value().to_string()}, {"verdict", evidence::to_string(verdict)}});
  const auto recorded = store.custody().append({entry});
  if (!recorded) {
    return Verified::failure(recorded.error());
  }
  result.custody_id = custody_id_of(recorded.value().front().entry);
  return Verified::success(std::move(result));
}

/// The part of a verification that needs an open store. The caller holds the tenant's lock.
[[nodiscard]] Verified verify_store(TenantStore& store, VerificationScope scope, const Actor& actor,
                                    JsonValue report) {
  describe_logs(store, report);
  if (scope == VerificationScope::logs) {
    return conclude(store, nullptr, actor, std::move(report));
  }
  ObjectCheck check(store);
  if (const auto checked = all_steps(check); !checked) {
    return Verified::failure(checked.error());
  }
  return conclude(store, &check.report(), actor, std::move(report));
}

}  // namespace

class SteppedVerification::Work {
 public:
  Work(TenantStore& store, VerificationScope scope)
      : store_(&store), report_(new_report(store.vault(), store.tenant_id())) {
    describe_logs(store, report_);
    if (scope == VerificationScope::logs_and_objects) {
      objects_.emplace(store);
    }
  }
  [[nodiscard]] VaultResult<bool> step() {
    return objects_.has_value() ? objects_->step() : VaultResult<bool>::success(false);
  }
  [[nodiscard]] Verified finish(const Actor& actor) {
    return conclude(*store_, objects_.has_value() ? &objects_->report() : nullptr, actor,
                    std::move(report_));
  }

 private:
  TenantStore* store_;
  JsonValue report_;
  std::optional<ObjectCheck> objects_;
};

SteppedVerification::SteppedVerification(TenantStore& store, VerificationScope scope)
    : work_(std::make_unique<Work>(store, scope)) {}
SteppedVerification::~SteppedVerification() = default;
VaultResult<bool> SteppedVerification::step() { return work_->step(); }
VaultResult<TenantVerification> SteppedVerification::finish(const Actor& actor) {
  return work_->finish(actor);
}

VaultResult<TenantVerification> verify_open_tenant(TenantStore& store, VerificationScope scope,
                                                   const Actor& actor) {
  return verify_store(store, scope, actor, new_report(store.vault(), store.tenant_id()));
}

VaultResult<TenantVerification> verify_tenant(Vault& vault, const std::string& tenant_id,
                                              VerificationScope scope, const Actor& actor) {
  auto report = new_report(vault, tenant_id);
  const auto store = TenantStore::open(vault, tenant_id);
  if (!store) {
    const auto verdict = verdict_of(store.error());
    if (!verdict.has_value()) {
      return Verified::failure(store.error());
    }
    report.set("error", JsonValue::object({{"code", to_string(store.error().code)},
                                           {"detail", store.error().detail}}));
    TenantVerification result;
    const auto finished = close_report(report, *verdict, result);
    return finished ? Verified::success(std::move(result)) : Verified::failure(finished.error());
  }
  const auto lock = store.value()->lock_current();
  if (!lock) {
    return Verified::failure(lock.error());
  }
  return verify_store(*store.value(), scope, actor, std::move(report));
}

}  // namespace agentforge::forensics
