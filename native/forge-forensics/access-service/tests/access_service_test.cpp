#include "access_service.hpp"

#include <algorithm>
#include <array>
#include <chrono>
#include <cstddef>
#include <functional>
#include <memory>
#include <set>
#include <sstream>
#include <string>
#include <string_view>
#include <thread>
#include <utility>
#include <vector>

#include <gtest/gtest.h>

#include "access_fixture.hpp"
#include "agentforge/evidence/access/case_scope.hpp"
#include "agentforge/evidence/testing.hpp"
#include "agentforge/forensics/access_door.hpp"
#include "agentforge/forensics/recovery.hpp"
#include "agentforge/forensics/retention.hpp"

namespace agentforge::forensics {
namespace {

namespace access = evidence::access;
using evidence::JsonValue;
using testing::because;
using testing::kRoot;
using testing::kTenantA;
using testing::kTenantB;
using testing::list_query;
using testing::SimulatedSource;
using testing::why;

constexpr std::string_view kTenantC = "tnt_01j0000000e008000000000003";
constexpr std::string_view kAcquisition = R"("action":"acquisition")";

/// One answer of the service: the document and the status that follows it.
struct Reply {
  ToolStatus status = ToolStatus::internal;
  std::string out;

  [[nodiscard]] JsonValue document() const {
    EXPECT_FALSE(out.empty());
    EXPECT_EQ(std::ranges::count(out, '\n'), 1);
    auto parsed = evidence::parse_json(std::string_view(out).substr(0, out.size() - 1));
    EXPECT_TRUE(parsed) << out;
    return parsed ? std::move(parsed).value() : JsonValue();
  }
  [[nodiscard]] std::string code() const {
    const auto parsed = document();
    const auto* error = parsed.find("error");
    const auto* code = error == nullptr || error->is_null() ? nullptr : error->find("code");
    return code == nullptr ? "" : *code->if_string();
  }
};

/// Takes the document of a reply and, when it is flushed, does what a test wants to happen
/// between the moment the document left and the moment the vault records how that ended.
class DocumentThenHook final : public std::stringbuf {
 public:
  explicit DocumentThenHook(std::function<void()> hook) : hook_(std::move(hook)) {}

 protected:
  int sync() override {
    if (!str().empty() && hook_) {
      std::exchange(hook_, {})();
    }
    return 0;
  }

 private:
  std::function<void()> hook_;
};

/// A vault that other programs fill, and beside them the service on its own Vault object, as its
/// own process has one. The fixture's vault is "the other process".
class AccessServiceTest : public testing::AccessFixture {
 protected:
  void SetUp() override {
    AccessFixture::SetUp();
    first_.produce(40);
    other_.produce(5);
    fill_and_open();
  }
  /// What the vault holds before a test, on the vault as it was built, and the service on it.
  void fill_and_open() {
    const auto enrolled = enroll_service(*vault_,
                                         {.service_id = service_id(),
                                          .signing_keys = {service_key(false).public_key().value()},
                                          .valid_until_utc = std::nullopt,
                                          .test_keys = true},
                                         actor(), because("a test"));
    ASSERT_TRUE(enrolled) << why(enrolled);
    expect_accepted(first_, first_.batch(1, 3, 1));
    expect_accepted(first_, first_.batch(4, 5, 2));
    expect_accepted(other_, other_.batch(1, 3, 3));
    register_scope(scope_of());
    auto opened = recover_vault(*files_, kRoot, sources_->get(),
                                {.name = std::string(kAccessdName), .version = "0"});
    ASSERT_TRUE(opened) << why(opened);
    service_vault_ = std::move(opened.value().vault);
    make_service({});
  }
  /// The same on a new vault whose logs begin a new file as often as the configuration allows.
  void begin_again_with_small_files() {
    service_.reset();
    service_vault_.reset();
    auto request = testing::init_request();
    request.config.segment_bytes = 4'096;
    ASSERT_NO_FATAL_FAILURE(build(std::move(request)));
    ASSERT_NO_FATAL_FAILURE(fill_and_open());
  }
  void TearDown() override {
    service_.reset();
    service_vault_.reset();
    AccessFixture::TearDown();
  }
  void make_service(AccessServiceOptions options) {
    service_ = std::make_unique<AccessService>(*service_vault_, nullptr, options, board_, *events_);
  }
  /// New processes on what was left: the other programs' and the service, which verifies again.
  void restart_all_on(std::unique_ptr<testing::MemoryFileSystem> files) {
    service_.reset();
    service_vault_.reset();
    restart_on(std::move(files));
    auto opened = recover_vault(*files_, kRoot, sources_->get(),
                                {.name = std::string(kAccessdName), .version = "0"});
    ASSERT_TRUE(opened) << why(opened);
    service_vault_ = std::move(opened.value().vault);
    make_service({});
    service_->start();
  }
  /// Stops the service's process at every operation of one statement, each time from the same
  /// state, and looks at what the next processes find. `made`: is the statement on record?
  void expect_made_whole_or_not_at_all(const std::string& request,
                                       const std::function<bool()>& made) {
    const auto base = files_->after_process_death();
    restart_all_on(base->after_process_death());
    ASSERT_FALSE(made());
    files_->clear_operations();
    ASSERT_EQ(give(request).status, ToolStatus::ok);
    const auto operations = files_->operations().size();
    ASSERT_TRUE(made());
    std::set<bool> found;
    for (std::size_t stop = 0; stop <= operations; ++stop) {
      SCOPED_TRACE(stop);
      restart_all_on(base->after_process_death());
      std::size_t number = 0;
      files_->set_fault_plan([&](std::size_t /*number*/, const testing::Operation& operation) {
        return testing::Fault{
            .kind = number++ == stop ? testing::Fault::Kind::crash : testing::Fault::Kind::none,
            .partial_bytes = operation.bytes / 2};
      });
      bool answered = false;
      try {
        answered = give(request).status == ToolStatus::ok;
      } catch (const testing::SimulatedCrash&) {
        answered = false;
      }
      restart_all_on(files_->after_power_loss(stop % 2 == 0 ? 0 : 200));
      ASSERT_EQ(board_.state(), ServiceState::ready);
      ASSERT_EQ(state_of(kTenantA), "ready") << "what a stopped statement left verifies";
      const bool there = made();
      EXPECT_TRUE(there || !answered) << "what was answered is on record";
      found.insert(there);
    }
    EXPECT_EQ(found.size(), 2U) << "it was seen made and not made, and never in between";
  }
  /// custody.record_access for these records, as the control plane states it.
  [[nodiscard]] static Ask report_of(const std::vector<std::string>& evidence_ids) {
    return {.operation = "custody.record_access",
            .query = JsonValue::object({{"evidence_ids", testing::texts(evidence_ids)},
                                        {"access_kind", "cached_metadata"},
                                        {"occurred_at_utc", "2026-03-01T12:49:59.25Z"}})};
  }
  /// custody.record_outcome for the first attempt of an access.
  [[nodiscard]] static Ask outcome_of(std::uint32_t access) {
    return {.operation = "custody.record_outcome",
            .query = JsonValue::object({{"target_access_id", testing::numbered("acc", access)},
                                        {"target_attempt", 1},
                                        {"phase", "release_failed"},
                                        {"outcome_code", "caller_restarted"},
                                        {"observed_at_utc", "2026-03-01T12:50:00Z"}}),
            .as_service = true};
  }
  /// An attempt of a read that has no outcome, as a caller that died leaves it.
  void leave_an_attempt_open(std::uint32_t access) {
    const auto begun = ask({.operation = "evidence.list", .query = list_query(), .access = access});
    ASSERT_EQ(begun.code(), "");
    ASSERT_EQ(store().custody().state().open_releases().size(), 1U);
  }

