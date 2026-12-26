#include "agentforge/forensics/verifier/trust_file.hpp"

#include <algorithm>
#include <string>
#include <string_view>

#include <gtest/gtest.h>

#include "agentforge/evidence/canonical.hpp"
#include "contract_files.hpp"
#include "json_reading.hpp"

namespace agentforge::forensics::verifier {
namespace {

using forensics::testing::contract;

/// The same cases run through the schema in packages/contracts/test/evidence-trust.test.ts.
TEST(TrustFileTest, TakesWhatTheContractSays) {
  const auto cases = contract("fixtures/evidence-verify/trust-files.json");
  std::size_t accepted = 0;
  for (const auto& item : *cases.find("cases")->if_array()) {
    const auto text = evidence::canonicalize(*item.find("document")).value();
    const auto trust = read_trust_file(text);
    const bool expected = *item.find("accepted")->if_bool();
    EXPECT_EQ(trust.has_value(), expected)
        << text_of(item, "name") << (trust ? "" : ": " + trust.error().detail);
    accepted += expected ? 1U : 0U;
  }
  EXPECT_EQ(accepted, 3U);
}

TEST(TrustFileTest, HoldsWhatItSays) {
  const auto cases = contract("fixtures/evidence-verify/trust-files.json");
  const auto& complete = cases.find("cases")->if_array()->front();
  const auto text = evidence::canonicalize(*complete.find("document")).value();
  const auto read = read_trust_file(text);
  ASSERT_TRUE(read);
  const auto& trust = read.value();
  EXPECT_EQ(trust.expected_tenant_id, "tnt_01h455vb4pex5vsknk084sn02q");
  EXPECT_EQ(trust.keys.size(), 2U);
  ASSERT_EQ(trust.pinned_checkpoints.size(), 1U);
  EXPECT_EQ(trust.pinned_checkpoints.front().position, 12U);
  EXPECT_EQ(trust.file_hash, evidence::tagged_hash(evidence::HashTag::raw_object, text).value());
  EXPECT_FALSE(trust.expected_export_manifest_hash.has_value()) << "this reader does not know it";
}

TEST(TrustFileTest, NamesTheExportThatTheReaderExpects) {
  const auto cases = contract("fixtures/evidence-verify/trust-files.json");
  const auto& list = *cases.find("cases")->if_array();
  const auto found = std::ranges::find_if(
      list, [](const auto& item) { return text_of(item, "name") == "expected-export"; });
  ASSERT_NE(found, list.end());
  const auto read = read_trust_file(evidence::canonicalize(*found->find("document")).value());
  ASSERT_TRUE(read);
  std::string digits;
  for (int index = 0; index < 32; ++index) {
    digits += "ef";
  }
  ASSERT_TRUE(read.value().expected_export_manifest_hash.has_value());
  EXPECT_EQ(read.value().expected_export_manifest_hash->to_string(), "sha256:" + digits);
}

/// People write this file, so it can have spaces and any order. The strict rules of the profile
/// still hold: a member that is there twice could show a reader one key and use another.
TEST(TrustFileTest, NeedNotBeCanonicalButIsStrict) {
  const auto cases = contract("fixtures/evidence-verify/trust-files.json");
  const auto& complete = cases.find("cases")->if_array()->front();
  const auto text = evidence::canonicalize(*complete.find("document")).value();
  EXPECT_TRUE(read_trust_file("\n  " + text + "\n"));
  for (const auto& wrong : {std::string(), std::string("null"), std::string("[]"), text + "x",
                            R"({"trust_version":"1",)" + text.substr(1)}) {
    EXPECT_FALSE(read_trust_file(wrong)) << wrong.substr(0, 20);
  }
}

}  // namespace
}  // namespace agentforge::forensics::verifier
