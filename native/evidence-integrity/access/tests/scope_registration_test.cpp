// Case scopes and the registration rules as properties. The named scenarios, with every refusal,
// are golden vectors (fixtures/evidence-access/scope-rules).

#include "agentforge/evidence/access/scope_registration.hpp"

#include <algorithm>
#include <cstdint>
#include <map>
#include <optional>
#include <ranges>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

#include <gtest/gtest.h>

#include "agentforge/evidence/access/case_scope.hpp"
#include "agentforge/evidence/access/errors.hpp"
#include "agentforge/evidence/ids.hpp"
#include "agentforge/evidence/testing.hpp"

namespace agentforge::evidence::access {
namespace {

using testing::utc;

std::string id(std::string_view prefix, std::uint8_t n) {
  Uuid uuid{0x01, 0x90, 0x00, 0x00, 0x00, 0x00, 0x70, 0x00, 0x80, 0x00};
  uuid[15] = n;
  return format_id(prefix, uuid);
}

constexpr std::string_view kPurpose = "incident_investigation";

CaseScope scope(std::uint64_t version, std::string purpose = std::string(kPurpose),
                std::uint8_t tenant = 1) {
  CaseScope s;
  s.tenant_id = id("tnt", tenant);
  s.case_id = id("case", 1);
  s.scope_version = version;
  s.purpose = std::move(purpose);
  s.source_ids = {"sensor-1", "sensor-2"};
  return s;
}

// The refusal's code, or nothing: compared as a value, so no test reads an absent refusal.
std::optional<AccessErrorCode> code_of(const std::optional<AccessRefusal>& refusal) {
  return refusal.has_value() ? std::optional(refusal->code) : std::nullopt;
}

std::optional<std::uint64_t> registered_of(const std::optional<AccessRefusal>& refusal) {
  return refusal.has_value() ? refusal->registered_scope_version : std::nullopt;
}

TEST(CaseScopeDigest, CoversEveryField) {
  const auto base = scope(1);
  const auto original = case_scope_digest(base).value();
  std::vector<CaseScope> changed(9, base);
  changed[0].tenant_id = id("tnt", 2);
  changed[1].case_id = id("case", 2);
  changed[2].scope_version = 2;
  changed[3].status = CaseStatus::closed;
  changed[4].purpose = "audit";
  changed[5].source_ids = {"sensor-1"};
  changed[6].ingest_from_utc = utc("2026-01-01T00:00:00Z");
  changed[7].ingest_until_utc = utc("2026-01-01T00:00:00Z");
  changed[8].evidence_ranges = {{id("evd", 1), id("evd", 2)}};
  for (std::size_t index = 0; index < changed.size(); ++index) {
    EXPECT_NE(case_scope_digest(changed[index]).value(), original) << index;
  }
}

TEST(CaseScopeContains, EveryConditionMustHold) {
  auto s = scope(1);
  s.ingest_from_utc = utc("2026-02-01T00:00:00Z");
  s.ingest_until_utc = utc("2026-02-02T00:00:00Z");
  s.evidence_ranges = {{id("evd", 2), id("evd", 4)}, {id("evd", 6), id("evd", 6)}};
  const std::string tenant = id("tnt", 1);
  const std::string other_tenant = id("tnt", 2);
  const std::string third = id("evd", 3);
  const ScopedRecord inside{tenant, "sensor-1", third, utc("2026-02-01T12:00:00Z")};
  EXPECT_TRUE(scope_contains(s, inside));
  auto record = inside;
  record.tenant_id = other_tenant;
  EXPECT_FALSE(scope_contains(s, record));
  record = inside;
  record.source_id = "sensor-3";
  EXPECT_FALSE(scope_contains(s, record));
  record = inside;
  record.ingest_time_utc = utc("2026-02-01T00:00:00Z");
  EXPECT_TRUE(scope_contains(s, record)) << "the lower bound is inclusive";
  record.ingest_time_utc = utc("2026-01-31T23:59:59.999999999Z");
  EXPECT_FALSE(scope_contains(s, record));
  record.ingest_time_utc = utc("2026-02-02T00:00:00Z");
  EXPECT_FALSE(scope_contains(s, record)) << "the upper bound is exclusive";
  for (std::uint8_t n = 1; n <= 7; ++n) {
    const std::string evidence = id("evd", n);
    record = inside;
    record.evidence_id = evidence;
    EXPECT_EQ(scope_contains(s, record), (n >= 2 && n <= 4) || n == 6) << int{n};
  }
}

// A small vault model: applies decisions the way a vault does, and checks the invariants the
// owner requires after every step.
class Model {
 public:
  RegistrationDecision propose(const CaseScope& proposed,
                               const std::optional<ScopeResolution>& resolution) {
    const auto digest = case_scope_digest(proposed).value();
    const RegisteredCase* existing = state_.has_value() ? &*state_ : nullptr;
    const auto before = state_;
    const auto decision = decide_registration(existing, proposed, digest, resolution);
    switch (decision.action) {
      case RegistrationAction::append:
        state_ = with_version(existing, proposed, digest, resolution);
        break;
      case RegistrationAction::record_conflict:
        if (state_.has_value()) {
          state_ = with_conflict(*state_, id("cfl", ++conflicts_));
        } else {
          ADD_FAILURE() << "a conflict without a registered case";
        }
        break;
      case RegistrationAction::acknowledge:
      case RegistrationAction::refuse:
        break;
    }
    check(before, proposed, decision);
    return decision;
  }
  /// 0 while the case is not registered.
  [[nodiscard]] std::uint64_t last_version() const {
    return state_.has_value() ? state_->versions.back().version : 0;
  }

