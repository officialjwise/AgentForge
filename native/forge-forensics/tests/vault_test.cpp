#include "agentforge/forensics/vault.hpp"

#include <algorithm>
#include <cstddef>
#include <memory>
#include <string>
#include <utility>
#include <vector>

#include <gtest/gtest.h>

#include "agentforge/evidence/encoding.hpp"
#include "support.hpp"

namespace agentforge::forensics {
namespace {

using testing::because;
using testing::enrollment_request;
using testing::Fault;
using testing::init_request;
using testing::kRoot;
using testing::kTenantA;
using testing::kTenantB;
using testing::MemoryFileSystem;
using testing::Operation;
using testing::TestSources;
using testing::why;

[[nodiscard]] VaultResult<std::unique_ptr<Vault>> open(MemoryFileSystem& files,
                                                       TestSources& sources) {
  return Vault::open(files, kRoot, sources.get(), testing::test_tool());
}

class VaultTest : public ::testing::Test {
 protected:
  void create() {
    const auto created = init_vault(*files_, init_request(), sources_.get());
    ASSERT_TRUE(created) << why(created);
  }
  [[nodiscard]] std::unique_ptr<Vault> open_ok() {
    auto vault = open(*files_, sources_);
    EXPECT_TRUE(vault) << why(vault);
    return vault ? std::move(vault).value() : nullptr;
  }
  void expect_refused(VaultErrorCode code) {
    const auto vault = open(*files_, sources_);
    ASSERT_FALSE(vault);
    EXPECT_EQ(vault.error().code, code) << why(vault);
  }

