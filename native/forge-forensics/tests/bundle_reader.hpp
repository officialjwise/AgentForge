#pragma once

#include <algorithm>
#include <cstddef>
#include <cstdint>
#include <map>
#include <optional>
#include <set>
#include <string>
#include <string_view>
#include <utility>
#include <variant>
#include <vector>

#include <gtest/gtest.h>

#include "agentforge/evidence/access/case_scope.hpp"
#include "agentforge/evidence/canonical.hpp"
#include "agentforge/evidence/checkpoint.hpp"
#include "agentforge/evidence/encoding.hpp"
#include "agentforge/evidence/envelope.hpp"
#include "agentforge/evidence/exports/export_manifest.hpp"
#include "agentforge/evidence/hash.hpp"
#include "agentforge/evidence/keys.hpp"
#include "agentforge/evidence/ledger/elided_entry.hpp"
#include "agentforge/evidence/ledger/log_entry.hpp"
#include "agentforge/evidence/manifest.hpp"
#include "agentforge/evidence/merkle.hpp"
#include "agentforge/evidence/source_record.hpp"
#include "agentforge/forensics/memory_file_system.hpp"
#include "agentforge/forensics/submission.hpp"
#include "contract_schemas.hpp"

namespace agentforge::forensics::testing {

namespace exports = evidence::exports;
namespace ledger_log = evidence::ledger;

/// Checks an export bundle as somebody would who has nothing but its directory and a list of
/// trusted keys. Every check fails the test it runs in. It uses the rules of evidence-integrity
/// and the contract schemas, and no code of the vault's writer.
class BundleReader {
 public:
  BundleReader(const MemoryFileSystem& files, std::string directory, evidence::KeyRegistry trust)
      : files_(&files), directory_(std::move(directory)), trust_(std::move(trust)) {}

  void read() {
    ASSERT_NO_FATAL_FAILURE(read_manifest());
    ASSERT_NO_FATAL_FAILURE(check_files());
    ASSERT_NO_FATAL_FAILURE(check_ledgers());
    ASSERT_NO_FATAL_FAILURE(check_checkpoints());
    ASSERT_NO_FATAL_FAILURE(check_evidence());
  }

  [[nodiscard]] const exports::ExportManifest& manifest() const { return manifest_->manifest; }
  [[nodiscard]] bool has(const std::string& path) const { return contents_.contains(path); }
  [[nodiscard]] const std::map<std::string, std::string>& contents() const { return contents_; }
  /// The lines of a file, or none when the bundle does not have it.
  [[nodiscard]] std::vector<evidence::JsonValue> lines(const std::string& path) const {
    std::vector<evidence::JsonValue> found;
    for (const auto& line : texts(path)) {
      auto value = evidence::parse_json(line);
      EXPECT_TRUE(value) << path;
      found.push_back(value ? std::move(value).value() : evidence::JsonValue());
    }
    return found;
  }
  /// The bodies of the entries that an excerpt shows, by position.
  [[nodiscard]] std::map<std::uint64_t, evidence::JsonValue> shown(const std::string& path) const {
    std::map<std::uint64_t, evidence::JsonValue> found;
    for (const auto& line : lines(path)) {
      if (const auto* body = line.find("body"); body != nullptr) {
        found.emplace(evidence::parse_decimal_u64(text(line, "position")).value(), *body);
      }
    }
    return found;
  }
  /// The bodies of one type or action.
  [[nodiscard]] std::vector<evidence::JsonValue> shown_as(const std::string& path,
                                                          std::string_view type) const {
    std::vector<evidence::JsonValue> found;
    for (const auto& [position, body] : shown(path)) {
      if (text(body, "entry_type") == type || text(body, "action") == type) {
        found.push_back(body);
      }
    }
    return found;
  }
  [[nodiscard]] std::vector<evidence::JsonValue> envelopes() const {
    return lines(is_redacted() ? "redacted-envelopes.jsonl" : "envelopes.jsonl");
  }
  /// The original records in the bundle.
  [[nodiscard]] std::set<std::string> evidence_ids() const {
    std::set<std::string> found;
    for (const auto& envelope : envelopes()) {
      found.insert(original_of(envelope));
    }
    return found;
  }
  /// Does any file of the bundle hold this text?
  [[nodiscard]] bool mentions(std::string_view text) const {
    return std::ranges::any_of(contents_, [text](const auto& file) {
      return file.first.find(text) != std::string::npos ||
             file.second.find(text) != std::string::npos;
    });
  }
  /// The batches whose original the manifest says is withheld for this reason.
  [[nodiscard]] std::vector<std::string> withheld(std::string_view reason) const {
    for (const auto& item : manifest().withheld) {
      if (item.reason == reason) {
        EXPECT_EQ(item.batch_count, item.batch_ids.size());
        return item.batch_ids;
      }
    }
    return {};
  }

