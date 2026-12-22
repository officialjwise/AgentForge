// Const verification paths are safe to call from several threads at once on shared inputs
// (prompt 2A section 14). Run under ThreadSanitizer: ctest --preset tsan -R
// 'EvidenceIntegrity.*Concurrent'.

#include <atomic>
#include <thread>
#include <vector>

#include <gtest/gtest.h>

#include "agentforge/evidence/canonical.hpp"
#include "agentforge/evidence/chain.hpp"
#include "agentforge/evidence/manifest.hpp"
#include "agentforge/evidence/verification.hpp"
#include "test_support.hpp"

namespace agentforge::evidence {
namespace {

TEST(VerificationConcurrent, SharedInputsVerifyIdenticallyOnEveryThread) {
  const auto records = test::make_chain("sensor-1", 1, 64);
  const auto batch = test::signed_batch(records, "concurrent", 1);
  const KeyRegistry trust =
      test::registry_of({test::test_key_record("concurrent", KeyPurpose::batch_signing)});
  const VerificationPolicy policy = test::test_policy();
  const SignatureContext context = test::submission_at("2026-06-01T00:00:00Z");
  const auto expected = [&] {
    auto items = verify_batch(batch, records, policy, trust, context).value();
    auto chain = verify_record_chains(records, {}).value();
    items.insert(items.end(), chain.begin(), chain.end());
    return canonical_report(make_report(report_context(policy, context), std::move(items))).value();
  }();

  constexpr int kThreads = 8;
  constexpr int kRounds = 20;
  std::atomic<int> mismatches{0};
  std::vector<std::thread> threads;
  threads.reserve(kThreads);
  for (int thread = 0; thread < kThreads; ++thread) {
    threads.emplace_back([&] {
      for (int round = 0; round < kRounds; ++round) {
        auto items = verify_batch(batch, records, policy, trust, context).value();
        auto chain = verify_record_chains(records, {}).value();
        items.insert(items.end(), chain.begin(), chain.end());
        const auto report =
            canonical_report(make_report(report_context(policy, context), std::move(items)));
        if (!report || report.value() != expected) {
          mismatches.fetch_add(1);
        }
      }
    });
  }
  for (auto& thread : threads) {
    thread.join();
  }
  EXPECT_EQ(mismatches.load(), 0);
  EXPECT_NE(expected.find("\"verdict\":\"pass\""), std::string::npos);
}

}  // namespace
}  // namespace agentforge::evidence
