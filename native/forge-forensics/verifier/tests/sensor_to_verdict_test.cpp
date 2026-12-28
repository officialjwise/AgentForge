#include <algorithm>
#include <cstdint>
#include <functional>
#include <memory>
#include <optional>
#include <string>
#include <utility>
#include <variant>
#include <vector>

#include <gtest/gtest.h>

#include "agentforge/evidence/encoding.hpp"
#include "agentforge/evidence/testing.hpp"
#include "agentforge/sensor/clock.hpp"
#include "agentforge/sensor/normalized_event.hpp"
#include "agentforge/sensor/signing/batch_signer.hpp"
#include "agentforge/sensor/signing/signed_file_sink.hpp"
#include "agentforge/sensor/signing/signing_store.hpp"
#include "memory_file_system.hpp"
#include "verifier_fixture.hpp"

/// From the collector's own signing code to a verdict: events, signed files, the vault, a bundle,
/// the verifier. Portable, with synthetic events. It shows that the parts fit, and nothing about a
/// kernel.
namespace agentforge::forensics::verifier {
namespace {

namespace signing = sensor::signing;
using evidence::ReasonCode;
using evidence::VerificationStatus;
using evidence::testing::utc;
using testing::Verdict;

constexpr const char* kState = "/sensor/state";
constexpr const char* kOut = "/sensor/out";
constexpr const char* kCollector = "col-signs";

class SensorToVerdictTest : public testing::VerifierFixture {
 protected:
  void SetUp() override {
    VerifierFixture::SetUp();
    ASSERT_TRUE(sensor_files_.create_private_directory("/sensor"));
    signing::SigningStore store(kState, sensor_files_);
    const auto key = store.create_key(random_, utc("2026-03-01T00:00:00Z"));
    ASSERT_TRUE(key) << key.error().message;
    const auto raw = evidence::from_base64url(key.value().public_key).value();
    CollectorEnrollment request;
    request.collector_id = kCollector;
    request.tenant_id = forensics::testing::kTenantA;
    request.certificate_spki_sha256 = forensics::testing::kSpki;
    request.source_ids = {kCollector};
    request.signing_keys = {evidence::Ed25519PublicKey::from_raw(raw).value()};
    const auto enrolled =
        enroll_collector(*vault_, request, actor(), forensics::testing::because("a test"));
    ASSERT_TRUE(enrolled) << forensics::testing::why(enrolled);
    open_ingestor();
    register_scope(scope_of(forensics::testing::kCaseA, 1, {kCollector}));
  }

  [[nodiscard]] static sensor::NormalizedEvent event(std::uint64_t epoch, std::uint64_t sequence) {
    sensor::NormalizedEvent made;
    made.event.schema_minor = 2;
    made.event.collector_id = kCollector;
    made.event.boot_id = *sensor::BootId::parse("00000000-0000-4000-8000-000000000001");
    made.event.stream_epoch = epoch;
    made.event.sequence = sequence;
    made.event.monotonic_ns = 1'000'000 + sequence;
    made.event.observed_time_utc = "2026-03-01T11:59:00.000000000Z";
    made.event.process.pid = 4'100;
    made.event.process.start_time_ns = 1'000;
    made.event.process.uid = 1'000;
    made.event.process.comm = "syn-shell";
    return made;
  }
  /// One run of the collector: a new process with the state of the last one.
  void run_sensor(std::uint64_t epoch, std::uint64_t events) {
    signing::SigningStore store(kState, sensor_files_);
    auto signer = signing::BatchSigner::open(store,
                                             {.collector_id = kCollector,
                                              .source_id = kCollector,
                                              .source_type = "synthetic_fixture",
                                              .collector_version = "0.1.0",
                                              .collector_binary_digest = std::nullopt,
                                              .config_version = "test-config-1"},
                                             random_, ids_);
    ASSERT_TRUE(signer) << signer.error().message;
    auto sink = signing::SignedFileSink::create(
        {.directory = kOut,
         .stream_nonce = std::string(31, 'a') + std::to_string(epoch),
         .max_events = 4},
        *signer.value(), sensor_files_, clock_);
    ASSERT_TRUE(sink) << sink.error().message;
    for (std::uint64_t sequence = 1; sequence <= events; ++sequence) {
      const std::vector<sensor::NormalizedEvent> one{event(epoch, sequence)};
      ASSERT_EQ(sink.value()->submit(one).value().accepted, 1U);
    }
    ASSERT_TRUE(sink.value()->flush({}));
  }
  /// The files in their order, as `forge-evidence ingest` takes them. `keep` decides which arrive.
  void deliver(const std::function<bool(const std::string&)>& keep = nullptr) {
    auto names = sensor_files_.list(kOut).value();
    std::ranges::sort(names);
    for (const auto& name : names) {
      const auto path = std::string(kOut) + "/" + name;
      if (!keep || keep(name)) {
        const auto bytes = *sensor_files_.contents(path);
        std::string document(bytes.begin(), bytes.end());
        auto submission = read_signed_batch(document);
        ASSERT_TRUE(std::holds_alternative<Submission>(submission))
            << std::get<Refused>(submission).detail;
        const auto outcome =
            ingestor_->ingest({.collector_id = kCollector,
                               .session_id = std::string(32, '5'),
                               .authentication = std::string(kAuthenticatedByMtls),
                               .certificate_spki_sha256 = std::string(forensics::testing::kSpki)},
                              std::get<Submission>(std::move(submission)));
        ASSERT_TRUE(outcome) << forensics::testing::why(outcome);
        ASSERT_EQ(outcome.value().status, IngestStatus::accepted)
            << name << ": " << outcome.value().reason << " " << outcome.value().detail;
      }
      ASSERT_TRUE(sensor_files_.remove(path));
      sources_->advance(1);
    }
  }

  sensor::spool::testing::MemoryFileSystem sensor_files_;
  sensor::FakeClock clock_{*sensor::BootId::parse("00000000-0000-4000-8000-000000000001"), 1'000,
                           std::nullopt};
  evidence::testing::DeterministicRandom random_{"sensor"};
  evidence::testing::SequentialIdGenerator ids_;
};

TEST_F(SensorToVerdictTest, TwoRunsOfASigningSensorVerify) {
  run_sensor(1, 10);
  run_sensor(2, 5);
  deliver();
  auto options = lenient();
  options.policy.allow_test_keys = false;  // This key is no test key.
  const auto report = verify(exported(), trust(), options);
  EXPECT_EQ(report.verdict, Verdict::pass) << problems(report);
  EXPECT_EQ(with(report, ReasonCode::epoch_link_verified).size(), 1U);
  EXPECT_EQ(with(report, ReasonCode::inclusion_valid).size(), 15U);
}

TEST_F(SensorToVerdictTest, AFileThatNeverArrivedIsAGap) {
  run_sensor(1, 12);
  deliver([](const std::string& name) { return !name.ends_with("-00000000000000000005.jsonl"); });
  const auto report = verify(exported(), trust(), lenient());
  expect_verdict(report, Verdict::incomplete, VerificationStatus::unverifiable,
                 ReasonCode::sequence_gap_undeclared);
}

}  // namespace
}  // namespace agentforge::forensics::verifier