 private:
  [[nodiscard]] static std::string text(const evidence::JsonValue& value, std::string_view name) {
    const auto* member = value.find(name);
    const auto* found = member == nullptr ? nullptr : member->if_string();
    return found == nullptr ? "" : *found;
  }
  [[nodiscard]] bool is_redacted() const {
    return manifest().mode == exports::ExportMode::redacted;
  }
  [[nodiscard]] std::string original_of(const evidence::JsonValue& envelope) const {
    return is_redacted() ? *envelope.find("derived_from")->if_array()->front().if_string()
                         : text(envelope, "evidence_id");
  }
  [[nodiscard]] std::vector<std::string> texts(const std::string& path) const {
    std::vector<std::string> found;
    const auto file = contents_.find(path);
    if (file == contents_.end()) {
      return found;
    }
    EXPECT_TRUE(file->second.ends_with('\n')) << path;
    for (std::size_t start = 0; start < file->second.size();) {
      const auto end = file->second.find('\n', start);
      found.push_back(file->second.substr(start, end - start));
      start = end == std::string::npos ? file->second.size() : end + 1;
    }
    return found;
  }
  /// The value of canonical JSON, valid under the contract.
  [[nodiscard]] static evidence::JsonValue expect_document(const std::string& line,
                                                           const std::string& schema) {
    const auto value = evidence::parse_json(line);
    EXPECT_TRUE(value);
    if (!value) {
      return {};
    }
    EXPECT_EQ(evidence::canonicalize(value.value()).value(), line);
    EXPECT_EQ(schema_problem(value.value(), schema), "");
    return value.value();
  }
  [[nodiscard]] static evidence::VerificationPolicy policy() {
    return {.allow_test_keys = true,
            .unknown_key = evidence::UnknownKeyOutcome::failed,
            .allow_non_independent_anchors = true,
            .allow_warnings = true};
  }
  static void expect_good(const evidence::VerificationItem& item) {
    EXPECT_TRUE(item.status == evidence::VerificationStatus::verified ||
                item.status == evidence::VerificationStatus::warning)
        << item.subject << " " << item.check << " " << evidence::to_string(item.reason);
  }

  void read_manifest() {
    for (const auto& path : files_->files_under(directory_)) {
      contents_.emplace(path.substr(directory_.size() + 1), files_->content(path));
    }
    ASSERT_TRUE(contents_.contains("export-manifest.json"));
    const auto text = texts("export-manifest.json");
    ASSERT_EQ(text.size(), 1U);
    auto decoded = exports::decode_signed_export_manifest(
        expect_document(text.front(), "schemas/evidence/export-manifest.v1.schema.json"));
    ASSERT_TRUE(decoded) << decoded.error().detail;
    manifest_ = std::move(decoded).value();
    // Every bundle of this vault says, in a form a program can read, what no redaction touched.
    EXPECT_EQ(manifest_->manifest.not_redacted,
              (std::vector<std::string>{"custody_records", "manifest_names"}));
    EXPECT_EQ(manifest_->manifest.schema_minor, exports::kExportManifestMinor);
    const auto item = exports::verify_export_signature(*manifest_, policy(), trust_, {});
    ASSERT_TRUE(item);
    EXPECT_EQ(item.value().status, evidence::VerificationStatus::verified);
  }

