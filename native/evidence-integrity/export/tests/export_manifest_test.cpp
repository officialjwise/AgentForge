// Export manifests: the role table against its registry, the rules whose limits the golden vectors
// (fixtures/evidence-export) do not reach, and the signature under verification policy v1.

#include "agentforge/evidence/exports/export_manifest.hpp"

#include <algorithm>
#include <cstddef>
#include <cstdint>
#include <fstream>
#include <functional>
#include <iterator>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

#include <gtest/gtest.h>

#include "agentforge/evidence/encoding.hpp"
#include "agentforge/evidence/json.hpp"
#include "agentforge/evidence/keys.hpp"
#include "agentforge/evidence/ledger/log_entry.hpp"
#include "agentforge/evidence/signature.hpp"
#include "agentforge/evidence/testing.hpp"

namespace agentforge::evidence::exports {
namespace {

using testing::utc;

constexpr std::string_view kKey = "vault-export-a";

JsonValue read_contract(const std::string& path) {
  std::ifstream in(std::string(AGENTFORGE_CONTRACTS_DIR) + "/" + path, std::ios::binary);
  const std::string text{std::istreambuf_iterator<char>(in), std::istreambuf_iterator<char>()};
  auto parsed = parse_json(text);
  EXPECT_TRUE(parsed.has_value()) << path;
  return parsed.has_value() ? std::move(parsed).value() : JsonValue{};
}

SignedExportManifest golden(const std::string& name) {
  const auto file = read_contract("fixtures/evidence-export/manifests/" + name + ".json");
  const auto* document = file.find("document");
  EXPECT_NE(document, nullptr);
  auto decoded = decode_signed_export_manifest(document == nullptr ? JsonValue{} : *document);
  EXPECT_TRUE(decoded.has_value());
  return std::move(decoded).value();
}

/// The golden manifest with one change; whether it is still acceptable.
bool accepted(const std::string& name, const std::function<void(ExportManifest&)>& change) {
  auto manifest = golden(name).manifest;
  change(manifest);
  return check_export_manifest(manifest).has_value();
}

ExportFile file_at(std::string path, std::string role) {
  return ExportFile{std::move(path), std::move(role), 1, Sha256Digest{}};
}

TEST(FileRoles, AreTheOnesOfTheRegistry) {
  const auto registry = read_contract("schemas/evidence/export-contents.json");
  const auto* roles = registry.find("roles");
  ASSERT_NE(roles, nullptr);
  ASSERT_NE(roles->if_object(), nullptr);
  ASSERT_EQ(roles->if_object()->size(), file_roles().size());
  for (std::size_t index = 0; index < file_roles().size(); ++index) {
    const auto& expected = (*roles->if_object())[index];
    const auto& role = file_roles()[index];
    EXPECT_EQ(expected.name, role.name);
    EXPECT_EQ(*expected.value.find("path"), JsonValue(role.path));
    EXPECT_EQ(*expected.value.find("required"), JsonValue(role.required));
    const auto mode = role.only.has_value() ? to_string(*role.only) : std::string_view{"any"};
    EXPECT_EQ(*expected.value.find("mode"), JsonValue(mode));
  }
}

TEST(ExportManifests, RoundTripIsExact) {
  for (const std::string name :
       {"full", "redacted", "full-with-counts-only", "full-without-records",
        "redacted-with-an-unknown-role", "full-naming-what-is-not-redacted",
        "redacted-naming-what-is-not-redacted"}) {
    const auto document = golden(name);
    const auto json = signed_export_manifest_to_json(document);
    const auto again = decode_signed_export_manifest(json);
    ASSERT_TRUE(again.has_value()) << name;
    EXPECT_EQ(signed_export_manifest_to_json(again.value()), json) << name;
  }
}

TEST(ExportManifests, EveryMemberIsRequiredAndCoveredByTheHash) {
  const auto manifest = golden("full").manifest;
  const auto json = export_manifest_to_json(manifest);
  ASSERT_NE(json.if_object(), nullptr);
  for (const auto& member : *json.if_object()) {
    JsonObject without;
    for (const auto& other : *json.if_object()) {
      if (other.name != member.name) {
        without.push_back(other);
      }
    }
    EXPECT_FALSE(decode_export_manifest(JsonValue(without)).has_value()) << member.name;
    auto wrong_type = json;
    wrong_type.set(member.name, true);
    EXPECT_FALSE(decode_export_manifest(wrong_type).has_value()) << member.name;
  }
  auto other = manifest;
  other.reason += "!";
  EXPECT_NE(export_manifest_hash(manifest).value(), export_manifest_hash(other).value());
}

TEST(ExportManifests, TextLimitsCountCharacters) {
  const auto with_reason = [](std::string reason) {
    return accepted("full", [&](ExportManifest& m) { m.reason = std::move(reason); });
  };
  const auto repeated = [](std::string_view text, std::size_t count) {
    std::string out;
    for (std::size_t n = 0; n < count; ++n) {
      out += text;
    }
    return out;
  };
  EXPECT_TRUE(with_reason(repeated("\xC3\xA9", 512)));  // é
  EXPECT_FALSE(with_reason(repeated("\xC3\xA9", 513)));
  EXPECT_FALSE(with_reason(""));
  EXPECT_FALSE(with_reason("line\nbreak"));
  EXPECT_FALSE(with_reason("delete\x7F"));
}

TEST(ExportManifests, PathsStayInsideTheBundleAndCannotShadowAnotherFile) {
  const auto with_path = [](std::string path) {
    return accepted("redacted", [&](ExportManifest& m) {
      m.files.push_back(file_at(std::move(path), "reader_notes"));
      std::ranges::sort(m.files, {}, &ExportFile::path);
    });
  };
  for (const std::string path : {"notes.txt", "a/b/c/d.txt", "notes_1/x-2.tar.gz"}) {
    EXPECT_TRUE(with_path(path)) << path;
  }
  EXPECT_TRUE(with_path(std::string(200, 'n')));
  EXPECT_FALSE(with_path(std::string(201, 'n')));
  for (const std::string path : {"",
                                 "/notes",
                                 "notes/",
                                 "a//b",
                                 "..",
                                 "../notes",
                                 "a/../b",
                                 "a..b",
                                 "a/.b",
                                 "a./b",
                                 "-a",
                                 "_a",
                                 "a/b/c/d/e",
                                 "Notes",
                                 "a b",
                                 "a\\b",
                                 "a:b",
                                 "c\xC3\xA9",
                                 "acquired/x",
                                 "export-manifest.json",
                                 "envelopes.jsonl",
                                 "checkpoints.jsonl"}) {
    EXPECT_FALSE(with_path(path)) << path;
  }
}

TEST(ExportManifests, TheNumberOfFilesIsBounded) {
  const auto with_files = [](std::size_t total) {
    return accepted("redacted", [&](ExportManifest& m) {
      for (std::size_t n = 0; m.files.size() < total; ++n) {
        m.files.push_back(file_at("notes/" + std::to_string(n), "reader_notes"));
      }
      std::ranges::sort(m.files, {}, &ExportFile::path);
    });
  };
  EXPECT_TRUE(with_files(kMaxExportFiles));
  EXPECT_FALSE(with_files(kMaxExportFiles + 1));
}

TEST(ExportManifests, BatchesAreAccountedForWithoutOverflow) {
  const auto with_withheld = [](std::uint64_t first, std::uint64_t second) {
    return accepted("full", [&](ExportManifest& m) {
      m.withheld = {{"original_disposed", first, {}}, {"partly_outside_export", second, {}}};
    });
  };
  EXPECT_TRUE(with_withheld(1, 2));
  EXPECT_TRUE(with_withheld(2, 1));
  EXPECT_FALSE(with_withheld(1, 1));
  EXPECT_FALSE(with_withheld(2, 2));
  EXPECT_FALSE(with_withheld(UINT64_MAX, 4)) << "the sum wraps around to 3";
  EXPECT_FALSE(with_withheld(1, UINT64_MAX));
  EXPECT_FALSE(accepted("redacted", [](ExportManifest& m) { m.batch_count = 0; }));
  EXPECT_FALSE(accepted("full-without-records", [](ExportManifest& m) { m.evidence_count = 1; }));
}

TEST(ExportManifests, WithheldBatchesAreNamedCompletelyOrNotAtAll) {
  using Ids = std::vector<std::string>;
  const std::string first = "bat_01j0000000e008000000000001";
  const std::string second = "bat_01j0000000e008000000000002";
  const std::string third = "bat_01j0000000e008000000000003";
  const auto with_ids = [](const Ids& disposed, const Ids& outside) {
    return accepted("full", [&](ExportManifest& m) {
      m.withheld = {{"original_disposed", 1, disposed}, {"partly_outside_export", 2, outside}};
    });
  };
  EXPECT_TRUE(with_ids({}, {})) << "as schema 1.0 has it";
  EXPECT_TRUE(with_ids({first}, {second, third}));
  EXPECT_TRUE(with_ids({}, {second, third}));
  EXPECT_FALSE(with_ids({first}, {second})) << "one is missing";
  EXPECT_FALSE(with_ids({first, second}, {second, third})) << "one too many";
  EXPECT_FALSE(with_ids({first}, {third, second})) << "not sorted";
  EXPECT_FALSE(with_ids({first}, {second, second})) << "twice under one reason";
  EXPECT_FALSE(with_ids({first}, {first, second})) << "under two reasons";
  EXPECT_FALSE(with_ids({first}, {second, "bat_3"})) << "not a batch ID";
  EXPECT_FALSE(with_ids({"evd_01j0000000e008000000000001"}, {second, third}));
}

// Schema 1.2 lets a manifest say which parts of the bundle no redaction touched. A manifest of
// schema 1.0 or 1.1 does not say, and is read as before.
TEST(ExportManifests, WhatNoRedactionTouchedIsNamedInOrderOrNotAtAll) {
  using Parts = std::vector<std::string>;
  const auto with_parts = [](const std::string& vector, const Parts& parts) {
    return accepted(vector, [&](ExportManifest& m) { m.not_redacted = parts; });
  };
  for (const std::string vector : {"full", "redacted"}) {
    EXPECT_TRUE(with_parts(vector, {})) << "as schemas 1.0 and 1.1 have it";
    EXPECT_TRUE(with_parts(vector, {"custody_records", "manifest_names"}));
    EXPECT_TRUE(with_parts(vector, {"custody_records"}));
    EXPECT_TRUE(with_parts(vector, {"manifest_names"}));
    EXPECT_FALSE(with_parts(vector, {"manifest_names", "custody_records"})) << "not sorted";
    EXPECT_FALSE(with_parts(vector, {"custody_records", "custody_records"})) << "twice";
    EXPECT_FALSE(with_parts(vector, {"custody_records", "envelopes"})) << "not of the contract";
  }
}

TEST(ExportManifests, AMinorVersionIsOneThatThisReaderKnows) {
  const auto with_minor = [](std::optional<std::uint64_t> minor) {
    return accepted("redacted", [&](ExportManifest& m) { m.schema_minor = minor; });
  };
  EXPECT_TRUE(with_minor(std::nullopt)) << "as schemas 1.0 and 1.1 have it";
  EXPECT_TRUE(with_minor(kExportManifestMinor));
  EXPECT_FALSE(with_minor(1)) << "the member came with minor version 2";
  EXPECT_FALSE(with_minor(kExportManifestMinor + 1))
      << "written to a schema this reader does not know";
}

TEST(ExportManifests, AManifestOfSchema11IsReadAsBeforeAndSaysNothingAboutRedaction) {
  for (const std::string name : {"full", "redacted", "full-with-counts-only"}) {
    const auto file = read_contract("fixtures/evidence-export/manifests/" + name + ".json");
    const auto before = golden(name);
    // It has no such member, it is read, and it has the bytes and the hash it always had.
    EXPECT_TRUE(before.manifest.not_redacted.empty()) << name;
    EXPECT_FALSE(before.manifest.schema_minor.has_value()) << name;
    EXPECT_EQ(export_manifest_to_json(before.manifest).find("not_redacted"), nullptr) << name;
    const auto hash = export_manifest_hash(before.manifest);
    ASSERT_TRUE(hash.has_value()) << name;
    EXPECT_EQ(JsonValue(hash.value().to_string()), *file.find("manifest_hash")) << name;
  }
  // The vectors of schema 1.2 are the same exports with the one member more.
  const std::vector<std::pair<std::string, std::string>> pairs{
      {"full", "full-naming-what-is-not-redacted"},
      {"redacted", "redacted-naming-what-is-not-redacted"}};
  for (const auto& [as_it_was, with_the_member] : pairs) {
    auto named = golden(with_the_member).manifest;
    EXPECT_EQ(named.not_redacted, (std::vector<std::string>{"custody_records", "manifest_names"}));
    EXPECT_EQ(named.schema_minor, kExportManifestMinor);
    named.not_redacted.clear();
    named.schema_minor.reset();
    EXPECT_EQ(export_manifest_to_json(named), export_manifest_to_json(golden(as_it_was).manifest));
  }
}

TEST(ExportSignatures, NeedATrustedExportKey) {
  const auto document = golden("full");
  const auto verify = [&](KeyPurpose purpose, bool trusted) {
    KeyRegistry trust;
    if (trusted) {
      auto record = make_key_record(testing::test_key(kKey).public_key().value(), purpose,
                                    KeyOwnerType::vault, "vault-dev-golden",
                                    utc("2026-01-01T00:00:00Z"), std::nullopt, true);
      EXPECT_TRUE(record.has_value());
      EXPECT_TRUE(trust.add(std::move(record).value()).has_value());
    }
    VerificationPolicy policy;
    policy.allow_test_keys = true;
    SignatureContext context;
    context.mode = VerificationMode::submission;
    context.verification_time_utc = utc("2026-03-02T00:00:00Z");
    return verify_export_signature(document, policy, trust, context).value();
  };
  const auto valid = verify(KeyPurpose::export_signing, true);
  EXPECT_EQ(valid.reason, ReasonCode::signature_valid);
  EXPECT_EQ(valid.subject, "export:" + document.manifest.export_id);
  // A key of the vault with another purpose cannot make an export, and the bundle's own key records
  // are not consulted.
  EXPECT_EQ(verify(KeyPurpose::custody_signing, true).reason, ReasonCode::key_purpose_mismatch);
  EXPECT_EQ(verify(KeyPurpose::export_signing, false).reason, ReasonCode::key_untrusted);
}

TEST(ExportSignatures, SigningChecksTheManifestAndTheKey) {
  const auto manifest = golden("full").manifest;
  EXPECT_TRUE(sign_export_manifest(manifest, testing::test_key(kKey)).has_value());
  EXPECT_FALSE(sign_export_manifest(manifest, testing::test_key("other")).has_value());
  auto invalid = manifest;
  invalid.scope_version = 0;
  EXPECT_FALSE(sign_export_manifest(invalid, testing::test_key(kKey)).has_value());
}

TEST(ExportSignatures, TheSignatureNamesTheManifestsKey) {
  auto json = signed_export_manifest_to_json(golden("full"));
  auto signature = *json.find("signature");
  signature.set("key_id", "kid_" + std::string(64, '0'));
  json.set("signature", signature);
  EXPECT_FALSE(decode_signed_export_manifest(json).has_value());
}

}  // namespace
}  // namespace agentforge::evidence::exports
