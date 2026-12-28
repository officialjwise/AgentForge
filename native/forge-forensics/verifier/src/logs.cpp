#include "logs.hpp"

#include <algorithm>
#include <functional>
#include <map>
#include <string>
#include <string_view>
#include <type_traits>
#include <utility>

#include "agentforge/evidence/encoding.hpp"
#include "agentforge/evidence/exports/excerpt.hpp"
#include "agentforge/evidence/ledger/elided_entry.hpp"
#include "json_reading.hpp"

namespace agentforge::forensics::verifier {
namespace {

namespace exports = evidence::exports;
namespace ledger = evidence::ledger;
using evidence::JsonValue;
using evidence::Sha256Digest;

[[nodiscard]] ReasonCode reason_for(exports::ExcerptCheck check) {
  switch (check) {
    case exports::ExcerptCheck::not_an_entry:
      return ReasonCode::malformed;
    case exports::ExcerptCheck::body_hash_mismatch:
    case exports::ExcerptCheck::entry_hash_mismatch:
      return ReasonCode::hash_mismatch;
    case exports::ExcerptCheck::wrong_elided_count:
      return ReasonCode::field_mismatch;
    default:
      return ReasonCode::chain_break;
  }
}

[[nodiscard]] std::string position_text(std::uint64_t position) {
  return "entry " + evidence::to_decimal(position);
}

/// "3 to 5, 9" and so on. A report item is bounded, so a long list ends with what is not in it.
[[nodiscard]] std::string ranges_text(const std::vector<std::uint64_t>& positions) {
  constexpr std::size_t kMostRanges = 12;
  std::string text;
  std::size_t ranges = 0;
  for (std::size_t index = 0; index < positions.size();) {
    auto end = index;
    while (end + 1 < positions.size() && positions[end + 1] == positions[end] + 1) {
      ++end;
    }
    if (++ranges <= kMostRanges) {
      text += (text.empty() ? "" : ", ") + evidence::to_decimal(positions[index]);
      text += end == index ? "" : " to " + evidence::to_decimal(positions[end]);
    }
    index = end + 1;
  }
  return ranges <= kMostRanges
             ? text
             : text + " and " + std::to_string(ranges - kMostRanges) + " more ranges";
}

/// Walks the lines of one log: its chain first, then each entry that is shown.
class LogReader {
 public:
  LogReader(const Examination& examination, ledger::LogKind kind, const exports::Excerpt& excerpt,
            const std::vector<std::string_view>& lines)
      : findings_(examination.findings), kind_(kind), excerpt_(&excerpt), lines_(&lines) {
    walk_.log_id = excerpt.log_id;
    walk_.after = excerpt.after;
  }

  /// Calls `visit(position, line value, entry)` for every entry that is shown.
  template <typename Visit>
  [[nodiscard]] LogWalk read(const Visit& visit) {
    check_chain();
    walk_.hashes.reserve(lines_->size());
    auto position = excerpt_->after.position;
    std::vector<std::uint64_t> elided;
    for (const auto line : *lines_) {
      ++position;
      if (const auto entry = ledger::decode_entry(kind_, line); entry) {
        walk_.hashes.push_back(entry.value().entry_hash);
        visit(position, line, entry.value());
        continue;
      }
      const auto left_out = ledger::decode_elided_entry(line);
      const auto head = left_out ? ledger::head_after(kind_, left_out.value())
                                 : evidence::Result<ledger::LogHead>::failure(left_out.error());
      if (left_out) {
        elided.push_back(position);
      }
      walk_.hashes.push_back(head ? head.value().entry_hash : Sha256Digest{});
    }
    if (!elided.empty()) {
      findings_->warn(log_subject(walk_), "elided_entries", ReasonCode::entries_elided,
                      std::to_string(elided.size()) + " of " + std::to_string(lines_->size()) +
                          " entries are shown without their content, at " + ranges_text(elided) +
                          "; why is the vault's statement, and the bundle does not give it");
    }
    return std::move(walk_);
  }

