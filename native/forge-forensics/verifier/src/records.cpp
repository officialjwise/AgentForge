#include "records.hpp"

#include <algorithm>
#include <cstddef>
#include <cstdint>
#include <functional>
#include <iterator>
#include <map>
#include <optional>
#include <set>
#include <span>
#include <string>
#include <string_view>
#include <utility>

#include "agentforge/evidence/access/case_scope.hpp"
#include "agentforge/evidence/chain.hpp"
#include "agentforge/evidence/encoding.hpp"
#include "agentforge/evidence/envelope.hpp"
#include "derivation.hpp"
#include "json_reading.hpp"

namespace agentforge::forensics::verifier {
namespace {

namespace access = evidence::access;
using evidence::JsonValue;
using evidence::Sha256Digest;
using evidence::SourceRecord;

using BatchIds = std::set<std::string, std::less<>>;

class RecordCheck {
 public:
  RecordCheck(const Examination& examination, const EvidenceLog& log, const BatchViews& batches)
      : examination_(&examination),
        findings_(examination.findings),
        contents_(examination.contents),
        log_(&log),
        batches_(&batches) {
    for (const auto& [batch_id, view] : batches) {
      if (view.manifest == nullptr && view.committed != nullptr) {
        unsigned_by_first_.emplace(view.committed->first_evidence_id, batch_id);
      }
    }
  }

  [[nodiscard]] std::vector<evidence::ScopeVerdict> run() {
    index_proofs();
    index_sources();
    for (const auto& envelope : contents_->envelopes) {
      check_envelope(envelope);
    }
    report_times();
    check_leftovers();
    check_completeness();
    check_counts();
    tally();
    return check_streams(exported_records_, {});
  }

  [[nodiscard]] OwnProof prove() {
    std::multimap<std::string, const ProofLine*, std::less<>> lines;
    for (const auto& line : contents_->proofs) {
      lines.emplace(line.evidence_id, &line);
    }
    index_sources();
    OwnProof own;
    for (const auto& envelope : contents_->envelopes) {
      const auto evidence_id = text_of(envelope, "evidence_id");
      const auto* ref = reference_of(envelope, evidence_id);
      if (ref == nullptr || !own.envelopes.emplace(evidence_id, &envelope).second) {
        continue;
      }
      choose_proof(evidence_id, *ref, lines);
      const auto before = authentic_records_.size();
      check_content(envelope, evidence_id, "envelope:" + evidence_id);
      own.losses.emplace(
          evidence_id, evidence::sensor_loss_ranges(std::span(authentic_records_).subspan(before)));
    }
    own.outside = numbers_outside();
    static_cast<void>(check_streams(authentic_records_, check_overlaps()));
    return own;
  }

 private:
  // ---- What stands beside the envelopes --------------------------------------------------------

  void index_proofs() {
    for (const auto& line : contents_->proofs) {
      if (!proofs_.emplace(line.evidence_id, &line).second) {
        findings_->failed("envelope:" + line.evidence_id, "batch_inclusion",
                          ReasonCode::field_mismatch, "two proofs for one record");
      }
    }
  }
  void index_sources() {
    const auto add = [this](const SourceRecord& record) {
      const auto hash = evidence::source_record_hash(record);
      return !hash || sources_.emplace(hash.value(), &record).second;
    };
    for (const auto& record : contents_->source_records) {
      if (!add(record)) {
        findings_->failed(source_subject(record), "record_in_export", ReasonCode::replay_detected,
                          "one source record is in the bundle more than once");
      }
    }
    for (const auto& [batch_id, view] : *batches_) {
      for (const auto& record : view.records) {
        static_cast<void>(add(record));  // Its batch is checked as a whole.
      }
    }
  }
  [[nodiscard]] static std::string source_subject(const SourceRecord& record) {
    return "record:" + record.ordering.source_id + "/" +
           evidence::to_decimal(record.ordering.stream_epoch) + "/" +
           evidence::to_decimal(record.ordering.source_sequence);
  }

  // ---- One envelope ----------------------------------------------------------------------------

