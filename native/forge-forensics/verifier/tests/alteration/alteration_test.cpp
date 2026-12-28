#include <algorithm>
#include <cstdint>
#include <functional>
#include <map>
#include <optional>
#include <set>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

#include <gtest/gtest.h>

#include "agentforge/evidence/access/case_scope.hpp"
#include "agentforge/evidence/checkpoint.hpp"
#include "agentforge/evidence/encoding.hpp"
#include "agentforge/evidence/envelope.hpp"
#include "agentforge/evidence/ledger/log_entry.hpp"
#include "agentforge/evidence/testing.hpp"
#include "alteration/bundle_editor.hpp"
#include "alteration/edit_script.hpp"
#include "contract_files.hpp"
#include "verifier_fixture.hpp"

/// The controlled alteration suite (NFR-FOR-002). Every case changes a copy of a bundle that the
/// vault exported. packages/contracts/fixtures/evidence-verify/alterations.json says what the
/// verifier has to find; a case there without a change here fails, and the other way round.
namespace agentforge::forensics::verifier {
namespace {

using evidence::JsonValue;
using evidence::ReasonCode;
using evidence::VerificationStatus;
using evidence::testing::test_key;
using evidence::testing::utc;
using testing::BundleEditor;
using testing::SimulatedSource;
using testing::text_in;
using Lines = BundleEditor::Lines;

constexpr const char* kEnvelopes = "envelopes.jsonl";
constexpr const char* kProofs = "inclusion-proofs.jsonl";
constexpr const char* kManifests = "batch-manifests.jsonl";
constexpr const char* kLedger = "evidence-ledger.jsonl";
constexpr const char* kCustody = "custody-ledger.jsonl";

struct ExpectedCase {
  std::string verdict;
  std::set<std::string> reasons;
  bool detected = true;
};
[[nodiscard]] std::map<std::string, ExpectedCase> expected_cases() {
  std::map<std::string, ExpectedCase> cases;
  const auto document = forensics::testing::contract("fixtures/evidence-verify/alterations.json");
  for (const auto& item : *document.find("cases")->if_array()) {
    ExpectedCase expected{.verdict = text_in(item, "verdict"),
                          .reasons = {},
                          .detected = *item.find("detected")->if_bool()};
    for (const auto& reason : *item.find("reasons")->if_array()) {
      expected.reasons.insert(*reason.if_string());
    }
    EXPECT_TRUE(cases.emplace(text_in(item, "name"), std::move(expected)).second);
  }
  return cases;
}

class AlterationTest : public testing::VerifierFixture {
 protected:
  /// What the reader of the bundle trusts. A case can change that instead of the bundle.
  struct Reader {
    std::vector<evidence::KeyRecord> keys;
    std::vector<PinnedCheckpoint> pins;
    std::optional<evidence::Sha256Digest> expected_export;
  };
  using Alter = std::function<void(BundleEditor&, Reader&)>;
  using Alterations = std::map<std::string, Alter>;

  [[nodiscard]] static std::string batch(std::uint32_t number) {
    return SimulatedSource::batch_id(number);
  }
  static void replace(std::string& text, std::string_view old, std::string_view with) {
    const auto place = text.find(old);
    ASSERT_NE(place, std::string::npos) << old;
    text.replace(place, old.size(), with);
  }
  static void drop(BundleEditor& editor, const std::string& path,
                   const std::function<bool(const JsonValue&)>& which) {
    editor.edit(path, [&which](Lines& lines) { std::erase_if(lines, which); });
  }
  [[nodiscard]] static bool is_about(const JsonValue& body, const std::string& batch_id) {
    const auto* details = body.find("details");
    return text_in(body, "batch_id") == batch_id ||
           (details != nullptr && text_in(*details, "batch_id") == batch_id);
  }
  /// Everything of a batch but its entries in the two logs.
  static void drop_content_of(BundleEditor& editor, const std::string& batch_id) {
    editor.remove(editor.original_with(batch_id));
    drop(editor, kEnvelopes, [&batch_id](const JsonValue& line) {
      return text_in(line, "signed_batch_ref") == batch_id;
    });
    drop(editor, kProofs,
         [&batch_id](const JsonValue& line) { return text_in(line, "batch_id") == batch_id; });
    drop(editor, kManifests, [&batch_id](const JsonValue& line) {
      return text_in(*line.find("manifest"), "batch_id") == batch_id;
    });
  }
  /// The last batch goes, with its entries shown as if they were about another case.
  static void hide_batch_3(BundleEditor& editor) {
    const auto about_it = [](const JsonValue& body) { return is_about(body, batch(3)); };
    drop_content_of(editor, batch(3));
    editor.elide(kLedger, about_it);
    editor.elide(kCustody, about_it);
  }
  /// The last batch goes, and the evidence ledger ends at the first checkpoint, before it.
  static void cut_before_batch_3(BundleEditor& editor) {
    drop_content_of(editor, batch(3));
    editor.elide(kCustody, [](const JsonValue& body) { return is_about(body, batch(3)); });
    editor.end_ledger_at(checkpoints_of(editor).front().position);
  }
  [[nodiscard]] static std::vector<evidence::Checkpoint> checkpoints_of(
      const BundleEditor& editor) {
    std::vector<evidence::Checkpoint> found;
    for (const auto& line : editor.lines("checkpoints.jsonl")) {
      found.push_back(evidence::decode_signed_checkpoint(line).value().checkpoint);
    }
    return found;
  }
  /// Leaves only the first checkpoint and its receipt.
  static void drop_later_checkpoints(BundleEditor& editor) {
    editor.edit("checkpoints.jsonl", [](Lines& lines) { lines.resize(1); });
    editor.edit("anchor-receipts.jsonl", [](Lines& lines) { lines.resize(1); });
  }
  /// The scope of the case ends before the last batch, and the manifest names the new digest.
  static void narrow_the_scope(BundleEditor& editor) {
    hide_batch_3(editor);
    auto scope = evidence::access::decode_case_scope(editor.lines("case-scope.json").front());
    scope.value().ingest_until_utc = utc("2026-03-01T12:00:15Z");
    restate_scope(editor, scope.value());
  }
  static void restate_scope(BundleEditor& editor, const evidence::access::CaseScope& scope) {
    editor.set_lines("case-scope.json", {evidence::access::case_scope_to_json(scope)});
    editor.sign([&scope](BundleEditor::Manifest& manifest) {
      manifest.scope_version = scope.scope_version;
      manifest.scope_digest = evidence::access::case_scope_digest(scope).value();
    });
  }