 private:
  void check_chain() {
    const std::vector<std::string> lines(lines_->begin(), lines_->end());
    const auto finding = exports::check_excerpt(kind_, *excerpt_, lines);
    const auto subject = log_subject(walk_);
    if (!finding) {
      findings_->failed(subject, "ledger_chain", ReasonCode::malformed,
                        std::string(to_string(finding.error().code)));
    } else if (finding.value().check == exports::ExcerptCheck::ok) {
      findings_->verified(subject, "ledger_chain", ReasonCode::link_verified,
                          std::to_string(lines.size()) + " entries after position " +
                              evidence::to_decimal(excerpt_->after.position));
    } else {
      findings_->failed(subject, "ledger_chain", reason_for(finding.value().check),
                        std::string(exports::to_string(finding.value().check)) + " at line " +
                            std::to_string(finding.value().index + 1));
    }
  }

  Findings* findings_;
  ledger::LogKind kind_;
  const exports::Excerpt* excerpt_;
  const std::vector<std::string_view>* lines_;
  LogWalk walk_;
};

/// Follows the times that the vault wrote into the shown entries of one log.
class ClockOrder {
 public:
  void add(std::uint64_t position, const std::optional<evidence::UtcTime>& recorded_at) {
    if (!recorded_at.has_value()) {
      return;
    }
    if (latest_.has_value() && *recorded_at < *latest_) {
      steps_back_.push_back(position);
    }
    latest_ = latest_.has_value() ? std::max(*latest_, *recorded_at) : *recorded_at;
  }
  /// A clock can be set back, so this is no contradiction. But a time that was changed later looks
  /// the same.
  void report(const std::string& subject, Findings& findings) const {
    if (!steps_back_.empty()) {
      findings.warn(subject, "recorded_times", ReasonCode::ordering_inconsistent,
                    "entries with an earlier time than one before them, at " +
                        ranges_text(steps_back_) +
                        "; the vault's clock was set back, or a time was changed");
    }
  }

 private:
  std::optional<evidence::UtcTime> latest_;
  std::vector<std::uint64_t> steps_back_;
};

/// Adds a problem of one entry. True: the entry fits its contract and can be read.
[[nodiscard]] bool fits(const Fit& fit, std::uint64_t position, const std::string& subject,
                        Findings& findings) {
  if (!fit.known) {
    findings.unverifiable(subject, "entry_contract", ReasonCode::not_understood,
                          position_text(position) + ": a type this program does not know");
    return false;
  }
  if (!fit.problem.empty()) {
    findings.failed(subject, "entry_contract", ReasonCode::malformed,
                    position_text(position) + ": " + fit.problem);
    return false;
  }
  return true;
}

/// Sorts the shown entries of the evidence ledger by what they say.
class EvidenceReader {
 public:
  explicit EvidenceReader(const Examination& examination)
      : examination_(&examination),
        subject_("ledger:" + examination.contents->stated().evidence_excerpt.log_id) {}

  [[nodiscard]] EvidenceLog read() {
    const auto& contents = *examination_->contents;
    LogReader reader(*examination_, ledger::LogKind::evidence, contents.stated().evidence_excerpt,
                     contents.evidence_log);
    log_.walk = reader.read([this](std::uint64_t position, std::string_view /*line*/,
                                   const ledger::LogEntry& entry) { visit(position, entry.body); });
    examination_->findings->tally(subject_, "entry_contract", ReasonCode::fields_match, good_,
                                  "entries");
    clock_.report(subject_, *examination_->findings);
    report_gaps();
    report_links();
    return std::move(log_);
  }

 private:
  void visit(std::uint64_t position, const JsonValue& body) {
    if (!fits(examination_->contracts->check_ledger_body(body), position, subject_,
              *examination_->findings)) {
      return;
    }
    ++good_;
    clock_.add(position, time_of(body, "recorded_at_utc"));
    const auto type = text_of(body, "entry_type");
    const auto batch_id = text_of(body, "batch_id");
    if (type == "batch_accepted") {
      put(log_.accepted, batch_id, accepted(position, body), position);
    } else if (type == "batch_commit") {
      put(log_.committed, batch_id, committed(position, body), position);
    } else if (type == "envelope_ref") {
      put(log_.refs, text_of(body, "evidence_id"), reference(position, body), position);
    } else if (type == "disposition_tombstone") {
      put(log_.tombstones, batch_id,
          Tombstone{.original_hash =
                        hash_of(body, "disposed_object_hash").value_or(Sha256Digest{})},
          position);
    } else if (type == "checkpoint_written") {
      add_checkpoint(position, body);
    } else if (type == "gap_detected") {
      const auto range = range_of(body);
      gaps_.emplace(position, Gap{.stream = stream_text(body),
                                  .missing = {{range.first, range.last}},
                                  .is_declared = is_true(body, "declared")});
    } else if (type == "gap_filled") {
      fill_gap(decimal_of(body, "gap_position").value_or(0), range_of(body));
    } else {
      note(position, type, body);
    }
  }

