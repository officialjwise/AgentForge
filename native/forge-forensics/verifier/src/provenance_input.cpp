#include "provenance_input.hpp"

#include <algorithm>
#include <array>
#include <cstdint>
#include <functional>
#include <map>
#include <set>
#include <string>
#include <string_view>
#include <utility>

#include "agentforge/evidence/encoding.hpp"
#include "agentforge/evidence/exports/export_manifest.hpp"
#include "findings.hpp"
#include "json_reading.hpp"
#include "records.hpp"

namespace agentforge::forensics::verifier {
namespace {

using evidence::JsonValue;
using evidence::VerificationItem;
using provenance::Standing;

/// Checks of a batch that say nothing about the records of it that are here. Every other check that
/// fails excludes them, also one that this list does not know.
constexpr std::array<std::string_view, 4> kNotAboutTheRecords{"record_in_export", "batch_original",
                                                              "custody", "arrival_times"};
constexpr std::string_view kKeySubject = "key:";

using Subjects = std::set<std::string, std::less<>>;

/// What a list of findings says about each record.
class Judgement {
 public:
  explicit Judgement(const BatchViews& batches) : batches_(&batches) {}

  void learn(const VerificationItem& item) {
    if (item.status == VerificationStatus::failed &&
        std::ranges::find(kNotAboutTheRecords, item.check) == kNotAboutTheRecords.end()) {
      failed_.insert(item.subject);
    } else if (item.status == VerificationStatus::unverifiable) {
      unverifiable_.insert(item.subject);
    } else if (item.status == VerificationStatus::verified) {
      if (item.check == "batch_inclusion") {
        included_.insert(item.subject);
      } else if (item.check == "derived_fields") {
        derived_.insert(item.subject);
      }
    }
  }

  [[nodiscard]] Standing standing_of(const JsonValue& envelope,
                                     const provenance::Record& record) const {
    const auto own = "envelope:" + record.evidence_id;
    const auto in_stream = "record:" + record.stream.source_id + "/" +
                           evidence::to_decimal(record.stream.epoch) + "/" +
                           evidence::to_decimal(record.sequence);
    if (failed_.contains(own) || failed_.contains(in_stream)) {
      return Standing::excluded;
    }
    const auto batch_id = text_of(envelope, "signed_batch_ref");
    const auto batch = batches_->find(batch_id);
    if (batch == batches_->end() || batch->second.manifest == nullptr) {
      return Standing::unverifiable;  // Nobody signed its batch.
    }
    const auto& manifest = batch->second.manifest->manifest;
    if (failed_.contains(batch_subject(batch_id)) || failed_.contains(manifest_subject(manifest))) {
      return Standing::excluded;
    }
    const auto key = std::string(kKeySubject) + manifest.key_id;
    const bool is_verified = batch->second.is_authentic && included_.contains(own) &&
                             derived_.contains(own) && !unverifiable_.contains(own) &&
                             !unverifiable_.contains(key) && !failed_.contains(key);
    return is_verified ? Standing::verified : Standing::unverifiable;
  }

 private:
  [[nodiscard]] static std::string manifest_subject(const evidence::BatchManifest& manifest) {
    const auto hash = evidence::manifest_hash(manifest);
    return "manifest:" + (hash ? hash.value().to_string() : std::string());
  }

  const BatchViews* batches_;
  Subjects failed_;
  Subjects unverifiable_;
  Subjects included_;
  Subjects derived_;
};

class InputBuilder {
 public:
  InputBuilder(const Checked& checked, const evidence::VerificationReport& report)
      : checked_(&checked),
        contents_(checked.examination->contents),
        report_(&report),
        reported_(*checked.batches) {
    std::ranges::for_each(report.items, [this](const auto& item) { reported_.learn(item); });
  }

