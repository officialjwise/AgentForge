#include "batches.hpp"

#include <algorithm>
#include <cstdint>
#include <set>
#include <span>
#include <utility>

#include "agentforge/evidence/canonical.hpp"
#include "agentforge/evidence/encoding.hpp"
#include "agentforge/evidence/hash.hpp"
#include "json_reading.hpp"

namespace agentforge::forensics::verifier {
namespace {

using evidence::Sha256Digest;

constexpr std::string_view kDisposed = "original_disposed";
/// Seconds between the first and the last note of one arrival. A vault writes them at once, unless
/// it stopped in between.
constexpr std::int64_t kPromptly = 60;

/// What differs between a signed manifest and the ledger's entry about it. Empty: nothing.
[[nodiscard]] std::string_view ledger_difference(const evidence::BatchManifest& manifest,
                                                 const Sha256Digest& hash,
                                                 const AcceptedBatch& accepted) {
  if (accepted.manifest_hash != hash) {
    return "manifest_hash";
  }
  if (accepted.source_id != manifest.source_id || accepted.stream_epoch != manifest.stream_epoch) {
    return "source_id or stream_epoch";
  }
  if (accepted.collector_id != manifest.collector_id) {
    return "collector_id";
  }
  if (accepted.first_sequence != manifest.first_sequence ||
      accepted.last_sequence != manifest.last_sequence) {
    return "the sequence range";
  }
  if (accepted.record_count != static_cast<std::uint64_t>(manifest.record_count)) {
    return "record_count";
  }
  if (accepted.signing_key_id != manifest.key_id) {
    return "signing_key_id";
  }
  return accepted.authenticity == "batch_signature_verified" ? "" : "source_authenticity";
}

/// Is the signature good, and does the key belong to the collector that the manifest names?
[[nodiscard]] bool is_signed_by_its_collector(const evidence::BatchManifest& manifest,
                                              const std::vector<evidence::VerificationItem>& items,
                                              const TrustFile& trust) {
  const auto signature = std::ranges::find(items, "signature", &evidence::VerificationItem::check);
  const auto* key = trust.keys.find(manifest.key_id);
  return signature != items.end() && is_good(*signature) && key != nullptr &&
         key->owner_type == evidence::KeyOwnerType::collector &&
         key->owner_id == manifest.collector_id.value_or("");
}

[[nodiscard]] std::optional<evidence::ExistenceProof> existence_of(const CommittedBatch* committed,
                                                                   const Checkpoints& checkpoints) {
  return committed == nullptr ? std::nullopt : checkpoints.existence(committed->position);
}

class BatchCheck {
 public:
  BatchCheck(const Examination& examination, const EvidenceLog& log, const CustodyLog& custody,
             const Checkpoints& checkpoints)
      : examination_(&examination),
        findings_(examination.findings),
        contents_(examination.contents),
        log_(&log),
        checkpoints_(&checkpoints) {
    std::set<std::uint64_t> commits;
    for (const auto& [custody_id, entry] : custody.entries) {
      if (entry.action == "acquisition") {
        const auto batch_id = text_of(entry.details, "batch_id");
        const auto position = decimal_of(entry.details, "commit_position").value_or(0);
        arrivals_.emplace(std::pair(batch_id, position), &entry);
        // The vault writes one for each commit, and refuses to open with two.
        if (!commits.insert(position).second) {
          findings_->failed(
              batch_subject(batch_id), "custody", ReasonCode::replay_detected,
              "two custody records show the arrival at position " + evidence::to_decimal(position));
        }
      }
    }
  }