  /// What the vault noticed about the sources of the case, and nobody else can have noticed. The
  /// exporter shows these entries so that a reader learns of them.
  void note(std::uint64_t position, std::string_view type, const JsonValue& body) {
    if (type == "conflict_detected") {
      warn(position, ReasonCode::equivocation,
           "the vault refused a submission that contradicts evidence it holds");
    } else if (type == "epoch_reused") {
      warn(position, ReasonCode::ordering_inconsistent,
           "a second run of the source used an epoch the vault already held");
    } else if (type == "epoch_link_missing") {
      unlinked_.insert_or_assign(
          stream_text(body),
          position_text(position) + ": " + stream_text(body) +
              " is not linked to the end of an earlier epoch: " + text_of(body, "reason"));
    } else if (type == "epoch_linked") {
      unlinked_.erase(stream_text(body));  // The end of the earlier epoch came late.
    } else if (type == "heartbeat_missing") {
      warn(position, ReasonCode::vault_notice,
           "no heartbeat of " + stream_text(body) + " after " +
               text_of(body, "last_heartbeat_utc") + ": it stopped, or only its connection");
    } else if (type == "loss_declared") {
      const auto count = optional_text_of(body, "count");
      warn(position, ReasonCode::vault_notice,
           stream_text(body) + " reported a loss of " +
               (count.has_value() ? *count + " events" : "events without a number"));
    } else if (type == "batch_without_records") {
      warn(position, ReasonCode::vault_notice,
           "an unsigned statement about lost records of " + stream_text(body) +
               " arrived, and no record with it");
    } else if (type == "range_restated") {
      warn(position, ReasonCode::vault_notice,
           stream_text(body) +
               " sent a range again in another batch; what the vault held stayed as it was");
    }
  }

  struct Range {
    std::uint64_t first = 0;
    std::uint64_t last = 0;
  };
  struct Gap {
    std::string stream;
    /// The last missing number by the first one. The ranges do not overlap.
    std::map<std::uint64_t, std::uint64_t> missing;
    bool is_declared = false;
  };
  [[nodiscard]] static Range range_of(const JsonValue& body) {
    return {.first = decimal_of(body, "first_sequence").value_or(0),
            .last = decimal_of(body, "last_sequence").value_or(0)};
  }
  [[nodiscard]] static std::string stream_text(const JsonValue& body) {
    return text_of(body, "source_id") + " in epoch " + text_of(body, "stream_epoch");
  }
  void fill_gap(std::uint64_t gap_position, Range filled) {
    const auto gap = gaps_.find(gap_position);
    if (gap == gaps_.end() || filled.first > filled.last) {
      return;
    }
    auto& missing = gap->second.missing;
    // The ranges do not overlap. So the first one to look at is the last that begins at or before.
    auto range = missing.upper_bound(filled.first);
    if (range != missing.begin()) {
      --range;
    }
    while (range != missing.end() && range->first <= filled.last) {
      const auto [first, last] = *range;
      if (last < filled.first) {
        ++range;
        continue;
      }
      range = missing.erase(range);
      if (first < filled.first) {
        missing.emplace(first, filled.first - 1);
      }
      if (last > filled.last) {
        missing.emplace(filled.last + 1, last);
      }
    }
  }
  void report_links() {
    for (const auto& [stream, detail] : unlinked_) {
      examination_->findings->warn(subject_, "annotation", ReasonCode::epoch_link_missing, detail);
    }
  }
  /// A gap that the vault recorded, and of which the bundle does not say that it was filled, is a
  /// gap, also where the records on both sides of it are not in the bundle.
  void report_gaps() {
    for (const auto& [position, gap] : gaps_) {
      for (const auto& [first, last] : gap.missing) {
        const auto detail = position_text(position) + ": the records " +
                            evidence::to_decimal(first) + " to " + evidence::to_decimal(last) +
                            " of " + gap.stream +
                            " were missing, and nothing in the bundle says that they came";
        if (gap.is_declared) {
          examination_->findings->warn(subject_, "annotation", ReasonCode::sequence_gap_declared,
                                       detail);
        } else {
          examination_->findings->unverifiable(subject_, "annotation",
                                               ReasonCode::sequence_gap_undeclared, detail);
        }
      }
    }
  }