  /// The record the envelope is about: itself, or what it was derived from.
  [[nodiscard]] std::string original_id(const JsonValue& envelope) const {
    if (!contents_->is_redacted()) {
      return text_of(envelope, "evidence_id");
    }
    const auto* origins = array_of(envelope, "derived_from");
    const auto* first =
        origins == nullptr || origins->size() != 1 ? nullptr : origins->front().if_string();
    return first == nullptr ? std::string() : *first;
  }

  void check_envelope(const JsonValue& envelope) {
    const auto evidence_id = original_id(envelope);
    const auto subject = "envelope:" + text_of(envelope, "evidence_id");
    if (!is_right_kind(envelope, evidence_id)) {
      findings_->failed(subject, "envelope_origin", ReasonCode::field_mismatch,
                        contents_->is_redacted()
                            ? "not derived from one record by the policy the manifest names"
                            : "a derived record among the original ones");
      return;
    }
    if (!own_ids_.insert(text_of(envelope, "evidence_id")).second ||
        !exported_.insert(evidence_id).second) {
      findings_->failed(subject, "envelope_origin", ReasonCode::replay_detected,
                        "one record is in the export twice");
      return;
    }
    check_content(envelope, evidence_id, subject);
  }

  /// Everything about an envelope except whether it is the right one and there once.
  void check_content(const JsonValue& envelope, const std::string& evidence_id,
                     const std::string& subject) {
    const auto content_hash = hash_of(envelope, "content_hash").value_or(Sha256Digest{});
    if (const auto [held, is_new] = by_content_.emplace(content_hash, evidence_id); !is_new) {
      // Every record has a salt of its own, so two records never share a hash.
      findings_->failed(subject, "envelope_origin", ReasonCode::replay_detected,
                        "the same source record as " + held->second);
    }
    check_scope(envelope, evidence_id, subject);

    const auto batch = batch_of(envelope, evidence_id);
    if (batch == batches_->end()) {
      findings_->failed(subject, "ledger_reference", ReasonCode::inclusion_invalid,
                        "no committed batch in the ledger holds this record");
      return;
    }
    ++exported_per_batch_[batch->first];
    const auto& view = batch->second;
    if (view.accepted != nullptr && view.accepted->ingested_at.has_value() &&
        time_of(envelope, "ingest_time_utc") != view.accepted->ingested_at) {
      findings_->failed(subject, "batch_fields", ReasonCode::field_mismatch,
                        "ingest_time_utc: the ledger says something else");
    }
    if (!contents_->is_redacted()) {
      check_reference(envelope, evidence_id, batch->first, content_hash, subject);
    }
    if (view.manifest != nullptr) {
      check_signed(envelope, evidence_id, batch->first, view, content_hash, subject);
    }
  }

  /// An original names nothing it was derived from. A derived one names one original and the
  /// policy.
  [[nodiscard]] bool is_right_kind(const JsonValue& envelope,
                                   const std::string& evidence_id) const {
    const auto* transformation = envelope.find("transformation");
    if (!contents_->is_redacted()) {
      return transformation != nullptr && transformation->is_null() &&
             array_of(envelope, "derived_from") == nullptr;
    }
    const auto& policy = contents_->stated().redaction_policy;
    return !evidence_id.empty() && transformation != nullptr && policy.has_value() &&
           text_of(*transformation, "version") ==
               policy->policy_id + ":" + evidence::to_decimal(policy->policy_version);
  }

  void check_scope(const JsonValue& envelope, const std::string& evidence_id,
                   const std::string& subject) {
    const auto tenant = text_of(envelope, "tenant_id");
    if (tenant != contents_->stated().tenant_id) {
      findings_->failed(subject, "tenant", ReasonCode::tenant_mismatch,
                        "a record of another tenant than the export");
      return;
    }
    const auto& scope = contents_->scope;
    if (!scope.has_value()) {
      return;  // Said when it was read.
    }
    const auto source_id = text_of(envelope, "source_id");
    const auto ingested = time_of(envelope, "ingest_time_utc");
    if (!ingested.has_value() || !access::scope_contains(*scope, {.tenant_id = tenant,
                                                                  .source_id = source_id,
                                                                  .evidence_id = evidence_id,
                                                                  .ingest_time_utc = *ingested})) {
      findings_->failed(subject, "case_scope", ReasonCode::field_mismatch,
                        "the record is outside the registered scope of the case");
      return;
    }
    ++in_scope_;
  }