  [[nodiscard]] provenance::Input build() {
    provenance::Input input;
    input.export_id = contents_->stated().export_id;
    if (const auto hash = evidence::exports::export_manifest_hash(contents_->stated()); hash) {
      input.export_manifest_hash = hash.value().to_string();
    }
    input.trust_file_hash = checked_->examination->trust->file_hash.to_string();
    input.verdict = to_string(report_->verdict);
    input.is_redacted = contents_->is_redacted();
    if (contents_->is_redacted()) {
      add_partly_outside(input);  // The ledger names no record of a redacted export.
    } else {
      prove();
      for (const auto& [evidence_id, losses] : own_.losses) {
        // Also a statement of a loss supports nothing when its record is excluded.
        if (standings_.at(evidence_id) == Standing::verified) {
          add(losses, provenance::Absence::declared_loss, input);
        }
      }
      add(own_.outside, provenance::Absence::outside_export, input);
    }
    add_records(input);
    add_findings(input);
    return input;
  }

 private:
  /// Checks the signed part of a full export again and alone. The report is made of everything in
  /// the bundle, so in it a record can fail because of something that anybody added.
  void prove() {
    const auto& examination = *checked_->examination;
    const Checkpoints no_times;
    const auto& times = has_whole_time_proofs() ? *checked_->checkpoints : no_times;
    Findings apart;
    Contents signed_part{.manifest = contents_->manifest,
                         .scope = contents_->scope,
                         .evidence_log = {},
                         .custody_log = {},
                         .checkpoints = {},
                         .receipts = {},
                         .key_records = {},
                         .batch_manifests = authentic_manifests(examination, *checked_->log, times),
                         .proofs = {},
                         .envelopes = {},
                         .source_records = {},
                         .originals = contents_->originals};
    auto alone = examination;
    alone.contents = &signed_part;
    alone.findings = &apart;
    const auto batches = check_batches(alone, *checked_->log, *checked_->custody, times);
    alone.contents = contents_;
    own_ = prove_records(alone, *checked_->log, batches);
    Judgement judgement(batches);
    for (const auto& item : std::move(apart).take()) {
      judgement.learn(item);
    }
    for (const auto& item : report_->items) {
      if (item.subject.starts_with(kKeySubject)) {
        judgement.learn(item);  // What is in doubt about a key is in doubt about its batches.
      }
    }
    for (const auto& [evidence_id, envelope] : own_.envelopes) {
      standings_.emplace(evidence_id, judgement.standing_of(*envelope, record_of(*envelope)));
    }
  }

  /// A time proof decides whether the signature of a key that ended counts, and whether one came
  /// too early. It rests on receipts, which nobody signs, and on the ledger between a batch and a
  /// checkpoint. So it needs the files that the vault signed for and a ledger without a break.
  [[nodiscard]] bool has_whole_time_proofs() const {
    Subjects files;
    for (const auto& file : contents_->stated().files) {
      if (file.role == "checkpoints" || file.role == "anchor_receipts") {
        files.insert("file:" + file.path);
      }
    }
    const auto ledger = log_subject(checked_->log->walk);
    const auto manifest = contents_->subject();
    bool is_chained = false;
    bool is_signed = false;
    for (const auto& item : report_->items) {
      const bool is_chain = item.subject == ledger && item.check == "ledger_chain";
      const bool is_signature = item.subject == manifest && item.check == "signature";
      const bool is_owner = item.subject == manifest && item.check == "key_owner";
      if (is_chain || is_signature) {
        (is_chain ? is_chained : is_signed) = is_good(item);
      }
      if (item.status == VerificationStatus::failed &&
          (is_chain || is_signature || is_owner || files.contains(item.subject))) {
        return false;
      }
    }
    return is_chained && is_signed;
  }

  void add_records(provenance::Input& input) const {
    std::set<std::string, std::less<>> seen;
    for (const auto& line : contents_->envelopes) {
      const auto evidence_id = text_of(line, "evidence_id");
      if (!seen.insert(evidence_id).second) {
        continue;
      }
      // Of several lines with one name, the one that the ledger names.
      const auto own = own_.envelopes.find(evidence_id);
      const auto& envelope = own == own_.envelopes.end() ? line : *own->second;
      auto record = record_of(envelope);
      if (const auto standing = standings_.find(evidence_id); standing != standings_.end()) {
        record.standing = standing->second;
      } else {
        record.standing = reported_.standing_of(envelope, record) == Standing::excluded
                              ? Standing::excluded
                              : Standing::unverifiable;
      }
      input.records.push_back(std::move(record));
    }
  }