  void warn(std::uint64_t position, ReasonCode reason, std::string_view what) {
    examination_->findings->warn(subject_, "annotation", reason,
                                 position_text(position) + ": " + std::string(what));
  }

  /// A batch or a record has one entry of each kind. Aborted batches have no commit, and the vault
  /// can accept the same batch again after one: the later entry is then the one that counts.
  template <typename T>
  void put(std::map<std::string, T, std::less<>>& entries, const std::string& id, T value,
           std::uint64_t position) {
    constexpr bool kMayRepeat = std::is_same_v<T, AcceptedBatch> || std::is_same_v<T, Tombstone>;
    if (!kMayRepeat && entries.contains(id)) {
      examination_->findings->failed(subject_, "entry_contract", ReasonCode::field_mismatch,
                                     position_text(position) + ": a second entry for one name");
      return;
    }
    entries.insert_or_assign(id, std::move(value));
  }

  [[nodiscard]] static AcceptedBatch accepted(std::uint64_t position, const JsonValue& body) {
    return {.position = position,
            .manifest_hash = hash_of(body, "manifest_hash"),
            .collector_id = text_of(body, "collector_id"),
            .source_id = text_of(body, "source_id"),
            .stream_epoch = decimal_of(body, "stream_epoch").value_or(0),
            .first_sequence = decimal_of(body, "first_sequence").value_or(0),
            .last_sequence = decimal_of(body, "last_sequence").value_or(0),
            .record_count = count_of(body, "record_count").value_or(0),
            .original_hash = hash_of(body, "acquired_object_hash").value_or(Sha256Digest{}),
            .signing_key_id = optional_text_of(body, "signing_key_id"),
            .authenticity = text_of(body, "source_authenticity"),
            .ingested_at = time_of(body, "retention_basis_utc"),
            .recorded_at = time_of(body, "recorded_at_utc")};
  }
  [[nodiscard]] static CommittedBatch committed(std::uint64_t position, const JsonValue& body) {
    return {.position = position,
            .accepted_position = decimal_of(body, "accepted_position").value_or(0),
            .first_evidence_id = text_of(body, "first_evidence_id"),
            .last_evidence_id = text_of(body, "last_evidence_id"),
            .envelope_count = count_of(body, "envelope_count").value_or(0),
            .builder_version = text_of(body, "envelope_builder_version"),
            .recorded_at = time_of(body, "recorded_at_utc")};
  }
  [[nodiscard]] static EnvelopeRef reference(std::uint64_t position, const JsonValue& body) {
    return {.position = position,
            .batch_id = text_of(body, "batch_id"),
            .leaf_index = count_of(body, "leaf_index").value_or(0),
            .sequence = decimal_of(body, "source_sequence").value_or(0),
            .content_hash = hash_of(body, "content_hash").value_or(Sha256Digest{}),
            .envelope_hash = hash_of(body, "envelope_hash").value_or(Sha256Digest{})};
  }
  void add_checkpoint(std::uint64_t position, const JsonValue& body) {
    const auto stated = hash_of(body, "checkpoint_hash").value_or(Sha256Digest{});
    const auto checkpoint = evidence::decode_signed_checkpoint(*body.find("signed_checkpoint"));
    const auto hash = checkpoint ? evidence::checkpoint_hash(checkpoint.value().checkpoint)
                                 : evidence::Result<Sha256Digest>::failure(checkpoint.error());
    if (!hash || hash.value() != stated) {
      examination_->findings->failed(subject_, "entry_contract", ReasonCode::hash_mismatch,
                                     position_text(position) + ": not the checkpoint it names");
      return;
    }
    const auto& head = *body.find("custody_head");
    log_.checkpoints.push_back(
        {.position = position,
         .checkpoint_hash = stated,
         .custody_head = {.position = decimal_of(head, "position").value_or(0),
                          .entry_hash = hash_of(head, "entry_hash").value_or(Sha256Digest{})}});
  }