  /// Puts other bytes in the place of the original of a batch, and lets the ledger agree.
  static void replace_original(BundleEditor& editor, const std::string& batch_id,
                               const std::function<void(std::string&)>& change,
                               const std::function<void(JsonValue&)>& in_ledger = nullptr) {
    const auto path = editor.original_with(batch_id);
    change(editor.file(path));
    const auto& bytes = editor.file(path);
    const auto hash = evidence::tagged_hash(evidence::HashTag::raw_object, bytes).value();
    editor.rewrite_ledger([&](JsonValue& body) {
      if (text_in(body, "entry_type") == "batch_accepted" &&
          text_in(body, "batch_id") == batch_id) {
        body.set("acquired_object_hash", hash.to_string());
        body.set("acquired_object_bytes", std::to_string(bytes.size()));
        if (in_ledger) {
          in_ledger(body);
        }
      }
      return true;
    });
  }
  /// The last batch, signed by somebody else, and everything else made to agree.
  static void sign_batch_3_with(BundleEditor& editor, std::string_view key_label,
                                bool names_a_collector = true) {
    const auto key = test_key(key_label);
    evidence::SignedManifest forged;
    editor.edit(kManifests, [&](Lines& lines) {
      for (auto& line : lines) {
        auto manifest = evidence::decode_signed_manifest(line).value().manifest;
        if (manifest.batch_id == batch(3)) {
          manifest.key_id = evidence::derive_key_id("ed25519", key.public_key().value()).value();
          if (!names_a_collector) {
            manifest.collector_id.reset();
          }
          forged = evidence::sign_manifest(std::move(manifest), key).value();
          line = evidence::signed_manifest_to_json(forged);
        }
      }
    });
    replace_original(
        editor, batch(3),
        [&](std::string& bytes) {
          const auto end = bytes.find('\n');
          auto head = evidence::parse_json(std::string_view(bytes).substr(0, end)).value();
          head.set("signed_manifest", evidence::signed_manifest_to_json(forged));
          bytes.replace(0, end, evidence::canonicalize(head).value());
        },
        [&](JsonValue& body) {
          body.set("signing_key_id", forged.manifest.key_id);
          body.set("manifest_hash", evidence::manifest_hash(forged.manifest).value().to_string());
        });
  }
  /// Changes stored envelopes, and lets the ledger agree with them.
  static void restate_envelopes(BundleEditor& editor,
                                const std::function<bool(JsonValue&)>& envelope,
                                const std::function<void(JsonValue&)>& entry = nullptr) {
    std::map<std::string, std::string> hashes;
    editor.edit(kEnvelopes, [&](Lines& lines) {
      for (auto& line : lines) {
        if (envelope(line)) {
          hashes.emplace(text_in(line, "evidence_id"),
                         evidence::envelope_hash(line).value().to_string());
        }
      }
    });
    editor.rewrite_ledger([&](JsonValue& body) {
      const auto changed = hashes.find(text_in(body, "evidence_id"));
      if (text_in(body, "entry_type") == "envelope_ref" && changed != hashes.end()) {
        body.set("envelope_hash", changed->second);
      }
      if (entry) {
        entry(body);
      }
      return true;
    });
  }
  /// The vault says that a batch arrived earlier: after its records were observed, and before the
  /// vault says of anything else in the bundle that it happened.
  static void backdate(BundleEditor& editor, const std::string& batch_id, bool in_both_ledgers) {
    static constexpr std::string_view kEarlier = "2026-03-01T11:59:30Z";
    if (in_both_ledgers) {
      editor.rewrite_custody([&batch_id](JsonValue& body) {
        if (text_in(body, "action") == "acquisition" && is_about(body, batch_id)) {
          body.set("recorded_at_utc", kEarlier);
        }
        return true;
      });
    }
    restate_envelopes(
        editor,
        [&batch_id](JsonValue& line) {
          return text_in(line, "signed_batch_ref") == batch_id &&
                 line.set("ingest_time_utc", kEarlier);
        },
        [&batch_id](JsonValue& body) {
          if (text_in(body, "batch_id") == batch_id) {
            body.set("recorded_at_utc", kEarlier);
            if (text_in(body, "entry_type") == "batch_accepted") {
              body.set("retention_basis_utc", kEarlier);
            }
          }
        });
    editor.sign();
  }
  static void pin(const evidence::Checkpoint& checkpoint, Reader& reader) {
    reader.pins = {{.ledger_id = checkpoint.ledger_id,
                    .position = checkpoint.position,
                    .checkpoint_hash = evidence::checkpoint_hash(checkpoint).value()}};
  }