  /// The batch the ledger puts a record into. The identifiers of a tenant's records increase, so
  /// the range of a commit holds nothing of another batch.
  [[nodiscard]] BatchViews::const_iterator batch_of(const JsonValue& envelope,
                                                    const std::string& evidence_id) const {
    auto batch_id = text_of(envelope, "signed_batch_ref");
    if (batch_id.empty()) {
      const auto ref = log_->refs.find(evidence_id);
      batch_id = ref == log_->refs.end() ? unsigned_batch_with(evidence_id) : ref->second.batch_id;
    }
    const auto found = batches_->find(batch_id);
    if (found == batches_->end() || found->second.committed == nullptr) {
      return batches_->end();
    }
    const auto& committed = *found->second.committed;
    const bool in_range =
        evidence_id >= committed.first_evidence_id && evidence_id <= committed.last_evidence_id;
    const bool says_signed = !text_of(envelope, "signed_batch_ref").empty();
    return in_range && says_signed == (found->second.manifest != nullptr) ? found : batches_->end();
  }
  /// The unsigned batch whose range begins last before the record. batch_of() checks the end.
  [[nodiscard]] std::string unsigned_batch_with(const std::string& evidence_id) const {
    const auto next = unsigned_by_first_.upper_bound(evidence_id);
    return next == unsigned_by_first_.begin() ? std::string() : std::prev(next)->second;
  }

  /// The ledger names every record of a full export with the hash of its envelope.
  void check_reference(const JsonValue& envelope, const std::string& evidence_id,
                       const std::string& batch_id, const Sha256Digest& content_hash,
                       const std::string& subject) {
    const auto ref = log_->refs.find(evidence_id);
    if (ref == log_->refs.end()) {
      findings_->failed(subject, "ledger_reference", ReasonCode::inclusion_invalid,
                        "the ledger names no such record");
      return;
    }
    const auto hash = evidence::envelope_hash(envelope);
    if (!hash || hash.value() != ref->second.envelope_hash) {
      findings_->failed(subject, "ledger_reference", ReasonCode::hash_mismatch,
                        "the envelope is not the one the ledger recorded");
      return;
    }
    if (ref->second.content_hash != content_hash || ref->second.batch_id != batch_id ||
        !is_of_commit(ref->second, *batches_->find(batch_id)->second.committed) ||
        !has_leaf(envelope, ref->second) ||
        decimal_of(envelope, "source_sequence") != ref->second.sequence) {
      findings_->failed(subject, "ledger_reference", ReasonCode::field_mismatch,
                        "the envelope and the ledger disagree about the record");
      return;
    }
    findings_->verified(subject, "ledger_reference", ReasonCode::hash_matches);
  }

  void check_signed(const JsonValue& envelope, const std::string& evidence_id,
                    const std::string& batch_id, const BatchView& view,
                    const Sha256Digest& content_hash, const std::string& subject) {
    const auto& manifest = view.manifest->manifest;
    const auto proof = proofs_.find(evidence_id);
    if (proof == proofs_.end() || proof->second->batch_id != batch_id) {
      findings_->failed(subject, "batch_inclusion", ReasonCode::inclusion_invalid,
                        "no proof that the signed batch holds this record");
      return;
    }
    const auto leaf = proof->second->proof.leaf_index;
    auto inclusion =
        evidence::verify_record_in_batch(manifest, content_hash, proof->second->proof, subject);
    if (!inclusion) {
      findings_->failed(subject, "batch_inclusion", ReasonCode::malformed,
                        std::string(to_string(inclusion.error().code)));
      return;
    }
    const bool is_included = is_good(inclusion.value());
    findings_->add(std::move(inclusion).value());
    if (const auto problem = batch_problem(envelope, manifest, leaf); !problem.empty()) {
      findings_->failed(subject, "batch_fields", ReasonCode::field_mismatch,
                        problem + ": the signed manifest says something else");
    } else {
      findings_->verified(subject, "batch_fields", ReasonCode::fields_match);
    }
    if (contents_->is_redacted()) {
      return;
    }
    const auto source = sources_.find(content_hash);
    if (source == sources_.end()) {
      findings_->failed(subject, "content_hash", ReasonCode::hash_mismatch,
                        "no source record in the bundle has this content_hash");
      return;
    }
    used_sources_.insert(content_hash);
    check_source(envelope, *source->second, view, subject);
    exported_records_.push_back(*source->second);
    if (is_included && view.is_authentic) {
      authentic_records_.push_back(*source->second);
    }
  }

