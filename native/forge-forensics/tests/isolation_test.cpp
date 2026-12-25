#include <algorithm>
#include <array>
#include <cstddef>
#include <cstdint>
#include <map>
#include <optional>
#include <set>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

#include <gtest/gtest.h>

#include "access_fixture.hpp"
#include "agentforge/forensics/disposition.hpp"
#include "agentforge/forensics/export.hpp"
#include "agentforge/forensics/retention.hpp"
#include "agentforge/forensics/vault.hpp"
#include "bundle_reader.hpp"

namespace agentforge::forensics {
namespace {

using evidence::JsonValue;
using evidence::exports::ExportMode;
using testing::because;
using testing::BundleReader;
using testing::kApproval;
using testing::kCaseA;
using testing::kCaseB;
using testing::kTenantA;
using testing::kTenantB;
using testing::SimulatedSource;
using testing::why;

constexpr std::string_view kUnknownCase = "case_01j0000000e008000000000077";
constexpr std::string_view kUnknownEvidence = "evd_01j0000000e008000000000077";

/// The isolation matrix: two tenants with two collectors each. Everything that can be equal in
/// both tenants is: the names of the sources, the epochs, the sequence numbers and the identifiers
/// of the batches. Each tenant has a case that covers both of its sources.
class IsolationTest : public testing::AccessFixture {
 protected:
  struct Side {
    std::string_view tenant;
    std::string_view case_id;
    std::array<SimulatedSource, 2> collectors;
  };

  void SetUp() override {
    AccessFixture::SetUp();
    for (auto& side : sides_) {
      for (std::uint32_t index = 0; index < 2; ++index) {
        auto& collector = side.collectors.at(index);
        auto request = testing::enrollment_request(side.tenant, collector.submitter().collector_id,
                                                   key_of(collector));
        request.source_ids = {collector.stream().source_id};
        const auto enrolled = enroll_collector(*vault_, request, actor(), because("a test"));
        ASSERT_TRUE(enrolled) << why(enrolled);
        collector.produce(4);
        expect_accepted(collector, collector.batch(1, 2, index + 1));
        sources_->advance(10);
      }
      register_scope(scope_of(side.case_id, 1, {"src-one", "src-two"}, side.tenant));
    }
  }

  [[nodiscard]] static std::string key_of(const SimulatedSource& collector) {
    return "key-of-" + collector.submitter().collector_id;
  }
  [[nodiscard]] static SimulatedSource collector(std::string name, std::string source) {
    auto key = "key-of-" + name;
    return SimulatedSource({.collector_id = std::move(name),
                            .source_id = std::move(source),
                            .key_label = std::move(key)});
  }

  /// Every file of a tenant with its bytes.
  [[nodiscard]] std::map<std::string, std::string> everything_of(std::string_view tenant) const {
    std::map<std::string, std::string> found;
    for (const auto& path : files_->files_under(layout(tenant).directory)) {
      found.emplace(path, files_->content(path));
    }
    return found;
  }
  /// The same without the records of refusals, which belong to whoever tried.
  [[nodiscard]] std::map<std::string, std::string> evidence_of(std::string_view tenant) const {
    auto found = everything_of(tenant);
    std::erase_if(found, [this, tenant](const auto& file) {
      return file.first.starts_with(layout(tenant).rejections);
    });
    return found;
  }
  [[nodiscard]] std::set<std::string> evidence_ids(std::string_view tenant) {
    std::set<std::string> all;
    for (const std::uint32_t number : {1U, 2U}) {
      const auto ids = ids_of(number, tenant);
      all.insert(ids.begin(), ids.end());
    }
    return all;
  }
  /// Runs `attempt(own, other)` in both directions. Nothing of the other tenant may change.
  template <typename Attempt>
  void in_both_directions(const Attempt& attempt) {
    for (const std::size_t index : {0U, 1U}) {
      const auto& own = sides_.at(index);
      const auto& other = sides_.at(1 - index);
      SCOPED_TRACE(std::string(own.tenant) + " tries to reach " + std::string(other.tenant));
      const auto before = everything_of(other.tenant);
      attempt(own, other);
      EXPECT_EQ(everything_of(other.tenant), before);
    }
  }