 private:
  void check(const std::optional<RegisteredCase>& before, const CaseScope& proposed,
             const RegistrationDecision& decision) const {
    EXPECT_EQ(decision.refusal.has_value(),
              decision.action == RegistrationAction::refuse ||
                  decision.action == RegistrationAction::record_conflict);
    if (state_.has_value()) {
      check_versions(*state_);
      if (before.has_value()) {
        check_history(*before, *state_, decision.action == RegistrationAction::append);
        if (proposed.tenant_id != before->tenant_id) {
          check_foreign(*before, *state_, decision);
        }
      }
    }
  }

  // Versions only ever increase; a hole is explained by the resolution that skipped it.
  static void check_successor(const RegisteredVersion& previous, const RegisteredVersion& current) {
    ASSERT_GT(current.version, previous.version);
    EXPECT_NE(previous.status, CaseStatus::revoked) << "no version follows a revocation";
    if (current.version != previous.version + 1) {
      const auto skipped =
          current.resolution.has_value() ? current.resolution->superseded : std::nullopt;
      EXPECT_EQ(skipped, (VersionRange{previous.version + 1, current.version - 1}));
    }
  }

  static void check_versions(const RegisteredCase& state) {
    for (std::size_t index = 1; index < state.versions.size(); ++index) {
      check_successor(state.versions[index - 1], state.versions[index]);
    }
  }

  // Nothing already registered changes, and only an append adds a version.
  static void check_history(const RegisteredCase& before, const RegisteredCase& after,
                            bool appended) {
    ASSERT_EQ(after.versions.size(), before.versions.size() + (appended ? 1U : 0U));
    EXPECT_TRUE(std::ranges::equal(before.versions,
                                   after.versions | std::views::take(before.versions.size())));
    EXPECT_EQ(after.tenant_id, before.tenant_id);
  }

  static void check_foreign(const RegisteredCase& before, const RegisteredCase& after,
                            const RegistrationDecision& decision) {
    EXPECT_EQ(after, before) << "another tenant's proposal leaves the case untouched";
    EXPECT_TRUE(decision.operator_alert);
    EXPECT_EQ(code_of(decision.refusal), AccessErrorCode::not_found);
    EXPECT_EQ(registered_of(decision.refusal), std::nullopt);
  }