  std::unique_ptr<MemoryFileSystem> files_ = testing::new_file_system();
  TestSources sources_;
};

TEST_F(VaultTest, InitCreatesAVaultThatOpens) {
  create();
  EXPECT_EQ(files_->content(kRoot + "/VAULT_FORMAT"), "agentforge-dev-vault/1\n");
  const auto vault = open_ok();
  ASSERT_NE(vault, nullptr);
  const auto& state = vault->registry().state();
  EXPECT_EQ(state.keys().size(), 3U);
  ASSERT_EQ(state.policies(kVaultScope).size(), 1U);
  const auto policy = vault->read_policy(state.policies(kVaultScope).front());
  ASSERT_TRUE(policy) << why(policy);
  EXPECT_EQ(policy.value(), default_vault_policy());
  EXPECT_EQ(vault->config().sync_mode, SyncMode::full);
}

TEST_F(VaultTest, NothingInTheVaultIsOpenToOthersOrHoldsAPrivateKey) {
  create();
  for (const auto& path : files_->files_under("/lab")) {
    EXPECT_EQ(files_->status(path).value().permissions & 077U, 0U) << path;
  }
  const auto seed = files_->content("/lab/keys/custody_signing.seed");
  ASSERT_EQ(seed.size(), 32U);
  const auto hex = evidence::to_hex(evidence::as_bytes(seed));
  const auto base64 = evidence::to_base64url(evidence::as_bytes(seed));
  for (const auto& path : files_->files_under(kRoot)) {
    const auto text = files_->content(path);
    EXPECT_EQ(text.find(seed), std::string::npos) << path;
    EXPECT_EQ(text.find(hex), std::string::npos) << path;
    EXPECT_EQ(text.find(base64), std::string::npos) << path;
  }
}

TEST_F(VaultTest, AnExistingDirectoryIsNeverTaken) {
  create();
  const auto before = files_->files_under("/lab");
  const auto again = init_vault(*files_, init_request(), sources_.get());
  ASSERT_FALSE(again);
  EXPECT_EQ(again.error().code, VaultErrorCode::already_exists);
  EXPECT_EQ(files_->files_under("/lab"), before);
}

TEST_F(VaultTest, DirectoriesMustBeSeparateAndOutsideGit) {
  auto overlapping = init_request();
  overlapping.config.keystore_directory = kRoot + "/keys";
  ASSERT_TRUE(files_->create_directory(kRoot));
  auto refused = init_vault(*files_, overlapping, sources_.get());
  ASSERT_FALSE(refused);
  EXPECT_EQ(refused.error().code, VaultErrorCode::unsafe_path);

  ASSERT_TRUE(files_->create_directory("/lab/.git"));
  refused = init_vault(*files_, init_request(), sources_.get());
  ASSERT_FALSE(refused);
  EXPECT_EQ(refused.error().code, VaultErrorCode::unsafe_path);
}

TEST_F(VaultTest, AnUnsupportedVolumeIsRefused) {
  files_->set_volume({.supported = false, .type = "smbfs", .available_bytes = 0});
  const auto refused = init_vault(*files_, init_request(), sources_.get());
  ASSERT_FALSE(refused);
  EXPECT_EQ(refused.error().code, VaultErrorCode::file_system_unsupported);
  EXPECT_FALSE(files_->exists(kRoot));
}

TEST_F(VaultTest, AMissingFlushIsRefusedAndNotReplaced) {
  files_->set_fault_plan([](std::size_t, const Operation& operation) {
    return operation.kind == testing::OperationKind::sync_file
               ? Fault{.kind = Fault::Kind::fail, .error = VaultErrorCode::sync_unavailable}
               : Fault{};
  });
  const auto refused = init_vault(*files_, init_request(), sources_.get());
  ASSERT_FALSE(refused);
  EXPECT_EQ(refused.error().code, VaultErrorCode::sync_unavailable);
}

TEST_F(VaultTest, AnInterruptedInitNeverLooksComplete) {
  const auto complete = files_->after_process_death();
  TestSources sources;
  ASSERT_TRUE(init_vault(*complete, init_request(), sources.get()));
  const auto operations = complete->operations().size();
  std::size_t opened = 0;
  for (std::size_t stop = 0; stop < operations; ++stop) {
    const auto files = files_->after_process_death();
    files->set_fault_plan([stop](std::size_t number, const Operation&) {
      return number == stop ? Fault{.kind = Fault::Kind::crash} : Fault{};
    });
    TestSources fresh;
    EXPECT_THROW((void)init_vault(*files, init_request(), fresh.get()), testing::SimulatedCrash);
    for (const auto& found : {files->after_process_death(), files->after_power_loss()}) {
      const auto vault = open(*found, fresh);
      if (vault) {
        ++opened;  // Stopped after the marker: everything before it must be there.
        continue;
      }
      EXPECT_TRUE(vault.error().code == VaultErrorCode::vault_incomplete ||
                  vault.error().code == VaultErrorCode::not_found)
          << "stopped at " << stop << ": " << why(vault);
    }
  }
  EXPECT_LE(opened, 2U);
}

TEST_F(VaultTest, AChangedConfigurationIsNoticed) {
  create();
  auto text = files_->content(kRoot + "/config/vault.json");
  const auto at = text.find("\"accept_unsigned\":true");
  ASSERT_NE(at, std::string::npos);
  text.replace(at, 22, "\"accept_unsigned\":false");
  files_->overwrite(kRoot + "/config/vault.json", text);
  expect_refused(VaultErrorCode::config_invalid);
}

TEST_F(VaultTest, AnotherFormatOrNoneIsRefused) {
  create();
  files_->overwrite(kRoot + "/VAULT_FORMAT", "agentforge-dev-vault/2\n");
  expect_refused(VaultErrorCode::vault_format_unsupported);
  files_->overwrite(kRoot + "/VAULT_FORMAT", "something\n");
  expect_refused(VaultErrorCode::vault_format_invalid);
  ASSERT_TRUE(files_->remove(kRoot + "/VAULT_FORMAT"));
  expect_refused(VaultErrorCode::vault_incomplete);
}

TEST_F(VaultTest, OpenDirectoriesAndForeignKeysAreRefused) {
  create();
  files_->set_permissions("/lab/keys", 0750);
  expect_refused(VaultErrorCode::unsafe_path);
  files_->set_permissions("/lab/keys", 0700);
  files_->set_permissions("/lab/keys/custody_signing.seed", 0440);
  expect_refused(VaultErrorCode::unsafe_path);
  files_->set_permissions("/lab/keys/custody_signing.seed", 0400);
  EXPECT_NE(open_ok(), nullptr);
  files_->overwrite("/lab/keys/custody_signing.seed", std::string(32, 'x'));
  expect_refused(VaultErrorCode::keystore_invalid);
}

TEST_F(VaultTest, TheDevelopmentToolSaysThatNobodyCheckedTheActor) {
  create();
  EXPECT_EQ(open_ok()->tool_user().authentication, kDevLocalUnauthenticated);
}

// ---- Enrollment -------------------------------------------------------------------------------

class EnrollmentTest : public VaultTest {
 protected:
  void SetUp() override {
    create();
    vault_ = open_ok();
    ASSERT_NE(vault_, nullptr);
  }
  [[nodiscard]] VaultResult<EnrollmentRecord> enroll(std::string_view tenant,
                                                     std::string_view collector,
                                                     std::string_view key) {
    return enroll_collector(*vault_, enrollment_request(tenant, collector, key),
                            vault_->tool_user(), because("lab set-up"));
  }
  std::unique_ptr<Vault> vault_;
};

TEST_F(EnrollmentTest, ACollectorIsEnrolledWithCustodyRecordsAndAPolicy) {
  const auto enrolled = enroll(kTenantA, "collector-1", "k1");
  ASSERT_TRUE(enrolled) << why(enrolled);
  EXPECT_EQ(enrolled.value().version, 1U);
  EXPECT_EQ(enrolled.value().source_ids, (std::vector<std::string>{"src-a", "src-b"}));

  const auto reopened = open_ok();
  const auto& state = reopened->registry().state();
  ASSERT_NE(state.enrollment(SubmitterType::collector, "collector-1"), nullptr);
  EXPECT_EQ(state.policies(kTenantA).size(), 1U);
  const auto custody = reopened->open_custody(kTenantA);
  ASSERT_TRUE(custody) << why(custody);
  // One for the key, one for the enrollment, each naming its registry event.
  EXPECT_EQ(custody.value()->log().head().position, 2U);
  EXPECT_EQ(custody.value()->state().registry_positions().size(), 2U);
}

TEST_F(EnrollmentTest, AReasonIsRequiredAndNothingIsWrittenWithoutOne) {
  const auto head = vault_->registry().log().head();
  const auto refused = enroll_collector(*vault_, enrollment_request(kTenantA, "collector-1", "k1"),
                                        vault_->tool_user(), {});
  ASSERT_FALSE(refused);
  EXPECT_EQ(refused.error().code, VaultErrorCode::invalid_argument);
  EXPECT_EQ(vault_->registry().log().head(), head);
  EXPECT_FALSE(files_->exists(kRoot + "/tenants/" + std::string(kTenantA)));
}

TEST_F(EnrollmentTest, ACollectorNeverMovesToAnotherTenant) {
  ASSERT_TRUE(enroll(kTenantA, "collector-1", "k1"));
  const auto moved = enroll(kTenantB, "collector-1", "k1");
  ASSERT_FALSE(moved);
  EXPECT_EQ(moved.error().code, VaultErrorCode::already_registered);
  EXPECT_FALSE(files_->exists(kRoot + "/tenants/" + std::string(kTenantB)));
  // Its key does not open the other tenant to a second collector either.
  EXPECT_FALSE(enroll(kTenantB, "collector-2", "k1"));
}

TEST_F(EnrollmentTest, StatusChangesAreVersionsAndRevokedIsFinal) {
  ASSERT_TRUE(enroll(kTenantA, "collector-1", "k1"));
  const auto set = [&](EnrollmentStatus status) {
    return set_enrollment_status(*vault_, SubmitterType::collector, "collector-1", status,
                                 vault_->tool_user(), because("test"));
  };
  ASSERT_TRUE(set(EnrollmentStatus::suspended));
  EXPECT_FALSE(set(EnrollmentStatus::suspended));
  // New sources do not lift a suspension.
  const auto again = enroll(kTenantA, "collector-1", "k2");
  ASSERT_TRUE(again) << why(again);
  EXPECT_EQ(again.value().status, EnrollmentStatus::suspended);
  ASSERT_TRUE(set(EnrollmentStatus::active));
  const auto revoked = set(EnrollmentStatus::revoked);
  ASSERT_TRUE(revoked);
  EXPECT_EQ(revoked.value().version, 5U);
  EXPECT_FALSE(set(EnrollmentStatus::active));
  EXPECT_FALSE(enroll(kTenantA, "collector-1", "k3"));
}

TEST_F(EnrollmentTest, KeysAreRetiredAndRevokedWithCustodyRecords) {
  ASSERT_TRUE(enroll(kTenantA, "collector-1", "k1"));
  const auto key_id = vault_->registry()
                          .state()
                          .enrollment(SubmitterType::collector, "collector-1")
                          ->signing_key_ids.front();
  EXPECT_FALSE(change_key(*vault_, {.key_id = key_id}, vault_->tool_user(), because("test")));
  const auto retired =
      change_key(*vault_, {.key_id = key_id, .retire_with_grace_seconds = 60, .revoke_reason = ""},
                 vault_->tool_user(), because("rotation"));
  ASSERT_TRUE(retired) << why(retired);
  EXPECT_EQ(retired.value().status, evidence::KeyStatus::retired);
  const auto revoked = change_key(*vault_,
                                  {.key_id = key_id,
                                   .retire_with_grace_seconds = std::nullopt,
                                   .revoke_reason = "suspected_compromise"},
                                  vault_->tool_user(), because("incident"));
  ASSERT_TRUE(revoked) << why(revoked);
  EXPECT_EQ(vault_->open_custody(kTenantA).value()->log().head().position, 4U);
  // The vault's own keys are not changed by this command.
  EXPECT_FALSE(change_key(*vault_,
                          {.key_id = vault_->keys().custody.key_id,
                           .retire_with_grace_seconds = std::nullopt,
                           .revoke_reason = "x"},
                          vault_->tool_user(), because("test")));
}

TEST_F(EnrollmentTest, TestKeysNeedAVaultThatAllowsThem) {
  const auto files = testing::new_file_system();
  auto request = init_request();
  request.config.allow_test_keys = false;
  ASSERT_TRUE(init_vault(*files, request, sources_.get()));
  const auto vault = open(*files, sources_);
  ASSERT_TRUE(vault);
  EXPECT_FALSE(enroll_collector(*vault.value(), enrollment_request(kTenantA, "c", "k1"),
                                vault.value()->tool_user(), because("test")));
}

TEST_F(EnrollmentTest, TwoToolsDoNotTakeTheSameVersion) {
  const auto other = open_ok();
  ASSERT_TRUE(enroll(kTenantA, "collector-1", "k1"));
  // `other` read the registry before. Its change is built on the current state all the same.
  const auto changed = enroll_collector(*other, enrollment_request(kTenantA, "collector-1", "k2"),
                                        other->tool_user(), because("rotation"));
  ASSERT_TRUE(changed) << why(changed);
  EXPECT_EQ(changed.value().version, 2U);
}

TEST_F(EnrollmentTest, PoliciesOfTenantAndVaultStayConsistent) {
  ASSERT_TRUE(enroll(kTenantA, "collector-1", "k1"));
  const Justification approved{.reason = "test", .change_ref = "DEC-TEST-1"};
  auto tenant = default_tenant_policy(kTenantA);
  tenant.tenant_bytes = kDefaultVaultBytes / 2;
  ASSERT_TRUE(vault_->set_policy(tenant, vault_->tool_user(), approved));
  auto smaller = default_vault_policy();
  smaller.vault_bytes = kDefaultVaultBytes / 4;
  EXPECT_FALSE(vault_->set_policy(smaller, vault_->tool_user(), approved));
  EXPECT_FALSE(vault_->set_policy(tenant, vault_->tool_user(), because("no change_ref")));
  tenant.tenant_bytes = kDefaultVaultBytes * 2;
  EXPECT_FALSE(vault_->set_policy(tenant, vault_->tool_user(), approved));
}

}  // namespace
}  // namespace agentforge::forensics