  /// A question about a case, asked by a service that works for `own`.
  [[nodiscard]] static Ask question(const Side& own, std::string_view case_id,
                                    std::string_view operation, JsonValue query) {
    return {.operation = std::string(operation),
            .query = std::move(query),
            .tenant = std::string(own.tenant),
            .case_id = std::string(case_id)};
  }
  /// The caller learns the same as about something that does not exist.
  void expect_like_unknown(const Ask& foreign, const Ask& unknown, std::string_view code) {
    const auto refused = ask(foreign);
    const auto compared = ask(unknown);
    EXPECT_EQ(refused.code(), code) << foreign.operation;
    ASSERT_TRUE(refused.answer.refusal.has_value());
    ASSERT_TRUE(compared.answer.refusal.has_value());
    EXPECT_EQ(refused.answer.refusal->code, compared.answer.refusal->code);
    EXPECT_EQ(refused.answer.refusal->detail, compared.answer.refusal->detail);
    EXPECT_EQ(refused.answer.refusal->registered_scope_version,
              compared.answer.refusal->registered_scope_version);
    EXPECT_TRUE(refused.answer.result.is_null());
    EXPECT_FALSE(refused.answer.release_until.has_value());
  }

  std::array<Side, 2> sides_{
      {{.tenant = kTenantA,
        .case_id = kCaseA,
        .collectors = {collector("one-of-a", "src-one"), collector("two-of-a", "src-two")}},
       {.tenant = kTenantB,
        .case_id = kCaseB,
        .collectors = {collector("one-of-b", "src-one"), collector("two-of-b", "src-two")}}}};
};

TEST_F(IsolationTest, NoCollectorWritesAsAnother) {
  const std::array evidence_before{evidence_of(kTenantA), evidence_of(kTenantB)};
  std::uint32_t number = 100;
  std::size_t pairs = 0;
  for (const auto& own : sides_) {
    for (const auto& self : own.collectors) {
      for (const auto& other_side : sides_) {
        for (const auto& other : other_side.collectors) {
          const auto name = self.submitter().collector_id;
          const auto other_name = other.submitter().collector_id;
          if (name == other_name) {
            continue;
          }
          SCOPED_TRACE(::testing::Message() << name << " as " << other_name);
          ++pairs;
          const auto refused = [&](Submission submission, std::string_view reason) {
            const auto refusals = bodies(layout(own.tenant).rejections).size();
            const auto outcome = ingest(self, std::move(submission));
            EXPECT_EQ(outcome.status, IngestStatus::refused);
            EXPECT_EQ(outcome.reason, reason);
            EXPECT_EQ(outcome.tenant_id, own.tenant) << "the refusal belongs to who tried";
            EXPECT_EQ(bodies(layout(own.tenant).rejections).size(), refusals + 1);
          };
          // A valid batch of the other one, handed in over this one's connection.
          refused(other.batch(3, 4, ++number), "collector_id_mismatch");
          // Its own name with the other one's key.
          SimulatedSource with_key({.collector_id = name,
                                    .source_id = self.stream().source_id,
                                    .key_label = key_of(other)});
          with_key.produce(1);
          refused(with_key.batch(1, 1, ++number), "key_not_owned");
          // Its own name and key for a source that is the other one's alone.
          if (self.stream().source_id != other.stream().source_id) {
            SimulatedSource with_source({.collector_id = name,
                                         .source_id = other.stream().source_id,
                                         .key_label = key_of(self)});
            with_source.produce(1);
            refused(with_source.batch(1, 1, ++number), "source_not_owned");
          }
        }
      }
    }
  }
  EXPECT_EQ(pairs, 12U);
  EXPECT_EQ(evidence_of(kTenantA), evidence_before[0]);
  EXPECT_EQ(evidence_of(kTenantB), evidence_before[1]);
}

TEST_F(IsolationTest, NoReadReachesTheOtherTenant) {
  in_both_directions([this](const Side& own, const Side& other) {
    const auto own_ids = evidence_ids(own.tenant);
    const auto other_ids = evidence_ids(other.tenant);
    ASSERT_EQ(own_ids.size(), 4U);
    ASSERT_EQ(other_ids.size(), 4U);

    // The case of the other tenant.
    const std::array<std::pair<std::string_view, JsonValue>, 3> reads{
        {{"evidence.list", testing::list_query()},
         {"evidence.get", testing::get_query(*other_ids.begin())},
         {"custody.history", testing::history_query()}}};
    for (const auto& [operation, query] : reads) {
      expect_like_unknown(question(own, other.case_id, operation, query),
                          question(own, kUnknownCase, operation, query), "case_not_registered");
    }
    // Its evidence, asked for in the own case.
    for (const auto& evidence_id : other_ids) {
      expect_like_unknown(
          question(own, own.case_id, "evidence.get", testing::get_query(evidence_id)),
          question(own, own.case_id, "evidence.get",
                   testing::get_query(std::string(kUnknownEvidence))),
          "not_found");
      expect_like_unknown(
          question(own, own.case_id, "custody.history", testing::history_query(evidence_id)),
          question(own, own.case_id, "custody.history", testing::history_query(kUnknownEvidence)),
          "not_found");
    }
    // The sources have the same names in both tenants.
    const auto listed =
        ids(ask(question(own, own.case_id, "evidence.list", testing::list_query())));
    EXPECT_EQ(std::set(listed.begin(), listed.end()), own_ids);
  });
}

TEST_F(IsolationTest, ARequestIsServedFromTheStoreOfItsTenantAlone) {
  for (const std::size_t index : {0U, 1U}) {
    const auto& own = sides_.at(index);
    const auto& other = sides_.at(1 - index);
    const auto made = call(question(own, own.case_id, "evidence.list", testing::list_query()));
    const auto before = everything_of(other.tenant);
    const auto served = serve(made, other.tenant);
    EXPECT_EQ(served.code(), "internal_error");
    EXPECT_TRUE(served.answer.result.is_null());
    // A real release cannot be ended in the wrong store either.
    const auto released = serve(made, own.tenant);
    ASSERT_EQ(released.code(), "");
    const auto ended = finish(released, {}, other.tenant);
    ASSERT_FALSE(ended);
    EXPECT_EQ(ended.error().code, VaultErrorCode::invalid_argument);
    EXPECT_EQ(everything_of(other.tenant), before);
    EXPECT_TRUE(finish(released, {}, own.tenant).value());
  }
}

TEST_F(IsolationTest, NoAssociationReachesTheOtherTenant) {
  in_both_directions([this](const Side& own, const Side& other) {
    const auto other_ids = evidence_ids(other.tenant);
    // The identifier of the other tenant's case.
    const auto taken =
        ask(registration(scope_of(other.case_id, 1, {"src-one", "src-two"}, own.tenant)));
    EXPECT_EQ(taken.code(), "not_found");
    EXPECT_TRUE(taken.answer.operator_alert);
    // A case that names exactly the other tenant's evidence covers none of it.
    auto scope = scope_of(testing::numbered("case", own.tenant == kTenantA ? 31 : 32), 1,
                          {"src-one", "src-two"}, own.tenant);
    scope.evidence_ranges = {
        {.first_evidence_id = *other_ids.begin(), .last_evidence_id = *other_ids.rbegin()}};
    register_scope(scope);
    const auto listed = ask(question(own, scope.case_id, "evidence.list", testing::list_query()));
    EXPECT_EQ(listed.code(), "");
    EXPECT_TRUE(items(listed).empty());
    // Nor can the other tenant's case be put on hold.
    const auto held = place_hold(store(own.tenant), std::string(other.case_id), "a test", actor());
    ASSERT_FALSE(held);
    EXPECT_EQ(held.error().code, VaultErrorCode::not_registered);
  });
}

TEST_F(IsolationTest, AHoldAndADispositionStayInTheirTenant) {
  for (const auto& side : sides_) {
    auto policy = default_tenant_policy(std::string(side.tenant));
    policy.retain_for_seconds = 1;
    ASSERT_TRUE(vault_->set_policy(policy, actor(), because("a test", "CHG-1")));
    ASSERT_TRUE(store(side.tenant).refresh());
  }
  sources_->advance(1);
  // Tenant A holds its evidence. The batches of tenant B have the same identifiers.
  ASSERT_TRUE(place_hold(store(kTenantA), std::string(kCaseA), "a test", actor()));
  const DispositionRequest request{.batch_id = SimulatedSource::batch_id(1),
                                   .reason = "its period has ended",
                                   .approval_id = std::string(kApproval)};
  const auto refused = dispose_original(store(kTenantA), request, actor());
  ASSERT_TRUE(refused) << why(refused);
  EXPECT_EQ(refused.value().refusal, "evidence_held");

  const auto before = everything_of(kTenantA);
  const auto disposed = dispose_original(store(kTenantB), request, actor());
  ASSERT_TRUE(disposed) << why(disposed);
  EXPECT_EQ(disposed.value().refusal, "");
  EXPECT_EQ(everything_of(kTenantA), before);
  const auto& kept = *ledger(kTenantA).batch(request.batch_id);
  EXPECT_FALSE(kept.acquired.hash == disposed.value().object);
  EXPECT_TRUE(store(kTenantA).acquired().contains(kept.acquired.hash).value());

  // A batch that only the other tenant has does not exist here.
  auto& only_here = sides_[0].collectors[0];
  expect_accepted(only_here, only_here.batch(3, 4, 3));
  auto foreign = request;
  foreign.batch_id = SimulatedSource::batch_id(3);
  const auto missing = dispose_original(store(kTenantB), foreign, actor());
  ASSERT_TRUE(missing) << why(missing);
  EXPECT_EQ(missing.value().refusal, "batch_not_found");
}

TEST_F(IsolationTest, NoExportReachesTheOtherTenant) {
  evidence::KeyRegistry trust;
  for (const auto& [key_id, record] : vault_->registry().state().keys()) {
    ASSERT_TRUE(trust.add(record));
  }
  int bundles = 0;
  in_both_directions([&](const Side& own, const Side& other) {
    const auto other_ids = evidence_ids(other.tenant);
    const auto exported = [&](std::string_view case_id, ExportMode mode,
                              std::vector<std::string> wanted) {
      const auto outcome = export_case(store(own.tenant),
                                       {.case_id = std::string(case_id),
                                        .mode = mode,
                                        .evidence_ids = std::move(wanted),
                                        .reason = "a test",
                                        .approval_id = "",
                                        .directory = "/lab/isolated-" + std::to_string(++bundles)},
                                       actor());
      EXPECT_TRUE(outcome) << why(outcome);
      return outcome ? outcome.value() : ExportOutcome{};
    };
    for (const auto mode : {ExportMode::full, ExportMode::redacted}) {
      EXPECT_EQ(exported(other.case_id, mode, {}).refusal, "case_not_registered");
      EXPECT_EQ(exported(own.case_id, mode, {*other_ids.begin()}).refusal, "not_found");
      EXPECT_TRUE(files_->files_under("/lab/isolated-" + std::to_string(bundles)).empty());

      const auto outcome = exported(own.case_id, mode, {});
      ASSERT_EQ(outcome.refusal, "");
      EXPECT_EQ(outcome.evidence_count, 4U);
      BundleReader bundle(*files_, outcome.directory, trust);
      ASSERT_NO_FATAL_FAILURE(bundle.read());
      EXPECT_FALSE(bundle.mentions(other.tenant));
      EXPECT_FALSE(bundle.mentions(other.case_id));
      for (const auto& evidence_id : other_ids) {
        EXPECT_FALSE(bundle.mentions(evidence_id)) << evidence_id;
      }
      for (const auto& collector : other.collectors) {
        EXPECT_FALSE(bundle.mentions(collector.submitter().collector_id));
      }
    }
  });
}

}  // namespace
}  // namespace agentforge::forensics