  /// Ten records in three batches, and a checkpoint before the last batch and after it.
  [[nodiscard]] bundle::Bundle honest_bundle() {
    first_.source().produce(10);
    take(first_, first_.batch(1, 4, 1));
    take(first_, first_.batch(5, 8, 2));
    register_scope(scope_of());
    static_cast<void>(exported());
    take(first_, first_.batch(9, 10, 3));
    return exported();
  }

  // One part of all alterations for each kind of thing that is changed.
  static void add_content(Alterations& all);
  static void add_batches(Alterations& all);
  static void add_records(Alterations& all);
  static void add_logs(Alterations& all);
};

void AlterationTest::add_content(Alterations& all) {
  const auto change_name = [](BundleEditor& editor) {
    replace(editor.file(kEnvelopes), "syn-shell", "syn-shelk");
  };
  all["envelope-byte"] = [=](BundleEditor& editor, Reader&) { change_name(editor); };
  all["envelope-byte-signed"] = [=](BundleEditor& editor, Reader&) {
    change_name(editor);
    editor.sign();
  };
  const auto change_original = [](BundleEditor& editor) {
    replace(editor.file(editor.original_with(batch(2))), "syn-shell", "syn-shelk");
  };
  all["original-byte"] = [=](BundleEditor& editor, Reader&) { change_original(editor); };
  all["original-byte-signed"] = [=](BundleEditor& editor, Reader&) {
    change_original(editor);
    editor.sign();
  };
  const auto cut = [](std::string& bytes) { bytes.resize(bytes.size() / 2); };
  all["original-truncated"] = [=](BundleEditor& editor, Reader&) {
    cut(editor.file(editor.original_with(batch(2))));
  };
  all["original-truncated-by-vault"] = [=](BundleEditor& editor, Reader&) {
    replace_original(editor, batch(2), cut);
    editor.sign();
  };
  const auto reorder = [](std::string& bytes) {
    // The manifest, then the records: the first two of them change places.
    std::vector<std::string> lines;
    const auto found = bundle::lines_of(bytes).value();
    lines.reserve(found.size());
    for (const auto line : found) {
      lines.emplace_back(line);
    }
    std::swap(lines.at(1), lines.at(2));
    bytes.clear();
    for (const auto& line : lines) {
      bytes += line + "\n";
    }
  };
  all["records-reordered"] = [=](BundleEditor& editor, Reader&) {
    reorder(editor.file(editor.original_with(batch(2))));
  };
  all["records-reordered-by-vault"] = [=](BundleEditor& editor, Reader&) {
    replace_original(editor, batch(2), reorder);
    editor.sign();
  };
  all["fields-invented-by-vault"] = [](BundleEditor& editor, Reader&) {
    restate_envelopes(editor, [](JsonValue& line) {
      auto workload = *line.find("workload");
      return text_in(line, "source_sequence") == "6" && workload.set("uid", 0) &&
             line.set("workload", workload);
    });
    editor.sign();
  };
  // The records of this suite were observed a minute before they arrived, and no source says when
  // the events themselves were.
  const auto restate_one = [](BundleEditor& editor, const std::function<bool(JsonValue&)>& how) {
    restate_envelopes(editor, [&how](JsonValue& line) {
      return text_in(line, "source_sequence") == "6" && how(line);
    });
    editor.sign();
  };
  all["event-time-invented-by-vault"] = [=](BundleEditor& editor, Reader&) {
    restate_one(editor, [](JsonValue& line) {
      return line.set("event_time_utc", text_in(line, "observed_time_utc")) &&
             line.set("time_uncertainty_reason", "source_states_no_uncertainty");
    });
  };
  all["clock-reason-invented-by-vault"] = [=](BundleEditor& editor, Reader&) {
    restate_one(editor, [](JsonValue& line) {
      return line.set("observed_time_uncertainty_reason", "source_clock_unsynchronized");
    });
  };
  all["export-signed-by-a-stranger"] = [](BundleEditor& editor, Reader&) {
    const auto key = test_key("stranger");
    editor.sign(nullptr, &key);
  };
  all["export-signed-by-another-vault"] = [](BundleEditor& editor, Reader& reader) {
    const auto key = test_key("another-vault");
    reader.keys.push_back(evidence::make_key_record(key.public_key().value(),
                                                    evidence::KeyPurpose::export_signing,
                                                    evidence::KeyOwnerType::vault, "another-vault",
                                                    utc("2026-01-01T00:00:00Z"), std::nullopt, true)
                              .value());
    editor.sign(nullptr, &key);
  };
  all["bundle-of-another-tenant"] = [](BundleEditor& editor, Reader&) {
    editor.sign([](BundleEditor::Manifest& manifest) {
      namespace ledger = evidence::ledger;
      manifest.tenant_id = forensics::testing::kTenantB;
      const auto move = [&manifest](ledger::LogKind kind, evidence::exports::Excerpt& excerpt) {
        excerpt.log_id = ledger::log_id(kind, manifest.vault_id, manifest.tenant_id).value();
        excerpt.after = ledger::empty_log(excerpt.log_id).value();
      };
      move(ledger::LogKind::evidence, manifest.evidence_excerpt);
      move(ledger::LogKind::custody, manifest.custody_excerpt);
    });
  };
  all["scope-narrowed"] = [](BundleEditor& editor, Reader&) {
    replace(editor.file("case-scope.json"), "src-a", "src-b");
    editor.sign();
  };
  all["scope-narrowed-signed"] = [](BundleEditor& editor, Reader&) { narrow_the_scope(editor); };
  all["scope-narrowed-registration-elided"] = [](BundleEditor& editor, Reader&) {
    editor.elide(kCustody, [](const JsonValue& body) {
      return text_in(body, "action") == "case_scope_registered";
    });
    narrow_the_scope(editor);
  };
}

void AlterationTest::add_batches(Alterations& all) {
  all["batch-signed-by-a-stranger"] = [](BundleEditor& editor, Reader&) {
    sign_batch_3_with(editor, "stranger");
    editor.sign();
  };
  all["batch-signed-by-another-collector"] = [](BundleEditor& editor, Reader&) {
    sign_batch_3_with(editor, "key-2");
    editor.sign();
  };
  all["batch-signature-altered"] = [](BundleEditor& editor, Reader&) {
    editor.edit(kManifests, [](Lines& lines) {
      auto signature = *lines.front().find("signature");
      auto value = text_in(signature, "value");
      value.front() = value.front() == 'A' ? 'B' : 'A';
      signature.set("value", value);
      lines.front().set("signature", signature);
    });
    editor.sign();
  };
  all["batch-key-revoked-earlier"] = [](BundleEditor&, Reader& reader) {
    auto& key = key_for(reader.keys, evidence::KeyPurpose::batch_signing, "col-1");
    key = evidence::revoke_key(key, utc("2026-06-01T00:00:00Z"), utc("2026-02-01T00:00:00Z"),
                               "stolen")
              .value();
  };
  const auto remove_batch_2 = [](BundleEditor& editor, const std::string& path) {
    drop(editor, path, [](const JsonValue& line) {
      const auto* body = line.find("body");
      return body != nullptr && is_about(*body, batch(2));
    });
  };
  const auto about_batch_2 = [](const JsonValue& body) { return is_about(body, batch(2)); };
  all["batch-removed"] = [=](BundleEditor& editor, Reader&) {
    drop_content_of(editor, batch(2));
    remove_batch_2(editor, kLedger);
    remove_batch_2(editor, kCustody);
    editor.sign();
  };
  all["batch-elided"] = [=](BundleEditor& editor, Reader&) {
    drop_content_of(editor, batch(2));
    editor.elide(kLedger, about_batch_2);
    editor.sign();
  };
  all["batch-elided-with-custody"] = [=](BundleEditor& editor, Reader&) {
    drop_content_of(editor, batch(2));
    editor.elide(kLedger, about_batch_2);
    editor.elide(kCustody, about_batch_2);
    editor.sign();
  };
  all["newest-batch-elided-with-custody"] = [](BundleEditor& editor, Reader&) {
    hide_batch_3(editor);
    editor.sign();
  };
  all["newest-batch-elided-with-custody-expected"] = [](BundleEditor& editor, Reader& reader) {
    reader.expected_export = manifest_hash_of(editor.bundle());
    hide_batch_3(editor);
    editor.sign();
  };
}

void AlterationTest::add_records(Alterations& all) {
  const auto remove_one = [](BundleEditor& editor) {
    editor.edit(kEnvelopes, [](Lines& lines) { lines.erase(lines.begin() + 5); });
  };
  all["record-deleted"] = [=](BundleEditor& editor, Reader&) { remove_one(editor); };
  all["record-deleted-signed"] = [=](BundleEditor& editor, Reader&) {
    remove_one(editor);
    editor.sign();
  };
  all["record-deleted-and-elided"] = [=](BundleEditor& editor, Reader&) {
    const auto evidence_id = text_in(editor.lines(kEnvelopes).at(5), "evidence_id");
    const auto names_it = [&evidence_id](const JsonValue& value) {
      return text_in(value, "evidence_id") == evidence_id;
    };
    remove_one(editor);
    drop(editor, kProofs, names_it);
    editor.elide(kLedger, names_it);
    editor.sign();
  };
  const auto add_copy = [](BundleEditor& editor, const std::function<void(JsonValue&)>& change) {
    editor.edit(kEnvelopes, [&change](Lines& lines) {
      auto copy = lines.back();
      copy.set("evidence_id", "evd_7zzzzzzzzzzzzzzzzzzzzzzzzz");
      change(copy);
      lines.push_back(std::move(copy));
    });
    editor.sign();
  };
  all["record-inserted"] = [=](BundleEditor& editor, Reader&) {
    add_copy(editor, [](JsonValue& copy) {
      copy.set("source_sequence", "11");
      copy.set(
          "content_hash",
          evidence::tagged_hash(evidence::HashTag::source_record, "invented").value().to_string());
    });
  };
  all["record-replayed"] = [=](BundleEditor& editor, Reader&) {
    add_copy(editor, [](JsonValue&) {});
  };
  all["record-of-another-tenant"] = [](BundleEditor& editor, Reader&) {
    editor.edit(kEnvelopes,
                [](Lines& lines) { lines.front().set("tenant_id", forensics::testing::kTenantB); });
    editor.sign();
  };
  all["proof-altered"] = [](BundleEditor& editor, Reader&) {
    editor.edit(kProofs, [](Lines& lines) {
      auto proof = *lines.front().find("proof");
      auto path = *proof.find("path")->if_array();
      std::swap(path.at(0), path.at(1));
      proof.set("path", path);
      lines.front().set("proof", proof);
    });
    editor.sign();
  };
  all["proof-removed"] = [](BundleEditor& editor, Reader&) {
    editor.edit(kProofs, [](Lines& lines) { lines.pop_back(); });
    editor.sign();
  };
}

void AlterationTest::add_logs(Alterations& all) {
  all["checkpoints-removed"] = [](BundleEditor& editor, Reader&) {
    editor.remove("checkpoints.jsonl");
    editor.remove("anchor-receipts.jsonl");
    editor.sign();
  };
  all["receipts-removed"] = [](BundleEditor& editor, Reader&) {
    editor.remove("anchor-receipts.jsonl");
    editor.sign();
  };
  all["checkpoint-altered"] = [](BundleEditor& editor, Reader&) {
    editor.edit("checkpoints.jsonl", [](Lines& lines) {
      auto checkpoint = *lines.front().find("checkpoint");
      checkpoint.set("head_hash",
                     evidence::tagged_hash(evidence::HashTag::raw_object, "x").value().to_string());
      lines.front().set("checkpoint", checkpoint);
    });
    editor.sign();
  };
  // A copy of a line with a change that the hash of its checkpoint does not cover.
  all["checkpoint-repeated-with-another-signature"] = [](BundleEditor& editor, Reader&) {
    editor.edit("checkpoints.jsonl", [](Lines& lines) {
      auto copy = lines.front();
      auto signature = *copy.find("signature");
      auto value = text_in(signature, "value");
      value.front() = value.front() == 'A' ? 'B' : 'A';
      ASSERT_TRUE(signature.set("value", value));
      ASSERT_TRUE(copy.set("signature", signature));
      lines.push_back(copy);
    });
    editor.sign();
  };
  const auto repeat_line = [](BundleEditor& editor, const std::string& path) {
    editor.edit(path, [](Lines& lines) {
      const auto copy = lines.front();
      lines.push_back(copy);
    });
    editor.sign();
  };
  all["checkpoint-repeated"] = [=](BundleEditor& editor, Reader&) {
    repeat_line(editor, "checkpoints.jsonl");
  };
  all["receipt-repeated"] = [=](BundleEditor& editor, Reader&) {
    repeat_line(editor, "anchor-receipts.jsonl");
  };
  all["key-record-repeated"] = [=](BundleEditor& editor, Reader&) {
    repeat_line(editor, "key-records.jsonl");
  };
  const auto remove_line = [](BundleEditor& editor, const std::string& path) {
    editor.edit(path, [](Lines& lines) { lines.erase(lines.begin() + 2); });
    editor.sign();
  };
  all["ledger-entry-removed"] = [=](BundleEditor& editor, Reader&) {
    remove_line(editor, kLedger);
  };
  all["custody-entry-removed"] = [=](BundleEditor& editor, Reader&) {
    remove_line(editor, kCustody);
  };
  const auto other_session = [](JsonValue& body) {
    return text_in(body, "entry_type") != "batch_accepted" ||
           body.set("session_id", std::string(32, '6'));
  };
  all["ledger-entry-altered"] = [=](BundleEditor& editor, Reader&) {
    editor.edit(kLedger, [&](Lines& lines) {
      auto body = *lines.front().find("body");
      ASSERT_TRUE(other_session(body));
      lines.front().set("body", body);
    });
    editor.sign();
  };
  all["ledger-entry-recomputed"] = [=](BundleEditor& editor, Reader&) {
    const auto checkpoints = editor.lines("checkpoints.jsonl");
    const auto receipts = editor.lines("anchor-receipts.jsonl");
    editor.rewrite_ledger(other_session);
    editor.set_lines("checkpoints.jsonl", checkpoints);
    editor.set_lines("anchor-receipts.jsonl", receipts);
    editor.sign();
  };
  const auto other_actor = [](JsonValue& body) {
    auto actor = *body.find("actor");
    actor.set("id", "usr_01j0000000e008000000000666");
    return body.set("actor", actor);
  };
  all["custody-entry-altered"] = [=](BundleEditor& editor, Reader&) {
    editor.edit(kCustody, [&](Lines& lines) {
      const auto shown = std::ranges::find_if(
          lines, [](const JsonValue& line) { return line.find("body") != nullptr; });
      ASSERT_NE(shown, lines.end());
      auto body = *shown->find("body");
      ASSERT_TRUE(other_actor(body));
      shown->set("body", body);
    });
    editor.sign();
  };
  all["custody-entry-recomputed"] = [=](BundleEditor& editor, Reader&) {
    const auto key = test_key("stranger");
    editor.rewrite_custody(other_actor, &key);
    editor.sign();
  };
  all["ledger-cut"] = [](BundleEditor& editor, Reader&) {
    cut_before_batch_3(editor);
    editor.sign();
  };
  all["ledger-cut-pinned"] = [](BundleEditor& editor, Reader& reader) {
    pin(checkpoints_of(editor).back(), reader);
    cut_before_batch_3(editor);
    editor.sign();
  };
  all["ledger-cut-with-checkpoints"] = [](BundleEditor& editor, Reader&) {
    cut_before_batch_3(editor);
    drop_later_checkpoints(editor);
    editor.sign();
  };
  all["ledger-cut-with-checkpoints-pinned"] = [](BundleEditor& editor, Reader& reader) {
    pin(checkpoints_of(editor).back(), reader);
    cut_before_batch_3(editor);
    drop_later_checkpoints(editor);
    editor.sign();
  };
  all["ledger-cut-with-checkpoints-expected"] = [](BundleEditor& editor, Reader& reader) {
    reader.expected_export = manifest_hash_of(editor.bundle());
    cut_before_batch_3(editor);
    drop_later_checkpoints(editor);
    editor.sign();
  };
  all["time-backdated-by-vault"] = [](BundleEditor& editor, Reader&) {
    backdate(editor, batch(1), true);
  };
  all["time-backdated-by-vault-pinned"] = [](BundleEditor& editor, Reader& reader) {
    pin(checkpoints_of(editor).front(), reader);
    backdate(editor, batch(1), true);
  };
}

TEST_F(AlterationTest, EveryCaseIsFoundWithItsReason) {
  const auto honest = honest_bundle();
  ASSERT_EQ(checkpoints_of(BundleEditor(honest, vault_->keys())).size(), 2U);
  ASSERT_EQ(verify(honest, trust(), lenient()).verdict, testing::Verdict::pass);
  Alterations alterations;
  add_content(alterations);
  add_batches(alterations);
  add_records(alterations);
  add_logs(alterations);

  auto expected = expected_cases();
  ASSERT_EQ(expected.erase("loss-at-the-source"), 1U) << "it has a test of its own";
  std::size_t undetected = 0;
  for (const auto& [name, alter] : alterations) {
    SCOPED_TRACE(name);
    const auto wanted = expected.find(name);
    ASSERT_NE(wanted, expected.end()) << "not in alterations.json";
    BundleEditor editor(honest, vault_->keys());
    Reader reader{.keys = keys(), .pins = {}, .expected_export = std::nullopt};
    alter(editor, reader);
    if (HasFatalFailure()) {
      return;
    }
    auto trust = trust_in(reader.keys);
    trust.pinned_checkpoints = reader.pins;
    trust.expected_export_manifest_hash = reader.expected_export;
    // The most that a reader can allow. What is found here is found under every policy.
    const auto report = verify(editor.bundle(), trust, lenient());
    EXPECT_EQ(to_string(report.verdict), wanted->second.verdict) << problems(report);
    for (const auto& reason : wanted->second.reasons) {
      EXPECT_TRUE(std::ranges::any_of(report.items,
                                      [&reason](const auto& item) {
                                        return to_string(item.reason) == reason &&
                                               item.status != VerificationStatus::verified;
                                      }))
          << reason << " is missing\n"
          << problems(report);
    }
    EXPECT_EQ(report.verdict != testing::Verdict::pass, wanted->second.detected);
    undetected += wanted->second.detected ? 0U : 1U;
    expected.erase(wanted);
    // A reader who knows the hash of the export finds every change of its files, whoever signed.
    if (editor.bundle().files != honest.files) {
      trust.expected_export_manifest_hash = manifest_hash_of(honest);
      EXPECT_EQ(verify(editor.bundle(), trust, lenient()).verdict, testing::Verdict::fail);
    }
  }
  EXPECT_TRUE(expected.empty()) << expected.begin()->first << " has no alteration";
  // The known limits without a value from outside: a vault that rewrites everything it ever said,
  // and an exporter that leaves the newest records off and shows their entries as those of another
  // case, or not at all.
  EXPECT_EQ(undetected, 3U);
}

/// A time that is changed in one place only contradicts the others.
TEST_F(AlterationTest, ATimeChangedInOneLedgerIsReported) {
  sources_->advance(60);  // Then the change is larger than what the verifier allows for.
  BundleEditor editor(honest_bundle(), vault_->keys());
  backdate(editor, batch(1), false);
  const auto report = verify(editor.bundle(), trust(), lenient());
  const auto found = with(report, ReasonCode::ordering_inconsistent);
  ASSERT_EQ(found.size(), 1U) << problems(report);
  EXPECT_EQ(found.front().check, "arrival_times");
  EXPECT_NE(found.front().detail.find("in the custody ledger 2026-03-01T12:01:00Z"),
            std::string::npos)
      << found.front().detail;
  EXPECT_EQ(verify(editor.bundle(), trust(), strict()).verdict, testing::Verdict::incomplete);
}

/// Changed everywhere, it can still be out of order with what came before it.
TEST_F(AlterationTest, ATimeBeforeTheEntriesBeforeItIsReported) {
  BundleEditor editor(honest_bundle(), vault_->keys());
  backdate(editor, batch(2), true);
  const auto report = verify(editor.bundle(), trust(), lenient());
  const auto found = with(report, ReasonCode::ordering_inconsistent);
  EXPECT_EQ(found.size(), 2U) << problems(report);
  for (const auto& item : found) {
    EXPECT_EQ(item.check, "recorded_times");
  }
}

/// An exporter that shows the older of two scopes leaves out what the newer one added.
TEST_F(AlterationTest, AnOlderScopeThanTheRegisteredOneIsReported) {
  fill();
  auto newer = scope_of(forensics::testing::kCaseA, 2);
  newer.ingest_until_utc = utc("2027-01-01T00:00:00Z");
  register_scope(newer);
  BundleEditor editor(exported(), vault_->keys());
  EXPECT_EQ(verify(editor.bundle(), trust(), lenient()).verdict, testing::Verdict::pass);
  restate_scope(editor, scope_of());
  const auto report = verify(editor.bundle(), trust(), lenient());
  EXPECT_EQ(report.verdict, testing::Verdict::incomplete) << problems(report);
  EXPECT_TRUE(std::ranges::any_of(report.items, [](const auto& item) {
    return item.check == "scope_registration" && item.reason == ReasonCode::field_mismatch &&
           item.status == VerificationStatus::unverifiable;
  })) << problems(report);
}

/// The vault checks itself too. Its own bad result is no caveat that a reader can accept.
TEST_F(AlterationTest, AVerificationThatTheVaultFailedIsNoPass) {
  const auto honest = honest_bundle();
  for (const auto& [verdict, wanted] :
       {std::pair{"pass", testing::Verdict::pass}, std::pair{"fail", testing::Verdict::incomplete},
        std::pair{"incomplete", testing::Verdict::incomplete}}) {
    BundleEditor editor(honest, vault_->keys());
    auto body = acquisitions().back();
    body.set("custody_id", forensics::testing::numbered("cus", 999'999));
    body.set("action", "verification");
    body.set(
        "details",
        JsonValue::object(
            {{"report_hash",
              evidence::tagged_hash(evidence::HashTag::raw_object, "a report").value().to_string()},
             {"verdict", verdict}}));
    editor.add_custody(std::move(body));
    editor.sign();
    const auto report = verify(editor.bundle(), trust(), lenient());
    EXPECT_EQ(report.verdict, wanted) << verdict << "\n" << problems(report);
    EXPECT_EQ(with(report, ReasonCode::vault_verification_failed).empty(),
              wanted == testing::Verdict::pass);
  }
}

/// The hash of a checkpoint does not cover its signature. So every copy is checked, wherever it is.
TEST_F(AlterationTest, ACopyOfACheckpointWithAnotherSignatureFails) {
  const auto honest = honest_bundle();
  for (const std::string member : {"key_id", "alg", "value"}) {
    for (const bool before : {true, false}) {
      SCOPED_TRACE(member + (before ? " before" : " after"));
      BundleEditor editor(honest, vault_->keys());
      editor.edit("checkpoints.jsonl", [&](Lines& lines) {
        auto copy = lines.front();
        auto signature = *copy.find("signature");
        auto text = text_in(signature, member);
        ASSERT_FALSE(text.empty());
        text.front() = text.front() == 'A' ? 'B' : 'A';
        ASSERT_TRUE(signature.set(member, text));
        ASSERT_TRUE(copy.set("signature", signature));
        lines.insert(before ? lines.begin() : lines.begin() + 1, copy);
      });
      editor.sign();
      const auto report = verify(editor.bundle(), trust(), lenient());
      EXPECT_EQ(report.verdict, testing::Verdict::fail) << problems(report);
      EXPECT_TRUE(std::ranges::any_of(report.items, [](const auto& item) {
        return item.check == "signature" && item.status == VerificationStatus::failed;
      })) << problems(report);
    }
  }
}

/// The export key alone can write any time into a receipt. That must not make what a key signed
/// older than the end of the key.
TEST_F(AlterationTest, ABackdatedReceiptDoesNotSaveAnEndedKey) {
  const auto honest = honest_bundle();
  BundleEditor editor(honest, vault_->keys());
  editor.edit("anchor-receipts.jsonl", [](Lines& lines) {
    for (auto& line : lines) {
      ASSERT_TRUE(line.set("anchored_utc", "2026-03-01T12:00:00Z"));
    }
  });
  editor.sign();
  auto options = lenient();
  options.policy.allow_non_independent_anchors = true;
  EXPECT_EQ(verify(editor.bundle(), trust(), options).verdict, testing::Verdict::pass);

  const auto june = utc("2026-06-01T00:00:00Z");
  const auto end = utc("2026-03-01T12:00:01Z");  // Before every checkpoint.
  auto all_keys = keys();
  const auto now = key_for(all_keys, evidence::KeyPurpose::batch_signing, "col-1");
  for (const auto& ended : {evidence::revoke_key(now, june, end, "stolen").value(),
                            evidence::retire_key(now, end, 0).value()}) {
    SCOPED_TRACE(to_string(ended.status));
    auto known = keys();
    key_for(known, evidence::KeyPurpose::batch_signing, "col-1") = ended;
    const auto wanted = verify(honest, trust_in(known), options);
    EXPECT_NE(wanted.verdict, testing::Verdict::pass) << problems(wanted);
    const auto report = verify(editor.bundle(), trust_in(known), options);
    EXPECT_EQ(report.verdict, wanted.verdict) << problems(report);
    EXPECT_TRUE(with(report, ReasonCode::key_revoked_later).empty()) << problems(report);
    EXPECT_TRUE(with(report, ReasonCode::key_retired_proven_before).empty()) << problems(report);
  }
}

/// The vault refuses to open with two arrival records for one commit. The reader does the same.
TEST_F(AlterationTest, ASecondArrivalOfOneCommitFails) {
  BundleEditor editor(honest_bundle(), vault_->keys());
  auto body = acquisitions().back();
  body.set("custody_id", forensics::testing::numbered("cus", 999'999));
  editor.add_custody(std::move(body));
  editor.sign();
  const auto report = verify(editor.bundle(), trust(), lenient());
  EXPECT_EQ(report.verdict, testing::Verdict::fail) << problems(report);
  const auto found = with(report, ReasonCode::replay_detected);
  ASSERT_EQ(found.size(), 1U) << problems(report);
  EXPECT_EQ(found.front().check, "custody");
}

/// The source records stand alone when only a part of a batch is in the export.
TEST_F(AlterationTest, ARepeatedSourceRecordFails) {
  fill();
  const auto ids = ids_of(1);
  const auto honest = exported(testing::ExportMode::full, {ids[0], ids[1]});
  ASSERT_EQ(verify(honest, trust(), lenient()).verdict, testing::Verdict::pass);
  BundleEditor editor(honest, vault_->keys());
  editor.edit("source-records.jsonl", [](Lines& lines) {
    const auto copy = lines.front();
    lines.push_back(copy);
  });
  // sign() counts the batches by their originals, and here none is in the bundle.
  ASSERT_TRUE(editor.list_and_sign());
  const auto report = verify(editor.bundle(), trust(), lenient());
  EXPECT_EQ(report.verdict, testing::Verdict::fail) << problems(report);
  const auto found = with(report, ReasonCode::replay_detected);
  ASSERT_EQ(found.size(), 1U) << problems(report);
  EXPECT_EQ(found.front().check, "record_in_export");
}

/// The contract lets a manifest leave its collector out. Then its key belongs to nobody, although
/// the trust file knows the key and the signature is right.
TEST_F(AlterationTest, ABatchThatNamesNoCollectorHasNoTrustedKey) {
  fill();
  BundleEditor editor(exported(), vault_->keys());
  sign_batch_3_with(editor, "key-1", false);
  editor.sign();
  const auto report = verify(editor.bundle(), trust(), lenient());
  EXPECT_EQ(report.verdict, testing::Verdict::fail);
  EXPECT_EQ(std::ranges::count_if(report.items,
                                  [](const auto& item) {
                                    return item.check == "key_owner" &&
                                           item.status == VerificationStatus::failed;
                                  }),
            1)
      << problems(report);
}

/// The editor itself changes nothing: signing an untouched bundle again gives the same verdict.
TEST_F(AlterationTest, SigningAgainAloneIsNoAlteration) {
  fill();
  BundleEditor editor(exported(), vault_->keys());
  const auto before = editor.bundle().files;
  editor.sign();
  EXPECT_EQ(editor.bundle().files, before);
}

TEST_F(AlterationTest, ALossAtTheSourceIsNoAlteration) {
  first_.source().produce(3);
  first_.source().lose(2);
  first_.source().state_loss(SequenceRange{.first = 4, .last = 5}, 2);
  take(first_, first_.batch(1, 6, 1));
  register_scope(scope_of());
  const auto wanted = expected_cases().at("loss-at-the-source");
  const auto report = verify(exported(), trust(), lenient());
  EXPECT_EQ(to_string(report.verdict), wanted.verdict);
  EXPECT_FALSE(with(report, ReasonCode::sequence_gap_declared).empty());
}

/// Some hundred random attacks, the same ones every time. The fuzz harness goes on where this ends.
TEST_F(AlterationTest, RandomEditsNeverPass) {
  fill();
  const auto honest = exported();
  const auto trusted = trust();
  evidence::testing::DeterministicRandom random("random edits");
  std::size_t signed_again = 0;
  for (std::size_t round = 0; round < 300; ++round) {
    std::vector<std::uint8_t> script(1 + (6 * (1 + (round % 3))));
    ASSERT_TRUE(random.fill(script));
    const auto edited = testing::apply_script(honest, vault_->keys(), script);
    const auto report = verify(edited.bundle, trusted, lenient());
    ASSERT_EQ(testing::broken_promise(edited, report.verdict), "")
        << "round " << round << " " << (edited.altered.empty() ? "" : *edited.altered.begin())
        << "\n"
        << problems(report);
    signed_again += edited.signed_again ? 1U : 0U;
  }
  EXPECT_GT(signed_again, 60U);
}

/// One changed byte anywhere in any file is found.
TEST_F(AlterationTest, AnyChangedByteIsFound) {
  fill();
  const auto honest = exported();
  const auto trusted = trust();
  std::size_t tried = 0;
  for (const auto& [path, content] : honest.files) {
    const auto step = std::max<std::size_t>(content.size() / 25, 1);
    for (std::size_t place = 0; place < content.size(); place += step) {
      auto changed = honest;
      auto& byte = changed.files.at(path)[place];
      byte = static_cast<char>(static_cast<unsigned char>(byte) ^ 1U);
      EXPECT_EQ(verify(changed, trusted, lenient()).verdict, testing::Verdict::fail)
          << path << " at " << place;
      ++tried;
    }
  }
  EXPECT_GT(tried, 200U);
}

}  // namespace
}  // namespace agentforge::forensics::verifier
