#pragma once

#include <algorithm>
#include <cstdint>
#include <iterator>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

#include <gtest/gtest.h>

#include "access_fixture.hpp"
#include "agentforge/evidence/manifest.hpp"
#include "agentforge/evidence/verification.hpp"
#include "agentforge/forensics/bundle/bundle.hpp"
#include "agentforge/forensics/disposition.hpp"
#include "agentforge/forensics/export.hpp"
#include "agentforge/forensics/verifier/verifier.hpp"

namespace agentforge::forensics::verifier::testing {

using evidence::JsonValue;
using evidence::ReasonCode;
using evidence::Verdict;
using evidence::VerificationStatus;
using evidence::exports::ExportMode;
using forensics::testing::SimulatedSource;

/// A source whose manifests name the one before them.
class ChainedSource {
 public:
  ChainedSource() = default;
  explicit ChainedSource(const SimulatedSource::Options& options)
      : source_(options), key_label_(options.key_label) {}

  [[nodiscard]] SimulatedSource& source() { return source_; }
  [[nodiscard]] const SimulatedSource& source() const { return source_; }

  /// A batch of these records, linked to the last batch made here.
  [[nodiscard]] Submission batch(std::uint64_t first, std::uint64_t last, std::uint32_t number) {
    const auto records = source_.part(first, last);
    auto manifest = source_.sign(records, number).manifest;
    if (last_.has_value()) {
      manifest.prev_manifest_hash = last_;
    }
    last_ = evidence::manifest_hash(manifest).value();
    const auto key = evidence::testing::test_key(key_label_);
    return source_.submit(evidence::sign_manifest(std::move(manifest), key).value(), records);
  }

 private:
  SimulatedSource source_;
  std::string key_label_ = "key-1";
  std::optional<evidence::Sha256Digest> last_;
};

/// A vault with a case, its export, and the verifier that reads it with keys from elsewhere.
class VerifierFixture : public forensics::testing::AccessFixture {
 protected:
  void take(const ChainedSource& source, Submission submission) {
    expect_accepted(source.source(), std::move(submission));
    sources_->advance(10);
  }
  /// Ten records of one source in three batches, all in case A.
  void fill() {
    first_.source().produce(10);
    take(first_, first_.batch(1, 4, 1));
    take(first_, first_.batch(5, 8, 2));
    take(first_, first_.batch(9, 10, 3));
    register_scope(scope_of());
  }

  [[nodiscard]] bundle::Bundle exported(ExportMode mode = ExportMode::full,
                                        std::vector<std::string> evidence_ids = {},
                                        std::string_view case_id = forensics::testing::kCaseA) {
    const ExportRequest request{.case_id = std::string(case_id),
                                .mode = mode,
                                .evidence_ids = std::move(evidence_ids),
                                .reason = "for the analyst",
                                .approval_id = "",
                                .directory = "/lab/bundle-" + std::to_string(++bundles_)};
    const auto outcome = export_case(store(), request, actor(), {});
    EXPECT_TRUE(outcome) << forensics::testing::why(outcome);
    EXPECT_EQ(outcome ? outcome.value().refusal : "", "");
    bundle::Bundle bundle;
    for (const auto& path : files_->files_under(request.directory)) {
      bundle.files.emplace(path.substr(request.directory.size() + 1), files_->content(path));
    }
    return bundle;
  }

  /// The keys of the vault, as an investigator got them from somewhere else than the bundle.
  [[nodiscard]] std::vector<evidence::KeyRecord> keys() const {
    std::vector<evidence::KeyRecord> found;
    for (const auto& [key_id, record] : vault_->registry().state().keys()) {
      found.push_back(record);
    }
    return found;
  }
  [[nodiscard]] static TrustFile trust_in(const std::vector<evidence::KeyRecord>& keys) {
    TrustFile trust;
    trust.expected_tenant_id = std::string(forensics::testing::kTenantA);
    for (const auto& key : keys) {
      EXPECT_TRUE(trust.keys.add(key));
    }
    return trust;
  }
  [[nodiscard]] TrustFile trust() const { return trust_in(keys()); }
  /// What `forge-evidence export` prints about a bundle.
  [[nodiscard]] static evidence::Sha256Digest manifest_hash_of(const bundle::Bundle& bundle) {
    const auto document = evidence::parse_json(bundle.files.at("export-manifest.json"));
    EXPECT_TRUE(document);
    const auto decoded = evidence::exports::decode_signed_export_manifest(document.value());
    EXPECT_TRUE(decoded);
    return evidence::exports::export_manifest_hash(decoded.value().manifest).value();
  }
  /// The key with this purpose that is not of the other tenant's collector.
  [[nodiscard]] static evidence::KeyRecord& key_for(std::vector<evidence::KeyRecord>& keys,
                                                    evidence::KeyPurpose purpose,
                                                    std::string_view owner = "") {
    const auto found = std::ranges::find_if(keys, [&](const evidence::KeyRecord& key) {
      return key.purpose == purpose && (owner.empty() || key.owner_id == owner);
    });
    EXPECT_NE(found, keys.end());
    return *found;
  }

  /// The keys of these tests are test keys. Nothing else is allowed that is not named.
  [[nodiscard]] static Options strict() {
    Options options;
    options.policy.allow_test_keys = true;
    return options;
  }
  [[nodiscard]] static Options lenient() {
    auto options = strict();
    options.policy.allow_warnings = true;
    return options;
  }
  [[nodiscard]] static evidence::VerificationReport verify(const bundle::Bundle& bundle,
                                                           const TrustFile& trust,
                                                           const Options& options) {
    auto report = verify_bundle(bundle, trust, options);
    EXPECT_TRUE(report) << (report ? "" : report.error().detail);
    return std::move(report).value();
  }

  [[nodiscard]] static std::vector<evidence::VerificationItem> with(
      const evidence::VerificationReport& report, ReasonCode reason) {
    std::vector<evidence::VerificationItem> found;
    std::ranges::copy_if(report.items, std::back_inserter(found),
                         [reason](const auto& item) { return item.reason == reason; });
    return found;
  }
  /// Everything that is not verified, for the message of a failed test.
  [[nodiscard]] static std::string problems(const evidence::VerificationReport& report) {
    std::string text = std::string(to_string(report.verdict)) + "\n";
    for (const auto& item : report.items) {
      if (item.status != VerificationStatus::verified) {
        text += std::string(to_string(item.status)) + " " + item.subject + " " + item.check + " " +
                std::string(to_string(item.reason)) + ": " + item.detail + "\n";
      }
    }
    return text;
  }
  /// The verdict, and that this reason is given for it with this status.
  static void expect_verdict(const evidence::VerificationReport& report, Verdict verdict,
                             VerificationStatus status, ReasonCode reason) {
    EXPECT_EQ(report.verdict, verdict) << problems(report);
    const auto items = with(report, reason);
    EXPECT_TRUE(
        std::ranges::any_of(items, [status](const auto& item) { return item.status == status; }))
        << to_string(reason) << " is missing\n"
        << problems(report);
  }

  ChainedSource first_;
  std::uint32_t bundles_ = 0;
};

}  // namespace agentforge::forensics::verifier::testing
