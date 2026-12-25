#include "export_plan.hpp"

#include <algorithm>
#include <array>
#include <cstddef>
#include <cstdint>
#include <iterator>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

#include "agentforge/evidence/access/case_scope.hpp"
#include "agentforge/evidence/canonical.hpp"
#include "agentforge/evidence/encoding.hpp"
#include "agentforge/evidence/ledger/elided_entry.hpp"
#include "agentforge/evidence/time.hpp"
#include "agentforge/forensics/retention.hpp"

namespace agentforge::forensics {
namespace {

namespace exports = evidence::exports;
namespace ledger = evidence::ledger;
using evidence::JsonValue;

/// Entries read at once.
constexpr std::size_t kRunLength = 256;
constexpr std::string_view kCheckpointWritten = "checkpoint_written";

template <typename T>
[[nodiscard]] VaultResult<T> pass_on(const VaultError& error) {
  return VaultResult<T>::failure(error);
}

[[nodiscard]] std::string text_of(const JsonValue* object, std::string_view name) {
  const auto* member = object == nullptr ? nullptr : object->find(name);
  const auto* text = member == nullptr ? nullptr : member->if_string();
  return text == nullptr ? std::string() : *text;
}
[[nodiscard]] std::string text_of(const JsonValue& object, std::string_view name) {
  return text_of(&object, name);
}
/// The texts of an array member. nullopt when there is no array.
[[nodiscard]] std::optional<std::vector<std::string>> texts_of(const JsonValue* object,
                                                               std::string_view name) {
  const auto* member = object == nullptr ? nullptr : object->find(name);
  const auto* items = member == nullptr ? nullptr : member->if_array();
  if (items == nullptr) {
    return std::nullopt;
  }
  std::vector<std::string> texts;
  for (const auto& item : *items) {
    if (const auto* text = item.if_string(); text != nullptr) {
      texts.push_back(*text);
    }
  }
  return texts;
}

/// Calls `visit` with the entries at first to last, in order.
template <typename Visit>
[[nodiscard]] VaultResult<void> visit_entries(const SegmentedLog& log,
                                              const std::vector<EntryLocation>& locations,
                                              std::uint64_t first, std::uint64_t last,
                                              const Visit& visit) {
  auto index = static_cast<std::size_t>(first - 1);
  while (index < last) {
    auto end = index;
    while (end + 1 < last && end + 1 - index < kRunLength &&
           locations[end + 1].segment == locations[index].segment) {
      ++end;
    }
    const auto run = log.read_run(locations[index], locations[end]);
    if (!run) {
      return pass_on<void>(run.error());
    }
    for (const auto& entry : run.value()) {
      if (auto visited = visit(entry); !visited) {
        return visited;
      }
    }
    index = end + 1;
  }
  return VaultResult<void>::success();
}

// ---- What an excerpt of the evidence ledger shows ---------------------------------------------

class EvidenceFilter {
 public:
  explicit EvidenceFilter(const ExportedRecords& records)
      : records_(&records), scope_(&records.of_case->scope()) {
    for (const auto& exported : records.batches) {
      streams_.insert(exported.batch->stream);
      commits_.emplace(exported.batch->commit_position, &exported);
    }
  }

  /// Entries about the vault as a whole stay out, except its checkpoints. So do entries that this
  /// program does not know.
  [[nodiscard]] bool shows(const JsonValue& body) const {
    using Test = bool (EvidenceFilter::*)(const JsonValue&) const;
    constexpr std::array<std::pair<std::string_view, Test>, 16> kTests{{
        {"batch_accepted", &EvidenceFilter::names_shown_bytes},
        {"envelope_ref", &EvidenceFilter::names_exported_record},
        {"batch_commit", &EvidenceFilter::names_exported_batch},
        {"duplicate_received", &EvidenceFilter::names_exported_batch},
        {"disposition_tombstone", &EvidenceFilter::names_shown_bytes},
        {"conflict_detected", &EvidenceFilter::is_conflict_of_the_case},
        {"range_restated", &EvidenceFilter::restates_exported_batches},
        {"batch_without_records", &EvidenceFilter::concerns_a_stream_of_the_case},
        {"gap_detected", &EvidenceFilter::concerns_a_stream_of_the_case},
        {"gap_filled", &EvidenceFilter::concerns_a_stream_of_the_case},
        {"epoch_linked", &EvidenceFilter::concerns_a_stream_of_the_case},
        {"epoch_link_missing", &EvidenceFilter::concerns_a_stream_of_the_case},
        {"epoch_reused", &EvidenceFilter::concerns_a_stream_of_the_case},
        {"heartbeat_missing", &EvidenceFilter::concerns_a_stream_of_the_case},
        {"heartbeat_resumed", &EvidenceFilter::concerns_a_stream_of_the_case},
        {"loss_declared", &EvidenceFilter::concerns_a_stream_of_the_case},
    }};
    const auto type = text_of(body, "entry_type");
    const auto* test = std::ranges::find(kTests, type, &std::pair<std::string_view, Test>::first);
    return type == kCheckpointWritten || (test != kTests.end() && (this->*(test->second))(body));
  }