  [[nodiscard]] BatchViews run() {
    collect();
    for (auto& [batch_id, view] : views_) {
      check_ledger(batch_id, view);
      if (view.manifest != nullptr) {
        check_signed(batch_id, view);
      } else {
        findings_->unverifiable(
            batch_subject(batch_id), "signature", ReasonCode::batch_unsigned,
            "nobody signed this batch, so nothing shows who made its records; they "
            "were not compared with the bytes as received either");
        view.has_original = view.accepted != nullptr && take_original(view.accepted->original_hash);
      }
      check_custody(batch_id, view);
    }
    // The vault shows the arrival of a batch only in a bundle that holds records of it.
    for (const auto& [place, entry] : arrivals_) {
      const auto& batch_id = place.first;
      if (!views_.contains(batch_id)) {
        findings_->failed(batch_subject(batch_id), "custody", ReasonCode::record_missing_in_scope,
                          "a custody record shows its arrival, and nothing else of it is here");
      }
    }
    for (const auto& original : contents_->originals) {
      if (!used_.contains(original.hash)) {
        findings_->failed(contents_->subject(), "batch_original", ReasonCode::field_mismatch,
                          "bytes of a batch that no entry of the ledger names");
      }
    }
    return std::move(views_);
  }

 private:
  void collect() {
    for (const auto& manifest : contents_->batch_manifests) {
      const auto& batch_id = manifest.manifest.batch_id;
      auto& view = views_[batch_id];
      if (view.manifest != nullptr) {
        findings_->failed(batch_subject(batch_id), "batch_ledger", ReasonCode::equivocation,
                          "two manifests for one batch");
        continue;
      }
      view.manifest = &manifest;
    }
    for (const auto& [batch_id, committed] : log_->committed) {
      views_[batch_id].committed = &committed;
    }
    for (const auto& [batch_id, accepted] : log_->accepted) {
      const auto view = views_.find(batch_id);
      if (view != views_.end()) {
        view->second.accepted = &accepted;
      }  // Without a commit it is no evidence: a stop of the vault left it.
    }
    for (const auto& item : contents_->stated().withheld) {
      for (const auto& batch_id : item.batch_ids) {
        const auto view = views_.find(batch_id);
        if (view == views_.end()) {
          findings_->failed(batch_subject(batch_id), "batch_ledger", ReasonCode::field_mismatch,
                            "the manifest withholds a batch that nothing else in the bundle names");
          continue;
        }
        view->second.withheld = item.reason;
      }
    }
  }

  void check_ledger(const std::string& batch_id, const BatchView& view) {
    const auto subject = batch_subject(batch_id);
    if (view.committed == nullptr) {
      findings_->failed(subject, "batch_ledger", ReasonCode::field_mismatch,
                        "the ledger shows no commit of this batch, so it is no evidence");
      return;
    }
    if (view.accepted == nullptr) {
      // The vault leaves out the entry of an unsigned batch when it names a hash that a reader
      // could use to try contents. The entry of a signed one is always shown.
      if (view.manifest != nullptr) {
        findings_->failed(subject, "batch_ledger", ReasonCode::field_mismatch,
                          "the ledger does not show that this signed batch was accepted");
      }
      return;
    }
    if (view.committed->accepted_position != view.accepted->position ||
        view.committed->envelope_count != view.accepted->record_count) {
      findings_->failed(subject, "batch_ledger", ReasonCode::field_mismatch,
                        "the entries of the ledger about this batch contradict each other");
      return;
    }
    if (view.manifest == nullptr) {
      if (view.accepted->manifest_hash.has_value()) {
        findings_->failed(subject, "batch_ledger", ReasonCode::record_missing_in_scope,
                          "the batch is signed, and its manifest is not in the bundle");
      }
      return;
    }
    const auto hash = evidence::manifest_hash(view.manifest->manifest);
    const auto difference =
        hash ? ledger_difference(view.manifest->manifest, hash.value(), *view.accepted)
             : std::string_view("manifest_hash");
    if (!difference.empty()) {
      findings_->failed(subject, "batch_ledger", ReasonCode::field_mismatch,
                        std::string(difference) + ": the ledger says something else");
      return;
    }
    findings_->verified(subject, "batch_ledger", ReasonCode::fields_match);
  }