  void check_source(const JsonValue& envelope, const SourceRecord& record, const BatchView& view,
                    const std::string& subject) {
    for (auto items : {evidence::check_envelope_against_record(envelope, record),
                       evidence::check_envelope_times(envelope, record)}) {
      if (!items) {
        findings_->failed(subject, "source_fields", ReasonCode::malformed,
                          std::string(to_string(items.error().code)));
        continue;
      }
      findings_->add(std::move(items).value());
    }
    if (view.committed->builder_version != kKnownBuilderVersion) {
      findings_->unverifiable(subject, "derived_fields", ReasonCode::not_understood,
                              "built by a version of the vault's rules that is not known here");
    } else if (const auto problem = derive_problem(envelope, record); !problem.empty()) {
      findings_->failed(subject, "derived_fields", ReasonCode::field_mismatch,
                        problem + ": does not follow from what the source signed");
    } else {
      findings_->verified(subject, "derived_fields", ReasonCode::fields_match);
    }
    note_time(record, view);
    const auto fit = examination_->contracts->check_event(record.event_type, record.event);
    if (!fit.known) {
      findings_->unverifiable(subject, "event_contract", ReasonCode::not_understood,
                              "this program has no contract for the type of the event");
    } else if (!fit.problem.empty()) {
      findings_->failed(subject, "event_contract", ReasonCode::malformed, fit.problem);
    } else {
      ++events_in_contract_;
    }
  }