 private:
  [[nodiscard]] bool names_exported_batch(const JsonValue& body) const {
    return records_->find(text_of(body, "batch_id")) != nullptr;
  }
  [[nodiscard]] bool names_shown_bytes(const JsonValue& body) const {
    const auto* exported = records_->find(text_of(body, "batch_id"));
    return exported != nullptr && records_->may_show_hash(*exported);
  }
  /// An envelope_ref holds the hash of the original envelope, which no random value protects.
  [[nodiscard]] bool names_exported_record(const JsonValue& body) const {
    const auto* exported = records_->find(text_of(body, "batch_id"));
    const auto* leaf = body.find("leaf_index");
    const auto* index = leaf == nullptr ? nullptr : leaf->if_integer();
    return exported != nullptr && index != nullptr && records_->mode == exports::ExportMode::full &&
           std::ranges::binary_search(exported->leaves, static_cast<std::uint32_t>(*index));
  }
  /// What the vault noticed about a source of the case while its scope was open: gaps, losses,
  /// missing heartbeats. It concerns no single record, and without it a reader could take what the
  /// bundle holds for everything there was.
  [[nodiscard]] bool concerns_a_stream_of_the_case(const JsonValue& body) const {
    const auto epoch = evidence::parse_decimal_u64(text_of(body, "stream_epoch"));
    const auto at = evidence::parse_utc(text_of(body, "recorded_at_utc"));
    if (!epoch || !at) {
      return false;
    }
    const evidence::StreamKey stream{.source_id = text_of(body, "source_id"),
                                     .stream_epoch = epoch.value()};
    if (!std::ranges::binary_search(scope_->source_ids, stream.source_id) ||
        (scope_->ingest_from_utc.has_value() && at.value() < *scope_->ingest_from_utc) ||
        (scope_->ingest_until_utc.has_value() && at.value() >= *scope_->ingest_until_utc)) {
      return false;
    }
    return streams_.contains(stream) || (records_->whole_case && scope_->evidence_ranges.empty());
  }
  /// Two contents for one batch_id name the hashes of the batches, two for one sequence those of
  /// the records.
  [[nodiscard]] bool is_conflict_of_the_case(const JsonValue& body) const {
    return text_of(body, "kind") == "batch_conflict" ? names_shown_bytes(body)
                                                     : concerns_a_stream_of_the_case(body);
  }
  /// The bytes that arrived again hold what the batches of the range hold.
  [[nodiscard]] bool restates_exported_batches(const JsonValue& body) const {
    const auto positions = texts_of(&body, "held_commit_positions");
    return positions.has_value() && records_->mode == exports::ExportMode::full &&
           std::ranges::all_of(*positions, [this](const std::string& text) {
             const auto position = evidence::parse_decimal_u64(text);
             const auto held = position ? commits_.find(position.value()) : commits_.end();
             return held != commits_.end() && held->second->whole();
           });
  }

  const ExportedRecords* records_;
  const evidence::access::CaseScope* scope_;
  std::set<evidence::StreamKey> streams_;
  std::map<std::uint64_t, const ExportedBatch*> commits_;
};

// ---- What an excerpt of the custody ledger shows ----------------------------------------------

/// Called for every record in order, because the outcome of an access follows its first record.
class CustodyFilter {
 public:
  explicit CustodyFilter(const ExportedRecords& records) : records_(&records) {
    for (const auto& batch : records.store->ledger().state().batches()) {
      const auto* exported = records.find(batch.batch_id);
      originals_.emplace(
          batch.acquired.hash.to_string(),
          Original{.exported = exported,
                   .is_signed = batch.manifest_hash.has_value(),
                   .may_show = exported != nullptr && records.may_show_hash(*exported)});
    }
  }

