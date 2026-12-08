#include "agentforge/sensor/redaction.hpp"

#include <filesystem>
#include <string>
#include <string_view>
#include <vector>

#include <gtest/gtest.h>

#include "agentforge/sensor/config.hpp"
#include "test_support.hpp"

namespace agentforge::sensor {
namespace {

std::filesystem::path policy_dir() { return test::sensor_fixtures_dir() / "redaction"; }

RedactionPolicy fixture_policy() {
  auto loaded = load_redaction_policy(policy_dir() / "policy.synthetic.v1.json");
  EXPECT_TRUE(loaded.has_value());
  return loaded.has_value() ? loaded.value() : redact_everything_policy();
}

RedactedPath redact(std::string_view path, bool truncated = false) {
  return PathRedactor(fixture_policy()).apply(path, truncated);
}

TEST(RedactionPolicy, FixtureLoadsInRuleOrder) {
  const RedactionPolicy policy = fixture_policy();
  EXPECT_EQ(policy.policy_version, "synthetic-policy-1");
  ASSERT_EQ(policy.rules.size(), 3U);
  EXPECT_EQ(policy.rules[0],
            (RedactionRule{"/srv/synthetic/work/private", RedactionAction::drop_event}));
  EXPECT_EQ(policy.rules[1], (RedactionRule{"/srv/synthetic/work", RedactionAction::verbatim}));
  EXPECT_EQ(policy.rules[2], (RedactionRule{"/srv/synthetic", RedactionAction::prefix_only}));
  EXPECT_EQ(policy.default_action, RedactionAction::prefix_only);
  EXPECT_TRUE(validate(policy).has_value());
}

TEST(RedactionPolicy, EveryInvalidFixtureIsRejected) {
  std::size_t count = 0;
  for (const char* directory : {"invalid", "reader-only"}) {
    for (const auto& entry : std::filesystem::directory_iterator(policy_dir() / directory)) {
      const auto loaded = load_redaction_policy(entry.path());
      EXPECT_FALSE(loaded.has_value()) << entry.path();
      if (!loaded.has_value()) {
        EXPECT_FALSE(loaded.error().empty()) << entry.path();
      }
      ++count;
    }
  }
  EXPECT_EQ(count, 13U);
}

TEST(RedactionPolicy, ErrorsNameTheOffendingKey) {
  const auto unknown = load_redaction_policy(policy_dir() / "invalid" / "unknown-key.json");
  ASSERT_FALSE(unknown.has_value());
  ASSERT_EQ(unknown.error().size(), 1U);
  EXPECT_EQ(unknown.error()[0].path, "salt");
  EXPECT_EQ(unknown.error()[0].code, ConfigErrorCode::unknown_key);

  const auto action = load_redaction_policy(policy_dir() / "invalid" / "unknown-action.json");
  ASSERT_FALSE(action.has_value());
  EXPECT_EQ(action.error()[0].path, "rules[0].action");
  EXPECT_EQ(action.error()[0].code, ConfigErrorCode::invalid_value);

  const auto duplicate =
      load_redaction_policy(policy_dir() / "reader-only" / "duplicate-prefix.json");
  ASSERT_FALSE(duplicate.has_value());
  EXPECT_EQ(duplicate.error()[0].path, "rules[1].prefix");

  EXPECT_EQ(parse_redaction_policy("{").error()[0].code, ConfigErrorCode::malformed_json);
  EXPECT_EQ(parse_redaction_policy("[]").error()[0].code, ConfigErrorCode::invalid_type);
  EXPECT_EQ(load_redaction_policy(policy_dir() / "does-not-exist.json").error()[0].code,
            ConfigErrorCode::io_error);
}

TEST(RedactionPolicy, ValidateRejectsWhatTheParserRejects) {
  RedactionPolicy policy = redact_everything_policy();
  EXPECT_TRUE(validate(policy).has_value());
  policy.default_action = RedactionAction::verbatim;
  EXPECT_FALSE(validate(policy).has_value());
  policy = redact_everything_policy();
  policy.policy_version = "has space";
  EXPECT_FALSE(validate(policy).has_value());
  for (const char* prefix :
       {"", "relative", "/a/", "/a//b", "/a/./b", "/a/../b", "/a/..", "/.", "/a\nb"}) {
    policy = redact_everything_policy();
    policy.rules.push_back(RedactionRule{prefix, RedactionAction::verbatim});
    EXPECT_FALSE(validate(policy).has_value()) << prefix;
  }
  policy = redact_everything_policy();
  policy.rules.push_back(
      RedactionRule{std::string(256, 'a').insert(0, "/"), RedactionAction::verbatim});
  EXPECT_FALSE(validate(policy).has_value());
  policy = redact_everything_policy();
  policy.rules.push_back(RedactionRule{"/", RedactionAction::prefix_only});
  policy.rules.push_back(RedactionRule{"/ok/..hidden/file", RedactionAction::verbatim});
  EXPECT_TRUE(validate(policy).has_value());
}

TEST(Redaction, VerbatimRuleWritesThePath) {
  const auto result = redact("/srv/synthetic/work/alpha.txt");
  EXPECT_FALSE(result.drop_event);
  EXPECT_EQ(result.text, "/srv/synthetic/work/alpha.txt");
  EXPECT_EQ(result.applied, PathRedaction::verbatim);
  // The directory itself matches its own rule.
  EXPECT_EQ(redact("/srv/synthetic/work").applied, PathRedaction::verbatim);
}

TEST(Redaction, PrefixOnlyRuleKeepsOnlyThePrefix) {
  const auto result = redact("/srv/synthetic/other/secret-name.txt");
  EXPECT_FALSE(result.drop_event);
  EXPECT_EQ(result.text, "/srv/synthetic/<redacted>");
  EXPECT_EQ(result.applied, PathRedaction::prefix_only);
  // The prefix itself has nothing left to redact.
  EXPECT_EQ(redact("/srv/synthetic").text, "/srv/synthetic");
  EXPECT_EQ(redact("/srv/synthetic").applied, PathRedaction::prefix_only);
}

TEST(Redaction, DropRuleSuppressesTheEvent) {
  const auto result = redact("/srv/synthetic/work/private/key.pem");
  EXPECT_TRUE(result.drop_event);
  EXPECT_FALSE(result.text.has_value());
  EXPECT_TRUE(redact("/srv/synthetic/work/private").drop_event);
}

TEST(Redaction, FirstMatchingRuleWinsWhateverItsLength) {
  // The longer verbatim prefix listed after a shorter prefix_only rule never applies.
  RedactionPolicy policy = redact_everything_policy();
  policy.rules.push_back(RedactionRule{"/srv", RedactionAction::prefix_only});
  policy.rules.push_back(RedactionRule{"/srv/synthetic/work", RedactionAction::verbatim});
  ASSERT_TRUE(validate(policy).has_value());
  const auto result = PathRedactor(policy).apply("/srv/synthetic/work/alpha.txt", false);
  EXPECT_EQ(result.text, "/srv/<redacted>");
  EXPECT_EQ(result.applied, PathRedaction::prefix_only);
}

TEST(Redaction, MatchesOnlyAtComponentBoundaries) {
  // "/srv/synthetic/workshop" is not below "/srv/synthetic/work".
  const auto sibling = redact("/srv/synthetic/workshop/tool");
  EXPECT_EQ(sibling.text, "/srv/synthetic/<redacted>");
  EXPECT_EQ(sibling.applied, PathRedaction::prefix_only);
  const auto unrelated = redact("/srv/syntheticx/file");
  EXPECT_EQ(unrelated.text, "<redacted>");
  EXPECT_EQ(unrelated.applied, PathRedaction::redacted);
}

TEST(Redaction, UnmatchedPathsGetTheDefaultAction) {
  for (const char* path : {"/etc/passwd", "/home/person/notes.txt", "/", ""}) {
    const auto result = redact(path);
    EXPECT_FALSE(result.drop_event) << path;
    EXPECT_EQ(result.text, "<redacted>") << path;
    EXPECT_EQ(result.applied, PathRedaction::redacted) << path;
  }
  RedactionPolicy policy = fixture_policy();
  policy.default_action = RedactionAction::drop_event;
  EXPECT_TRUE(PathRedactor(policy).apply("/etc/passwd", false).drop_event);
  EXPECT_FALSE(PathRedactor(policy).apply("/srv/synthetic/work/alpha.txt", false).drop_event);
}

TEST(Redaction, RelativeAndDotDotPathsMatchNoRule) {
  // Where a relative path points depends on a descriptor the sensor does not resolve, and ".."
  // can leave the directory a rule names: neither is ever written in full.
  for (const char* path : {"alpha.txt", "srv/synthetic/work/alpha.txt", "./alpha.txt",
                           "../work/alpha.txt", "/srv/synthetic/work/../../../etc/shadow",
                           "/srv/synthetic/work/..", "/srv/synthetic/work/private/../alpha.txt"}) {
    const auto result = redact(path);
    EXPECT_FALSE(result.drop_event) << path;
    EXPECT_EQ(result.text, "<redacted>") << path;
    EXPECT_EQ(result.applied, PathRedaction::redacted) << path;
  }
  // A name that merely contains dots is an ordinary component.
  EXPECT_EQ(redact("/srv/synthetic/work/..hidden").applied, PathRedaction::verbatim);
  EXPECT_EQ(redact("/srv/synthetic/work/a..b").applied, PathRedaction::verbatim);
}

TEST(Redaction, NeverHashesAndNeverLeaksTheRemainder) {
  const std::string secret = "customer-4711-contract.pdf";
  for (const std::string& path : {"/srv/synthetic/other/" + secret, "/var/lib/" + secret, secret}) {
    const auto result = redact(path);
    ASSERT_TRUE(result.text.has_value());
    EXPECT_EQ(result.text->find(secret), std::string::npos);
    EXPECT_EQ(result.text->find("4711"), std::string::npos);
    // The output is one of two fixed shapes: nothing derived from the remainder.
    EXPECT_TRUE(*result.text == "<redacted>" || *result.text == "/srv/synthetic/<redacted>");
  }
}

TEST(Redaction, UnavailablePathsAreNeverAssumedHarmless) {
  const PathRedactor lenient(fixture_policy());
  const auto unknown = lenient.apply("", false, /*available=*/false);
  EXPECT_FALSE(unknown.drop_event);
  EXPECT_FALSE(unknown.text.has_value());
  EXPECT_EQ(unknown.applied, PathRedaction::unavailable);

  RedactionPolicy strict = fixture_policy();
  strict.default_action = RedactionAction::drop_event;
  EXPECT_TRUE(PathRedactor(strict).apply("", false, /*available=*/false).drop_event);
}

TEST(Redaction, InvalidUtf8IsNotWrittenButStillMatched) {
  const std::string invalid = std::string("/srv/synthetic/work/bad-\xFF") + "name";
  const auto verbatim = redact(invalid);
  EXPECT_FALSE(verbatim.text.has_value());
  EXPECT_EQ(verbatim.applied, PathRedaction::unavailable);
  // Under a prefix_only or drop rule only policy text is written, so the encoding is irrelevant.
  const auto prefix = redact(std::string("/srv/synthetic/other/bad-\xFF"));
  EXPECT_EQ(prefix.text, "/srv/synthetic/<redacted>");
  EXPECT_TRUE(redact(std::string("/srv/synthetic/work/private/bad-\xFF")).drop_event);
}

TEST(Redaction, TruncatedPathLosesOnlyAnIncompleteLastCharacter) {
  // "é" is two bytes (C3 A9); a cut after the first leaves an incomplete sequence.
  const std::string cut = std::string("/srv/synthetic/work/caf\xC3");
  const auto trimmed = redact(cut, /*truncated=*/true);
  EXPECT_EQ(trimmed.text, "/srv/synthetic/work/caf");
  EXPECT_EQ(trimmed.applied, PathRedaction::verbatim);
  // The same bytes in a path that was not truncated are simply invalid.
  EXPECT_EQ(redact(cut, /*truncated=*/false).applied, PathRedaction::unavailable);
  const std::string whole = std::string("/srv/synthetic/work/caf\xC3\xA9");
  EXPECT_EQ(redact(whole, /*truncated=*/true).text, whole);
}

TEST(Redaction, AnUnvalidatedPolicyRedactsEverything) {
  RedactionPolicy broken;
  broken.policy_version = "broken-1";
  broken.default_action = RedactionAction::verbatim;
  broken.rules.push_back(RedactionRule{"relative", RedactionAction::verbatim});
  const PathRedactor redactor(broken);
  EXPECT_EQ(redactor.policy_version(), "broken-1");
  EXPECT_TRUE(redactor.policy().rules.empty());
  EXPECT_EQ(redactor.apply("/srv/synthetic/work/alpha.txt", false).text, "<redacted>");
}

TEST(Redaction, NamesAreStable) {
  EXPECT_EQ(to_string(RedactionAction::verbatim), "verbatim");
  EXPECT_EQ(to_string(RedactionAction::prefix_only), "prefix_only");
  EXPECT_EQ(to_string(RedactionAction::drop_event), "drop_event");
  EXPECT_EQ(parse_redaction_action("drop_event"), RedactionAction::drop_event);
  EXPECT_FALSE(parse_redaction_action("hash").has_value());
  EXPECT_EQ(to_string(PathRedaction::verbatim), "verbatim");
  EXPECT_EQ(to_string(PathRedaction::prefix_only), "prefix_only");
  EXPECT_EQ(to_string(PathRedaction::redacted), "redacted");
  EXPECT_EQ(to_string(PathRedaction::unavailable), "unavailable");
  EXPECT_EQ(redact_everything_policy().policy_version, "builtin-redact-all-1");
}

}  // namespace
}  // namespace agentforge::sensor