  /// A record cannot arrive before it was observed, unless one of the two clocks was wrong. Such a
  /// clock is wrong for every record of a batch, so there is one finding for all of them.
  void note_time(const SourceRecord& record, const BatchView& view) {
    const auto observed = time_of(record.event, "observed_time_utc");
    if (view.accepted == nullptr || !view.accepted->ingested_at.has_value() ||
        !observed.has_value()) {
      return;
    }
    const auto bound = decimal_of(record.event, "time_uncertainty_ns").value_or(0);
    const auto seconds = static_cast<std::int64_t>((bound / 1'000'000'000) + 1);
    if (*observed > evidence::add_seconds(*view.accepted->ingested_at, seconds)) {
      const auto place = early_.try_emplace(
          view.manifest->manifest.batch_id,
          Early{.records = 0, .latest = *observed, .arrived = *view.accepted->ingested_at});
      auto& early = place.first->second;
      ++early.records;
      early.latest = std::max(early.latest, *observed);
    }
  }
  void report_times() {
    for (const auto& [batch_id, early] : early_) {
      findings_->warn(batch_subject(batch_id), "arrival_times", ReasonCode::ordering_inconsistent,
                      evidence::to_decimal(early.records) +
                          " records were observed after they arrived: the last of them at " +
                          evidence::format_utc(early.latest) +
                          " by its source, and the vault says that the batch arrived at " +
                          evidence::format_utc(early.arrived));
    }
  }

  // ---- What is missing or left over ------------------------------------------------------------

  /// A vault that died while it stored a batch leaves entries without a commit, and takes the same
  /// batch again later. Only the entries between an acceptance and its commit are evidence.
  [[nodiscard]] static bool is_of_commit(const EnvelopeRef& ref, const CommittedBatch& committed) {
    return ref.position > committed.accepted_position && ref.position < committed.position;
  }

  /// The envelope of a signed record names its place in the batch. An unsigned one names none.
  [[nodiscard]] static bool has_leaf(const JsonValue& envelope, const EnvelopeRef& ref) {
    const auto stated = decimal_of(envelope, "signed_batch_leaf_index");
    return !stated.has_value() || *stated == ref.leaf_index;
  }

  void check_leftovers() {
    for (const auto& [evidence_id, line] : proofs_) {
      if (!exported_.contains(evidence_id)) {
        findings_->failed("envelope:" + evidence_id, "record_in_export",
                          ReasonCode::record_missing_in_scope,
                          "the bundle holds a proof for this record and not the record");
      }
    }
    for (const auto& record : contents_->source_records) {
      const auto hash = evidence::source_record_hash(record);
      if (!hash || !used_sources_.contains(hash.value())) {
        findings_->failed(source_subject(record), "record_in_export", ReasonCode::field_mismatch,
                          "a source record that no envelope of the export belongs to");
      }
    }
    for (const auto& [evidence_id, ref] : log_->refs) {
      const auto batch = batches_->find(ref.batch_id);
      if (batch == batches_->end() || batch->second.committed == nullptr ||
          !is_of_commit(ref, *batch->second.committed)) {
        continue;
      }
      if (!exported_.contains(evidence_id)) {
        findings_->failed("envelope:" + evidence_id, "record_in_export",
                          ReasonCode::record_missing_in_scope,
                          "the ledger shows this record as part of the export, and it is not here");
      }
    }
  }

  void check_completeness() {
    for (const auto& [batch_id, view] : *batches_) {
      if (view.committed == nullptr) {
        continue;
      }
      const auto found = exported_per_batch_.find(batch_id);
      const std::uint64_t exported = found == exported_per_batch_.end() ? 0 : found->second;
      const auto all = view.committed->envelope_count;
      const auto subject = batch_subject(batch_id);
      const auto count = evidence::to_decimal(exported) + " of " + evidence::to_decimal(all) +
                         " records are in the export";
      if (exported == all && view.withheld == kPartlyOutsideExport) {
        findings_->failed(subject, "record_in_export", ReasonCode::field_mismatch,
                          count + ", and its original is withheld as if some were not");
      } else if (exported == all) {
        findings_->verified(subject, "record_in_export", ReasonCode::fields_match, count);
      } else if (exported > all || exported == 0 || must_be_whole(view)) {
        findings_->failed(subject, "record_in_export", ReasonCode::record_missing_in_scope, count);
      } else {
        findings_->warn(subject, "record_in_export", ReasonCode::records_outside_export,
                        count + "; that the others do not belong to it is the vault's statement");
      }
    }
  }

  /// Does every record of a batch belong to the export when one of them does? All of them have one
  /// source and one time of ingestion. So only a range of evidence IDs in the scope, or a choice of
  /// records, can put a part of a batch outside.
  [[nodiscard]] bool must_be_whole(const BatchView& view) const {
    if (view.has_original) {
      return true;  // Its bytes are only in a bundle that has all of its records.
    }
    const auto& scope = contents_->scope;
    if (!scope.has_value() ||
        contents_->stated().selection != evidence::exports::ExportSelection::whole_case) {
      return false;
    }
    const auto& committed = *view.committed;
    return scope->evidence_ranges.empty() ||
           std::ranges::any_of(scope->evidence_ranges, [&committed](const auto& range) {
             return committed.first_evidence_id >= range.first_evidence_id &&
                    committed.last_evidence_id <= range.last_evidence_id;
           });
  }

  void check_counts() {
    const auto& stated = contents_->stated();
    if (stated.evidence_count != contents_->envelopes.size() ||
        stated.batch_count != exported_per_batch_.size()) {
      findings_->failed(
          contents_->subject(), "record_in_export", ReasonCode::record_missing_in_scope,
          "the manifest counts " + evidence::to_decimal(stated.evidence_count) + " records of " +
              evidence::to_decimal(stated.batch_count) + " batches, and the bundle holds " +
              std::to_string(contents_->envelopes.size()) + " of " +
              std::to_string(exported_per_batch_.size()));
    }
    if (contents_->is_redacted() && !contents_->envelopes.empty()) {
      findings_->unverifiable(
          contents_->subject(), "redacted_fields", ReasonCode::derived_fields_unverifiable,
          "the content of " + std::to_string(contents_->envelopes.size()) +
              " redacted records cannot be compared with what their source "
              "signed; only that the originals existed can. The custody records "
              "are not redacted: they name people and reasons as given");
    }
  }

  void tally() {
    findings_->tally(contents_->subject(), "case_scope", ReasonCode::fields_match, in_scope_,
                     "records are inside the registered scope");
    findings_->tally(contents_->subject(), "event_contract", ReasonCode::fields_match,
                     events_in_contract_, "events fit their contract");
  }

  // ---- Streams ---------------------------------------------------------------------------------

  /// A loss explains a gap only when its statement is signed. No contract carries a statement about
  /// the end of a stream yet, so every stream says that it has none.
  [[nodiscard]] std::vector<evidence::ScopeVerdict> check_streams(
      const std::vector<SourceRecord>& records, const BatchIds& left_out) {
    std::vector<evidence::SignedManifest> manifests;
    for (const auto& [batch_id, view] : *batches_) {
      if (view.manifest != nullptr && !left_out.contains(batch_id)) {
        manifests.push_back(*view.manifest);
      }
    }
    if (manifests.empty()) {
      return {};
    }
    auto streams = evidence::verify_streams(records, manifests,
                                            evidence::sensor_loss_ranges(authentic_records_), {},
                                            examination_->options->policy.allow_warnings);
    if (!streams) {
      findings_->failed(contents_->subject(), "record_chain", ReasonCode::malformed,
                        std::string(to_string(streams.error().code)));
      return {};
    }
    findings_->add(std::move(streams.value().items));
    return std::move(streams.value().scopes);
  }

  // ---- Records on their own --------------------------------------------------------------------

  /// What the ledger says about this envelope. Null when it names another one or none, or when no
  /// manifest that is here covers its batch.
  [[nodiscard]] const EnvelopeRef* reference_of(const JsonValue& envelope,
                                                const std::string& evidence_id) const {
    const auto ref = log_->refs.find(evidence_id);
    if (ref == log_->refs.end() || !is_right_kind(envelope, evidence_id)) {
      return nullptr;
    }
    const auto batch = batches_->find(ref->second.batch_id);
    const auto hash = evidence::envelope_hash(envelope);
    const bool is_the_one = batch != batches_->end() && batch->second.manifest != nullptr && hash &&
                            hash.value() == ref->second.envelope_hash;
    return is_the_one ? &ref->second : nullptr;
  }

  /// Of all proofs for a record the one that proves it. Without one the first, which fails.
  void choose_proof(const std::string& evidence_id, const EnvelopeRef& ref,
                    const std::multimap<std::string, const ProofLine*, std::less<>>& lines) {
    const auto& manifest = batches_->find(ref.batch_id)->second.manifest->manifest;
    const auto [begin, end] = lines.equal_range(evidence_id);
    for (auto line = begin; line != end; ++line) {
      const auto& stated = *line->second;
      proofs_.emplace(evidence_id, &stated);
      const auto item =
          evidence::verify_record_in_batch(manifest, ref.content_hash, stated.proof, "");
      if (stated.batch_id == ref.batch_id && item && is_good(item.value())) {
        proofs_.insert_or_assign(evidence_id, &stated);
        return;
      }
    }
  }

  /// The ledger of an export names the records that belong to it. The other numbers of a batch are
  /// outside, but only where the batch has a record for each of its numbers: otherwise some were
  /// lost before it was signed, and nothing says which.
  [[nodiscard]] NumberRanges numbers_outside() const {
    std::map<std::string, std::set<std::uint64_t>, std::less<>> named;
    for (const auto& [evidence_id, ref] : log_->refs) {
      const auto batch = batches_->find(ref.batch_id);
      if (batch != batches_->end() && batch->second.committed != nullptr &&
          is_of_commit(ref, *batch->second.committed)) {
        named[ref.batch_id].insert(ref.sequence);
      }
    }
    NumberRanges outside;
    for (const auto& [batch_id, numbers] : named) {
      const auto& view = batches_->find(batch_id)->second;
      if (!view.is_authentic || must_be_whole(view)) {
        continue;
      }
      const auto& manifest = view.manifest->manifest;
      if (manifest.last_sequence - manifest.first_sequence + 1 !=
          static_cast<std::uint64_t>(manifest.record_count)) {
        continue;
      }
      auto& ranges = outside[{manifest.source_id, manifest.stream_epoch}];
      auto next = manifest.first_sequence;
      bool has_more = true;
      for (const auto number : numbers) {
        if (number < next || number > manifest.last_sequence) {
          continue;
        }
        if (number > next) {
          ranges.push_back({.from = next, .to = number - 1});
        }
        has_more = number < manifest.last_sequence;
        next = has_more ? number + 1 : number;
      }
      if (has_more) {
        ranges.push_back({.from = next, .to = manifest.last_sequence});
      }
    }
    return outside;
  }

  /// Two signed batches for the same numbers: nothing says which of the two is right. Returns the
  /// names of all such batches. verify_streams() would name only the second of two, and hold the
  /// next batch against the first, so what it says would depend on their hashes.
  [[nodiscard]] BatchIds check_overlaps() {
    BatchIds contested;
    std::map<evidence::StreamKey, std::vector<const evidence::BatchManifest*>> streams;
    for (const auto& [batch_id, view] : *batches_) {
      if (view.manifest != nullptr) {
        const auto& manifest = view.manifest->manifest;
        streams[{manifest.source_id, manifest.stream_epoch}].push_back(&manifest);
      }
    }
    for (auto& [stream, manifests] : streams) {
      std::ranges::sort(manifests, {}, &evidence::BatchManifest::first_sequence);
      const evidence::BatchManifest* furthest = nullptr;
      for (const auto* manifest : manifests) {
        if (furthest != nullptr && manifest->first_sequence <= furthest->last_sequence) {
          contested.insert({furthest->batch_id, manifest->batch_id});
        }
        if (furthest == nullptr || manifest->last_sequence > furthest->last_sequence) {
          furthest = manifest;
        }
      }
    }
    for (const auto& batch_id : contested) {
      findings_->failed(batch_subject(batch_id), "manifest_chain", ReasonCode::equivocation,
                        "two signed batches for the same numbers");
    }
    return contested;
  }

  const Examination* examination_;
  Findings* findings_;
  const Contents* contents_;
  const EvidenceLog* log_;
  const BatchViews* batches_;
  /// batch_id by first evidence_id.
  std::map<std::string, std::string, std::less<>> unsigned_by_first_;
  std::map<std::string, const ProofLine*, std::less<>> proofs_;
  std::map<Sha256Digest, const SourceRecord*> sources_;
  std::set<Sha256Digest> used_sources_;
  std::set<std::string, std::less<>> own_ids_;
  /// The original records in the export.
  std::set<std::string, std::less<>> exported_;
  std::map<Sha256Digest, std::string> by_content_;
  std::map<std::string, std::uint64_t, std::less<>> exported_per_batch_;
  std::vector<SourceRecord> exported_records_;
  std::vector<SourceRecord> authentic_records_;
  /// Records that their source observed later than they arrived.
  struct Early {
    std::uint64_t records = 0;
    evidence::UtcTime latest;
    evidence::UtcTime arrived;
  };
  std::map<std::string, Early, std::less<>> early_;
  std::size_t in_scope_ = 0;
  std::size_t events_in_contract_ = 0;
};

}  // namespace

std::vector<evidence::ScopeVerdict> check_records(const Examination& examination,
                                                  const EvidenceLog& log,
                                                  const BatchViews& batches) {
  return RecordCheck(examination, log, batches).run();
}

OwnProof prove_records(const Examination& examination, const EvidenceLog& log,
                       const BatchViews& batches) {
  return RecordCheck(examination, log, batches).prove();
}

}  // namespace agentforge::forensics::verifier