  [[nodiscard]] bool shows(const JsonValue& body) {
    const auto case_id = text_of(body, "case_id");
    if (!case_id.empty() && case_id != records_->of_case->registered.case_id) {
      return false;
    }
    if (names_unprotected_bytes(body)) {
      return false;
    }
    const auto action = text_of(body, "action");
    if (case_id.empty()) {
      return concerns_exported_batches(body, action);
    }
    return records_->whole_case || concerns_chosen_records(body, action);
  }

 private:
  struct Original {
    const ExportedBatch* exported = nullptr;
    bool is_signed = false;
    bool may_show = false;
  };

  [[nodiscard]] const Original* original(const std::string& hash) const {
    const auto found = originals_.find(hash);
    return found == originals_.end() ? nullptr : &found->second;
  }
  [[nodiscard]] bool names_unprotected_bytes(const JsonValue& body) const {
    const auto hashes = texts_of(&body, "object_hashes").value_or(std::vector<std::string>());
    return std::ranges::any_of(hashes, [this](const std::string& hash) {
      const auto* held = original(hash);
      return held != nullptr && !held->is_signed && !held->may_show;
    });
  }
  /// A record without a case. Its reason can speak of everything it names, so apart from the
  /// arrival of a batch it is shown only when all of that is in the bundle.
  [[nodiscard]] bool concerns_exported_batches(const JsonValue& body,
                                               std::string_view action) const {
    if (action != "acquisition" && action != "verification" && action != "disposition") {
      return false;
    }
    const auto hashes = texts_of(&body, "object_hashes").value_or(std::vector<std::string>());
    return !hashes.empty() && std::ranges::all_of(hashes, [&](const std::string& hash) {
      const auto* held = original(hash);
      return held != nullptr && held->exported != nullptr &&
             (action == "acquisition" || held->exported->whole());
    });
  }
  /// Of a case of which only some records are exported: its scopes, its holds, and the accesses to
  /// these records alone.
  [[nodiscard]] bool concerns_chosen_records(const JsonValue& body, std::string_view action) {
    if (action != "access") {
      return action == "case_scope_registered" || action == "case_scope_conflict" ||
             action == "hold_placed" || action == "hold_released";
    }
    const auto* details = body.find("details");
    const auto* accessed = body.find("access");
    const auto target = text_of(details, "target_access_id");
    const auto attempt = target.empty() ? attempt_of(accessed, "access_id", "attempt")
                                        : attempt_of(details, "target_access_id", "target_attempt");
    if (const auto ids = texts_of(details, "evidence_ids"); ids.has_value()) {
      if (ids->empty() || !std::ranges::all_of(*ids, [this](const std::string& evidence_id) {
            return records_->chosen.contains(evidence_id);
          })) {
        return false;
      }
      shown_attempts_.insert(attempt);
      return true;
    }
    return shown_attempts_.contains(attempt);
  }
  [[nodiscard]] static AttemptKey attempt_of(const JsonValue* object, std::string_view id,
                                             std::string_view number) {
    const auto* member = object == nullptr ? nullptr : object->find(number);
    const auto* attempt = member == nullptr ? nullptr : member->if_integer();
    return {text_of(object, id), attempt == nullptr ? 0 : *attempt};
  }