  /// The batches under a hold of the case, as the other programs find them now.
  [[nodiscard]] std::set<std::string> protected_now() {
    EXPECT_TRUE(store().refresh());
    std::set<std::string> found;
    for (const auto& batch : ledger().batches()) {
      const auto view = retention_of(store(), batch, sources_->clock.now_utc(), testing::kCaseA);
      if (!view.hold_custody_ids.empty()) {
        found.insert(batch.batch_id);
      }
    }
    return found;
  }
  /// Does the newest registered scope of the case, taken alone, reach each of these batches?
  [[nodiscard]] bool newest_scope_reaches(const std::set<std::string>& batches) {
    EXPECT_TRUE(store().refresh());
    const auto* registered = store().custody().state().find_case(testing::kCaseA);
    return registered != nullptr && !registered->versions.empty() &&
           std::ranges::all_of(batches, [&](const std::string& batch_id) {
             const auto* batch = ledger().batch(batch_id);
             return batch != nullptr && scope_touches(registered->versions.back().scope, *batch);
           });
  }
  /// A case whose scope names two sources and the records of the first batch alone, registered
  /// after a wider one, and a hold on it. Then the service starts.
  void hold_the_first_batch() {
    register_scope(scope_of(testing::kCaseA, 2, {"src-a", "src-b"}));
    held_scope_ = scope_of(testing::kCaseA, 3, {"src-a", "src-b"});
    held_scope_.evidence_ranges = {
        {.first_evidence_id = ids_of(1).front(), .last_evidence_id = ids_of(1).back()}};
    register_scope(held_scope_);
    const auto placed = place_hold(store(), std::string(testing::kCaseA), "a test", actor());
    ASSERT_TRUE(placed) << why(placed);
    service_->start();
    ASSERT_EQ(board_.state(), ServiceState::ready);
    EXPECT_EQ(protected_now(), std::set{SimulatedSource::batch_id(1)});
    EXPECT_TRUE(newest_scope_reaches(protected_now()));
  }
  /// The held scope as its next version, with one change.
  [[nodiscard]] access::CaseScope changed(const std::function<void(access::CaseScope&)>& change) {
    auto scope = held_scope_;
    scope.scope_version = held_scope_.scope_version + 1;
    change(scope);
    return scope;
  }
  /// Does this once, in the next call for the tenant: its attempt is on record, the lock is free
  /// again, and the service asks for it to look a last time before the document leaves. The file
  /// system asks a copy of the plan each time, so what the plan remembers is shared by the copies.
  void just_before_the_last_look(std::function<void()> then) {
    struct Memory {
      std::function<void()> then;
      bool recorded = false;
    };
    const auto memory = std::make_shared<Memory>(Memory{.then = std::move(then)});
    files_->set_fault_plan([memory, custody_files = layout().custody,
                            lock_file = layout().lock_file](std::size_t /*number*/,
                                                            const testing::Operation& operation) {
      if (operation.kind == testing::OperationKind::append &&
          operation.path.starts_with(custody_files)) {
        memory->recorded = true;
      } else if (memory->recorded && memory->then &&
                 operation.kind == testing::OperationKind::lock && operation.path == lock_file) {
        std::exchange(memory->then, {})();
      }
      return testing::Fault{};
    });
  }
  /// One hold was placed, and nobody released it or placed another.
  void expect_holds_as_placed() {
    EXPECT_EQ(custody("hold_placed").size(), 1U);
    EXPECT_TRUE(custody("hold_released").empty());
    EXPECT_TRUE(store().refresh());
    const auto& holds = store().custody().state().holds();
    ASSERT_EQ(holds.size(), 1U);
    EXPECT_FALSE(holds.front().released);
  }
  [[nodiscard]] Reply give(std::string_view document) {
    std::ostringstream out;
    Reply reply;
    reply.status = service_->serve(
        document, {.at_utc = sources_->clock.now_utc(), .at = std::chrono::steady_clock::now()},
        out);
    reply.out = out.str();
    return reply;
  }
  /// The same, with something that happens right after the document left.
  [[nodiscard]] Reply give_then(std::string_view document, std::function<void()> then) {
    DocumentThenHook buffer(std::move(then));
    std::ostream out(&buffer);
    Reply reply;
    reply.status = service_->serve(
        document, {.at_utc = sources_->clock.now_utc(), .at = std::chrono::steady_clock::now()},
        out);
    reply.out = buffer.str();
    return reply;
  }
  [[nodiscard]] Reply list(std::string_view tenant = kTenantA) {
    return give(document(
        {.operation = "evidence.list", .query = list_query(), .tenant = std::string(tenant)}));
  }
  [[nodiscard]] Reply get(const std::string& evidence_id) {
    return give(document({.operation = "evidence.get", .query = testing::get_query(evidence_id)}));
  }
  /// The file with the envelopes of a batch.
  [[nodiscard]] std::string envelopes_of(std::uint32_t batch_number) {
    const auto* batch = ledger().batch(SimulatedSource::batch_id(batch_number));
    EXPECT_NE(batch, nullptr);
    return store().derived().path_of(batch->envelopes.hash);
  }
  [[nodiscard]] static std::size_t items(const Reply& reply) {
    const auto parsed = reply.document();
    const auto* result = parsed.find("result");
    const auto* found = result == nullptr || result->is_null() ? nullptr : result->find("items");
    return found == nullptr ? 0 : found->if_array()->size();
  }
  [[nodiscard]] JsonValue state() const {
    const auto text = board_.document();
    auto parsed = evidence::parse_json(std::string_view(text).substr(0, text.size() - 1));
    EXPECT_TRUE(parsed) << text;
    return parsed ? std::move(parsed).value() : JsonValue();
  }
  /// The state of one tenant as the service publishes it.
  [[nodiscard]] std::string state_of(std::string_view tenant) const {
    const auto all = state();
    for (const auto& entry : *all.find("tenants")->if_array()) {
      if (text(entry, "tenant_id") == tenant) {
        return text(entry, "state");
      }
    }
    return "";
  }
  /// One tenant as the service publishes it.
  [[nodiscard]] JsonValue tenant_entry(std::string_view tenant) const {
    const auto all = state();
    for (const auto& entry : *all.find("tenants")->if_array()) {
      if (text(entry, "tenant_id") == tenant) {
        return entry;
      }
    }
    ADD_FAILURE() << "no such tenant";
    return JsonValue::object({});
  }
  [[nodiscard]] std::string verified_at(std::string_view tenant) const {
    return text(tenant_entry(tenant), "verified_at_utc");
  }
  /// The service has verified everything, a second verification is due, and every upkeep() takes it
  /// one step further. A refused tenant would be tried again at once if it were allowed to be.
  void start_with_one_step_at_a_time() {
    make_service({.time_limit_seconds = 6,
                  .verify_every = std::chrono::seconds(1),
                  .verify_slice = std::chrono::milliseconds(0),
                  .retry_refused = std::chrono::seconds(0)});
    service_->start();
    ASSERT_EQ(state_of(kTenantA), "ready");
    ASSERT_EQ(custody("verification").size(), 1U);
    std::this_thread::sleep_for(std::chrono::milliseconds(1'100));
  }
  void upkeep_until_refused(std::string_view tenant) {
    for (int slices = 0; state_of(tenant) != "refusing" && board_.state() == ServiceState::ready;
         ++slices) {
      ASSERT_LT(slices, 100) << "it was not found";
      service_->upkeep();
    }
  }
  /// An entry is forged while a verification is due. No look sees it, and the verification finds it
  /// before it puts on record that everything is in order.
  void expect_the_verification_finds(LogKind kind, const std::string& path,
                                     std::string_view entry) {
    start_with_one_step_at_a_time();
    forge(kind, path, entry, "recorded_at_utc");
    service_->upkeep();
    EXPECT_NE(state_of(kTenantA), "refusing") << "the test wants a change that no look can see";

    upkeep_until_refused(kTenantA);

    EXPECT_NE(text(tenant_entry(kTenantA), "problem").find("log_changed"), std::string::npos)
        << text(tenant_entry(kTenantA), "problem");
    EXPECT_EQ(custody("verification").size(), 1U) << "a verification that passed is on record";
    EXPECT_EQ(list().code(), "vault_unverified");
  }
  /// The custody of the first record of batch 1. Among it is how the batch was acquired.
  [[nodiscard]] Reply history_of_the_first_record() {
    return give(document(
        {.operation = "custody.history", .query = testing::history_query(ids_of(1).front())}));
  }
  /// The custody file that holds how batch 1 was acquired: the first acquisition of the tenant.
  [[nodiscard]] std::string file_of_the_first_acquisition() const {
    for (const auto& path : files_->files_under(layout().custody)) {
      if (files_->content(path).find(kAcquisition) != std::string::npos) {
        return path;
      }
    }
    ADD_FAILURE() << "no acquisition is on record";
    return "";
  }
  /// The record of that acquisition is forged, and no look at the files sees it. The call that
  /// reads it finds it: the call ends with a refusal on record and never begins a release. When
  /// only a look before the release stopped it, an attempt would be on record.
  void expect_the_read_finds_the_forged_acquisition(const std::string& path) {
    const auto whole = history_of_the_first_record();
    ASSERT_EQ(whole.status, ToolStatus::ok) << whole.out;
    ASSERT_NE(whole.out.find(kAcquisition), std::string::npos) << "the call reads the record";
    service_->upkeep();  // The service has seen the files as they are now.
    forge(LogKind::custody, path, kAcquisition, "recorded_at_utc");
    service_->upkeep();
    ASSERT_EQ(state_of(kTenantA), "ready") << "the test wants a change that no look can see";
    const auto before = custody("access").size();

    const auto refused = history_of_the_first_record();

    EXPECT_EQ(refused.code(), "vault_unverified") << refused.out;
    EXPECT_TRUE(refused.document().find("result")->is_null());
    const auto records = custody("access");
    ASSERT_EQ(records.size(), before + 1);
    EXPECT_EQ(text(records.back(), "phase"), "release_refused");
    EXPECT_EQ(text(records.back(), "outcome_code"), "vault_unverified");
    EXPECT_EQ(state_of(kTenantA), "refusing");
    EXPECT_EQ(state_of(kTenantB), "ready");
    EXPECT_EQ(history_of_the_first_record().code(), "vault_unverified");
    files_->overwrite_unseen(path, saved_);
  }
  [[nodiscard]] std::string first_ledger_segment(std::string_view tenant = kTenantA) const {
    return files_->files_under(layout(tenant).ledger).front();
  }
  /// One byte of the first entry of a log, replaced behind the vault's back. The size stays.
  void damage(const std::string& path) {
    saved_ = files_->content(path);
    auto changed = saved_;
    const auto at = changed.find("\"body\"");
    ASSERT_NE(at, std::string::npos);
    changed[at + 1] = 'B';
    files_->overwrite(path, changed);
  }
  /// The first entry of a log that contains `text`, written new with another last digit in one of
  /// its members and with hashes that fit. Its size and the file's times stay as they were.
  void forge(LogKind kind, const std::string& path, std::string_view text,
             const std::string& member) {
    saved_ = files_->content(path);
    const auto found = saved_.find(text);
    ASSERT_NE(found, std::string::npos);
    const auto before = saved_.rfind('\n', found);
    const auto start = before == std::string::npos ? 0 : before + 1;
    const auto length = saved_.find('\n', found) - start;
    auto entry = evidence::ledger::decode_entry(kind, saved_.substr(start, length));
    ASSERT_TRUE(entry);
    auto body = entry.value().body;
    const auto* old = body.find(member);
    ASSERT_NE(old, nullptr);
    ASSERT_NE(old->if_string(), nullptr);
    auto changed = *old->if_string();
    const auto digit = changed.find_last_of("0123456789");
    ASSERT_NE(digit, std::string::npos);
    changed[digit] = changed[digit] == '1' ? '2' : '1';
    body.set(member, JsonValue(changed));
    auto forged = entry.value();
    forged.body = body;
    forged.body_hash = evidence::ledger::body_hash(kind, body).value();
    forged.entry_hash =
        evidence::ledger::entry_hash(kind, forged.prev_entry_hash, forged.body_hash).value();
    const auto line = evidence::ledger::encode_entry(kind, forged);
    ASSERT_TRUE(line);
    ASSERT_EQ(line.value().size(), length);
    auto content = saved_;
    content.replace(start, length, line.value());
    ASSERT_NE(content, saved_);
    files_->overwrite_unseen(path, content);
  }

  SimulatedSource first_;
  SimulatedSource other_{{.collector_id = "col-2", .source_id = "src-a", .key_label = "key-2"}};
  std::unique_ptr<Vault> service_vault_;
  StatusBoard board_;
  access::CaseScope held_scope_;
  std::ostringstream log_;
  std::unique_ptr<ServiceEvents> events_ = std::make_unique<ServiceEvents>(log_, sources_->clock);
  std::unique_ptr<AccessService> service_;
  std::string saved_;
};

TEST_F(AccessServiceTest, NothingIsServedUntilEveryTenantIsVerified) {
  EXPECT_EQ(board_.state(), ServiceState::verifying);
  EXPECT_EQ(text(state(), "state"), "verifying");
  const auto custody_before = custody().size();

  const auto early = list();

  EXPECT_EQ(early.status, ToolStatus::vault);
  EXPECT_EQ(early.code(), "lock_timeout");
  EXPECT_TRUE(early.document().find("result")->is_null());
  EXPECT_EQ(early.out.find("evd_"), std::string::npos);
  EXPECT_EQ(custody().size(), custody_before) << "nothing was read, so nothing is on record";

  service_->start();

  EXPECT_EQ(board_.state(), ServiceState::ready);
  const auto ready = state();
  EXPECT_EQ(text(ready, "state"), "ready");
  EXPECT_EQ(text(ready, "serves"), "reads_and_statements");
  EXPECT_EQ(text(ready, "service"), "forge-accessd");
  EXPECT_FALSE(ready.find("ready_at_utc")->is_null());
  ASSERT_EQ(ready.find("tenants")->if_array()->size(), 2U);
  for (const auto tenant : {kTenantA, kTenantB}) {
    EXPECT_EQ(state_of(tenant), "ready");
    // The full verification is on the tenant's custody ledger, by the vault itself.
    const auto verifications = custody("verification", tenant);
    ASSERT_EQ(verifications.size(), 1U);
  }
  EXPECT_NE(log_.str().find("\"event\":\"verified\""), std::string::npos);
  EXPECT_NE(log_.str().find("\"event\":\"ready\""), std::string::npos);
}

TEST_F(AccessServiceTest, AReadIsServedAndItsCustodyIsRecorded) {
  service_->start();
  const auto before = custody("access").size();

  const auto listed = list();

  ASSERT_EQ(listed.status, ToolStatus::ok) << listed.out;
  const auto answer = listed.document();
  EXPECT_EQ(text(answer, "status"), "served");
  EXPECT_EQ(items(listed), 5U);
  EXPECT_FALSE(answer.find("custody_id")->is_null());
  const auto records = custody("access");
  ASSERT_EQ(records.size(), before + 2) << "the attempt and its outcome";
  EXPECT_EQ(text(records[before], "phase"), "release_attempted");
  EXPECT_EQ(text(records.back(), "phase"), "release_completed");
  EXPECT_EQ(text(state(), "served"), "1");

  // The other operations that read.
  const auto history =
      give(document({.operation = "custody.history", .query = testing::history_query()}));
  EXPECT_EQ(history.status, ToolStatus::ok) << history.out;
  const auto scope =
      give(document({.operation = "case_scope.get", .query = JsonValue::object({})}));
  EXPECT_EQ(scope.status, ToolStatus::ok) << scope.out;
}

TEST_F(AccessServiceTest, StartedForReadsOnlyItRefusesWhatDoesNotReadOnRecord) {
  make_service({.serve_statements = false});
  service_->start();
  EXPECT_EQ(text(state(), "serves"), "reads");
  const auto refused_before = custody("access").size();
  auto wider = scope_of(testing::kCaseA, 2, {"src-a", "src-b"});

  const auto registered = give(document(registration(wider)));

  EXPECT_EQ(registered.status, ToolStatus::refused);
  EXPECT_EQ(registered.code(), "operation_unsupported");
  EXPECT_TRUE(registered.document().find("result")->is_null());
  const auto records = custody("access");
  ASSERT_EQ(records.size(), refused_before + 1);
  EXPECT_EQ(text(records.back(), "phase"), "release_refused");
  EXPECT_EQ(text(records.back(), "outcome_code"), "operation_unsupported");
  // The scope of the case is what it was.
  EXPECT_EQ(list().status, ToolStatus::ok);
  EXPECT_EQ(text(state(), "refused"), "1");
}

TEST_F(AccessServiceTest, TheSourcesOfACaseAreConfirmedAndANewEnrollmentCountsAtTheNextCall) {
  register_scope(scope_of(testing::kCaseA, 2, {"src-a", "src-later"}));
  make_service({.serve_statements = false});
  service_->start();
  const auto custody_before = custody().size();
  const auto answer = [this] {
    const auto reply = give(document(confirmation()));
    EXPECT_EQ(reply.status, ToolStatus::ok) << reply.out;
    const auto parsed = reply.document();
    EXPECT_TRUE(parsed.find("custody_id")->is_null());
    return confirmed(*parsed.find("result"));
  };
  EXPECT_EQ(answer(), (std::vector<std::string>{"src-a+", "src-later-"}));
  EXPECT_EQ(custody().size(), custody_before);

  // Another process enrolls the source, and later its collector is revoked.
  enroll_with(kTenantA, "col-3", {"src-later"});
  const std::vector<std::string> both{"src-a+", "src-later+"};
  EXPECT_EQ(answer(), both);
  const auto revoked = set_enrollment_status(*vault_, SubmitterType::collector, "col-3",
                                             EnrollmentStatus::revoked, actor(), because("a test"));
  ASSERT_TRUE(revoked) << why(revoked);
  EXPECT_EQ(answer(), both);

  restart_all_on(files_->after_process_death());
  EXPECT_EQ(answer(), both);
}

TEST_F(AccessServiceTest, WhatAnotherProcessStoredIsSeenAtTheNextCall) {
  service_->start();
  ASSERT_EQ(items(list()), 5U);

  expect_accepted(first_, first_.batch(6, 9, 4));

  EXPECT_EQ(items(list()), 9U);
  EXPECT_EQ(state_of(kTenantA), "ready");
  const auto all = state();
  for (const auto& entry : *all.find("tenants")->if_array()) {
    if (text(entry, "tenant_id") == kTenantA) {
      EXPECT_NE(text(entry, "ledger_entries_since_verification"), "0");
    }
  }
}

TEST_F(AccessServiceTest, AVerifiedEntryThatChangedStopsTheTenantUntilTheNextStart) {
  make_service({.time_limit_seconds = 6,
                .verify_every = std::chrono::seconds(86'400),
                .retry_refused = std::chrono::seconds(0)});
  service_->start();
  ASSERT_EQ(list().status, ToolStatus::ok);
  const auto custody_before = custody("access").size();

  damage(first_ledger_segment());
  const auto refused = list();

  EXPECT_EQ(refused.status, ToolStatus::vault);
  EXPECT_EQ(refused.code(), "vault_unverified");
  EXPECT_TRUE(refused.document().find("result")->is_null());
  EXPECT_EQ(refused.out.find("evd_"), std::string::npos);
  EXPECT_EQ(custody("access").size(), custody_before) << "nothing was begun";
  EXPECT_EQ(state_of(kTenantA), "refusing");
  EXPECT_EQ(board_.state(), ServiceState::ready) << "the other tenant is still served";
  EXPECT_EQ(state_of(kTenantB), "ready");
  EXPECT_NE(log_.str().find("\"event\":\"tenant_refused\""), std::string::npos);
  // It stays refused: the next call does not try again by itself.
  EXPECT_EQ(list().code(), "vault_unverified");

  // Not even with the file as it was: content that changed and changed back is for a person to
  // look at, and the service does not decide by itself that all is well again.
  files_->overwrite(first_ledger_segment(), saved_);
  service_->upkeep();
  service_->upkeep();
  EXPECT_EQ(state_of(kTenantA), "refusing");
  EXPECT_EQ(list().code(), "vault_unverified");
  EXPECT_EQ(custody("verification").size(), 1U) << "nobody asked for another verification";

  // A new start verifies it in full, and then it is served.
  make_service({});
  service_->start();
  EXPECT_EQ(state_of(kTenantA), "ready");
  EXPECT_EQ(list().status, ToolStatus::ok);
  EXPECT_EQ(custody("verification").size(), 2U);
}

// Somebody who can set a file's times back writes a record new, with hashes that fit it. The looks
// at the files see nothing. The service remembers the hash of every entry it verified, so the
// record is not served, and the tenant is refused from then on.
TEST_F(AccessServiceTest, AForgedCustodyRecordIsNotServedThoughTheFileLooksUntouched) {
  service_->start();

  expect_the_read_finds_the_forged_acquisition(file_of_the_first_acquisition());
}

// The same in a file that is full. Every call adds to the newest custody file, and so the next
// look reads that one again. Nothing is added to an older file, so no look ever does. Between two
// full verifications the remembered hash is all that a call has against a record forged there.
TEST_F(AccessServiceTest, AForgedCustodyRecordInAnOlderFileIsNotServedEither) {
  ASSERT_NO_FATAL_FAILURE(begin_again_with_small_files());
  service_->start();
  const auto path = file_of_the_first_acquisition();
  for (int calls = 0; files_->files_under(layout().custody).back() == path; ++calls) {
    ASSERT_LT(calls, 20) << "the custody ledger began no new file";
    ASSERT_EQ(list().status, ToolStatus::ok);
  }

  expect_the_read_finds_the_forged_acquisition(path);

  EXPECT_NE(files_->files_under(layout().custody).back(), path);
}

// What the looks add: the end of a call is on record after its last look, so the newest custody
// file is always read again before the next call reads anything. A record forged there stops that
// call although it asks for something else and never reads the record.
TEST_F(AccessServiceTest, AForgedRecordInTheNewestCustodyFileStopsACallThatDoesNotReadIt) {
  service_->start();
  const auto history = [this] {
    return give(document({.operation = "custody.history", .query = testing::history_query()}));
  };
  const auto whole = history();
  ASSERT_EQ(whole.status, ToolStatus::ok) << whole.out;
  ASSERT_EQ(whole.out.find(kAcquisition), std::string::npos) << "it does not read the record";
  const auto path = file_of_the_first_acquisition();
  ASSERT_EQ(files_->files_under(layout().custody).back(), path);
  forge(LogKind::custody, path, kAcquisition, "recorded_at_utc");
  const auto before = custody("access").size();

  const auto refused = history();

  EXPECT_EQ(refused.code(), "vault_unverified") << refused.out;
  EXPECT_TRUE(refused.document().find("result")->is_null());
  EXPECT_EQ(custody("access").size(), before) << "nothing was begun";
  EXPECT_EQ(state_of(kTenantA), "refusing");
  EXPECT_EQ(state_of(kTenantB), "ready");
  files_->overwrite_unseen(path, saved_);
}

TEST_F(AccessServiceTest, AChangedEntryOfABatchIsNotServedThoughTheFileLooksUntouched) {
  service_->start();
  const auto wanted = ids_of(1).front();
  ASSERT_EQ(get(wanted).status, ToolStatus::ok);
  forge(LogKind::evidence, first_ledger_segment(), wanted, "source_sequence");

  const auto refused = get(wanted);

  EXPECT_EQ(refused.code(), "vault_unverified") << refused.out;
  EXPECT_TRUE(refused.document().find("result")->is_null());
  EXPECT_EQ(refused.out.find("content_hash"), std::string::npos);
  EXPECT_EQ(state_of(kTenantA), "refusing");
  files_->overwrite_unseen(first_ledger_segment(), saved_);
}

// The evidence itself, and not a log. The looks at the files are looks at the logs, so the first
// call that reads the object finds this. The answer is a refusal on record. After that nothing of
// the tenant is served, what is still intact included: nobody has shown that it is.
TEST_F(AccessServiceTest, AChangedEvidenceFileThatACallReadsStopsTheTenantUntilTheNextStart) {
  make_service({.time_limit_seconds = 6,
                .verify_every = std::chrono::seconds(86'400),
                .retry_refused = std::chrono::seconds(0)});
  service_->start();
  const auto damaged = ids_of(1).front();
  const auto whole = ids_of(2).front();
  ASSERT_EQ(get(whole).status, ToolStatus::ok);
  const auto object = envelopes_of(1);
  saved_ = files_->content(object);
  auto changed = saved_;
  changed[changed.size() / 2] = static_cast<char>(changed[changed.size() / 2] ^ 0x01);
  files_->overwrite(object, changed);
  const auto before = custody("access").size();

  const auto refused = get(damaged);

  EXPECT_EQ(refused.status, ToolStatus::vault);
  EXPECT_EQ(refused.code(), "vault_unverified") << refused.out;
  EXPECT_TRUE(refused.document().find("result")->is_null());
  EXPECT_EQ(refused.out.find("content_hash"), std::string::npos);
  const auto records = custody("access");
  ASSERT_EQ(records.size(), before + 1);
  EXPECT_EQ(text(records.back(), "phase"), "release_refused");
  EXPECT_EQ(text(records.back(), "outcome_code"), "vault_unverified");

  EXPECT_EQ(state_of(kTenantA), "refusing");
  EXPECT_EQ(get(whole).code(), "vault_unverified");
  EXPECT_EQ(custody("access").size(), before + 1);
  EXPECT_EQ(state_of(kTenantB), "ready") << "the other tenant is served";
  EXPECT_NE(list(kTenantB).code(), "vault_unverified");

  // Not by itself, and not with the file as it was. A new start verifies it.
  files_->overwrite(object, saved_);
  service_->upkeep();
  EXPECT_EQ(state_of(kTenantA), "refusing");
  make_service({});
  service_->start();
  EXPECT_EQ(state_of(kTenantA), "ready");
  EXPECT_EQ(get(damaged).status, ToolStatus::ok);
}

// A file that is not there may be back a moment later, when a volume was away. The service does not
// guess: it verifies the tenant in full, and serves nothing of it before that has passed.
TEST_F(AccessServiceTest, AfterAFileThatCouldNotBeReadAFullVerificationDecides) {
  make_service({.time_limit_seconds = 6,
                .verify_every = std::chrono::seconds(86'400),
                .retry_refused = std::chrono::seconds(0)});
  service_->start();
  const auto wanted = ids_of(1).front();
  const auto other = ids_of(2).front();
  const auto object = envelopes_of(1);
  const std::string away = "/lab/away";
  const auto verifications = custody("verification").size();
  ASSERT_TRUE(files_->publish(object, away));

  const auto refused = get(wanted);

  EXPECT_EQ(refused.status, ToolStatus::internal);
  EXPECT_EQ(refused.code(), "internal_error") << refused.out;
  EXPECT_TRUE(refused.document().find("result")->is_null());
  EXPECT_EQ(state_of(kTenantA), "refusing");
  EXPECT_EQ(get(other).code(), "vault_unverified") << "not before the verification";
  EXPECT_EQ(state_of(kTenantB), "ready");

  // It is there again. The verification passes and the tenant is served.
  ASSERT_TRUE(files_->publish(away, object));
  service_->upkeep();
  EXPECT_EQ(state_of(kTenantA), "ready");
  ASSERT_EQ(custody("verification").size(), verifications + 1);
  EXPECT_EQ(get(wanted).status, ToolStatus::ok);

  // It stays away. The next look at the whole tenant finds that, and then only a new start asks
  // again.
  ASSERT_TRUE(files_->publish(object, away));
  EXPECT_EQ(get(wanted).code(), "internal_error");
  EXPECT_NE(log_.str().find("\"until_restart\":false"), std::string::npos);
  EXPECT_EQ(log_.str().find("\"until_restart\":true"), std::string::npos);
  service_->upkeep();
  EXPECT_EQ(state_of(kTenantA), "refusing");
  EXPECT_NE(log_.str().find("\"until_restart\":true"), std::string::npos);
  ASSERT_TRUE(files_->publish(away, object));
  service_->upkeep();
  EXPECT_EQ(state_of(kTenantA), "refusing");
  EXPECT_EQ(get(other).code(), "vault_unverified");
}

// A custody log that could not be written or flushed takes nothing more, and only a new store reads
// it again. The call that met the fault has its refusal. The next one finds the stopped log, and
// from then on the tenant is refused until somebody starts the service again.
TEST_F(AccessServiceTest, ACustodyLogThatCouldNotBeWrittenStopsTheTenantUntilTheNextStart) {
  const auto custody_files = layout().custody;
  for (const auto step : {testing::OperationKind::append, testing::OperationKind::sync_file}) {
    SCOPED_TRACE(testing::to_string(step));
    make_service({.time_limit_seconds = 6,
                  .verify_every = std::chrono::seconds(86'400),
                  .retry_refused = std::chrono::seconds(0)});
    service_->start();
    ASSERT_EQ(list().status, ToolStatus::ok);
    const auto verifications = custody("verification").size();
    log_.str({});
    bool failed = false;
    files_->set_fault_plan([&](std::size_t /*number*/, const testing::Operation& operation) {
      const bool now =
          !failed && operation.kind == step && operation.path.starts_with(custody_files);
      failed = failed || now;
      return testing::Fault{.kind = now ? testing::Fault::Kind::fail : testing::Fault::Kind::none,
                            .handle_survives = true};
    });

    const auto unrecorded = list();
    files_->set_fault_plan({});

    ASSERT_TRUE(failed) << "the custody log met the fault";
    EXPECT_EQ(unrecorded.status, ToolStatus::vault);
    EXPECT_EQ(unrecorded.code(), "custody_unavailable");
    EXPECT_EQ(unrecorded.out.find("evd_"), std::string::npos) << "nothing of the answer left";

    const auto next = list();

    EXPECT_EQ(next.status, ToolStatus::vault);
    EXPECT_EQ(next.code(), "custody_unavailable");
    EXPECT_EQ(next.out.find("evd_"), std::string::npos);
    EXPECT_EQ(state_of(kTenantA), "refusing");
    EXPECT_NE(text(tenant_entry(kTenantA), "problem").find("writer_stopped"), std::string::npos);
    EXPECT_NE(log_.str().find("\"until_restart\":true"), std::string::npos);
    EXPECT_EQ(state_of(kTenantB), "ready");
    // Not by itself, though the log could be written again now.
    service_->upkeep();
    service_->upkeep();
    EXPECT_EQ(state_of(kTenantA), "refusing");
    EXPECT_EQ(list().code(), "vault_unverified");
    EXPECT_EQ(custody("verification").size(), verifications) << "nobody asked for another one";
  }

  make_service({});
  service_->start();
  EXPECT_EQ(state_of(kTenantA), "ready");
  EXPECT_EQ(list().status, ToolStatus::ok);
}

// A refusal that speaks of the request says nothing about the vault.
TEST_F(AccessServiceTest, ARefusalBecauseOfTheRequestStopsNobody) {
  service_->start();
  EXPECT_EQ(get(testing::numbered("evd", 999'999)).code(), "not_found");
  EXPECT_EQ(state_of(kTenantA), "ready");
  EXPECT_EQ(list().status, ToolStatus::ok);
}

TEST_F(AccessServiceTest, DamageThatIsFoundAtTheStartStopsTheTenantUntilTheNextOne) {
  make_service({.time_limit_seconds = 6,
                .verify_every = std::chrono::seconds(86'400),
                .retry_refused = std::chrono::seconds(0)});
  damage(first_ledger_segment());
  service_->start();
  EXPECT_EQ(state_of(kTenantA), "refusing");
  EXPECT_EQ(state_of(kTenantB), "ready");

  files_->overwrite(first_ledger_segment(), saved_);
  service_->upkeep();

  EXPECT_EQ(state_of(kTenantA), "refusing");
  EXPECT_EQ(list().code(), "vault_unverified");
}

// The logs are whole and the object has its old size, so only the full verification finds this. It
// ends without an error and with the verdict "fail". That verdict alone keeps the tenant from being
// served.
TEST_F(AccessServiceTest, AStoredObjectThatChangedBeforeTheStartStopsItsTenant) {
  make_service({.time_limit_seconds = 6,
                .verify_every = std::chrono::seconds(86'400),
                .retry_refused = std::chrono::seconds(0)});
  const auto untouched = ids_of(2).front();
  const auto object = files_->files_under(layout().acquired).front();
  auto content = files_->content(object);
  content[content.size() / 2] = static_cast<char>(content[content.size() / 2] ^ 0x01);
  files_->overwrite(object, content);

  service_->start();

  const auto verifications = custody("verification");
  ASSERT_EQ(verifications.size(), 1U);
  EXPECT_EQ(text(*verifications.back().find("details"), "verdict"), "fail");
  EXPECT_EQ(state_of(kTenantA), "refusing");
  EXPECT_EQ(board_.state(), ServiceState::ready);
  EXPECT_EQ(state_of(kTenantB), "ready") << "the other tenant is served";
  EXPECT_NE(list(kTenantB).code(), "vault_unverified");
  for (const auto& refused : {list(), get(untouched)}) {
    EXPECT_EQ(refused.status, ToolStatus::vault);
    EXPECT_EQ(refused.code(), "vault_unverified");
    EXPECT_TRUE(refused.document().find("result")->is_null());
    EXPECT_EQ(refused.out.find("content_hash"), std::string::npos);
  }
  EXPECT_TRUE(custody("access").empty()) << "nothing was begun";
  // And no second verification by itself.
  service_->upkeep();
  EXPECT_EQ(state_of(kTenantA), "refusing");
  EXPECT_EQ(custody("verification").size(), 1U);
}

// Recovery and the verification each take the tenant's lock. Between the two another writer gets it
// and dies in the middle of a line. That is damage that recovery repairs, and no reason to refuse
// the tenant: recovery runs once more, and what it moved away is kept.
TEST_F(AccessServiceTest, AnEndThatAnotherWriterLeftAfterTheRecoveryIsRepairedAtTheSameStart) {
  const auto lock_file = layout().lock_file;
  const auto log = files_->files_under(layout().ledger).back();
  const auto whole = files_->content(log);
  ASSERT_TRUE(files_->files_under(layout().recovery).empty());
  int locks = 0;
  files_->set_fault_plan([&](std::size_t /*number*/, const testing::Operation& operation) {
    if (operation.kind == testing::OperationKind::lock && operation.path == lock_file &&
        ++locks == 2) {
      files_->overwrite(log, whole + whole.substr(0, whole.find('\n') / 2));
    }
    return testing::Fault{};
  });

  service_->start();
  files_->set_fault_plan({});

  EXPECT_EQ(locks, 4) << "recovery and verification, twice";
  EXPECT_EQ(state_of(kTenantA), "ready") << text(tenant_entry(kTenantA), "problem");
  EXPECT_NE(log_.str().find("\"event\":\"recovery\""), std::string::npos);
  EXPECT_EQ(files_->files_under(layout().recovery).size(), 1U) << "the half line is kept";
  EXPECT_TRUE(files_->content(log).starts_with(whole));
  const auto verifications = custody("verification");
  ASSERT_EQ(verifications.size(), 1U);
  EXPECT_EQ(text(*verifications.back().find("details"), "verdict"), "pass");
  EXPECT_EQ(items(list()), 5U);
}

// A held lock says nothing about the files: that tenant is tried again by itself, and sooner than
// one of which a file could not be read.
TEST_F(AccessServiceTest, ATenantWhoseLockWasHeldAtTheStartIsVerifiedLater) {
  make_service({.time_limit_seconds = 6,
                .verify_every = std::chrono::seconds(86'400),
                .retry_refused = std::chrono::seconds(86'400),
                .retry_busy = std::chrono::seconds(0)});
  auto held = files_->lock(layout().lock_file, std::chrono::milliseconds(0), "a test");
  ASSERT_TRUE(held);
  service_->start();
  EXPECT_EQ(state_of(kTenantA), "refusing");
  EXPECT_EQ(state_of(kTenantB), "ready");
  service_->upkeep();
  EXPECT_EQ(state_of(kTenantA), "refusing") << "still held";

  held.value().reset();
  service_->upkeep();

  EXPECT_EQ(state_of(kTenantA), "ready");
  EXPECT_EQ(list().status, ToolStatus::ok);
}

// Nothing is wrong with a vault whose registry another program has just locked. The start is only
// put off, and nothing is served before it was made.
TEST_F(AccessServiceTest, ARegistryLockThatIsHeldPutsTheStartOff) {
  auto held =
      files_->lock(vault_->layout().registry_lock_file(), std::chrono::milliseconds(0), "a test");
  ASSERT_TRUE(held);

  service_->start();

  EXPECT_EQ(board_.state(), ServiceState::verifying);
  EXPECT_NE(text(state(), "problem").find("lock_timeout"), std::string::npos);
  EXPECT_EQ(list().code(), "lock_timeout");
  service_->upkeep();
  EXPECT_EQ(board_.state(), ServiceState::verifying) << "still held";
  held.value().reset();
  EXPECT_TRUE(custody("verification").empty());

  service_->upkeep();

  EXPECT_EQ(board_.state(), ServiceState::ready);
  EXPECT_TRUE(state().find("problem")->is_null());
  EXPECT_EQ(state_of(kTenantA), "ready");
  EXPECT_EQ(state_of(kTenantB), "ready");
  EXPECT_EQ(custody("verification").size(), 1U);
  EXPECT_EQ(list().status, ToolStatus::ok);
}

TEST_F(AccessServiceTest, AChangeIsFoundWhileNobodyAsks) {
  service_->start();
  damage(files_->files_under(layout().custody).front());

  service_->upkeep();

  EXPECT_EQ(state_of(kTenantA), "refusing");
  EXPECT_EQ(list().code(), "vault_unverified");
  files_->overwrite(files_->files_under(layout().custody).front(), saved_);
}

TEST_F(AccessServiceTest, AChangedRegistryStopsEverything) {
  service_->start();
  ASSERT_EQ(list().status, ToolStatus::ok);
  const auto registry = files_->files_under(vault_->layout().registry()).front();

  damage(registry);
  const auto refused = list();

  EXPECT_EQ(refused.status, ToolStatus::vault);
  EXPECT_EQ(refused.code(), "vault_unverified");
  EXPECT_EQ(board_.state(), ServiceState::refusing);
  EXPECT_EQ(text(state(), "state"), "refusing");
  EXPECT_FALSE(state().find("problem")->is_null());
  EXPECT_EQ(state_of(kTenantA), "refusing");
  EXPECT_EQ(state_of(kTenantB), "refusing");
  EXPECT_NE(text(tenant_entry(kTenantA), "problem"), "");
  // Nothing brings it back but a new start.
  files_->overwrite(registry, saved_);
  service_->upkeep();
  EXPECT_EQ(list(kTenantB).code(), "vault_unverified");
}

TEST_F(AccessServiceTest, AHeldLockIsAnsweredWithARefusalDocument) {
  service_->start();
  const auto custody_before = custody().size();
  {
    const auto held = files_->lock(layout().lock_file, std::chrono::milliseconds(0), "a test");
    ASSERT_TRUE(held);

    const auto busy = list();

    EXPECT_EQ(busy.status, ToolStatus::vault);
    EXPECT_EQ(busy.code(), "lock_timeout");
    EXPECT_EQ(text(busy.document(), "status"), "refused");
    EXPECT_TRUE(busy.document().find("result")->is_null());
    // Whoever does not get the lock cannot write the custody ledger, and wrote nothing.
    EXPECT_EQ(custody().size(), custody_before);
    service_->upkeep();  // Does not wait either, and holds nothing against the tenant.
  }
  EXPECT_EQ(state_of(kTenantA), "ready");
  EXPECT_EQ(list().status, ToolStatus::ok);
  EXPECT_TRUE(files_->lock(layout().lock_file, std::chrono::milliseconds(0), "a test"))
      << "the service left the lock free";
}

TEST_F(AccessServiceTest, TheRegistryLockCountsToo) {
  service_->start();
  const auto held =
      files_->lock(vault_->layout().registry_lock_file(), std::chrono::milliseconds(0), "a test");
  ASSERT_TRUE(held);

  const auto busy = list();

  EXPECT_EQ(busy.status, ToolStatus::vault);
  EXPECT_EQ(busy.code(), "lock_timeout");
  EXPECT_EQ(board_.state(), ServiceState::ready) << "busy is not broken";
}

TEST_F(AccessServiceTest, WhoIsNotEnrolledAnyMoreIsRefusedAtTheNextCall) {
  service_->start();
  ASSERT_EQ(list().status, ToolStatus::ok);
  const auto key_id =
      evidence::derive_key_id("ed25519", service_key(false).public_key().value()).value();

  const auto revoked =
      revoke_service_key(*vault_, key_id, "key_compromised", actor(), because("a test"));
  ASSERT_TRUE(revoked) << why(revoked);
  const auto refused = list();

  EXPECT_EQ(refused.status, ToolStatus::refused);
  EXPECT_EQ(refused.code(), "caller_not_authenticated");
  EXPECT_TRUE(refused.document().find("access_id")->is_null()) << "it names no request";
}

TEST_F(AccessServiceTest, ARequestIsServedOnceAndWhatIsNoRequestIsRefused) {
  service_->start();
  const auto question = document({.operation = "evidence.list", .query = list_query()});

  EXPECT_EQ(give(question).status, ToolStatus::ok);
  const auto again = give(question);
  EXPECT_EQ(again.status, ToolStatus::refused);
  EXPECT_EQ(again.code(), "request_replayed");

  const auto nonsense = give("not a request");
  EXPECT_EQ(nonsense.status, ToolStatus::refused);
  EXPECT_EQ(nonsense.code(), "request_invalid");

  const auto unsigned_by_us =
      give(document({.operation = "evidence.list", .query = list_query(), .other_service = true}));
  EXPECT_EQ(unsigned_by_us.code(), "caller_not_authenticated");
}

// These refusals name no tenant that could keep their record. Their log has a lock of its own, and
// while another program holds it nothing in the vault shows them. The service's output does.
TEST_F(AccessServiceTest, ARefusalThatCouldNotBeRecordedIsSaidToBeMissing) {
  service_->start();
  const auto question = document({.operation = "evidence.list", .query = list_query()});
  ASSERT_EQ(give(question).status, ToolStatus::ok);
  const auto forged =
      document({.operation = "evidence.list", .query = list_query(), .other_service = true});
  const auto stranger = document({.operation = "evidence.list",
                                  .query = list_query(),
                                  .tenant = "tnt_01j0000000e008000000000009"});
  const std::array<std::pair<std::string, std::string>, 4> refused{{
      {question, "request_replayed"},
      {"not a request", "request_invalid"},
      {forged, "caller_not_authenticated"},
      {stranger, "case_not_registered"},
  }};
  const auto recorded = [this] {
    return bodies(vault_->layout().unattributed_rejections()).size();
  };
  const auto before = recorded();
  {
    const auto held = files_->lock(vault_->layout().unattributed_lock_file(),
                                   std::chrono::milliseconds(0), "a test");
    ASSERT_TRUE(held);
    for (const auto& [request, code] : refused) {
      EXPECT_EQ(give(request).code(), code);
      EXPECT_NE(
          log_.str().find(R"("details":{"code":")" + code + R"("},"event":"refusal_not_recorded")"),
          std::string::npos)
          << code;
    }
  }
  EXPECT_EQ(recorded(), before);

  // With the lock free they are on record, and nothing is said to be missing.
  log_.str({});
  EXPECT_EQ(give("not a request").code(), "request_invalid");
  EXPECT_EQ(recorded(), before + 1);
  EXPECT_EQ(log_.str().find("refusal_not_recorded"), std::string::npos);
}

// The attempt number refuses the second use of a request that left a custody record. This one left
// none: the tenant's lock was held. Without a memory of its own the service would take the same
// document again, from whoever has it, as long as it has not expired.
TEST_F(AccessServiceTest, ARequestThatLeftNoCustodyRecordIsNotTakenASecondTimeEither) {
  service_->start();
  const auto question = document({.operation = "evidence.list", .query = list_query()});
  const auto custody_before = custody().size();
  const auto refusals = [this] { return bodies(vault_->layout().unattributed_rejections()); };
  {
    const auto held = files_->lock(layout().lock_file, std::chrono::milliseconds(0), "a test");
    ASSERT_TRUE(held);
    ASSERT_EQ(give(question).code(), "lock_timeout");
  }
  const auto refusals_before = refusals().size();

  const auto again = give(question);

  EXPECT_EQ(again.status, ToolStatus::refused);
  EXPECT_EQ(again.code(), "request_replayed");
  EXPECT_TRUE(again.document().find("result")->is_null());
  EXPECT_FALSE(again.document().find("access_id")->is_null())
      << "the request was authentic, so the answer names it";
  EXPECT_EQ(custody().size(), custody_before) << "nothing of the tenant was looked at";
  const auto recorded = refusals();
  ASSERT_EQ(recorded.size(), refusals_before + 1);
  EXPECT_EQ(text(recorded.back(), "reason"), "request_replayed");
  EXPECT_EQ(state_of(kTenantA), "ready");
  // A new attempt is a new request, and it is served.
  EXPECT_EQ(list().status, ToolStatus::ok);
}

// The memory is bounded. When every place holds a request that could still be sent again, one more
// is refused, because the service could not recognize it the second time.
TEST_F(AccessServiceTest, WithoutAPlaceToRememberItARequestIsNotTaken) {
  make_service({.remembered_requests = 2});
  service_->start();
  ASSERT_EQ(list().status, ToolStatus::ok);
  ASSERT_EQ(list().status, ToolStatus::ok);
  const auto custody_before = custody().size();

  const auto third = list();

  EXPECT_EQ(third.status, ToolStatus::vault);
  EXPECT_EQ(third.code(), "limit_exceeded");
  EXPECT_TRUE(third.document().find("result")->is_null());
  EXPECT_EQ(custody().size(), custody_before);
  // The first two have expired: a request is valid for ten seconds.
  sources_->advance(10);
  EXPECT_EQ(list().status, ToolStatus::ok);
}

// What a caller can rely on after its client ended without a status (exit code 1): the service
// records a release as completed only while the vault's clock, read under the tenant's lock, is
// before the receipt plus the time limit. Later it can only record that it failed.
TEST_F(AccessServiceTest, AReleaseIsNeverRecordedAsCompletedAfterTheTimeLimit) {
  service_->start();
  const auto before = custody("access").size();

  const auto late = give_then(document({.operation = "evidence.list", .query = list_query()}),
                              [this] { sources_->advance(6); });

  EXPECT_EQ(late.status, ToolStatus::release_unfinished);
  const auto records = custody("access");
  ASSERT_EQ(records.size(), before + 2);
  EXPECT_EQ(text(records[before], "phase"), "release_attempted");
  EXPECT_EQ(text(records.back(), "phase"), "release_failed");
  // The document had left. The record says so, and does not read like a call that was stopped
  // before its first byte.
  EXPECT_NE(late.out.find("evd_"), std::string::npos);
  EXPECT_EQ(text(records.back(), "outcome_code"), "response_sent_after_deadline");
}

// A request that waits while others are served uses up its own time. When its turn comes too late
// it is refused on record, and it is not called expired: it was fresh when it was received.
TEST_F(AccessServiceTest, TheTimeARequestWaitedForItsTurnCounts) {
  service_->start();
  const auto before = custody("access").size();
  const auto question = document({.operation = "evidence.list", .query = list_query()});
  const Receipt received{.at_utc = sources_->clock.now_utc(),
                         .at = std::chrono::steady_clock::now()};
  sources_->advance(11);

  Reply late;
  std::ostringstream out;
  late.status = service_->serve(question, received, out);
  late.out = out.str();

  EXPECT_EQ(late.status, ToolStatus::vault);
  EXPECT_EQ(late.code(), "limit_exceeded");
  EXPECT_TRUE(late.document().find("result")->is_null());
  const auto records = custody("access");
  ASSERT_EQ(records.size(), before + 1);
  EXPECT_EQ(text(records.back(), "phase"), "release_refused");
  // The service itself is not at fault: the next one, in time, is served.
  EXPECT_EQ(list().status, ToolStatus::ok);
}

// Whoever sends the document asks this: what holds evidence is held to the time limit, and a
// refusal is not, or a call that took too long would get no answer at all.
TEST_F(AccessServiceTest, WhatIsSentIsAReleaseOnlyWhenItHoldsAnAnswer) {
  service_->start();
  const auto sent_as_release = [this](const std::string& question) {
    std::optional<bool> releasing;
    const auto reply = give_then(question, [&] { releasing = service_->releasing(); });
    EXPECT_FALSE(reply.out.empty());
    return releasing;
  };
  const auto listing = [this] {
    return document({.operation = "evidence.list", .query = list_query()});
  };

  EXPECT_EQ(sent_as_release(listing()), true);
  // Refused right after one that was served: as no request, and because of a lock.
  EXPECT_EQ(sent_as_release("no request"), false);
  {
    const auto held = files_->lock(layout().lock_file, std::chrono::milliseconds(0), "a test");
    ASSERT_TRUE(held);
    EXPECT_EQ(sent_as_release(listing()), false);
  }
  EXPECT_EQ(sent_as_release(listing()), true);
}

// And an attempt has one outcome. When its caller stated one first, through the command and under
// the same lock, the service cannot complete the release afterwards.
TEST_F(AccessServiceTest, AnOutcomeThatWasStatedFirstIsTheOnlyOne) {
  service_->start();
  const auto before = custody("access").size();
  const Ask question{.operation = "evidence.list", .query = list_query(), .access = 700};

  const auto answered = give_then(document(question), [this] {
    const auto stated =
        ask({.operation = "custody.record_outcome",
             .query = JsonValue::object({{"target_access_id", testing::numbered("acc", 700)},
                                         {"target_attempt", 1},
                                         {"phase", "release_failed"},
                                         {"outcome_code", "caller_disconnected"},
                                         {"observed_at_utc", "2026-03-01T12:00:01Z"}}),
             .as_service = true});
    EXPECT_EQ(stated.code(), "");
  });

  EXPECT_EQ(answered.status, ToolStatus::release_unfinished);
  const auto records = custody("access");
  ASSERT_EQ(records.size(), before + 2) << "the attempt and one outcome";
  EXPECT_EQ(text(records.back(), "phase"), "release_failed");
  EXPECT_EQ(text(records.back(), "outcome_code"), "caller_disconnected");
  EXPECT_NE(log_.str().find("\"event\":\"not_served\""), std::string::npos);
}

TEST_F(AccessServiceTest, ATenantThatCameLaterIsVerifiedBeforeItIsServed) {
  service_->start();
  enroll(kTenantC, "col-3", "key-3");
  const auto question = [this] {
    return document(
        {.operation = "evidence.list", .query = list_query(), .tenant = std::string(kTenantC)});
  };

  const auto early = give(question());
  EXPECT_EQ(early.status, ToolStatus::vault);
  EXPECT_EQ(early.code(), "lock_timeout");

  service_->upkeep();

  EXPECT_EQ(state_of(kTenantC), "ready");
  ASSERT_EQ(custody("verification", kTenantC).size(), 1U);
  // Verified, and so the answer is the vault's own: nobody registered this case here.
  const auto asked = give(question());
  EXPECT_NE(asked.code(), "lock_timeout");
  EXPECT_NE(asked.code(), "vault_unverified");
  EXPECT_NE(asked.status, ToolStatus::ok);
}

TEST_F(AccessServiceTest, ATenantTheVaultDoesNotHaveIsAnsweredLikeAnUnknownCase) {
  service_->start();

  const auto asked = give(document({.operation = "evidence.list",
                                    .query = list_query(),
                                    .tenant = "tnt_01j0000000e008000000000009"}));

  EXPECT_EQ(asked.status, ToolStatus::refused);
  EXPECT_EQ(asked.code(), "case_not_registered");
}

TEST_F(AccessServiceTest, ACallerOfAnotherUserIsCountedAndRecorded) {
  service_->start();
  const auto before = bodies(vault_->layout().unattributed_rejections()).size();

  service_->note_turned_away(4'242);

  EXPECT_EQ(bodies(vault_->layout().unattributed_rejections()).size(), before + 1);
  EXPECT_NE(log_.str().find("\"event\":\"turned_away\""), std::string::npos);
  EXPECT_NE(log_.str().find(R"({"recorded":true,"user":"4242"})"), std::string::npos);
  EXPECT_EQ(text(state(), "turned_away"), "1");
}

// User 0 is the administrator. A caller whom the system could not name is not that one.
TEST_F(AccessServiceTest, ACallerWhoCouldNotBeNamedIsNotedAsNotKnown) {
  service_->start();
  const auto before = bodies(vault_->layout().unattributed_rejections()).size();

  service_->note_turned_away(std::nullopt);

  const auto after = bodies(vault_->layout().unattributed_rejections());
  ASSERT_EQ(after.size(), before + 1);
  EXPECT_EQ(text(after.back(), "detail"),
            "the system did not say which local user is at the socket");
  EXPECT_NE(log_.str().find(R"({"recorded":true,"user":null})"), std::string::npos);
}

// The note of a caller turned away waits for its lock only briefly. When it is not written, the
// service's own output says so, and the caller is counted all the same.
TEST_F(AccessServiceTest, ANoteThatCouldNotBeWrittenIsSaidToBeMissing) {
  service_->start();
  const auto before = bodies(vault_->layout().unattributed_rejections()).size();
  {
    const auto held = files_->lock(vault_->layout().unattributed_lock_file(),
                                   std::chrono::milliseconds(0), "a test");
    ASSERT_TRUE(held);
    service_->note_turned_away(4'242);
  }
  EXPECT_EQ(bodies(vault_->layout().unattributed_rejections()).size(), before);
  EXPECT_NE(log_.str().find(R"({"recorded":false,"user":"4242"})"), std::string::npos);
  EXPECT_EQ(text(state(), "turned_away"), "1");
  EXPECT_EQ(board_.state(), ServiceState::ready);
}

TEST_F(AccessServiceTest, ATenantIsVerifiedAgainWhenItsVerificationIsOld) {
  make_service({.time_limit_seconds = 6,
                .verify_every = std::chrono::seconds(0),
                .retry_refused = std::chrono::seconds(60)});
  service_->start();
  service_->upkeep();
  EXPECT_EQ(custody("verification").size(), 1U) << "zero: only at the start";

  make_service({.time_limit_seconds = 6,
                .verify_every = std::chrono::seconds(1),
                .retry_refused = std::chrono::seconds(60)});
  service_->start();
  ASSERT_EQ(custody("verification").size(), 2U);
  service_->upkeep();
  EXPECT_EQ(custody("verification").size(), 2U) << "not due yet";
  std::this_thread::sleep_for(std::chrono::milliseconds(1'100));
  service_->upkeep();  // One tenant for each call.
  service_->upkeep();
  EXPECT_EQ(custody("verification").size(), 3U);
  EXPECT_EQ(custody("verification", kTenantB).size(), 3U);
  EXPECT_EQ(list().status, ToolStatus::ok);
}

// The state is answered by another thread than the one that owns the vault. If that one hangs, the
// state goes on saying what it said last. The time beside it shows the difference.
TEST_F(AccessServiceTest, TheStateSaysWhenTheVaultsThreadLastFinishedSomething) {
  const auto finished = [this] { return text(state(), "last_finished_at_utc"); };
  const auto now = [this] { return evidence::format_utc(sources_->clock.now_utc()); };
  EXPECT_TRUE(state().find("last_finished_at_utc")->is_null()) << "nothing was finished yet";
  service_->start();
  EXPECT_EQ(finished(), now());

  sources_->advance(3);
  service_->upkeep();
  EXPECT_EQ(finished(), now());
  sources_->advance(3);
  ASSERT_EQ(list().status, ToolStatus::ok);
  EXPECT_EQ(finished(), now());
  const auto last = finished();

  // A minute in which the thread does nothing: ready, and the time stands still.
  sources_->advance(60);
  EXPECT_EQ(text(state(), "state"), "ready");
  EXPECT_EQ(finished(), last);
  service_->upkeep();
  EXPECT_EQ(finished(), now());

  // A service that refuses everything still works, and shows that too.
  damage(files_->files_under(vault_->layout().registry()).front());
  sources_->advance(1);
  service_->upkeep();
  EXPECT_EQ(text(state(), "state"), "refusing");
  sources_->advance(1);
  service_->upkeep();
  EXPECT_EQ(finished(), now());
  files_->overwrite(files_->files_under(vault_->layout().registry()).front(), saved_);
}

// ---- Releases that nobody ended ----------------------------------------------------------------

// A program that died in the middle of a release leaves an attempt without an outcome. Recovery
// closes it at the start only when it is old enough by then. This service stays open for days, so
// it looks again.
TEST_F(AccessServiceTest, AnAttemptThatNobodyEndedIsClosedOnceAndIsNoChangeFromOutside) {
  leave_an_attempt_open(700);
  sources_->advance(kReleaseDeadlineSeconds - 1);
  service_->start();
  const auto open_releases = [this] {
    EXPECT_TRUE(store().refresh());
    return store().custody().state().open_releases().size();
  };
  ASSERT_EQ(open_releases(), 1U) << "29 seconds old: whoever began it may still end it";
  service_->upkeep();
  EXPECT_EQ(open_releases(), 1U);
  const auto before = custody("access").size();

  sources_->advance(2);
  service_->upkeep();

  EXPECT_EQ(open_releases(), 0U);
  auto records = custody("access");
  ASSERT_EQ(records.size(), before + 1);
  EXPECT_EQ(text(records.back(), "phase"), "outcome_indeterminate");
  EXPECT_EQ(text(records.back(), "outcome_code"), "outcome_not_recorded");
  EXPECT_EQ(text(*records.back().find("access"), "access_id"), testing::numbered("acc", 700));
  EXPECT_EQ(text(*records.back().find("actor"), "id"), "test-vault") << "the vault says it itself";
  EXPECT_NE(log_.str().find("\"event\":\"releases_closed\""), std::string::npos);
  service_->upkeep();
  EXPECT_EQ(custody("access").size(), before + 1) << "once";

  // Its own record is no change to the files that it holds against its memory.
  EXPECT_EQ(state_of(kTenantA), "ready");
  EXPECT_EQ(list().status, ToolStatus::ok);
  EXPECT_EQ(state_of(kTenantA), "ready");
}

// Another program that releases evidence right now is not disturbed.
TEST_F(AccessServiceTest, AnAttemptOfAnotherProgramThatIsUnderWayStaysOpen) {
  service_->start();
  leave_an_attempt_open(701);
  sources_->advance(kReleaseDeadlineSeconds);

  service_->upkeep();

  EXPECT_TRUE(store().refresh());
  EXPECT_EQ(store().custody().state().open_releases().size(), 1U)
      << "exactly at the limit it is not too old yet";
  EXPECT_EQ(state_of(kTenantA), "ready");
}

// The process stops at every single operation of an upkeep that closes an attempt, and what was
// not flushed is lost. The attempt has one outcome afterwards, whoever recorded it.
TEST_F(AccessServiceTest, AStoppedUpkeepLeavesOneOutcomeForTheAttempt) {
  leave_an_attempt_open(702);
  const auto base = files_->after_process_death();
  const auto late = evidence::add_seconds(sources_->clock.now_utc(), kReleaseDeadlineSeconds + 1);
  const auto early = sources_->clock.now_utc();
  const auto outcomes = [this] {
    const auto records = custody("access");
    return std::ranges::count_if(records, [](const JsonValue& record) {
      return text(*record.find("access"), "access_id") == testing::numbered("acc", 702) &&
             text(record, "phase") != "release_attempted";
    });
  };
  restart_all_on(base->after_process_death());
  sources_->clock.set(late);
  files_->clear_operations();
  service_->upkeep();
  ASSERT_EQ(outcomes(), 1);
  const auto operations = files_->operations().size();
  ASSERT_GT(operations, 2U);
  for (std::size_t stop = 0; stop <= operations; ++stop) {
    SCOPED_TRACE(stop);
    sources_->clock.set(early);
    restart_all_on(base->after_process_death());
    ASSERT_EQ(outcomes(), 0);
    sources_->clock.set(late);
    std::size_t number = 0;
    files_->set_fault_plan([&](std::size_t /*number*/, const testing::Operation& operation) {
      return testing::Fault{
          .kind = number++ == stop ? testing::Fault::Kind::crash : testing::Fault::Kind::none,
          .partial_bytes = operation.bytes / 2};
    });
    try {
      service_->upkeep();
    } catch (const testing::SimulatedCrash&) {
      SUCCEED();
    }
    restart_all_on(files_->after_power_loss(stop % 2 == 0 ? 0 : 200));
    ASSERT_EQ(state_of(kTenantA), "ready");
    EXPECT_EQ(outcomes(), 1);
  }
}

// The process stops at every single operation of a read, and what was not flushed is lost. Whoever
// got a byte of an answer is on record, "completed" is only said of a whole document, and the
// attempt has one outcome in the end.
TEST_F(AccessServiceTest, AStoppedReadIsOnRecordWheneverAByteOfItLeft) {
  const auto question =
      document({.operation = "evidence.list", .query = list_query(), .access = 703});
  const auto base = files_->after_process_death();
  const auto began = sources_->clock.now_utc();
  const auto phases = [this] {
    std::vector<std::string> found;
    for (const auto& record : custody("access")) {
      if (text(*record.find("access"), "access_id") == testing::numbered("acc", 703)) {
        found.push_back(text(record, "phase"));
      }
    }
    return found;
  };
  using Phases = std::vector<std::string>;
  const Phases whole{"release_attempted", "release_completed"};
  restart_all_on(base->after_process_death());
  files_->clear_operations();
  ASSERT_EQ(give(question).status, ToolStatus::ok);
  ASSERT_EQ(phases(), whole);
  const auto operations = files_->operations().size();
  ASSERT_GT(operations, 2U);

  std::set<Phases> seen;
  std::set<bool> left;
  for (std::size_t stop = 0; stop <= operations; ++stop) {
    SCOPED_TRACE(stop);
    sources_->clock.set(began);
    restart_all_on(base->after_process_death());
    ASSERT_TRUE(phases().empty());
    std::size_t number = 0;
    files_->set_fault_plan([&](std::size_t /*number*/, const testing::Operation& operation) {
      return testing::Fault{
          .kind = number++ == stop ? testing::Fault::Kind::crash : testing::Fault::Kind::none,
          .partial_bytes = operation.bytes / 2};
    });
    std::ostringstream out;
    bool answered = false;
    try {
      answered =
          service_->serve(question, {.at_utc = began, .at = std::chrono::steady_clock::now()},
                          out) == ToolStatus::ok;
    } catch (const testing::SimulatedCrash&) {
      answered = false;
    }
    restart_all_on(files_->after_power_loss(stop % 2 == 0 ? 0 : 200));
    ASSERT_EQ(board_.state(), ServiceState::ready);
    ASSERT_EQ(state_of(kTenantA), "ready") << "what a stopped read left verifies";
    const auto found = phases();
    seen.insert(found);
    left.insert(!out.str().empty());
    if (!out.str().empty()) {
      EXPECT_FALSE(found.empty()) << "evidence left without a record";
    }
    if (answered) {
      EXPECT_EQ(found, whole);
    }
    if (found == whole) {
      EXPECT_TRUE(out.str().ends_with('\n')) << "completed, and the document is not whole";
    }
    if (found.empty()) {
      continue;
    }
    // What is on record is not served a second time, and an attempt that nobody ended is closed.
    EXPECT_EQ(give(question).code(), "request_replayed");
    sources_->advance(kReleaseDeadlineSeconds + 1);
    service_->upkeep();
    const auto ended = phases();
    ASSERT_EQ(ended.size(), 2U);
    EXPECT_EQ(ended.front(), "release_attempted");
    EXPECT_EQ(ended.back(), found.size() == 2 ? found.back() : "outcome_indeterminate");
  }
  EXPECT_EQ(seen, (std::set<Phases>{{}, {"release_attempted"}, whole}))
      << "it was stopped before, between and after its two records";
  EXPECT_EQ(left.size(), 2U);
}

// ---- The scheduled verification, in slices -----------------------------------------------------

// The daily check of a large tenant takes minutes. It goes on between calls, and the tenant's lock
// is free in between: calls are answered, and other programs store their batches.
TEST_F(AccessServiceTest, AScheduledVerificationLeavesRoomForCallsAndForOtherWriters) {
  start_with_one_step_at_a_time();
  const auto verified_before = verified_at(kTenantA);
  const auto entries = store().ledger().log().head().position;
  sources_->clock.set(evidence::add_seconds(sources_->clock.now_utc(), 60));

  std::uint32_t slices = 0;
  for (; custody("verification").size() < 2 && slices < 100; ++slices) {
    service_->upkeep();
    EXPECT_EQ(state_of(kTenantA), "ready");
    EXPECT_EQ(list().status, ToolStatus::ok);
    if (slices == 1) {
      EXPECT_FALSE(tenant_entry(kTenantA).find("verifying_again_since_utc")->is_null());
      EXPECT_EQ(verified_at(kTenantA), verified_before) << "not before it has ended";
      expect_accepted(first_, first_.batch(6, 8, 4));
    }
  }

  EXPECT_GT(slices, 5U) << "the files of the logs, the comparisons, and two batches";
  ASSERT_EQ(custody("verification").size(), 2U);
  EXPECT_EQ(text(*custody("verification").back().find("details"), "verdict"), "pass");
  EXPECT_TRUE(tenant_entry(kTenantA).find("verifying_again_since_utc")->is_null());
  EXPECT_GT(verified_at(kTenantA), verified_before);
  // What arrived meanwhile counts as not verified in full yet.
  EXPECT_TRUE(store().refresh());
  EXPECT_EQ(text(tenant_entry(kTenantA), "ledger_entries_since_verification"),
            evidence::to_decimal(store().ledger().log().head().position - entries));
  EXPECT_NE(log_.str().find("\"event\":\"verifying_again\""), std::string::npos);
}

TEST_F(AccessServiceTest, AScheduledVerificationFindsAStoredObjectThatChanged) {
  start_with_one_step_at_a_time();
  const auto object = files_->files_under(layout().acquired).front();
  auto content = files_->content(object);
  content[content.size() / 2] = static_cast<char>(content[content.size() / 2] ^ 0x01);
  files_->overwrite(object, content);

  upkeep_until_refused(kTenantA);

  EXPECT_EQ(text(*custody("verification").back().find("details"), "verdict"), "fail");
  EXPECT_EQ(list().code(), "vault_unverified");
  EXPECT_EQ(state_of(kTenantB), "ready");
  // It does not come back by itself: a person looks at it first.
  service_->upkeep();
  EXPECT_EQ(state_of(kTenantA), "refusing");
}

// No call read the record, and the file looks untouched. This is what the scheduled verification is
// for.
TEST_F(AccessServiceTest, AScheduledVerificationFindsAForgedRecordThatNoCallRead) {
  start_with_one_step_at_a_time();
  const auto path = files_->files_under(layout().custody).front();
  forge(LogKind::custody, path, R"("action":"acquisition")", "recorded_at_utc");
  service_->upkeep();
  const auto found_by_a_look = state_of(kTenantA) == "refusing";
  EXPECT_FALSE(found_by_a_look) << "the test wants a change that the looks cannot see";

  upkeep_until_refused(kTenantA);

  EXPECT_NE(text(tenant_entry(kTenantA), "problem").find("log_changed"), std::string::npos);
  EXPECT_EQ(custody("verification").size(), 1U) << "found before it is on record that all is well";
  EXPECT_EQ(custody("verification", kTenantB).size(), 1U);
  files_->overwrite_unseen(path, saved_);
}

// The custody log grows while the verification runs, by the verification's own record, and a look
// at a file that grew reads all of it. The ledger does not grow, and no call and no other step
// reads this entry: only reading the ledger again finds it.
TEST_F(AccessServiceTest, AScheduledVerificationFindsAForgedLedgerEntryThatNothingElseReads) {
  expect_the_verification_finds(LogKind::evidence, first_ledger_segment(),
                                R"("entry_type":"batch_commit")");
}

// The same for the log of what was refused.
TEST_F(AccessServiceTest, AScheduledVerificationFindsAForgedRefusalThatNothingElseReads) {
  auto altered = first_.part(6, 8);
  const auto manifest = first_.sign(altered, 4);
  altered[1].event.set("monotonic_ns", "1999999999");
  expect_refused(first_, first_.submit(manifest, altered), "merkle_mismatch");
  expect_the_verification_finds(LogKind::rejections,
                                files_->files_under(layout().rejections).front(),
                                R"("reason":"merkle_mismatch")");
}

// Something may have changed right after the verification read it. So the state names the time when
// the verification began, and not the one when it ended.
TEST_F(AccessServiceTest, AScheduledVerificationCountsFromWhenItBegan) {
  start_with_one_step_at_a_time();
  sources_->advance(60);
  service_->upkeep();
  const auto began = text(tenant_entry(kTenantA), "verifying_again_since_utc");
  ASSERT_EQ(began, evidence::format_utc(sources_->clock.now_utc()));

  int slices = 1;
  for (; custody("verification").size() < 2 && slices < 100; ++slices) {
    sources_->advance(1);
    service_->upkeep();
  }

  ASSERT_EQ(custody("verification").size(), 2U);
  EXPECT_GT(slices, 2) << "time passed between its beginning and its end";
  EXPECT_EQ(verified_at(kTenantA), began);
}

// The registry says which keys and policies every tenant has.
TEST_F(AccessServiceTest, AForgedRegistryEntryEndsTheServiceForEveryTenant) {
  start_with_one_step_at_a_time();
  const auto path = files_->files_under(vault_->layout().registry()).front();
  forge(LogKind::registry, path, "\"event_type\":", "recorded_at_utc");

  upkeep_until_refused(kTenantA);

  EXPECT_EQ(board_.state(), ServiceState::refusing);
  EXPECT_EQ(list(kTenantB).code(), "vault_unverified");
  files_->overwrite_unseen(path, saved_);
}

// Opening a tenant compares the ledger with the checkpoint outside the vault. So does this.
TEST_F(AccessServiceTest, AScheduledVerificationAsksTheAnchorAgain) {
  {
    const auto lock = store().lock_current();
    ASSERT_TRUE(lock) << why(lock);
    const auto written = store().write_checkpoint(sources_->clock.now_utc());
    ASSERT_TRUE(written) << why(written);
  }
  start_with_one_step_at_a_time();
  for (const auto& path : files_->files_under(vault_->config().anchor_directory)) {
    ASSERT_TRUE(files_->remove(path));
  }

  upkeep_until_refused(kTenantA);

  EXPECT_NE(text(tenant_entry(kTenantA), "problem").find("anchor_invalid"), std::string::npos)
      << text(tenant_entry(kTenantA), "problem");
}

// ---- The last look, just before the release ---------------------------------------------------

// A look now and then leaves a gap, and so does one look at the beginning of a call. Here the
// files change after the answer was read and its attempt went on record, and before the document
// leaves. The last look is taken when the document is ready.
TEST_F(AccessServiceTest, AChangeJustBeforeTheReleaseIsFoundAndNothingLeaves) {
  make_service({.time_limit_seconds = 6,
                .verify_every = std::chrono::seconds(86'400),
                .retry_refused = std::chrono::seconds(0)});
  service_->start();
  ASSERT_EQ(list().status, ToolStatus::ok);
  const auto before = custody("access").size();
  const auto custody_files = layout().custody;
  bool armed = true;
  files_->set_fault_plan([&](std::size_t /*number*/, const testing::Operation& operation) {
    // The attempt is the first record that a call appends to the custody ledger. Both looks under
    // the lock of the reading have passed by then.
    if (armed && operation.kind == testing::OperationKind::append &&
        operation.path.starts_with(custody_files)) {
      armed = false;
      damage(first_ledger_segment());
    }
    return testing::Fault{};
  });

  const auto refused = list();
  files_->set_fault_plan({});

  ASSERT_FALSE(armed) << "the change was made";
  EXPECT_EQ(refused.status, ToolStatus::vault);
  EXPECT_EQ(refused.code(), "vault_unverified");
  EXPECT_TRUE(refused.document().find("result")->is_null());
  EXPECT_EQ(refused.out.find("evd_"), std::string::npos) << "nothing of the answer left";
  auto records = custody("access");
  ASSERT_EQ(records.size(), before + 2) << "the attempt, and that it failed";
  EXPECT_EQ(text(records[before], "phase"), "release_attempted");
  EXPECT_EQ(text(records.back(), "phase"), "release_failed");
  EXPECT_EQ(text(records.back(), "outcome_code"), "vault_not_shown_intact");
  EXPECT_EQ(state_of(kTenantA), "refusing");
  EXPECT_EQ(state_of(kTenantB), "ready");
  EXPECT_EQ(list().code(), "vault_unverified") << "and it stays refused";
  EXPECT_EQ(custody("access").size(), before + 2);

  // With the file as it was, the next start verifies it. The attempt keeps its one outcome.
  files_->overwrite(first_ledger_segment(), saved_);
  make_service({});
  service_->start();
  EXPECT_EQ(state_of(kTenantA), "ready");
  EXPECT_EQ(list().status, ToolStatus::ok);
  records = custody("access");
  ASSERT_EQ(records.size(), before + 4);
  EXPECT_EQ(text(records[before + 1], "phase"), "release_failed");
  EXPECT_EQ(text(records.back(), "phase"), "release_completed");
}

// Too late before the first byte is another record than too late after the last one: here the
// caller has nothing, and the outcome code says that nothing left.
TEST_F(AccessServiceTest, AnAnswerThatIsReadyTooLateIsWithheldAndTheRecordSaysSo) {
  service_->start();
  const auto before = custody("access").size();
  just_before_the_last_look([this] { sources_->advance(6); });

  const auto late = list();
  files_->set_fault_plan({});

  EXPECT_EQ(late.status, ToolStatus::vault);
  EXPECT_EQ(late.code(), "limit_exceeded");
  EXPECT_TRUE(late.document().find("result")->is_null());
  EXPECT_EQ(late.out.find("evd_"), std::string::npos) << "nothing of the answer left";
  const auto records = custody("access");
  ASSERT_EQ(records.size(), before + 2);
  EXPECT_EQ(text(records[before], "phase"), "release_attempted");
  EXPECT_EQ(text(records.back(), "phase"), "release_failed");
  EXPECT_EQ(text(records.back(), "outcome_code"), "call_deadline_exceeded");
  EXPECT_EQ(state_of(kTenantA), "ready") << "too late is no finding";
}

// The outcome needs the lock as well. While another program keeps it, nothing leaves and nothing
// can be written either, so the attempt stays open and is closed later as not known.
TEST_F(AccessServiceTest, AnAttemptWhoseOutcomeMetAHeldLockIsClosedLaterAsNotKnown) {
  service_->start();
  const auto before = custody("access").size();
  std::unique_ptr<FileLock> held;
  just_before_the_last_look([this, &held] {
    auto taken = files_->lock(layout().lock_file, std::chrono::milliseconds(0), "a test");
    ASSERT_TRUE(taken) << why(taken);
    held = std::move(taken).value();
  });

  const auto late = list();
  files_->set_fault_plan({});
  ASSERT_NE(held, nullptr);
  held.reset();

  EXPECT_EQ(late.status, ToolStatus::vault);
  EXPECT_EQ(late.code(), "limit_exceeded");
  EXPECT_EQ(late.out.find("evd_"), std::string::npos) << "nothing of the answer left";
  auto records = custody("access");
  ASSERT_EQ(records.size(), before + 1) << "the attempt, and no outcome yet";
  EXPECT_EQ(text(records.back(), "phase"), "release_attempted");
  EXPECT_EQ(state_of(kTenantA), "ready") << "a held lock is no finding";

  sources_->advance(kReleaseDeadlineSeconds + 1);
  service_->upkeep();

  records = custody("access");
  ASSERT_EQ(records.size(), before + 2);
  EXPECT_EQ(text(records.back(), "phase"), "outcome_indeterminate");
  EXPECT_EQ(text(records.back(), "outcome_code"), "outcome_not_recorded");
}

// What the ingestion service stores under the tenant's lock is no change in this sense, at
// whatever moment it comes. Here it comes between the record of the attempt and the release.
TEST_F(AccessServiceTest, WhatIsStoredJustBeforeTheReleaseIsNoChange) {
  service_->start();
  ASSERT_EQ(items(list()), 5U);
  const auto before = custody("access").size();
  const auto custody_files = layout().custody;
  const auto lock_file = layout().lock_file;
  bool recorded = false;
  bool stored = false;
  files_->set_fault_plan([&](std::size_t /*number*/, const testing::Operation& operation) {
    if (stored) {
      return testing::Fault{};
    }
    if (operation.kind == testing::OperationKind::append &&
        operation.path.starts_with(custody_files)) {
      recorded = true;  // The attempt, under the lock of the reading.
    } else if (recorded && operation.kind == testing::OperationKind::lock &&
               operation.path == lock_file) {
      // The lock is free again and the service asks for it for its last look. Another program
      // was faster.
      stored = true;
      expect_accepted(first_, first_.batch(6, 9, 4));
    }
    return testing::Fault{};
  });

  const auto served = list();
  files_->set_fault_plan({});

  ASSERT_TRUE(stored) << "the batch came in between";
  ASSERT_EQ(served.status, ToolStatus::ok) << served.out;
  EXPECT_EQ(items(served), 5U) << "the answer was read before the batch came";
  EXPECT_EQ(state_of(kTenantA), "ready");
  const auto records = custody("access");
  ASSERT_EQ(records.size(), before + 2);
  EXPECT_EQ(text(records[before], "phase"), "release_attempted");
  EXPECT_EQ(text(records.back(), "phase"), "release_completed");
  EXPECT_EQ(items(list()), 9U) << "and the next call has it";
  EXPECT_EQ(log_.str().find("\"event\":\"tenant_refused\""), std::string::npos);
}

// ---- What a call took -------------------------------------------------------------------------

TEST_F(AccessServiceTest, TheStepsOfACallAreTimedWhenThatIsAskedFor) {
  service_->start();
  ASSERT_EQ(list().status, ToolStatus::ok);
  EXPECT_EQ(log_.str().find("\"event\":\"call\""), std::string::npos) << "not unless asked";

  make_service({.call_times = true});
  service_->start();
  log_.str("");
  ASSERT_EQ(list().status, ToolStatus::ok);

  std::istringstream lines(log_.str());
  std::vector<std::string> steps;
  int calls = 0;
  for (std::string line; std::getline(lines, line);) {
    const auto parsed = evidence::parse_json(line);
    ASSERT_TRUE(parsed) << line;
    if (text(parsed.value(), "event") != "call") {
      continue;
    }
    ++calls;
    const auto& details = *parsed.value().find("details");
    EXPECT_EQ(text(details, "operation"), "evidence.list");
    ASSERT_NE(details.find("total_microseconds"), nullptr);
    ASSERT_NE(details.find("status"), nullptr);
    for (const auto& step : *details.find("steps")->if_array()) {
      steps.push_back(text(step, "step"));
      EXPECT_NE(step.find("microseconds"), nullptr);
    }
  }
  EXPECT_EQ(calls, 1);
  // The whole path of one read, in its order.
  const std::vector<std::string> path{
      "waited_for_its_turn",
      "registry_read_and_checked",
      "request_checked",
      "appended_read_and_files_checked",
      "locked_and_appended_read",
      "files_checked_before_reading",
      "answer_read",
      "files_checked_after_reading",
      "answered_and_recorded",
      "checked_before_release",
      "released",
      "outcome_recorded",
      "ended",
  };
  EXPECT_EQ(steps, path);
  EXPECT_EQ(log_.str().find("evd_"), std::string::npos) << "names and durations, no evidence";
}

// ---- What does not read, when the service is started to serve it ------------------------------

TEST_F(AccessServiceTest, AScopeIsRegisteredByTheServiceUnderTheSameLock) {
  service_->start();
  EXPECT_EQ(text(state(), "serves"), "reads_and_statements");
  const auto wider = scope_of(testing::kCaseA, 2, {"src-a", "src-b"});
  const auto before = custody("access").size();

  const auto registered = give(document(registration(wider)));

  ASSERT_EQ(registered.status, ToolStatus::ok) << registered.out;
  EXPECT_EQ(registered.code(), "");
  EXPECT_TRUE(*registered.document().find("result")->find("appended")->if_bool());
  EXPECT_EQ(state_of(kTenantA), "ready") << "its own record is no change";
  // The new scope is the registered one for the service and for the command alike.
  const auto with_new =
      give(document({.operation = "evidence.list", .query = list_query(), .scope = wider}));
  EXPECT_EQ(with_new.status, ToolStatus::ok) << with_new.out;
  EXPECT_EQ(
      ask({.operation = "case_scope.get", .query = JsonValue::object({}), .scope = wider}).code(),
      "");
  EXPECT_GT(custody("access").size(), before);
}

TEST_F(AccessServiceTest, TheControlPlaneStatesAnAccessAndAnOutcomeThroughTheService) {
  leave_an_attempt_open(700);
  service_->start();
  const auto seen = ids_of(1);

  const auto reported = give(document(report_of(seen)));

  ASSERT_EQ(reported.status, ToolStatus::ok) << reported.out;
  auto record = custody("access").back();
  EXPECT_EQ(text(record, "phase"), "access_recorded");
  EXPECT_EQ(text(*record.find("details"), "stated_by"), "control_plane");
  EXPECT_EQ(text(record, "custody_id"),
            text(*reported.document().find("result"), "recorded_custody_id"));

  const auto stated = give(document(outcome_of(700)));

  ASSERT_EQ(stated.status, ToolStatus::ok) << stated.out;
  EXPECT_TRUE(*stated.document().find("result")->find("appended")->if_bool());
  record = custody("access").back();
  EXPECT_EQ(text(record, "phase"), "release_failed");
  EXPECT_EQ(text(record, "outcome_code"), "caller_restarted");
  const auto records = custody("access").size();

  // An attempt has one outcome. Whoever states it again is told which one is on record.
  const auto again = give(document(outcome_of(700)));
  ASSERT_EQ(again.status, ToolStatus::ok) << again.out;
  EXPECT_FALSE(*again.document().find("result")->find("appended")->if_bool());
  EXPECT_EQ(text(*again.document().find("result"), "recorded_custody_id"),
            text(*stated.document().find("result"), "recorded_custody_id"));
  EXPECT_EQ(custody("access").size(), records);
  EXPECT_EQ(state_of(kTenantA), "ready") << "its own records are no change";
}

TEST_F(AccessServiceTest, AStatementThatIsRefusedLeavesNothingButItsRefusal) {
  service_->start();
  const auto registrations = custody("case_scope_registered").size();

  // A report that names one record that the vault does not have: nothing is recorded for any of
  // them.
  auto mixed = ids_of(1);
  mixed.push_back(testing::numbered("evd", 999'999));
  std::ranges::sort(mixed);
  const auto report = give(document(report_of(mixed)));
  EXPECT_EQ(report.status, ToolStatus::refused);
  EXPECT_EQ(report.code(), "not_found");
  EXPECT_EQ(text(custody("access").back(), "phase"), "release_refused");

  // An outcome for an attempt that never was.
  const auto outcome = give(document(outcome_of(999)));
  EXPECT_EQ(outcome.status, ToolStatus::refused);
  EXPECT_EQ(outcome.code(), "not_found");
  EXPECT_EQ(text(custody("access").back(), "phase"), "release_refused");

  // A registration whose request names another case than its document.
  auto misnamed = registration(scope_of(testing::kCaseA, 2, {"src-a", "src-b"}));
  misnamed.case_id = testing::kCaseB;
  const auto wrong = give(document(misnamed));
  EXPECT_EQ(wrong.status, ToolStatus::refused);
  EXPECT_EQ(wrong.code(), "request_invalid");

  // Another content under the version that is registered: a conflict, on record, and no scope.
  const auto conflicts = custody("case_scope_conflict").size();
  const auto other = give(document(registration(scope_of(testing::kCaseA, 1, {"src-a", "src-b"}))));
  EXPECT_EQ(other.status, ToolStatus::refused);
  EXPECT_EQ(other.code(), "scope_conflict");
  EXPECT_EQ(custody("case_scope_conflict").size(), conflicts + 1);

  EXPECT_EQ(custody("case_scope_registered").size(), registrations);
  EXPECT_EQ(state_of(kTenantA), "ready");
}

// ---- A case under hold ------------------------------------------------------------------------
//
// The owner's decision of 2026-12-24: a case's scope may be narrowed, closed or revoked while a
// hold is in force, because access must always be removable. The hold keeps protecting all its
// evidence, because it counts every scope version from the one in force when it was placed. The
// service never places, changes or releases a hold. After each change below everything that was
// protected is still protected.

TEST_F(AccessServiceTest, AnAdditionToTheScopeOfACaseUnderHoldIsTaken) {
  hold_the_first_batch();
  const auto before = protected_now();
  auto wider = held_scope_;
  wider.scope_version = 4;
  wider.source_ids = {"src-a", "src-b", "src-c"};
  wider.evidence_ranges = {{.first_evidence_id = std::min(ids_of(1).front(), ids_of(2).front()),
                            .last_evidence_id = std::max(ids_of(1).back(), ids_of(2).back())}};

  const auto taken = give(document(registration(wider)));

  ASSERT_EQ(taken.status, ToolStatus::ok) << taken.out;
  EXPECT_TRUE(*taken.document().find("result")->find("appended")->if_bool());
  expect_holds_as_placed();
  auto after = protected_now();
  EXPECT_TRUE(std::ranges::includes(after, before));
  EXPECT_TRUE(after.contains(SimulatedSource::batch_id(2))) << "the hold reaches what was added";
  EXPECT_TRUE(newest_scope_reaches(after));

  // No restriction to ranges at all is the widest addition.
  auto widest = wider;
  widest.scope_version = 5;
  widest.evidence_ranges.clear();
  const auto all = give(document(registration(widest)));
  ASSERT_EQ(all.status, ToolStatus::ok) << all.out;
  EXPECT_TRUE(std::ranges::includes(protected_now(), after));
  EXPECT_EQ(protected_now().size(), ledger().batches().size()) << "every batch of the tenant";
  EXPECT_TRUE(newest_scope_reaches(protected_now()));

  // What is registered may be said again: that changes nothing.
  const auto registrations = custody("case_scope_registered").size();
  const auto again = give(document(registration(widest)));
  ASSERT_EQ(again.status, ToolStatus::ok) << again.out;
  EXPECT_FALSE(*again.document().find("result")->find("appended")->if_bool());
  EXPECT_EQ(custody("case_scope_registered").size(), registrations);
  expect_holds_as_placed();
  EXPECT_EQ(state_of(kTenantA), "ready");
}

TEST_F(AccessServiceTest, ANarrowerOrSwappedScopeIsTakenAndTheHoldKeepsWhatItHad) {
  hold_the_first_batch();
  const auto before = protected_now();
  const auto of_batch = ids_of(1);
  ASSERT_GE(of_batch.size(), 3U);
  const std::vector<std::function<void(access::CaseScope&)>> changes{
      // One source less, and one record less at either end of the range.
      [](auto& scope) { scope.source_ids = {"src-a"}; },
      [&](auto& scope) { scope.evidence_ranges.front().first_evidence_id = of_batch[1]; },
      [&](auto& scope) { scope.evidence_ranges.front().last_evidence_id = of_batch[1]; },
      // A time window that holds nothing of the case.
      [](auto& scope) { scope.ingest_until_utc = evidence::testing::utc("2020-01-01T00:00:00Z"); },
      // The source of the held records for one that has none, and other records for the held ones.
      [](auto& scope) { scope.source_ids = {"src-b", "src-c"}; },
      [this](auto& scope) {
        scope.evidence_ranges = {
            {.first_evidence_id = ids_of(2).front(), .last_evidence_id = ids_of(2).back()}};
      },
  };
  auto version = held_scope_.scope_version;
  for (std::size_t index = 0; index < changes.size(); ++index) {
    SCOPED_TRACE("change " + std::to_string(index));
    auto proposed = changed(changes[index]);
    proposed.scope_version = ++version;
    const auto taken = give(document(registration(proposed)));
    ASSERT_EQ(taken.status, ToolStatus::ok) << taken.out;
    EXPECT_TRUE(*taken.document().find("result")->find("appended")->if_bool());
    expect_holds_as_placed();
    EXPECT_TRUE(std::ranges::includes(protected_now(), before));
    EXPECT_EQ(state_of(kTenantA), "ready");
  }
}

TEST_F(AccessServiceTest, AClosedAndARevokedCaseIsReadByNobodyAndItsHoldKeepsWhatItHad) {
  hold_the_first_batch();
  const auto before = protected_now();
  auto closed = changed([](auto& scope) { scope.status = access::CaseStatus::closed; });
  ASSERT_EQ(give(document(registration(closed))).status, ToolStatus::ok);
  EXPECT_EQ(protected_now(), before);
  auto revoked = closed;
  revoked.scope_version += 1;
  revoked.status = access::CaseStatus::revoked;
  ASSERT_EQ(give(document(registration(revoked))).status, ToolStatus::ok);
  EXPECT_EQ(protected_now(), before);
  expect_holds_as_placed();

  // Nothing is read any more, and no version follows. The hold stays.
  EXPECT_EQ(list().status, ToolStatus::refused);
  auto after = held_scope_;
  after.scope_version = revoked.scope_version + 1;
  EXPECT_EQ(give(document(registration(after))).code(), "scope_revoked");
  EXPECT_EQ(protected_now(), before);
  expect_holds_as_placed();
  EXPECT_EQ(state_of(kTenantA), "ready");
}

// Two contents for one version number are a conflict, also when the second one only adds. That is
// the vault's rule for every case, and it takes nothing out of a hold: the conflict is recorded,
// no scope version is, and from then on the case is not read until the conflict is settled.
TEST_F(AccessServiceTest, AnAdditionUnderARegisteredNumberIsAConflictAsForEveryCase) {
  hold_the_first_batch();
  const auto before = protected_now();
  const auto registrations = custody("case_scope_registered").size();
  const auto same_number = changed([this](auto& scope) {
    scope.scope_version = held_scope_.scope_version;
    scope.source_ids = {"src-a", "src-b", "src-c"};
  });

  const auto refused = give(document(registration(same_number)));

  EXPECT_EQ(refused.code(), "scope_conflict") << refused.out;
  EXPECT_EQ(custody("case_scope_conflict").size(), 1U);
  EXPECT_EQ(custody("case_scope_registered").size(), registrations);
  expect_holds_as_placed();
  EXPECT_EQ(protected_now(), before);
  EXPECT_TRUE(newest_scope_reaches(before));
}

// A registration that settles a conflict says which of two contents counts. The service takes it
// for a case under hold as well, and the hold keeps what it had.
TEST_F(AccessServiceTest, AResolutionForACaseUnderHoldIsTakenAndTheHoldKeepsWhatItHad) {
  hold_the_first_batch();
  const auto before = protected_now();
  auto other = held_scope_;
  other.source_ids = {"src-a", "src-b", "src-c"};
  EXPECT_EQ(give(document(registration(other))).code(), "scope_conflict");
  const auto conflicts = custody("case_scope_conflict");
  ASSERT_EQ(conflicts.size(), 1U);
  auto settling = held_scope_;
  settling.scope_version = 4;
  settling.source_ids = {"src-b"};
  const auto resolution =
      JsonValue::object({{"conflict_id", text(*conflicts.front().find("details"), "conflict_id")},
                         {"superseded", nullptr},
                         {"decision_id", std::string(testing::kDecision)}});

  const auto taken = give(document(registration(settling, resolution)));

  EXPECT_EQ(taken.status, ToolStatus::ok) << taken.out;
  EXPECT_TRUE(std::ranges::includes(protected_now(), before));
  expect_holds_as_placed();
}

// A case without a hold is registered by the service as the command registers it, narrower too.
TEST_F(AccessServiceTest, WithoutAHoldAnyScopeVersionIsTakenAsBefore) {
  service_->start();
  auto wide = scope_of(testing::kCaseA, 2, {"src-a", "src-b"});
  ASSERT_EQ(give(document(registration(wide))).status, ToolStatus::ok);
  auto narrow = scope_of(testing::kCaseA, 3, {"src-b"});
  const auto taken = give(document(registration(narrow)));
  EXPECT_EQ(taken.status, ToolStatus::ok) << taken.out;
  EXPECT_TRUE(custody("hold_placed").empty());
}

// ---- A statement that is stopped halfway ------------------------------------------------------

TEST_F(AccessServiceTest, AStoppedRegistrationThroughTheServiceIsThereOrNot) {
  const auto request = document(registration(scope_of(testing::kCaseA, 2, {"src-a", "src-b"})));
  expect_made_whole_or_not_at_all(request,
                                  [this] { return custody("case_scope_registered").size() == 2; });
}

TEST_F(AccessServiceTest, AStoppedReportOfAnAccessThroughTheServiceIsThereOrNot) {
  const auto request = document(report_of(ids_of(1)));
  expect_made_whole_or_not_at_all(request, [this] {
    return std::ranges::any_of(custody("access"), [](const JsonValue& record) {
      return text(record, "phase") == "access_recorded";
    });
  });
}

TEST_F(AccessServiceTest, AStoppedOutcomeThroughTheServiceIsThereOrNot) {
  leave_an_attempt_open(700);
  const auto request = document(outcome_of(700));
  expect_made_whole_or_not_at_all(request, [this] {
    return std::ranges::any_of(custody("access"), [](const JsonValue& record) {
      return text(record, "phase") == "release_failed";
    });
  });
}

}  // namespace
}  // namespace agentforge::forensics