  /// The files are the ones the manifest lists, byte for byte, and every line of them is a value
  /// of the contract its role names.
  void check_files() {
    EXPECT_EQ(contents_.size(), manifest().files.size() + 1);
    const std::map<std::string, std::string> schemas{{"case_scope", "evidence-access/case-scope"},
                                                     {"checkpoints", "evidence/checkpoint"},
                                                     {"anchor_receipts", "evidence/anchor-receipt"},
                                                     {"key_records", "evidence/key-record"},
                                                     {"batch_manifests", "evidence/batch-manifest"},
                                                     {"inclusion_proofs", "evidence/export-proof"},
                                                     {"envelopes", "evidence/envelope"},
                                                     {"redacted_envelopes", "evidence/envelope"},
                                                     {"source_records", "evidence/source-record"}};
    for (const auto& file : manifest().files) {
      ASSERT_TRUE(contents_.contains(file.path)) << file.path;
      const auto& content = contents_.at(file.path);
      EXPECT_EQ(content.size(), file.bytes) << file.path;
      EXPECT_EQ(evidence::tagged_hash(evidence::HashTag::raw_object, content).value(),
                file.file_hash)
          << file.path;
      const auto schema = schemas.find(file.role);
      if (schema == schemas.end()) {
        continue;
      }
      for (const auto& line : texts(file.path)) {
        static_cast<void>(expect_document(line, "schemas/" + schema->second + ".v1.schema.json"));
      }
    }
    const auto scope = lines("case-scope.json");
    ASSERT_EQ(scope.size(), 1U);
    const auto decoded = evidence::access::decode_case_scope(scope.front());
    ASSERT_TRUE(decoded);
    EXPECT_EQ(evidence::access::case_scope_digest(decoded.value()).value(),
              manifest().scope_digest);
    EXPECT_EQ(decoded.value().case_id, manifest().case_id);
  }

  void check_ledgers() {
    check_ledger("evidence-ledger.jsonl", ledger_log::LogKind::evidence,
                 manifest().evidence_excerpt, "evidence/ledger-entry");
    check_ledger("custody-ledger.jsonl", ledger_log::LogKind::custody, manifest().custody_excerpt,
                 "evidence/custody-record");
  }
  void check_ledger(const std::string& path, ledger_log::LogKind kind,
                    const exports::Excerpt& excerpt, const std::string& schema) {
    const auto found = texts(path);
    const auto finding = exports::check_excerpt(kind, excerpt, found);
    ASSERT_TRUE(finding);
    EXPECT_EQ(finding.value().check, exports::ExcerptCheck::ok)
        << path << " " << exports::to_string(finding.value().check) << " at "
        << finding.value().index;
    for (const auto& line : found) {
      const bool elided = line.find("\"body\":") == std::string::npos;
      const auto value = expect_document(
          line, "schemas/" + (elided ? "evidence/elided-entry" : schema) + ".v1.schema.json");
      if (elided || kind != ledger_log::LogKind::custody) {
        continue;
      }
      const auto entry = ledger_log::decode_entry(kind, line);
      ASSERT_TRUE(entry);
      const auto* key = trust_.find(text(*value.find("signature"), "key_id"));
      ASSERT_NE(key, nullptr);
      EXPECT_EQ(key->purpose, evidence::KeyPurpose::custody_signing);
      EXPECT_TRUE(
          ledger_log::verify_entry_signature(kind, entry.value(), key->key_id, key->public_key)
              .value());
    }
  }

  /// The checkpoints form one chain, each has its receipt, and the excerpt of the evidence ledger
  /// lies between two of them.
  void check_checkpoints() {
    std::vector<evidence::SignedCheckpoint> checkpoints;
    std::set<std::pair<std::uint64_t, evidence::Sha256Digest>> ends{
        {0, manifest().evidence_excerpt.after.entry_hash}};
    for (const auto& line : lines("checkpoints.jsonl")) {
      const auto decoded = evidence::decode_signed_checkpoint(line);
      ASSERT_TRUE(decoded);
      checkpoints.push_back(decoded.value());
      const auto& checkpoint = decoded.value().checkpoint;
      EXPECT_EQ(checkpoint.ledger_id, manifest().evidence_excerpt.log_id);
      ends.emplace(checkpoint.position, checkpoint.head_hash);
    }
    ASSERT_FALSE(checkpoints.empty());
    const auto items = evidence::verify_checkpoints(checkpoints, policy(), trust_, {});
    ASSERT_TRUE(items);
    for (const auto& item : items.value()) {
      expect_good(item);
    }
    const auto receipts = lines("anchor-receipts.jsonl");
    ASSERT_EQ(receipts.size(), checkpoints.size());
    for (std::size_t index = 0; index < receipts.size(); ++index) {
      const auto receipt = evidence::decode_anchor_receipt(receipts[index]);
      ASSERT_TRUE(receipt);
      expect_good(evidence::verify_anchor_receipt(receipt.value(), checkpoints[index]).value());
    }
    const auto& excerpt = manifest().evidence_excerpt;
    EXPECT_TRUE(ends.contains({excerpt.after.position, excerpt.after.entry_hash}));
    EXPECT_EQ(excerpt.last.position, checkpoints.back().checkpoint.position);
    EXPECT_EQ(excerpt.last.entry_hash, checkpoints.back().checkpoint.head_hash);
  }

