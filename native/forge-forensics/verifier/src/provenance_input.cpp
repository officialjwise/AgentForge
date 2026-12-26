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
#include "json_reading.hpp"

namespace agentforge::forensics::verifier {
namespace {

using evidence::JsonValue;
using evidence::VerificationItem;
using provenance::Standing;

/// Checks of a batch that say nothing about the records of it that are here. Every other check that
/// fails excludes them, also one that this list does not know.
constexpr std::array<std::string_view, 4> kNotAboutTheRecords{"record_in_export", "batch_original",
                                                              "custody", "arrival_times"};

class InputBuilder {
 public:
  InputBuilder(const Examination& examination, const BatchViews& batches,
               const evidence::VerificationReport& report)
      : contents_(examination.contents), trust_(examination.trust), batches_(&batches) {
    for (const auto& item : report.items) {
      learn(item);
    }
  }

  [[nodiscard]] provenance::Input build(const evidence::DeclaredLosses& losses,
                                        const evidence::VerificationReport& report) {
    provenance::Input input;
    input.export_id = contents_->stated().export_id;
    if (const auto hash = evidence::exports::export_manifest_hash(contents_->stated()); hash) {
      input.export_manifest_hash = hash.value().to_string();
    }
    input.trust_file_hash = trust_->file_hash.to_string();
    input.verdict = to_string(report.verdict);
    input.is_redacted = contents_->is_redacted();
    std::set<std::string, std::less<>> seen;
    for (const auto& envelope : contents_->envelopes) {
      // One that is there twice failed under its own name, so both are excluded and one is enough.
      if (seen.insert(text_of(envelope, "evidence_id")).second) {
        input.records.push_back(record_of(envelope));
      }
    }
    for (const auto& [stream, ranges] : losses) {
      for (const auto& range : ranges) {
        input.absences.push_back(
            {.stream = {.source_id = stream.source_id, .epoch = stream.stream_epoch},
             .first = range.from,
             .last = range.to,
             .why = provenance::Absence::declared_loss});
      }
    }
    add_outside(input);
    std::map<std::pair<VerificationStatus, ReasonCode>, std::uint64_t> counts;
    for (const auto& item : report.items) {
      if (item.status != VerificationStatus::verified) {
        ++counts[{item.status, item.reason}];
      }
    }
    for (const auto& [kind, count] : counts) {
      input.findings.push_back({.status = std::string(to_string(kind.first)),
                                .reason = std::string(to_string(kind.second)),
                                .count = count});
    }
    return input;
  }

 private:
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
    if (item.reason == ReasonCode::records_outside_export) {
      partly_outside_.insert(item.subject);
    }
  }

  [[nodiscard]] static std::string manifest_subject(const evidence::BatchManifest& manifest) {
    const auto hash = evidence::manifest_hash(manifest);
    return "manifest:" + (hash ? hash.value().to_string() : std::string());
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
    const auto key = "key:" + manifest.key_id;
    const bool is_verified = !contents_->is_redacted() && batch->second.is_authentic &&
                             included_.contains(own) && derived_.contains(own) &&
                             !unverifiable_.contains(own) && !unverifiable_.contains(key) &&
                             !failed_.contains(key);
    return is_verified ? Standing::verified : Standing::unverifiable;
  }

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
    record.standing = standing_of(envelope, record);
    record.is_redacted = contents_->is_redacted();
    return record;
  }

  /// The numbers of a batch of which the vault left a part out of the export. Only where the batch
  /// has a record for each of its numbers: otherwise some of them were lost before it was signed,
  /// and nothing says which.
  void add_outside(provenance::Input& input) const {
    for (const auto& [batch_id, view] : *batches_) {
      if (view.manifest == nullptr || !view.is_authentic ||
          !partly_outside_.contains(batch_subject(batch_id))) {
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

  using Subjects = std::set<std::string, std::less<>>;

  const Contents* contents_;
  const TrustFile* trust_;
  const BatchViews* batches_;
  Subjects failed_;
  Subjects unverifiable_;
  Subjects included_;
  Subjects derived_;
  Subjects partly_outside_;
};

}  // namespace

provenance::Input provenance_input(const Examination& examination, const BatchViews& batches,
                                   const evidence::DeclaredLosses& losses,
                                   const evidence::VerificationReport& report) {
  return InputBuilder(examination, batches, report).build(losses, report);
}

}  // namespace agentforge::forensics::verifier
