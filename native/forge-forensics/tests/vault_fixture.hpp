#pragma once

#include <memory>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

#include <gtest/gtest.h>

#include "agentforge/evidence/json.hpp"
#include "agentforge/forensics/ingestor.hpp"
#include "agentforge/forensics/recovery.hpp"
#include "simulated_source.hpp"
#include "support.hpp"

namespace agentforge::forensics::testing {

using evidence::JsonValue;

/// One vault with two tenants, their collectors and an ingestor, on the file system in memory.
class VaultFixture : public ::testing::Test {
 protected:
  void SetUp() override { build(init_request()); }

  void build(InitRequest request) {
    ingestor_.reset();
    vault_.reset();
    files_ = new_file_system();
    ASSERT_TRUE(init_vault(*files_, std::move(request), sources_->get()));
    open_vault();
    enroll(kTenantA, "col-1", "key-1");
    enroll(kTenantB, "col-2", "key-2");
    open_ingestor();
  }
  void enroll(std::string_view tenant, std::string_view collector, std::string_view key) {
    auto request = enrollment_request(tenant, collector, key);
    request.source_ids.emplace_back(collector);  // Transport 1.0 names the collector as source.
    const auto enrolled = enroll_collector(*vault_, request, actor(), because("a test"));
    ASSERT_TRUE(enrolled) << why(enrolled);
  }
  /// As every program that writes does.
  void open_vault() {
    auto recovered = recover_vault(*files_, kRoot, sources_->get(), test_tool());
    ASSERT_TRUE(recovered) << why(recovered);
    vault_ = std::move(recovered.value().vault);
    moved_ = std::move(recovered.value().moved);
  }
  void open_ingestor(RejectionLimits limits = {}) {
    auto ingestor = Ingestor::open(*vault_, limits);
    ASSERT_TRUE(ingestor) << why(ingestor);
    ingestor_ = std::move(ingestor).value();
  }
  /// Goes on with another file system, as a new process would.
  void restart_on(std::unique_ptr<MemoryFileSystem> files) {
    ingestor_.reset();
    vault_.reset();
    files_ = std::move(files);
    open_vault();
    open_ingestor();
  }

  [[nodiscard]] Actor actor() const { return vault_->tool_user(); }
  [[nodiscard]] IngestOutcome ingest(const SimulatedSource& source, Submission submission) {
    const auto outcome = ingestor_->ingest(source.submitter(), std::move(submission));
    EXPECT_TRUE(outcome) << why(outcome);
    return outcome ? outcome.value() : IngestOutcome{};
  }
  void expect_accepted(const SimulatedSource& source, Submission submission) {
    const auto outcome = ingest(source, std::move(submission));
    ASSERT_EQ(outcome.status, IngestStatus::accepted) << outcome.reason << " " << outcome.detail;
  }
  void expect_refused(const SimulatedSource& source, Submission submission,
                      std::string_view reason) {
    const auto outcome = ingest(source, std::move(submission));
    EXPECT_EQ(outcome.status, IngestStatus::refused) << to_string(outcome.status);
    EXPECT_EQ(outcome.reason, reason) << outcome.detail;
  }
  [[nodiscard]] TenantStore& store(std::string_view tenant = kTenantA) {
    auto* found = ingestor_->store(tenant);
    EXPECT_NE(found, nullptr);
    return *found;
  }
  [[nodiscard]] const LedgerState& ledger(std::string_view tenant = kTenantA) {
    return store(tenant).ledger().state();
  }

  /// The bodies of a log as they are on disk.
  [[nodiscard]] std::vector<JsonValue> bodies(const std::string& directory) const {
    std::vector<JsonValue> found;
    for (const auto& path : files_->files_under(directory)) {
      const auto text = files_->content(path);
      std::size_t start = 0;
      while (start < text.size()) {
        const auto end = text.find('\n', start);
        const auto line = evidence::parse_json(text.substr(start, end - start));
        EXPECT_TRUE(line);
        found.push_back(*line.value().find("body"));
        start = end + 1;
      }
    }
    return found;
  }
  [[nodiscard]] TenantLayout layout(std::string_view tenant = kTenantA) const {
    return vault_->layout().tenant(tenant).value();
  }
  [[nodiscard]] std::vector<JsonValue> entries(std::string_view type,
                                               std::string_view tenant = kTenantA) const {
    auto all = bodies(layout(tenant).ledger);
    std::erase_if(all, [type](const JsonValue& body) { return text(body, "entry_type") != type; });
    return all;
  }
  [[nodiscard]] std::vector<JsonValue> acquisitions(std::string_view tenant = kTenantA) const {
    auto all = bodies(layout(tenant).custody);
    std::erase_if(all, [](const JsonValue& body) { return text(body, "action") != "acquisition"; });
    return all;
  }
  [[nodiscard]] static std::string text(const JsonValue& body, std::string_view name) {
    const auto* member = body.find(name);
    const auto* value = member == nullptr ? nullptr : member->if_string();
    return value == nullptr ? "" : *value;
  }

  std::unique_ptr<TestSources> sources_ = std::make_unique<TestSources>();
  std::unique_ptr<MemoryFileSystem> files_;
  std::unique_ptr<Vault> vault_;
  /// What the last start moved from the ends of the logs without a tenant.
  std::vector<MovedEnd> moved_;
  std::unique_ptr<Ingestor> ingestor_;
};

}  // namespace agentforge::forensics::testing