  void check_signed(const std::string& batch_id, BatchView& view) {
    const auto& manifest = view.manifest->manifest;
    const auto existence = existence_of(view.committed, *checkpoints_);
    read_original(batch_id, view);
    auto items =
        evidence::verify_batch(*view.manifest, view.records, examination_->options->policy,
                               examination_->trust->keys, examination_->context(existence));
    if (!items) {
      findings_->failed(batch_subject(batch_id), "signature", ReasonCode::malformed,
                        std::string(to_string(items.error().code)));
      return;
    }
    // Why there are no records to check is said by explain_absence().
    std::erase_if(items.value(), [&view](const auto& item) {
      return view.records.empty() && item.check == "batch_records";
    });
    view.is_authentic = is_signed_by_its_collector(manifest, items.value(), *examination_->trust);
    const auto subject =
        items.value().empty() ? batch_subject(batch_id) : items.value().front().subject;
    findings_->add(std::move(items).value());
    examination_->check_owner(subject, manifest.key_id, evidence::KeyOwnerType::collector,
                              manifest.collector_id.value_or(""));
  }

  [[nodiscard]] bool take_original(const Sha256Digest& hash) {
    const auto found = std::ranges::find(contents_->originals, hash, &Original::hash);
    if (found == contents_->originals.end()) {
      return false;
    }
    used_.insert(hash);
    return true;
  }

  void read_original(const std::string& batch_id, BatchView& view) {
    const auto subject = batch_subject(batch_id);
    view.has_original = view.accepted != nullptr && take_original(view.accepted->original_hash);
    if (!view.has_original) {
      explain_absence(batch_id, view);
      return;
    }
    if (!view.withheld.empty() || log_->tombstones.contains(batch_id)) {
      findings_->failed(subject, "batch_original", ReasonCode::field_mismatch,
                        "the original is here, and the bundle says that it is withheld or disposed "
                        "of");
    }
    const auto bytes =
        std::ranges::find(contents_->originals, view.accepted->original_hash, &Original::hash);
    auto original = read_signed_original(bytes->bytes);
    if (!original.has_value()) {
      findings_->failed(subject, "batch_original", ReasonCode::malformed,
                        "the original is no signed batch");
      return;
    }
    const auto stated =
        evidence::canonicalize(evidence::signed_manifest_to_json(original->manifest));
    const auto held = evidence::canonicalize(evidence::signed_manifest_to_json(*view.manifest));
    if (!stated || !held || stated.value() != held.value()) {
      findings_->failed(subject, "batch_original", ReasonCode::field_mismatch,
                        "the original has another manifest than the bundle");
      return;
    }
    view.records = std::move(original->records);
    findings_->verified(subject, "batch_original", ReasonCode::hash_matches);
  }

  void explain_absence(const std::string& batch_id, const BatchView& view) {
    if (contents_->is_redacted()) {
      return;  // A redacted bundle never has originals, and says so as a whole.
    }
    const auto subject = batch_subject(batch_id);
    if (view.withheld == kDisposed) {
      const auto tombstone = log_->tombstones.find(batch_id);
      if (tombstone == log_->tombstones.end() || view.accepted == nullptr ||
          tombstone->second.original_hash != view.accepted->original_hash) {
        findings_->failed(subject, "batch_original", ReasonCode::field_mismatch,
                          "said to be disposed of, and the ledger shows no such disposition");
        return;
      }
      findings_->unverifiable(subject, "batch_original", ReasonCode::original_disposed,
                              "the vault verified the batch when it arrived, and disposed of the "
                              "original bytes later: they cannot be checked again");
      return;
    }
    if (view.withheld == kPartlyOutsideExport) {
      return;  // check_records() counts what is in the export.
    }
    if (!view.withheld.empty()) {
      findings_->unverifiable(subject, "batch_original", ReasonCode::not_understood,
                              "withheld for a reason this program does not know");
      return;
    }
    const auto& withheld = contents_->stated().withheld;
    const bool is_counted_only =
        std::ranges::any_of(withheld, [](const auto& item) { return item.batch_ids.empty(); });
    if (is_counted_only) {
      findings_->unverifiable(
          subject, "batch_original", ReasonCode::not_understood,
          "the original is not here, and a manifest of schema 1.0 does not name "
          "the batches it withholds");
      return;
    }
    findings_->failed(subject, "batch_original", ReasonCode::record_missing_in_scope,
                      "the original is neither in the bundle nor said to be withheld");
  }

