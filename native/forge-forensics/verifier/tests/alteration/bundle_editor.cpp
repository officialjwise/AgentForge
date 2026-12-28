#include "alteration/bundle_editor.hpp"

#include <algorithm>
#include <cstdint>
#include <map>
#include <utility>

#include <gtest/gtest.h>

#include "agentforge/evidence/canonical.hpp"
#include "agentforge/evidence/encoding.hpp"
#include "agentforge/evidence/ledger/elided_entry.hpp"
#include "agentforge/evidence/ledger/log_entry.hpp"

namespace agentforge::forensics::verifier::testing {
namespace {

namespace exports = evidence::exports;
namespace ledger = evidence::ledger;
using evidence::JsonValue;

constexpr std::string_view kManifest = "export-manifest.json";
constexpr std::string_view kLedger = "evidence-ledger.jsonl";
constexpr std::string_view kAcquired = "acquired/";

[[nodiscard]] std::string canonical(const JsonValue& value) {
  auto text = evidence::canonicalize(value);
  EXPECT_TRUE(text);
  return text ? std::move(text).value() : std::string();
}

[[nodiscard]] std::string role_at(const std::string& path) {
  if (path.starts_with(kAcquired)) {
    return "acquired_object";
  }
  const auto roles = exports::file_roles();
  const auto found = std::ranges::find(roles, path, &exports::FileRole::path);
  EXPECT_NE(found, roles.end()) << path;
  return found == roles.end() ? std::string() : std::string(found->name);
}

}  // namespace

std::string text_in(const JsonValue& value, std::string_view name) {
  const auto* member = value.find(name);
  const auto* text = member == nullptr ? nullptr : member->if_string();
  return text == nullptr ? std::string() : *text;
}

BundleEditor::Lines BundleEditor::lines(const std::string& path) const {
  Lines found;
  const auto* text = bundle_.find(path);
  EXPECT_NE(text, nullptr) << path;
  if (text == nullptr) {
    return found;
  }
  const auto texts = bundle::lines_of(*text).value();  // Views into the bundle's own text.
  for (const auto line : texts) {
    auto value = evidence::parse_json(line);
    EXPECT_TRUE(value) << path;
    found.push_back(std::move(value).value());
  }
  return found;
}

void BundleEditor::set_lines(const std::string& path, const Lines& lines) {
  if (lines.empty()) {
    bundle_.files.erase(path);
    return;
  }
  std::string text;
  for (const auto& line : lines) {
    text += canonical(line) + "\n";
  }
  bundle_.files.insert_or_assign(path, std::move(text));
}

void BundleEditor::edit(const std::string& path, const std::function<void(Lines&)>& change) {
  auto all = lines(path);
  const auto before = all;
  change(all);
  EXPECT_NE(before, all) << path << ": nothing was changed";
  set_lines(path, all);
}

BundleEditor::Manifest BundleEditor::manifest() const {
  auto decoded = exports::decode_signed_export_manifest(lines(std::string(kManifest)).front());
  EXPECT_TRUE(decoded);
  return std::move(decoded).value().manifest;
}

void BundleEditor::sign(const std::function<void(Manifest&)>& change,
                        const evidence::Ed25519PrivateKey* key) {
  auto manifest = this->manifest();
  std::map<std::string, std::string, std::less<>> files;
  manifest.files.clear();
  for (auto& [path, content] : bundle_.files) {
    if (path == kManifest) {
      continue;
    }
    const auto hash = evidence::tagged_hash(evidence::HashTag::raw_object, content).value();
    const auto role = role_at(path);
    auto place =
        role == "acquired_object" ? std::string(kAcquired) + evidence::to_hex(hash.bytes) : path;
    manifest.files.push_back(
        {.path = place, .role = role, .bytes = content.size(), .file_hash = hash});
    files.emplace(std::move(place), std::move(content));
  }
  bundle_.files = std::move(files);
  std::ranges::sort(manifest.files, {}, &exports::ExportFile::path);
  const auto count = [this](std::string_view path, const auto& which) {
    const auto found = bundle_.files.find(path);
    const auto all = found == bundle_.files.end() ? Lines() : lines(found->first);
    return static_cast<std::uint64_t>(std::ranges::count_if(all, which));
  };
  const auto is_elided = [](const JsonValue& line) { return line.find("body") == nullptr; };
  manifest.evidence_excerpt.elided_count = count(kLedger, is_elided);
  manifest.custody_excerpt.elided_count = count("custody-ledger.jsonl", is_elided);
  manifest.evidence_count = count("envelopes.jsonl", [](const JsonValue&) { return true; });
  manifest.batch_count = static_cast<std::uint64_t>(
      std::ranges::count(manifest.files, "acquired_object", &exports::ExportFile::role));
  if (new_end_.has_value()) {
    manifest.evidence_excerpt.last = *new_end_;
  }
  if (new_custody_end_.has_value()) {
    manifest.custody_excerpt.last = *new_custody_end_;
  }
  if (change) {
    change(manifest);
  }
  const auto& signer = key == nullptr ? keys_->exports.private_key : *key;
  manifest.key_id = evidence::derive_key_id("ed25519", signer.public_key().value()).value();
  const auto signed_again = exports::sign_export_manifest(std::move(manifest), signer);
  ASSERT_TRUE(signed_again) << signed_again.error().detail;
  bundle_.files.insert_or_assign(
      std::string(kManifest),
      canonical(exports::signed_export_manifest_to_json(signed_again.value())) + "\n");
}

bool BundleEditor::list_and_sign() {
  auto manifest = this->manifest();
  std::map<std::string, std::string, std::less<>> files;
  for (auto& file : manifest.files) {
    auto& content = bundle_.files.at(file.path);
    file.bytes = content.size();
    file.file_hash = evidence::tagged_hash(evidence::HashTag::raw_object, content).value();
    if (file.role == "acquired_object") {
      file.path = std::string(kAcquired) + evidence::to_hex(file.file_hash.bytes);
    }
    files.emplace(file.path, std::move(content));
  }
  std::ranges::sort(manifest.files, {}, &exports::ExportFile::path);
  const auto signed_again =
      exports::sign_export_manifest(std::move(manifest), keys_->exports.private_key);
  files.emplace(
      kManifest,
      signed_again ? canonical(exports::signed_export_manifest_to_json(signed_again.value())) + "\n"
                   : bundle_.files.at(std::string(kManifest)));
  bundle_.files = std::move(files);
  return signed_again.has_value();
}

void BundleEditor::elide(const std::string& path,
                         const std::function<bool(const JsonValue&)>& which) {
  const auto kind = path == kLedger ? ledger::LogKind::evidence : ledger::LogKind::custody;
  edit(path, [&](Lines& all) {
    for (auto& line : all) {
      if (const auto* body = line.find("body"); body == nullptr || !which(*body)) {
        continue;
      }
      const auto entry = ledger::decode_entry(kind, canonical(line)).value();
      const auto elided = ledger::elide_entry(kind, entry).value();
      line = evidence::parse_json(ledger::encode_elided_entry(elided).value()).value();
    }
  });
}

void BundleEditor::rewrite_ledger(const std::function<bool(JsonValue&)>& change) {
  constexpr auto kKind = ledger::LogKind::evidence;
  const auto manifest = this->manifest();
  ASSERT_EQ(manifest.evidence_excerpt.after.position, 0U) << "only a ledger from its start";
  const auto log_id = manifest.evidence_excerpt.log_id;
  auto head = ledger::empty_log(log_id).value();

  // The old checkpoints in order, and what became of them.
  std::vector<evidence::SignedCheckpoint> checkpoints;
  for (const auto& line : lines("checkpoints.jsonl")) {
    checkpoints.push_back(evidence::decode_signed_checkpoint(line).value());
  }
  std::map<evidence::Sha256Digest, evidence::Sha256Digest> renamed;
  std::vector<evidence::SignedCheckpoint> remade;
  const auto checkpoint_here = [&](std::uint64_t old_position) {
    for (const auto& old : checkpoints) {
      if (old.checkpoint.position != old_position) {
        continue;
      }
      auto checkpoint = old.checkpoint;
      checkpoint.position = head.position;
      checkpoint.head_hash = head.entry_hash;
      if (!remade.empty()) {
        checkpoint.prev_checkpoint_hash =
            evidence::checkpoint_hash(remade.back().checkpoint).value();
      }
      auto made = evidence::sign_checkpoint(checkpoint, keys_->checkpoint.private_key);
      ASSERT_TRUE(made);
      renamed.emplace(evidence::checkpoint_hash(old.checkpoint).value(),
                      evidence::checkpoint_hash(made.value().checkpoint).value());
      remade.push_back(std::move(made).value());
    }
  };

  Lines written;
  std::map<std::string, std::string> moved;  // Old positions of entries that stay, by text.
  std::uint64_t old_position = 0;
  std::string bodies_before;
  std::string bodies_after;
  for (const auto& line : lines(std::string(kLedger))) {
    ++old_position;
    if (const auto* shown = line.find("body"); shown != nullptr) {
      auto body = *shown;
      bodies_before += canonical(body);
      if (!change(body)) {
        checkpoint_here(old_position);
        continue;
      }
      for (const auto* reference : {"accepted_position", "gap_position", "commit_position"}) {
        const auto place = moved.find(text_in(body, reference));
        if (place != moved.end()) {
          body.set(reference, place->second);
        }
      }
      if (const auto* recorded = body.find("custody_head"); recorded != nullptr) {
        const auto now = new_custody_heads_.find(text_in(*recorded, "position"));
        if (now != new_custody_heads_.end()) {
          auto custody_head = *recorded;
          custody_head.set("position", evidence::to_decimal(now->second.position));
          custody_head.set("entry_hash", now->second.entry_hash.to_string());
          body.set("custody_head", custody_head);
        }
      }
      if (const auto hash = evidence::parse_hash_string(text_in(body, "checkpoint_hash")); hash) {
        const auto made = std::ranges::find_if(remade, [&](const auto& checkpoint) {
          return evidence::checkpoint_hash(checkpoint.checkpoint).value() ==
                 renamed.at(hash.value());
        });
        body.set("checkpoint_hash", renamed.at(hash.value()).to_string());
        body.set("signed_checkpoint", evidence::signed_checkpoint_to_json(*made));
      }
      bodies_after += canonical(body);
      const auto entry = ledger::next_entry(kKind, log_id, head, std::move(body)).value();
      written.push_back(evidence::parse_json(ledger::encode_entry(kKind, entry).value()).value());
      head = entry.head();
    } else {
      const ledger::ElidedEntry entry{
          .log_id = log_id,
          .position = head.position + 1,
          .prev_entry_hash = head.entry_hash,
          .body_hash = evidence::parse_hash_string(text_in(line, "body_hash")).value()};
      written.push_back(evidence::parse_json(ledger::encode_elided_entry(entry).value()).value());
      head = ledger::head_after(kKind, entry).value();
    }
    moved.emplace(std::to_string(old_position), std::to_string(head.position));
    checkpoint_here(old_position);
  }
  EXPECT_NE(bodies_before, bodies_after) << "the ledger was not changed";
  set_lines(std::string(kLedger), written);
  new_end_ = head;

  Lines checkpoint_lines;
  checkpoint_lines.reserve(remade.size());
  for (const auto& checkpoint : remade) {
    checkpoint_lines.push_back(evidence::signed_checkpoint_to_json(checkpoint));
  }
  set_lines("checkpoints.jsonl", checkpoint_lines);
  auto receipts = lines("anchor-receipts.jsonl");
  for (auto& receipt : receipts) {
    const auto old = evidence::parse_hash_string(text_in(receipt, "checkpoint_hash")).value();
    receipt.set("checkpoint_hash", renamed.at(old).to_string());
  }
  set_lines("anchor-receipts.jsonl", receipts);
}

void BundleEditor::rewrite_custody(const std::function<bool(JsonValue&)>& change,
                                   const evidence::Ed25519PrivateKey* key) {
  constexpr auto kKind = ledger::LogKind::custody;
  const std::string path = "custody-ledger.jsonl";
  const auto excerpt = manifest().custody_excerpt;
  ASSERT_EQ(excerpt.after.position, 0U) << "only a ledger from its start";
  auto head = ledger::empty_log(excerpt.log_id).value();
  const auto before = lines(path);
  Lines written;
  std::uint64_t old_position = 0;
  for (const auto& line : before) {
    ++old_position;
    if (const auto* shown = line.find("body"); shown != nullptr) {
      auto body = *shown;
      if (!change(body)) {
        new_custody_heads_.insert_or_assign(evidence::to_decimal(old_position), head);
        continue;
      }
      auto entry = ledger::next_entry(kKind, excerpt.log_id, head, std::move(body)).value();
      entry = ledger::sign_entry(kKind, std::move(entry),
                                 key == nullptr ? keys_->custody.private_key : *key)
                  .value();
      written.push_back(evidence::parse_json(ledger::encode_entry(kKind, entry).value()).value());
      head = entry.head();
      new_custody_heads_.insert_or_assign(evidence::to_decimal(old_position), head);
      continue;
    }
    const ledger::ElidedEntry entry{
        .log_id = excerpt.log_id,
        .position = head.position + 1,
        .prev_entry_hash = head.entry_hash,
        .body_hash = evidence::parse_hash_string(text_in(line, "body_hash")).value()};
    written.push_back(evidence::parse_json(ledger::encode_elided_entry(entry).value()).value());
    head = ledger::head_after(kKind, entry).value();
    new_custody_heads_.insert_or_assign(evidence::to_decimal(old_position), head);
  }
  EXPECT_NE(before, written) << "the custody ledger was not changed";
  set_lines(path, written);
  new_custody_end_ = head;
}

void BundleEditor::add_custody(JsonValue body) {
  constexpr auto kKind = ledger::LogKind::custody;
  const auto excerpt = manifest().custody_excerpt;
  auto entry = ledger::next_entry(kKind, excerpt.log_id, new_custody_end_.value_or(excerpt.last),
                                  std::move(body))
                   .value();
  entry = ledger::sign_entry(kKind, std::move(entry), keys_->custody.private_key).value();
  new_custody_end_ = entry.head();
  edit("custody-ledger.jsonl", [&entry](Lines& all) {
    all.push_back(evidence::parse_json(ledger::encode_entry(kKind, entry).value()).value());
  });
}

void BundleEditor::end_ledger_at(std::uint64_t position) {
  const auto start = manifest().evidence_excerpt.after.position;
  edit(std::string(kLedger), [&](Lines& all) {
    const auto kept = static_cast<std::size_t>(position - start);
    ASSERT_LT(kept, all.size()) << "nothing would be cut off";
    const auto hash = evidence::parse_hash_string(text_in(all.at(kept), "prev_entry_hash"));
    new_end_ = evidence::ledger::LogHead{.position = position, .entry_hash = hash.value()};
    all.resize(kept);
  });
}

std::string BundleEditor::original_with(std::string_view text) const {
  std::string found;
  for (const auto& [path, content] : bundle_.files) {
    if (path.starts_with(kAcquired) && content.find(text) != std::string::npos) {
      EXPECT_EQ(found, "") << "two originals hold the text";
      found = path;
    }
  }
  EXPECT_NE(found, "") << "no original holds the text";
  return found;
}

}  // namespace agentforge::forensics::verifier::testing