  const ExportedRecords* records_;
  std::map<std::string, Original, std::less<>> originals_;
  std::set<AttemptKey> shown_attempts_;
};

// ---- Excerpts ---------------------------------------------------------------------------------

/// Which entries of a log a bundle shows.
struct Shown {
  /// By position from 1.
  std::vector<bool> entries;
  /// The first entry about the case. Unset: there is none.
  std::optional<std::uint64_t> first;
};

[[nodiscard]] VaultResult<exports::Excerpt> write_excerpt(
    const SegmentedLog& log, const std::vector<EntryLocation>& locations, std::uint64_t after,
    std::uint64_t last, const Shown& shown, LineSink& lines) {
  exports::Excerpt excerpt;
  excerpt.log_id = log.options().log_id;
  const auto kind = log.options().kind;
  const auto written = visit_entries(
      log, locations, after + 1, last, [&](const LogEntry& entry) -> VaultResult<void> {
        if (entry.position == after + 1) {
          excerpt.after = {.position = after, .entry_hash = entry.prev_entry_hash};
        }
        excerpt.last = entry.head();
        auto line = evidence::Result<std::string>::success({});
        if (shown.entries[static_cast<std::size_t>(entry.position - 1)]) {
          line = ledger::encode_entry(kind, entry);
        } else {
          const auto elided = ledger::elide_entry(kind, entry);
          line = elided ? ledger::encode_elided_entry(elided.value())
                        : evidence::Result<std::string>::failure(elided.error());
          ++excerpt.elided_count;
        }
        if (!line) {
          return VaultResult<void>::failure(
              vault_error(VaultErrorCode::internal_error, "an excerpt", line.error()));
        }
        lines.add(line.value());
        return VaultResult<void>::success();
      });
  return written ? VaultResult<exports::Excerpt>::success(std::move(excerpt))
                 : pass_on<exports::Excerpt>(written.error());
}

/// The checkpoints of the ledger with their receipts, from the first one: each names the one before
/// it, so a reader can follow them only from there.
[[nodiscard]] VaultResult<void> write_checkpoints(const EvidenceLedger& evidence,
                                                  const LedgerFiles& files) {
  const auto add = [](const JsonValue& value, LineSink& lines) -> VaultResult<void> {
    const auto text = evidence::canonicalize(value);
    if (!text) {
      return VaultResult<void>::failure(
          vault_error(VaultErrorCode::internal_error, "a checkpoint", text.error()));
    }
    lines.add(text.value());
    return VaultResult<void>::success();
  };
  for (const auto& mark : evidence.state().checkpoints()) {
    const auto entry = evidence.log().read(
        evidence.state().locations()[static_cast<std::size_t>(mark.entry_position - 1)]);
    if (!entry) {
      return pass_on<void>(entry.error());
    }
    const auto* checkpoint = entry.value().body.find("signed_checkpoint");
    const auto* receipts = entry.value().body.find("anchor_receipts");
    if (checkpoint == nullptr || receipts == nullptr || receipts->if_array() == nullptr) {
      return vault_fail<void>(VaultErrorCode::log_corrupt, "checkpoint_written");
    }
    if (auto added = add(*checkpoint, *files.checkpoints); !added) {
      return added;
    }
    for (const auto& receipt : *receipts->if_array()) {
      if (auto added = add(receipt, *files.receipts); !added) {
        return added;
      }
    }
  }
  return VaultResult<void>::success();
}

template <typename Filter>
[[nodiscard]] VaultResult<Shown> judge(const SegmentedLog& log,
                                       const std::vector<EntryLocation>& locations,
                                       std::uint64_t last, Filter filter) {
  Shown shown;
  shown.entries.reserve(static_cast<std::size_t>(last));
  const auto read =
      visit_entries(log, locations, 1, last, [&](const LogEntry& entry) -> VaultResult<void> {
        const bool shows = filter.shows(entry.body);
        if (shows && !shown.first.has_value() &&
            text_of(entry.body, "entry_type") != kCheckpointWritten) {
          shown.first = entry.position;
        }
        shown.entries.push_back(shows);
        return VaultResult<void>::success();
      });
  return read ? VaultResult<Shown>::success(std::move(shown)) : pass_on<Shown>(read.error());
}

}  // namespace

const ExportedBatch* ExportedRecords::find(std::string_view batch_id) const {
  const auto* batch = store->ledger().state().batch(batch_id);
  if (batch == nullptr) {
    return nullptr;
  }
  const auto found = std::ranges::lower_bound(
      batches, batch->commit_position, {},
      [](const ExportedBatch& exported) { return exported.batch->commit_position; });
  return found != batches.end() && found->batch == batch ? &*found : nullptr;
}

std::uint64_t ExportedRecords::record_count() const {
  std::uint64_t count = 0;
  for (const auto& exported : batches) {
    count += exported.leaves.size();
  }
  return count;
}

VaultResult<std::optional<ExportedRecords>> choose_records(
    TenantStore& store, const CaseRecord& of_case, exports::ExportMode mode,
    const std::vector<std::string>& evidence_ids) {
  using Chosen = VaultResult<std::optional<ExportedRecords>>;
  const auto& scope = of_case.scope();
  ExportedRecords records{
      .store = &store,
      .of_case = &of_case,
      .mode = mode,
      .whole_case = evidence_ids.empty(),
      .batches = {},
      .chosen = std::set<std::string, std::less<>>(evidence_ids.begin(), evidence_ids.end())};
  for (const auto& batch : store.ledger().state().batches()) {
    if (!scope_touches(scope, batch)) {
      continue;
    }
    if (!records.whole_case) {
      const auto next = records.chosen.lower_bound(batch.first_evidence_id);
      if (next == records.chosen.end() || *next > batch.last_evidence_id) {
        continue;
      }
    }
    const auto refs = store.ledger().log().read_run(batch.first_ref, batch.last_ref);
    if (!refs) {
      return Chosen::failure(refs.error());
    }
    ExportedBatch exported{.batch = &batch, .leaves = {}};
    for (std::uint32_t leaf = 0; leaf < refs.value().size(); ++leaf) {
      const auto evidence_id = text_of(refs.value()[leaf].body, "evidence_id");
      if ((records.whole_case || records.chosen.contains(evidence_id)) &&
          scope_contains(scope, {.tenant_id = store.tenant_id(),
                                 .source_id = batch.stream.source_id,
                                 .evidence_id = evidence_id,
                                 .ingest_time_utc = batch.accepted_at_utc})) {
        exported.leaves.push_back(leaf);
      }
    }
    if (!exported.leaves.empty()) {
      records.batches.push_back(std::move(exported));
    }
  }
  if (!records.whole_case && records.record_count() != records.chosen.size()) {
    return Chosen::success(std::nullopt);
  }
  return Chosen::success(std::move(records));
}

bool LineSink::add(std::string_view line) {
  if (line.size() >= *room_) {
    *room_ = 0;
    text_.clear();
    return false;
  }
  *room_ -= line.size() + 1;
  text_ += line;
  text_ += '\n';
  return true;
}

VaultResult<LedgerExcerpts> write_excerpts(const ExportedRecords& records,
                                           const LedgerFiles& files) {
  using Written = VaultResult<LedgerExcerpts>;
  const auto& evidence = records.store->ledger();
  const auto& custody = records.store->custody();
  const auto& checkpoints = evidence.state().checkpoints();
  if (checkpoints.empty()) {
    return vault_fail<LedgerExcerpts>(VaultErrorCode::internal_error, "no checkpoint");
  }
  LedgerExcerpts excerpts;

  // From the checkpoint before the first entry about the case to the newest checkpoint.
  const auto last = checkpoints.back().position;
  const auto shown =
      judge(evidence.log(), evidence.state().locations(), last, EvidenceFilter(records));
  if (!shown) {
    return Written::failure(shown.error());
  }
  std::uint64_t after = 0;
  std::uint64_t custody_after = 0;
  for (const auto& mark : checkpoints) {
    if (mark.position < shown.value().first.value_or(last)) {
      after = mark.position;
    }
  }
  auto written = write_excerpt(evidence.log(), evidence.state().locations(), after, last,
                               shown.value(), *files.evidence);
  if (!written) {
    return Written::failure(written.error());
  }
  excerpts.evidence = std::move(written).value();

  // The same for the custody ledger, up to the record before the one of this export.
  const auto custody_last = custody.log().head().position;
  const auto custody_shown =
      judge(custody.log(), custody.state().locations(), custody_last, CustodyFilter(records));
  if (!custody_shown) {
    return Written::failure(custody_shown.error());
  }
  for (const auto& mark : checkpoints) {
    if (mark.custody_head.position < custody_shown.value().first.value_or(custody_last)) {
      custody_after = std::max(custody_after, mark.custody_head.position);
    }
  }
  written = write_excerpt(custody.log(), custody.state().locations(), custody_after, custody_last,
                          custody_shown.value(), *files.custody);
  if (!written) {
    return Written::failure(written.error());
  }
  excerpts.custody = std::move(written).value();
  if (auto added = write_checkpoints(evidence, files); !added) {
    return Written::failure(added.error());
  }
  return Written::success(std::move(excerpts));
}

}  // namespace agentforge::forensics