  /// The vault records the arrival of every batch, and the disposal of every original.
  void check_custody(const std::string& batch_id, const BatchView& view) {
    if (view.manifest == nullptr || view.committed == nullptr) {
      return;  // Records that name the bytes of an unsigned batch can be left out.
    }
    const auto subject = batch_subject(batch_id);
    const auto arrival = arrivals_.find({batch_id, view.committed->position});
    if (arrival == arrivals_.end()) {
      findings_->unverifiable(subject, "custody", ReasonCode::custody_record_missing,
                              "no custody record shows the arrival of this batch");
      return;
    }
    findings_->verified(subject, "custody", ReasonCode::fields_match);
    check_arrival_times(subject, view, *arrival->second);
  }

  /// The vault writes down four times when a batch arrives, one after the other and in two ledgers.
  /// Whoever changes one of them has to change all.
  void check_arrival_times(const std::string& subject, const BatchView& view,
                           const CustodyEntry& arrival) {
    struct Stated {
      std::string_view what;
      evidence::UtcTime time;
    };
    std::vector<Stated> times;
    const auto add = [&times](std::string_view what, const std::optional<evidence::UtcTime>& time) {
      if (time.has_value()) {
        times.push_back({.what = what, .time = *time});
      }
    };
    if (view.accepted != nullptr) {
      add("arrived", view.accepted->ingested_at);
      add("accepted", view.accepted->recorded_at);
    }
    add("committed", view.committed->recorded_at);
    add("in the custody ledger", arrival.recorded_at);
    if (times.empty()) {
      return;
    }
    const bool in_order = std::ranges::is_sorted(times, {}, &Stated::time);
    if (in_order && times.back().time <= evidence::add_seconds(times.front().time, kPromptly)) {
      findings_->verified(subject, "arrival_times", ReasonCode::fields_match);
      return;
    }
    std::string detail;
    for (const auto& stated : times) {
      detail += (detail.empty() ? "" : ", ") + std::string(stated.what) + " " +
                evidence::format_utc(stated.time);
    }
    findings_->warn(subject, "arrival_times", ReasonCode::ordering_inconsistent,
                    detail + "; the vault recorded it late (basis " +
                        text_of(arrival.details, "basis") +
                        "), its clock was changed, or a time was changed");
  }

  const Examination* examination_;
  Findings* findings_;
  const Contents* contents_;
  const EvidenceLog* log_;
  const Checkpoints* checkpoints_;
  /// The batches whose arrival has a custody record, with the position of their commit.
  std::map<std::pair<std::string, std::uint64_t>, const CustodyEntry*> arrivals_;
  BatchViews views_;
  /// The originals that the ledger names.
  std::set<Sha256Digest> used_;
};

}  // namespace

std::string batch_subject(std::string_view batch_id) { return "batch:" + std::string(batch_id); }

BatchViews check_batches(const Examination& examination, const EvidenceLog& log,
                         const CustodyLog& custody, const Checkpoints& checkpoints) {
  return BatchCheck(examination, log, custody, checkpoints).run();
}

std::vector<evidence::SignedManifest> authentic_manifests(const Examination& examination,
                                                          const EvidenceLog& log,
                                                          const Checkpoints& checkpoints) {
  std::vector<evidence::SignedManifest> found;
  std::set<Sha256Digest> hashes;
  for (const auto& signed_manifest : examination.contents->batch_manifests) {
    const auto& manifest = signed_manifest.manifest;
    const auto committed = log.committed.find(manifest.batch_id);
    const auto existence =
        existence_of(committed == log.committed.end() ? nullptr : &committed->second, checkpoints);
    const auto items =
        evidence::verify_batch(signed_manifest, {}, examination.options->policy,
                               examination.trust->keys, examination.context(existence));
    const auto hash = evidence::manifest_hash(manifest);
    if (items && hash && is_signed_by_its_collector(manifest, items.value(), *examination.trust) &&
        hashes.insert(hash.value()).second) {
      found.push_back(signed_manifest);
    }
  }
  return found;
}

}  // namespace agentforge::forensics::verifier
