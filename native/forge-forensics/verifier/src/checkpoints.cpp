#include "checkpoints.hpp"

#include <algorithm>
#include <iterator>
#include <map>
#include <optional>
#include <set>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

#include "agentforge/evidence/canonical.hpp"
#include "agentforge/evidence/checkpoint.hpp"
#include "agentforge/evidence/encoding.hpp"

namespace agentforge::forensics::verifier {
namespace {

using evidence::KeyOwnerType;
using evidence::Sha256Digest;

[[nodiscard]] std::string checkpoint_subject(const Sha256Digest& hash) {
  return "checkpoint:" + hash.to_string();
}

/// Every copy of each checkpoint. The hash does not cover the signature, so two copies with one
/// hash can differ in it, and every one of them has to be checked.
using Copies = std::map<Sha256Digest, std::vector<evidence::SignedCheckpoint>>;

/// The time of the oldest receipt for each checkpoint. A receipt is no signed document: the vault
/// wrote it into its own bundle. So whatever it says about itself, it is not independent.
[[nodiscard]] std::map<Sha256Digest, evidence::UtcTime> check_receipts(
    const Examination& examination, const Copies& known) {
  auto& findings = *examination.findings;
  std::map<Sha256Digest, evidence::UtcTime> anchored;
  std::set<std::string> seen;
  for (const auto& receipt : examination.contents->receipts) {
    const auto subject = checkpoint_subject(receipt.checkpoint_hash);
    const auto text = evidence::canonicalize(evidence::anchor_receipt_to_json(receipt));
    if (text && !seen.insert(text.value()).second) {
      findings.failed(subject, "anchor", ReasonCode::replay_detected,
                      "one receipt is in the bundle more than once");
      continue;
    }
    if (!known.contains(receipt.checkpoint_hash)) {
      findings.failed(subject, "anchor", ReasonCode::anchor_mismatch,
                      "a receipt for a checkpoint that is not in the bundle");
      continue;
    }
    findings.warn(
        subject, "anchor", ReasonCode::anchor_not_independent,
        receipt.independent
            ? "the receipt calls its anchor independent, and nothing in the bundle shows it"
            : "anchor_type " + receipt.anchor_type + " is not independent of the evidence store");
    const auto [place, is_new] = anchored.emplace(receipt.checkpoint_hash, receipt.anchored_utc);
    if (!is_new) {
      place->second = std::min(place->second, receipt.anchored_utc);
    }
  }
  return anchored;
}

/// Since when a checkpoint is known to exist. The receipt is the word of whoever signed the export,
/// and the time in the checkpoint that of the checkpoint key. No copy was made before the original,
/// so the later of the two counts. Without a time of its own, the receipt alone shows nothing.
[[nodiscard]] std::optional<evidence::UtcTime> known_since(const evidence::Checkpoint& checkpoint,
                                                           const evidence::UtcTime& anchored) {
  if (!checkpoint.created_utc_claimed.has_value()) {
    return std::nullopt;
  }
  const auto created = evidence::parse_utc(*checkpoint.created_utc_claimed);
  return created ? std::optional(std::max(created.value(), anchored)) : std::nullopt;
}

}  // namespace

Checkpoints Checkpoints::check(const Examination& examination, const EvidenceLog& log,
                               const CustodyLog& custody) {
  Checkpoints checkpoints;
  checkpoints.written_ = log.checkpoints;
  checkpoints.add_signatures(examination);
  checkpoints.compare_with_log(examination, log);
  compare_with_custody(examination, log, custody);
  checkpoints.compare_with_pins(examination, log);
  return checkpoints;
}

void Checkpoints::add_signatures(const Examination& examination) {
  auto& findings = *examination.findings;
  const auto& supplied = examination.contents->checkpoints;
  Copies known;
  for (const auto& checkpoint : supplied) {
    // Decoding made sure of its form, so only OpenSSL itself can fail here.
    const auto hash = evidence::checkpoint_hash(checkpoint.checkpoint);
    if (hash) {
      known[hash.value()].push_back(checkpoint);
    }
  }
  const auto anchored = check_receipts(examination, known);
  for (const auto& [hash, copies] : known) {
    const auto& checkpoint = copies.front();  // The hash covers everything but the signature.
    const auto subject = checkpoint_subject(hash);
    if (copies.size() > 1) {
      findings.failed(subject, "checkpoint_chain", ReasonCode::replay_detected,
                      "one checkpoint is in the bundle more than once");
    }
    const auto receipt = anchored.find(hash);
    Held held{.position = checkpoint.checkpoint.position,
              .hash = hash,
              .head_hash = checkpoint.checkpoint.head_hash,
              .previous = checkpoint.checkpoint.prev_checkpoint_hash,
              .usable = false,
              .contradicted = false,
              .known_since = receipt == anchored.end()
                                 ? std::nullopt
                                 : known_since(checkpoint.checkpoint, receipt->second)};
    if (receipt == anchored.end()) {
      findings.unverifiable(subject, "anchor", ReasonCode::anchor_missing,
                            "no receipt: nothing shows that a copy exists elsewhere");
    }
    const auto existence = held.known_since.has_value()
                               ? std::optional(evidence::ExistenceProof{
                                     .anchored_utc = *held.known_since, .independent = false})
                               : std::nullopt;
    auto items =
        evidence::verify_checkpoints(copies, examination.options->policy, examination.trust->keys,
                                     examination.context(existence));
    if (!items) {
      findings.failed(subject, "signature", ReasonCode::malformed,
                      std::string(to_string(items.error().code)));
      continue;
    }
    // Its place in the chain is judged below, with all the others.
    std::erase_if(items.value(), [](const auto& item) { return item.check != "signature"; });
    held.usable =
        !items.value().empty() && std::ranges::all_of(items.value(), is_good) &&
        checkpoint.checkpoint.ledger_id == examination.contents->stated().evidence_excerpt.log_id;
    findings.add(std::move(items).value());
    examination.check_owner(subject, checkpoint.checkpoint.key_id, KeyOwnerType::vault,
                            examination.contents->stated().vault_id);
    if (checkpoint.checkpoint.ledger_id != examination.contents->stated().evidence_excerpt.log_id) {
      findings.failed(subject, "ledger_head", ReasonCode::field_mismatch,
                      "a checkpoint of another ledger");
    }
    held_.push_back(held);
  }
  std::ranges::stable_sort(held_, {}, &Held::position);

  auto chain = evidence::verify_checkpoints(supplied, examination.options->policy,
                                            examination.trust->keys, examination.context({}));
  if (chain) {
    std::erase_if(chain.value(), [](const auto& item) { return item.check == "signature"; });
    findings.add(std::move(chain).value());
  }
}

void Checkpoints::compare_with_log(const Examination& examination, const EvidenceLog& log) {
  auto& findings = *examination.findings;
  const auto subject = log_subject(log.walk);
  std::uint64_t covered = 0;
  bool start_is_known = log.walk.after.position == 0;
  for (auto& held : held_) {
    const auto head = log.walk.head_at(held.position);
    if (held.position > log.walk.last_position()) {
      // An excerpt ends at the newest checkpoint. So entries were cut off here, and what the
      // checkpoint covers cannot be seen.
      held.usable = false;
      held.contradicted = true;
      findings.failed(checkpoint_subject(held.hash), "ledger_head",
                      ReasonCode::checkpoint_inconsistent,
                      "the ledger went on to position " + evidence::to_decimal(held.position) +
                          ", and the bundle shows it only up to " +
                          evidence::to_decimal(log.walk.last_position()));
      continue;
    }
    if (!head.has_value()) {
      continue;  // Before the excerpt. Its place in the chain of checkpoints is checked.
    }
    if (*head != held.head_hash) {
      held.usable = false;
      held.contradicted = true;
      findings.failed(checkpoint_subject(held.hash), "ledger_head",
                      ReasonCode::checkpoint_inconsistent,
                      "the ledger in the bundle has another entry at position " +
                          evidence::to_decimal(held.position));
      continue;
    }
    findings.verified(checkpoint_subject(held.hash), "ledger_head",
                      ReasonCode::checkpoint_consistent);
    covered = std::max(covered, held.position);
    start_is_known = start_is_known || held.position == log.walk.after.position;
  }
  if (!start_is_known) {
    findings.unverifiable(subject, "checkpoint_coverage", ReasonCode::checkpoint_missing,
                          "no checkpoint for the entry before the excerpt");
  }
  if (covered < log.walk.last_position()) {
    findings.unverifiable(subject, "checkpoint_coverage", ReasonCode::checkpoint_missing,
                          "no checkpoint covers the entries up to position " +
                              evidence::to_decimal(log.walk.last_position()));
  } else if (start_is_known) {
    findings.verified(subject, "checkpoint_coverage", ReasonCode::checkpoint_consistent);
  }
  for (const auto& written : log.checkpoints) {
    if (std::ranges::find(held_, written.checkpoint_hash, &Held::hash) == held_.end()) {
      findings.unverifiable(checkpoint_subject(written.checkpoint_hash), "checkpoint_coverage",
                            ReasonCode::checkpoint_missing,
                            "the ledger names it at position " +
                                evidence::to_decimal(written.position) +
                                ", and it is not in the bundle");
    }
  }
}

void Checkpoints::compare_with_custody(const Examination& examination, const EvidenceLog& log,
                                       const CustodyLog& custody) {
  const auto subject = log_subject(custody.walk);
  std::size_t good = 0;
  std::uint64_t covered = custody.walk.after.position;
  for (const auto& written : log.checkpoints) {
    const auto& stated = written.custody_head;
    if (stated.position < custody.walk.after.position) {
      continue;
    }
    const auto head = custody.walk.head_at(stated.position);
    if (!head.has_value()) {
      examination.findings->failed(subject, "ledger_head", ReasonCode::checkpoint_inconsistent,
                                   "the vault recorded " + evidence::to_decimal(stated.position) +
                                       " custody records, and the bundle ends before them");
    } else if (*head != stated.entry_hash) {
      examination.findings->failed(subject, "ledger_head", ReasonCode::checkpoint_inconsistent,
                                   "another record at position " +
                                       evidence::to_decimal(stated.position) +
                                       " than the evidence ledger recorded");
    } else {
      ++good;
      covered = std::max(covered, stated.position);
    }
  }
  if (covered < custody.walk.last_position()) {
    // The last checkpoint records the head of this ledger in an entry after the excerpt, so every
    // bundle has some of these. If one was cut off here, nothing else would show it.
    examination.findings->warn(
        subject, "checkpoint_coverage", ReasonCode::checkpoint_missing,
        "no checkpoint in the bundle covers the custody records after position " +
            evidence::to_decimal(covered) +
            "; that none is missing at the end is the vault's "
            "statement");
  }
  examination.findings->tally(subject, "ledger_head", ReasonCode::checkpoint_consistent, good,
                              "recorded heads");
}

bool Checkpoints::has_no_place_for(std::uint64_t position) const {
  const auto next = std::ranges::upper_bound(held_, position, {}, &Held::position);
  if (next == held_.end()) {
    return false;
  }
  // The checkpoint after the pin names the one before it: there is nothing between the two.
  return next == held_.begin() ? !next->previous.has_value()
                               : next->previous == std::prev(next)->hash;
}

void Checkpoints::compare_with_pins(const Examination& examination, const EvidenceLog& log) {
  auto& findings = *examination.findings;
  const auto& log_id = examination.contents->stated().evidence_excerpt.log_id;
  std::size_t of_this_ledger = 0;
  for (const auto& pin : examination.trust->pinned_checkpoints) {
    if (pin.ledger_id != log_id) {
      continue;
    }
    ++of_this_ledger;
    const auto subject = checkpoint_subject(pin.checkpoint_hash);
    const auto position = evidence::to_decimal(pin.position);
    const auto [first, last] = std::ranges::equal_range(held_, pin.position, {}, &Held::position);
    const auto held = std::ranges::find(first, last, pin.checkpoint_hash, &Held::hash);
    if (held != last && held->contradicted) {
      findings.failed(subject, "pinned_checkpoint", ReasonCode::pinned_checkpoint_mismatch,
                      "the bundle holds the pinned checkpoint of position " + position +
                          ", and its ledger does not lead there");
    } else if (held != last) {
      findings.verified(
          subject, "pinned_checkpoint", ReasonCode::checkpoint_consistent,
          "the history up to position " + position +
              " is the one the trust file knows; what came later is the vault's word");
    } else if (first != last || has_no_place_for(pin.position)) {
      findings.failed(
          subject, "pinned_checkpoint", ReasonCode::pinned_checkpoint_mismatch,
          "the bundle has another history at position " + position + " than the trust file");
    } else {
      findings.unverifiable(subject, "pinned_checkpoint", ReasonCode::checkpoint_missing,
                            "the bundle has no checkpoint at position " + position +
                                " and ends at " + evidence::to_decimal(log.walk.last_position()) +
                                ", so the pinned one was not compared");
    }
  }
  // Said in every report, also when there is none: nothing then speaks against a vault that wrote
  // its own statements anew.
  findings.verified(
      "ledger:" + log_id, "pins", ReasonCode::fields_match,
      std::to_string(of_this_ledger) + " pinned checkpoints for this ledger, " +
          std::to_string(examination.trust->pinned_checkpoints.size() - of_this_ledger) +
          " for others");
}

std::optional<evidence::ExistenceProof> Checkpoints::existence(std::uint64_t position) const {
  std::optional<evidence::UtcTime> oldest;
  for (const auto& held : held_) {
    if (held.usable && held.position >= position && held.known_since.has_value() &&
        (!oldest.has_value() || *held.known_since < *oldest)) {
      oldest = held.known_since;
    }
  }
  return oldest.has_value() ? std::optional(evidence::ExistenceProof{.anchored_utc = *oldest,
                                                                     .independent = false})
                            : std::nullopt;
}

std::optional<evidence::ExistenceProof> Checkpoints::custody_existence(
    std::uint64_t position) const {
  // The entries are in order, so the first that recorded enough is the oldest.
  const auto written = std::ranges::find_if(written_, [position](const WrittenCheckpoint& entry) {
    return entry.custody_head.position >= position;
  });
  return written == written_.end() ? std::nullopt : existence(written->position);
}

void check_custody_signatures(const Examination& examination, const CustodyLog& custody,
                              const Checkpoints& checkpoints) {
  const auto& vault_id = examination.contents->stated().vault_id;
  for (const auto& [custody_id, entry] : custody.entries) {
    const auto subject = "custody:" + evidence::to_decimal(entry.position);
    if (!entry.signature.has_value()) {
      examination.findings->failed(subject, "signature", ReasonCode::signature_malformed,
                                   "a custody record without a signature");
      continue;
    }
    // The signature is over the 32 raw bytes of the entry's hash.
    const std::string message(entry.entry_hash.bytes.begin(), entry.entry_hash.bytes.end());
    auto item = evidence::verify_signature(
        examination.options->policy, examination.trust->keys, *entry.signature,
        evidence::KeyPurpose::custody_signing, evidence::SignatureTag::custody_record, message,
        examination.context(checkpoints.custody_existence(entry.position)), subject);
    if (!item) {
      examination.findings->failed(subject, "signature", ReasonCode::signature_malformed,
                                   std::string(to_string(item.error().code)));
      continue;
    }
    examination.findings->add(std::move(item).value());
    examination.check_owner(subject, entry.signature->key_id, KeyOwnerType::vault, vault_id);
  }
}

}  // namespace agentforge::forensics::verifier
