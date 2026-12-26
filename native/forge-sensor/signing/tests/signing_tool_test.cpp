#include "signing_tool.hpp"

#include <sstream>
#include <string>
#include <string_view>
#include <vector>

#include <gtest/gtest.h>

#include "agentforge/evidence/json.hpp"
#include "agentforge/evidence/testing.hpp"
#include "agentforge/sensor/signing/signing_store.hpp"
#include "memory_file_system.hpp"

namespace agentforge::sensor::signing {
namespace {

class SigningToolTest : public ::testing::Test {
 protected:
  struct Ran {
    int status = 0;
    std::string out;
    std::string err;
  };
  [[nodiscard]] Ran run(const std::vector<std::string_view>& given) {
    std::ostringstream out;
    std::ostringstream err;
    const auto status = signing_tool_main(
        given, {.files = &files_, .random = &random_, .clock = &clock_}, out, err);
    return {.status = static_cast<int>(status), .out = out.str(), .err = err.str()};
  }
  /// The last line of the key file.
  [[nodiscard]] std::string seed() const {
    const auto bytes = *files_.contents("/state/batch-signing.key");
    const std::string text(bytes.begin(), bytes.end());
    const auto start = text.rfind('\n', text.size() - 2) + 1;
    return text.substr(start, text.size() - start - 1);
  }

  spool::testing::MemoryFileSystem files_;
  evidence::testing::DeterministicRandom random_{"tool"};
  evidence::testing::FixedClock clock_{evidence::testing::utc("2026-03-01T12:00:00Z")};
};

TEST_F(SigningToolTest, PrintsThePublicPartAndNeverTheKey) {
  const auto made = run({"keygen", "--state", "/state"});
  EXPECT_EQ(made.status, 0) << made.err;
  const auto first_seed = seed();
  EXPECT_EQ(first_seed.size(), 43U);
  const auto shown = run({"show", "--state", "/state"});
  EXPECT_EQ(shown.out, made.out);
  const auto rotated = run({"rotate", "--state", "/state"});
  EXPECT_EQ(rotated.status, 0) << rotated.err;
  EXPECT_NE(seed(), first_seed);
  for (const auto& ran : {made, shown, rotated}) {
    EXPECT_EQ(ran.out.find(first_seed), std::string::npos);
    EXPECT_EQ(ran.out.find(seed()), std::string::npos);
  }
  const auto document = evidence::parse_json(rotated.out);
  ASSERT_TRUE(document);
  EXPECT_NE(*document.value().find("active"), *document.value().find("retired"));
}

TEST_F(SigningToolTest, RefusesASecondKeyAndAMissingOne) {
  EXPECT_EQ(run({"show", "--state", "/state"}).status, 1);
  EXPECT_EQ(run({"rotate", "--state", "/state"}).status, 1);
  EXPECT_EQ(run({"keygen", "--state", "/state"}).status, 0);
  EXPECT_EQ(run({"keygen", "--state", "/state"}).status, 1);
}

TEST_F(SigningToolTest, ALostStateIsStatedAndNotGuessed) {
  EXPECT_EQ(run({"keygen", "--state", "/state", "--state-lost"}).status, 0);
  EXPECT_FALSE(files_.status("/state/batch-signing.chain").value().exists);
  EXPECT_EQ(run({"keygen", "--state", "/other"}).status, 0);
  EXPECT_TRUE(files_.status("/other/batch-signing.chain").value().exists);
}

TEST_F(SigningToolTest, RotationSaysThatTheCollectorHasToStop) {
  ASSERT_EQ(run({"keygen", "--state", "/state"}).status, 0);
  SigningStore store("/state", files_);
  auto held = store.lock();
  ASSERT_TRUE(held);
  const auto refused = run({"rotate", "--state", "/state"});
  EXPECT_EQ(refused.status, 1);
  EXPECT_NE(refused.err.find("stop it first"), std::string::npos) << refused.err;
  EXPECT_EQ(run({"show", "--state", "/state"}).status, 0) << "reading needs no lock";
  held.value().reset();
  EXPECT_EQ(run({"rotate", "--state", "/state"}).status, 0);
}

TEST_F(SigningToolTest, WrongArgumentsChangeNothing) {
  const std::vector<std::vector<std::string_view>> wrong{
      {},
      {"keygen"},
      {"keygen", "--state"},
      {"keygen", "--state", "state"},
      {"make", "--state", "/state"},
      {"keygen", "--dir", "/state"},
      {"keygen", "--state", "/state", "--force"},
      {"rotate", "--state", "/state", "--state-lost"}};
  for (const auto& given : wrong) {
    EXPECT_EQ(run(given).status, 64);
  }
  EXPECT_FALSE(files_.status("/state").value().exists);
  EXPECT_EQ(run({"--help"}).status, 0);
}

}  // namespace
}  // namespace agentforge::sensor::signing