  /// Without the standing.
  [[nodiscard]] provenance::Record record_of(const JsonValue& envelope) const {
    provenance::Record record;
    record.evidence_id = text_of(envelope, "evidence_id");
    record.batch_id = optional_text_of(envelope, "signed_batch_ref");
    record.stream = {.source_id = text_of(envelope, "source_id"),
                     .epoch = decimal_of(envelope, "stream_epoch").value_or(0)};
    record.sequence = decimal_of(envelope, "source_sequence").value_or(0);
    record.source_type = text_of(envelope, "source_type");
    record.collector_id = optional_text_of(envelope, "collector_id");
    record.boot_id = optional_text_of(envelope, "boot_id");
    record.monotonic_ns = decimal_of(envelope, "monotonic_time_ns");
    record.event_time = time_of(envelope, "event_time_utc");
    record.event_uncertainty_ms = count_of(envelope, "time_uncertainty_ms");
    record.observed_time = time_of(envelope, "observed_time_utc");
    record.observed_uncertainty_ms = count_of(envelope, "observed_time_uncertainty_ms");
    record.event_type = text_of(envelope, "event_type");
    if (const auto* event = envelope.find("metadata"); event != nullptr) {
      record.event = *event;
    }
    record.is_redacted = contents_->is_redacted();
    return record;
  }

  static void add(const NumberRanges& numbers, provenance::Absence why, provenance::Input& input) {
    for (const auto& [stream, ranges] : numbers) {
      for (const auto& range : ranges) {
        input.absences.push_back(
            {.stream = {.source_id = stream.source_id, .epoch = stream.stream_epoch},
             .first = range.from,
             .last = range.to,
             .why = why});
      }
    }
  }

  /// The batches of a redacted export of which it has only a part. Which numbers are outside is not
  /// known, so the range is that of the whole batch. It has to have a record for each number.
  void add_partly_outside(provenance::Input& input) const {
    std::set<std::string, std::less<>> partly_outside;
    for (const auto& item : report_->items) {
      if (item.reason == ReasonCode::records_outside_export) {
        partly_outside.insert(item.subject);
      }
    }
    for (const auto& [batch_id, view] : *checked_->batches) {
      if (view.manifest == nullptr || !view.is_authentic ||
          !partly_outside.contains(batch_subject(batch_id))) {
        continue;
      }
      const auto& manifest = view.manifest->manifest;
      if (manifest.last_sequence - manifest.first_sequence + 1 !=
          static_cast<std::uint64_t>(manifest.record_count)) {
        continue;
      }
      input.absences.push_back(
          {.stream = {.source_id = manifest.source_id, .epoch = manifest.stream_epoch},
           .first = manifest.first_sequence,
           .last = manifest.last_sequence,
           .why = provenance::Absence::outside_export});
    }
  }

  void add_findings(provenance::Input& input) const {
    std::map<std::pair<VerificationStatus, ReasonCode>, std::uint64_t> counts;
    for (const auto& item : report_->items) {
      if (item.status != VerificationStatus::verified) {
        ++counts[{item.status, item.reason}];
      }
    }
    for (const auto& [kind, count] : counts) {
      input.findings.push_back({.status = std::string(to_string(kind.first)),
                                .reason = std::string(to_string(kind.second)),
                                .count = count});
    }
  }

  const Checked* checked_;
  const Contents* contents_;
  const evidence::VerificationReport* report_;
  Judgement reported_;
  OwnProof own_;
  /// Of the records in own_.
  std::map<std::string, Standing, std::less<>> standings_;
};

}  // namespace

provenance::Input provenance_input(const Checked& checked,
                                   const evidence::VerificationReport& report) {
  return InputBuilder(checked, report).build();
}

}  // namespace agentforge::forensics::verifier