  const Examination* examination_;
  std::string subject_;
  EvidenceLog log_;
  ClockOrder clock_;
  /// By the position of the entry that names the gap.
  std::map<std::uint64_t, Gap> gaps_;
  /// By stream, with what to say about it.
  std::map<std::string, std::string> unlinked_;
  std::size_t good_ = 0;
};

/// What the vault recorded about its own checks and about the case.
void note_custody(const CustodyLog& log, const std::string& subject, Findings& findings) {
  for (const auto& [custody_id, entry] : log.entries) {
    if (entry.action == "verification") {
      if (const auto verdict = text_of(entry.details, "verdict"); verdict != "pass") {
        // Nothing honest needs this, so no option of the reader makes it acceptable.
        findings.unverifiable(subject, "annotation", ReasonCode::vault_verification_failed,
                              position_text(entry.position) +
                                  ": the vault checked its own evidence, and the result was " +
                                  verdict);
      }
    } else if (entry.action == "case_scope_conflict") {
      findings.warn(subject, "annotation", ReasonCode::vault_notice,
                    position_text(entry.position) + ": version " +
                        text_of(entry.details, "scope_version") +
                        " of the case's scope was offered with two contents");
    }
  }
}

}  // namespace

std::string log_subject(const LogWalk& walk) { return "ledger:" + walk.log_id; }

std::optional<Sha256Digest> LogWalk::head_at(std::uint64_t position) const {
  if (position == after.position) {
    return after.entry_hash;
  }
  if (position < after.position || position > last_position()) {
    return std::nullopt;
  }
  return hashes[static_cast<std::size_t>(position - after.position - 1)];
}

EvidenceLog read_evidence_log(const Examination& examination) {
  return EvidenceReader(examination).read();
}

CustodyLog read_custody_log(const Examination& examination) {
  const auto& contents = *examination.contents;
  const auto subject = "ledger:" + contents.stated().custody_excerpt.log_id;
  CustodyLog log;
  ClockOrder clock;
  std::size_t good = 0;
  const auto visit = [&](std::uint64_t position, std::string_view line,
                         const ledger::LogEntry& entry) {
    const auto value = evidence::parse_json(line);
    // An entry that does not fit its contract is still signed, and the signature is checked.
    const bool readable = value && fits(examination.contracts->check_custody_line(value.value()),
                                        position, subject, *examination.findings);
    good += readable ? 1U : 0U;
    const auto recorded_at =
        readable ? time_of(entry.body, "recorded_at_utc") : std::optional<evidence::UtcTime>();
    clock.add(position, recorded_at);
    auto custody_id = text_of(entry.body, "custody_id");
    if (custody_id.empty() || log.entries.contains(custody_id)) {
      examination.findings->failed(subject, "entry_contract", ReasonCode::field_mismatch,
                                   position_text(position) + ": no custody_id of its own");
      custody_id = position_text(position);  // No identifier has a space in it.
    }
    log.entries.emplace(
        std::move(custody_id),
        CustodyEntry{.position = position,
                     .recorded_at = recorded_at,
                     .action = readable ? text_of(entry.body, "action") : std::string(),
                     .details = readable ? *entry.body.find("details") : JsonValue(),
                     .signature = entry.signature,
                     .entry_hash = entry.entry_hash});
  };
  LogReader reader(examination, ledger::LogKind::custody, contents.stated().custody_excerpt,
                   contents.custody_log);
  log.walk = reader.read(visit);
  examination.findings->tally(subject, "entry_contract", ReasonCode::fields_match, good, "entries");
  clock.report(subject, *examination.findings);
  note_custody(log, subject, *examination.findings);
  return log;
}

}  // namespace agentforge::forensics::verifier