  /// Every envelope follows from what its source signed, as far as this kind of bundle shows it.
  void check_evidence() {
    std::map<std::string, evidence::SignedManifest> batches;
    for (const auto& line : lines("batch-manifests.jsonl")) {
      const auto batch = evidence::decode_signed_manifest(line);
      ASSERT_TRUE(batch);
      const auto item = evidence::verify_signature(
          policy(), trust_, batch.value().signature, evidence::KeyPurpose::batch_signing,
          evidence::SignatureTag::batch_manifest,
          evidence::canonical_manifest(batch.value().manifest).value(), {}, "batch");
      ASSERT_TRUE(item);
      // No time is stated for the check, so only the signature itself is in question.
      EXPECT_NE(item.value().reason, evidence::ReasonCode::signature_invalid);
      EXPECT_NE(item.value().status, evidence::VerificationStatus::failed);
      batches.emplace(batch.value().manifest.batch_id, batch.value());
    }
    std::map<std::string, evidence::JsonValue> proofs;
    for (const auto& line : lines("inclusion-proofs.jsonl")) {
      EXPECT_TRUE(proofs.emplace(text(line, "evidence_id"), line).second);
    }
    const auto sources = source_records();
    const auto found = envelopes();
    EXPECT_EQ(found.size(), manifest().evidence_count);
    std::size_t proven = 0;
    for (const auto& envelope : found) {
      const auto content_hash = evidence::parse_hash_string(text(envelope, "content_hash"));
      ASSERT_TRUE(content_hash);
      if (const auto line = proofs.find(original_of(envelope)); line != proofs.end()) {
        ++proven;
        const auto batch = batches.find(text(line->second, "batch_id"));
        ASSERT_NE(batch, batches.end());
        const auto proof = evidence::decode_inclusion_proof(*line->second.find("proof"));
        ASSERT_TRUE(proof);
        const auto item = evidence::verify_record_in_batch(
            batch->second.manifest, content_hash.value(), proof.value(), "envelope");
        ASSERT_TRUE(item);
        EXPECT_EQ(item.value().status, evidence::VerificationStatus::verified);
      }
      if (is_redacted()) {
        continue;
      }
      const auto source = sources.find(content_hash.value());
      if (source == sources.end()) {
        unproven_.push_back(text(envelope, "evidence_id"));
        continue;
      }
      const auto items = evidence::check_envelope_against_record(envelope, source->second);
      ASSERT_TRUE(items);
      for (const auto& item : items.value()) {
        EXPECT_EQ(item.status, evidence::VerificationStatus::verified) << item.check;
      }
    }
    EXPECT_EQ(proven, proofs.size()) << "a proof of a record that is not in the bundle";
  }
  /// From the originals, which an unsigned batch of a test does not have in a readable form, and
  /// from the records that stand in for a withheld one.
  [[nodiscard]] std::map<evidence::Sha256Digest, evidence::SourceRecord> source_records() const {
    std::map<evidence::Sha256Digest, evidence::SourceRecord> found;
    for (const auto& line : lines("source-records.jsonl")) {
      const auto record = evidence::decode_source_record(line);
      EXPECT_TRUE(record);
      found.emplace(evidence::source_record_hash(record.value()).value(), record.value());
    }
    for (const auto& file : manifest().files) {
      if (file.role != "acquired_object" || contents_.at(file.path).starts_with("unsigned")) {
        continue;
      }
      auto bytes = contents_.at(file.path);
      const auto batch = read_signed_batch(bytes);
      const auto* read = std::get_if<Submission>(&batch);
      EXPECT_NE(read, nullptr);
      for (const auto& record : read->records) {
        found.emplace(evidence::source_record_hash(record).value(), record);
      }
    }
    return found;
  }

 public:
  /// Envelopes of a full bundle without their source record: those of unsigned test batches.
  [[nodiscard]] const std::vector<std::string>& unproven() const { return unproven_; }

 private:
  const MemoryFileSystem* files_;
  std::string directory_;
  evidence::KeyRegistry trust_;
  std::map<std::string, std::string> contents_;
  std::optional<exports::SignedExportManifest> manifest_;
  std::vector<std::string> unproven_;
};

}  // namespace agentforge::forensics::testing