  std::optional<RegisteredCase> state_;
  std::uint8_t conflicts_ = 0;
};

struct Proposal {
  CaseScope scope;
  std::optional<ScopeResolution> resolution;
};

// Mostly near the current version; sometimes an old, a foreign or a revoking proposal.
Proposal random_proposal(const Bytes& draw, std::uint64_t last) {
  const std::uint64_t base = last > 2 ? last - 2 : 0;
  Proposal proposal{scope(base + 1 + draw[0] % 5U, draw[1] % 4 == 0 ? "audit" : "review",
                          draw[2] % 10 == 0 ? 2 : 1),
                    std::nullopt};
  if (draw[3] % 40 == 0) {
    proposal.scope.status = CaseStatus::revoked;
  }
  if (draw[4] % 2 == 0) {
    ScopeResolution resolution{id("cfl", static_cast<std::uint8_t>(1 + draw[5] % 3U)), std::nullopt,
                               id("pdc", 1)};
    if (draw[6] % 2 == 0 && proposal.scope.scope_version > last + 1) {
      resolution.superseded = VersionRange{last + 1, proposal.scope.scope_version - 1};
    }
    proposal.resolution = std::move(resolution);
  }
  return proposal;
}

TEST(ScopeRegistration, InvariantsHoldForRandomSequences) {
  testing::DeterministicRandom random("scope-registration/v1");
  std::map<std::string_view, int> seen;
  for (int run = 0; run < 400; ++run) {
    Model model;
    for (int step = 0; step < 40; ++step) {
      Bytes draw(8);
      ASSERT_TRUE(random.fill(draw).has_value());
      const auto [proposed, resolution] = random_proposal(draw, model.last_version());
      ++seen[to_string(model.propose(proposed, resolution).action)];
    }
  }
  // The sequences reach every action, so the invariants were checked where they matter.
  for (const auto* action : {"append", "acknowledge", "record_conflict", "refuse"}) {
    EXPECT_GT(seen[action], 100) << action;
  }
}

TEST(ScopeCheckTest, AForeignCaseAnswersExactlyLikeAnUnknownOne) {
  const auto registered = scope(1);
  const auto digest = case_scope_digest(registered).value();
  const auto state = with_version(nullptr, registered, digest, std::nullopt);
  const auto foreign = check_request_scope(&state, id("tnt", 2), 1, digest, kPurpose);
  const auto unknown = check_request_scope(nullptr, id("tnt", 2), 1, digest, kPurpose);
  EXPECT_EQ(foreign, unknown);
  EXPECT_EQ(code_of(foreign.refusal), AccessErrorCode::case_not_registered);
}

TEST(ScopeCheckTest, OnlyTheExactRegisteredScopeIsServed) {
  const auto first = scope(1);
  const auto second = scope(2);
  const auto digest_1 = case_scope_digest(first).value();
  const auto digest_2 = case_scope_digest(second).value();
  auto state = with_version(nullptr, first, digest_1, std::nullopt);
  state = with_version(&state, second, digest_2, std::nullopt);
  const std::string tenant = id("tnt", 1);
  EXPECT_FALSE(check_request_scope(&state, tenant, 2, digest_2, kPurpose).refusal.has_value());
  for (std::uint64_t version = 0; version <= 4; ++version) {
    for (const auto& digest : {digest_1, digest_2}) {
      const bool exact = version == 2 && digest == digest_2;
      const auto check = check_request_scope(&state, tenant, version, digest, kPurpose);
      EXPECT_EQ(check.refusal.has_value(), !exact);
    }
  }
}

TEST(ScopeCheckTest, OnlyTheRegisteredPurposeIsServed) {
  const std::string tenant = id("tnt", 1);
  const auto first = scope(1);
  const auto audit = scope(2, "audit");
  auto state = with_version(nullptr, first, case_scope_digest(first).value(), std::nullopt);
  state = with_version(&state, audit, case_scope_digest(audit).value(), std::nullopt);
  const auto digest = case_scope_digest(audit).value();
  EXPECT_FALSE(check_request_scope(&state, tenant, 2, digest, "audit").refusal.has_value());
  // The purpose of an earlier version, an unknown one and none at all: refused, and no conflict.
  for (const std::string_view purpose :
       {kPurpose, std::string_view("audits"), std::string_view()}) {
    const auto check = check_request_scope(&state, tenant, 2, digest, purpose);
    EXPECT_EQ(code_of(check.refusal), AccessErrorCode::scope_outside_case);
    EXPECT_EQ(registered_of(check.refusal), 2U);
    EXPECT_FALSE(check.record_conflict);
  }
}

}  // namespace
}  // namespace agentforge::evidence::access
