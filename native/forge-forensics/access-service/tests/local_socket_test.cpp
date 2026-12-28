// The local socket itself, the client of forge-accessd against a server that misbehaves, and the
// whole program against a vault on disk.

#include <algorithm>
#include <array>
#include <atomic>
#include <chrono>
#include <cstddef>
#include <cstdint>
#include <filesystem>
#include <fstream>
#include <functional>
#include <future>
#include <memory>
#include <mutex>
#include <optional>
#include <set>
#include <span>
#include <sstream>
#include <string>
#include <string_view>
#include <thread>
#include <utility>
#include <vector>

#include <gtest/gtest.h>

#include "access_frame.hpp"
#include "accessd_tool.hpp"
#include "agentforge/evidence/access/access_request.hpp"
#include "agentforge/evidence/access/case_scope.hpp"
#include "agentforge/evidence/canonical.hpp"
#include "agentforge/evidence/encoding.hpp"
#include "agentforge/evidence/json.hpp"
#include "agentforge/evidence/keys.hpp"
#include "agentforge/evidence/testing.hpp"
#include "agentforge/forensics/access.hpp"
#include "agentforge/forensics/access_door.hpp"
#include "agentforge/forensics/ingestor.hpp"
#include "agentforge/forensics/recovery.hpp"
#include "agentforge/forensics/retention.hpp"
#include "evidence_tool.hpp"
#include "local_channel.hpp"
#include "opened_vault.hpp"
#include "simulated_source.hpp"
#include "support.hpp"
#include "temporary_directory.hpp"

namespace agentforge::forensics {
namespace {

namespace access = evidence::access;
namespace fs = std::filesystem;
using evidence::JsonValue;
using testing::because;
using testing::kTenantA;
using testing::TemporaryDirectory;
using testing::why;
using Clock = std::chrono::steady_clock;

[[nodiscard]] Clock::time_point soon() { return Clock::now() + std::chrono::seconds(5); }
[[nodiscard]] ByteView bytes_of(std::string_view text) {
  // NOLINTNEXTLINE(cppcoreguidelines-pro-type-reinterpret-cast): the bytes of a string.
  return {reinterpret_cast<const std::uint8_t*>(text.data()), text.size()};
}
[[nodiscard]] std::string text_of(const Bytes& bytes) { return {bytes.begin(), bytes.end()}; }

// ---- The socket -------------------------------------------------------------------------------

TEST(LocalSocketTest, TwoEndsExchangeBytesAndTheListenerLearnsWhoCalls) {
  const TemporaryDirectory directory;
  const auto path = directory.at("a.sock");
  const auto listener = listen_local(path);
  ASSERT_TRUE(listener) << why(listener);
  // Only this user can open the socket file.
  EXPECT_EQ(fs::status(path).permissions() & fs::perms::mask,
            fs::perms::owner_read | fs::perms::owner_write);
  const auto nobody = listener.value()->accept(std::chrono::milliseconds(20));
  ASSERT_TRUE(nobody);
  EXPECT_EQ(nobody.value(), nullptr);

  const auto caller = connect_local(path);
  ASSERT_TRUE(caller) << why(caller);
  const auto accepted = listener.value()->accept(std::chrono::milliseconds(2'000));
  ASSERT_TRUE(accepted) << why(accepted);
  ASSERT_NE(accepted.value(), nullptr);
  const auto peer = accepted.value()->peer_user();
  ASSERT_TRUE(peer) << why(peer);
  EXPECT_EQ(peer.value(), process_user());

  // More than a socket's buffer holds, so that the writer has to wait for the reader.
  const std::string large(900'000, 'e');
  std::thread writes([&] { EXPECT_TRUE(caller.value()->write_all(bytes_of(large), soon())); });
  Bytes arrived(large.size());
  EXPECT_TRUE(accepted.value()->read_exact(arrived, soon()));
  writes.join();
  EXPECT_EQ(text_of(arrived), large);

  ASSERT_TRUE(accepted.value()->write_all(bytes_of("back"), soon()));
  Bytes back(4);
  ASSERT_TRUE(caller.value()->read_exact(back, soon()));
  EXPECT_EQ(text_of(back), "back");
}

TEST(LocalSocketTest, WhatDoesNotArriveInTimeAndAnEndThatIsGoneAreErrors) {
  const TemporaryDirectory directory;
  const auto path = directory.at("a.sock");
  const auto listener = listen_local(path);
  ASSERT_TRUE(listener) << why(listener);
  auto caller = connect_local(path);
  ASSERT_TRUE(caller) << why(caller);
  auto accepted = listener.value()->accept(std::chrono::milliseconds(2'000));
  ASSERT_TRUE(accepted && accepted.value() != nullptr);

  Bytes one(1);
  const auto late = accepted.value()->read_exact(one, Clock::now() + std::chrono::milliseconds(50));
  ASSERT_FALSE(late);
  EXPECT_EQ(late.error().code, VaultErrorCode::lock_timeout);

  caller.value().reset();
  const auto gone = accepted.value()->read_exact(one, soon());
  ASSERT_FALSE(gone);
  EXPECT_EQ(gone.error().code, VaultErrorCode::io_error);
  // Writing to an end that is gone is an error and not a signal that ends the process.
  const std::string much(200'000, 'x');
  EXPECT_FALSE(accepted.value()->write_all(bytes_of(much), soon()));
}

// macOS sets no option on a connection whose caller has left already. That is this caller's matter
// alone: the listener stays, and takes the next one.
TEST(LocalSocketTest, ACallerThatLeftBeforeItWasTakenIsNotTheEndOfTheListener) {
  const TemporaryDirectory directory;
  const auto path = directory.at("a.sock");
  const auto listener = listen_local(path);
  ASSERT_TRUE(listener) << why(listener);
  {
    const auto left = connect_local(path);
    ASSERT_TRUE(left) << why(left);
  }
  const auto stayed = connect_local(path);
  ASSERT_TRUE(stayed) << why(stayed);
  ASSERT_TRUE(stayed.value()->write_all(bytes_of("x"), soon()));

  // Linux hands out the one that left, and reading from it finds its end.
  Bytes one(1);
  bool taken = false;
  for (int turn = 0; turn < 2 && !taken; ++turn) {
    const auto accepted = listener.value()->accept(std::chrono::milliseconds(2'000));
    ASSERT_TRUE(accepted) << why(accepted);
    taken = accepted.value() != nullptr && accepted.value()->read_exact(one, soon());
  }

  EXPECT_TRUE(taken);
  EXPECT_EQ(text_of(one), "x");
}

TEST(LocalSocketTest, OneServiceForOnePathAndAnOldSocketIsReplaced) {
  const TemporaryDirectory directory;
  const auto path = directory.at("a.sock");
  {
    const auto first = listen_local(path);
    ASSERT_TRUE(first) << why(first);
    const auto second = listen_local(path);
    ASSERT_FALSE(second);
    EXPECT_EQ(second.error().code, VaultErrorCode::already_exists);
    EXPECT_TRUE(connect_local(path)) << "the first one still listens";
  }
  // A listener that ends takes its socket with it.
  EXPECT_FALSE(fs::exists(path));
  const auto nothing = connect_local(path);
  ASSERT_FALSE(nothing);
  EXPECT_EQ(nothing.error().code, VaultErrorCode::not_found);

  const auto again = listen_local(path);
  ASSERT_TRUE(again) << why(again);
  EXPECT_TRUE(connect_local(path));
}

TEST(LocalSocketTest, APlaceThatOthersCanReachIsRefused) {
  const TemporaryDirectory directory;
  const auto open_to_others = directory.at("shared");
  fs::create_directory(open_to_others);
  fs::permissions(open_to_others,
                  fs::perms::owner_all | fs::perms::group_read | fs::perms::group_exec);
  const auto refused = listen_local(open_to_others + "/a.sock");
  ASSERT_FALSE(refused);
  EXPECT_EQ(refused.error().code, VaultErrorCode::unsafe_path);

  const auto missing = listen_local(directory.at("none") + "/a.sock");
  ASSERT_FALSE(missing);
  EXPECT_EQ(missing.error().code, VaultErrorCode::not_found);

  for (const std::string& path :
       {std::string("relative.sock"), std::string(), directory.at(std::string(200, 'n'))}) {
    const auto wrong = listen_local(path);
    ASSERT_FALSE(wrong) << path;
    EXPECT_EQ(wrong.error().code, VaultErrorCode::invalid_argument) << path;
    EXPECT_FALSE(connect_local(path)) << path;
  }

  // Something else at the path is not replaced.
  const auto taken = directory.at("taken");
  fs::create_directory(taken);
  const auto not_a_socket = listen_local(taken);
  ASSERT_FALSE(not_a_socket);
  EXPECT_EQ(not_a_socket.error().code, VaultErrorCode::unsafe_path);
  EXPECT_TRUE(fs::is_directory(taken));
}

// ---- The client -------------------------------------------------------------------------------

/// One run of `forge-accessd call` or `status`.
struct Called {
  ToolStatus status = ToolStatus::internal;
  std::string out;
  std::string err;
};

[[nodiscard]] Called call(const std::string& socket, FrameKind kind, const std::string& input = "",
                          std::chrono::seconds wait = std::chrono::seconds(10)) {
  std::istringstream in(input);
  std::ostringstream out;
  std::ostringstream err;
  Called called;
  called.status = call_accessd(socket, kind, wait, connect_local, in, out, err);
  called.out = out.str();
  called.err = err.str();
  return called;
}

/// A server that reads one request and answers with the bytes it was given, then hangs up.
class ScriptedServer {
 public:
  ScriptedServer(const std::string& path, Bytes reply) : reply_(std::move(reply)) {
    auto listener = listen_local(path);
    EXPECT_TRUE(listener) << why(listener);
    listener_ = std::move(listener).value();
    thread_ = std::thread([this] {
      auto caller = listener_->accept(std::chrono::milliseconds(5'000));
      if (!caller || caller.value() == nullptr) {
        return;
      }
      std::array<std::uint8_t, kRequestHeaderBytes> head{};
      if (!caller.value()->read_exact(head, soon())) {
        return;
      }
      const auto header = decode_request_header(head);
      if (!header) {
        return;
      }
      Bytes body(header.value().length);
      if (!caller.value()->read_exact(body, soon())) {
        return;
      }
      kind_ = header.value().kind;
      request_ = text_of(body);
      static_cast<void>(caller.value()->write_all(reply_, soon()));
    });
  }
  ScriptedServer(const ScriptedServer&) = delete;
  ScriptedServer& operator=(const ScriptedServer&) = delete;
  ScriptedServer(ScriptedServer&&) = delete;
  ScriptedServer& operator=(ScriptedServer&&) = delete;
  ~ScriptedServer() { wait(); }

  /// Until the server has answered and hung up.
  void wait() {
    if (thread_.joinable()) {
      thread_.join();
    }
  }
  /// After wait().
  [[nodiscard]] const std::string& request() const { return request_; }
  [[nodiscard]] FrameKind kind() const { return kind_; }

 private:
  Bytes reply_;
  std::unique_ptr<LocalListener> listener_;
  std::thread thread_;
  std::string request_;
  FrameKind kind_ = FrameKind::status;
};

[[nodiscard]] Bytes reply_of(std::string_view document, std::optional<std::uint8_t> status) {
  auto reply = encode_reply_header(document.size());
  reply.insert(reply.end(), document.begin(), document.end());
  if (status.has_value()) {
    reply.push_back(*status);
  }
  return reply;
}

TEST(AccessdCallTest, TheDocumentAndTheStatusComeBackAsTheServiceGaveThem) {
  const TemporaryDirectory directory;
  const auto path = directory.at("a.sock");
  for (const auto status :
       {ToolStatus::ok, ToolStatus::refused, ToolStatus::vault, ToolStatus::internal}) {
    ScriptedServer server(path, reply_of("{\"a\":1}\n", static_cast<std::uint8_t>(status)));
    const auto called = call(path, FrameKind::access, "the request");
    server.wait();
    EXPECT_EQ(called.status, status);
    EXPECT_EQ(called.out, "{\"a\":1}\n");
    EXPECT_EQ(server.request(), "the request");
    EXPECT_EQ(server.kind(), FrameKind::access);
  }
  ScriptedServer server(path, reply_of("{}\n", 0));
  const auto asked = call(path, FrameKind::status, "ignored");
  server.wait();
  EXPECT_EQ(asked.status, ToolStatus::ok);
  EXPECT_EQ(server.request(), "") << "a question about the state carries no document";
  EXPECT_EQ(server.kind(), FrameKind::status);
}

TEST(AccessdCallTest, AReplyThatDidNotArriveWholeGivesNothingAndSaysSo) {
  const TemporaryDirectory directory;
  const auto path = directory.at("a.sock");
  const std::string document = "{\"evidence\":\"evd_x\"}\n";
  auto cut_in_document = reply_of(document, std::nullopt);
  cut_in_document.resize(cut_in_document.size() - 5);
  auto not_a_reply = reply_of(document, 0);
  not_a_reply[0] = 'X';
  auto too_long = encode_reply_header((std::size_t{1} << 20U) + 1);
  const std::vector<Bytes> replies{
      {},                                // Hangs up at once.
      reply_of(document, std::nullopt),  // The status never came: the vault did not finish.
      cut_in_document,
      not_a_reply,
      too_long,
      reply_of(document, 1),  // The vault says itself that the release is unfinished.
      reply_of(document, 2),  // Not a status of a reply.
      reply_of(document, 77),
  };
  for (const auto& reply : replies) {
    ScriptedServer server(path, reply);
    const auto called = call(path, FrameKind::access, "the request");
    server.wait();
    EXPECT_EQ(called.status, ToolStatus::release_unfinished);
    EXPECT_EQ(called.out, "") << "a document without its status is not passed on";
    EXPECT_NE(called.err, "");
  }
}

TEST(AccessdCallTest, WhereNothingListensIsAMatterOfConfiguration) {
  const TemporaryDirectory directory;
  const auto called = call(directory.at("none.sock"), FrameKind::access, "the request");
  EXPECT_EQ(called.status, ToolStatus::usage);
  EXPECT_EQ(called.out, "");
  EXPECT_NE(called.err, "");
}

// ---- The arguments ----------------------------------------------------------------------------

[[nodiscard]] VaultResult<AccessdOptions> parsed(const std::vector<std::string>& arguments) {
  const std::vector<std::string_view> given(arguments.begin(), arguments.end());
  return parse_accessd_serve(given, 501);
}

TEST(AccessdArgumentsTest, TheDefaultsAreTheDocumentedOnes) {
  const auto options = parsed({"--root", "/v", "--socket", "/s/a.sock"});
  ASSERT_TRUE(options) << why(options);
  EXPECT_EQ(options.value().root, "/v");
  EXPECT_EQ(options.value().socket, "/s/a.sock");
  EXPECT_EQ(options.value().allowed_user, 501U);
  EXPECT_EQ(options.value().service.time_limit_seconds, 6);
  EXPECT_EQ(options.value().service.verify_every, std::chrono::seconds(86'400));
  EXPECT_EQ(options.value().queue, 16U);
  EXPECT_EQ(options.value().run_for, std::chrono::seconds(0));
  EXPECT_TRUE(options.value().service.serve_statements);
  EXPECT_FALSE(options.value().service.call_times);
}

TEST(AccessdArgumentsTest, AValueOutsideItsRangeIsRefusedAndNeverAdjusted) {
  EXPECT_FALSE(parsed({"--socket", "/s/a.sock"}));
  EXPECT_FALSE(parsed({"--root", "/v"}));
  EXPECT_FALSE(parsed({"--root", "/v", "--socket", "/s/a.sock", "extra"}));
  EXPECT_FALSE(parsed({"--root", "/v", "--socket", "/s/a.sock", "--port", "8443"}))
      << "there is no network port to give";
  for (const std::string value : {"0", "31", "-1", "6.5", "six"}) {
    EXPECT_FALSE(parsed({"--root", "/v", "--socket", "/s/a.sock", "--time-limit-seconds", value}))
        << value;
  }
  EXPECT_FALSE(parsed({"--root", "/v", "--socket", "/s/a.sock", "--queue", "0"}));
  EXPECT_FALSE(parsed({"--root", "/v", "--socket", "/s/a.sock", "--queue", "1025"}));
  const auto set =
      parsed({"--root", "/v", "--socket", "/s/a.sock", "--time-limit-seconds", "30", "--allow-user",
              "0", "--verify-every-seconds", "0", "--queue", "1", "--run-seconds", "5"});
  ASSERT_TRUE(set) << why(set);
  EXPECT_EQ(set.value().service.time_limit_seconds, 30);
  EXPECT_EQ(set.value().allowed_user, 0U);
  EXPECT_EQ(set.value().service.verify_every, std::chrono::seconds(0));
  EXPECT_EQ(set.value().queue, 1U);
  EXPECT_EQ(set.value().run_for, std::chrono::seconds(5));
  const auto more =
      parsed({"--root", "/v", "--socket", "/s/a.sock", "--reads-only", "--call-times"});
  ASSERT_TRUE(more) << why(more);
  EXPECT_FALSE(more.value().service.serve_statements);
  EXPECT_TRUE(more.value().service.call_times);
}

// ---- The program ------------------------------------------------------------------------------

constexpr std::string_view kCase = "case_01j0000000e008000000000001";
constexpr std::string_view kService = "svc_01j0000000e008000000000001";

/// Who the operating system says the next caller is.
enum class Peer : std::uint8_t { as_it_is, another_user, not_known };

/// Something that a test does once, on the service's thread, right before the service writes its
/// first byte to the next caller. Set before that caller connects.
class BeforeTheAnswer {
 public:
  void set(std::function<void()> then) {
    const std::scoped_lock guard(mutex_);
    then_ = std::move(then);
  }
  [[nodiscard]] std::function<void()> take() {
    const std::scoped_lock guard(mutex_);
    return std::exchange(then_, {});
  }

 private:
  std::mutex mutex_;
  std::function<void()> then_;
};

/// A caller at the real socket. Only the answer to who it is can be another one.
class NamedConnection final : public LocalConnection {
 public:
  NamedConnection(std::unique_ptr<LocalConnection> real, Peer peer,
                  std::function<void()> before_the_answer)
      : real_(std::move(real)), peer_(peer), before_the_answer_(std::move(before_the_answer)) {}

  [[nodiscard]] VaultResult<std::uint32_t> peer_user() override {
    switch (peer_) {
      case Peer::another_user:
        return VaultResult<std::uint32_t>::success(process_user() + 1);
      case Peer::not_known:
        return vault_fail<std::uint32_t>(VaultErrorCode::io_error, "the system does not say");
      case Peer::as_it_is:
        break;
    }
    return real_->peer_user();
  }
  [[nodiscard]] VaultResult<void> read_exact(std::span<std::uint8_t> into, Time until) override {
    return real_->read_exact(into, until);
  }
  [[nodiscard]] VaultResult<void> write_all(ByteView bytes, Time until) override {
    if (const auto then = std::exchange(before_the_answer_, {}); then) {
      then();
    }
    return real_->write_all(bytes, until);
  }

 private:
  std::unique_ptr<LocalConnection> real_;
  Peer peer_;
  std::function<void()> before_the_answer_;
};

/// The real socket. `next` says who the next caller is, and those after it are who they are.
class NamingListener final : public LocalListener {
 public:
  NamingListener(std::unique_ptr<LocalListener> real, std::atomic<Peer>& next,
                 BeforeTheAnswer& before_the_answer)
      : real_(std::move(real)), next_(&next), before_the_answer_(&before_the_answer) {}

  [[nodiscard]] VaultResult<std::unique_ptr<LocalConnection>> accept(
      std::chrono::milliseconds wait) override {
    auto accepted = real_->accept(wait);
    if (!accepted || accepted.value() == nullptr) {
      return accepted;
    }
    return VaultResult<std::unique_ptr<LocalConnection>>::success(std::make_unique<NamedConnection>(
        std::move(accepted).value(), next_->exchange(Peer::as_it_is), before_the_answer_->take()));
  }

 private:
  std::unique_ptr<LocalListener> real_;
  std::atomic<Peer>* next_;
  BeforeTheAnswer* before_the_answer_;
};

/// A vault on disk that was filled in March, and the program in front of it today: the service
/// reads the system's clock, so what a caller signs is signed now.
class AccessdProgramTest : public ::testing::Test {
 protected:
  void SetUp() override {
    fs::create_directory(scratch_.at("run"));
    fs::permissions(scratch_.at("run"), fs::perms::owner_all);
    scope_.tenant_id = kTenantA;
    scope_.case_id = kCase;
    scope_.scope_version = 1;
    scope_.purpose = "incident_investigation";
    scope_.source_ids = {"src-a"};

    testing::TestSources then;
    const auto files = make_posix_file_system(SyncMode::process_crash_only);
    auto request = testing::init_request();
    request.root = scratch_.at("vault");
    request.config.keystore_directory = scratch_.at("keys");
    request.config.anchor_directory = scratch_.at("anchors");
    request.config.sync_mode = SyncMode::process_crash_only;
    const auto made = init_vault(*files, request, then.get());
    ASSERT_TRUE(made) << why(made);
    auto opened = recover_vault(*files, scratch_.at("vault"), then.get(), testing::test_tool());
    ASSERT_TRUE(opened) << why(opened);
    auto& vault = *opened.value().vault;
    auto collector = testing::enrollment_request(kTenantA, "col-1", "key-1");
    collector.source_ids.emplace_back("col-1");
    const auto enrolled = enroll_collector(vault, collector, vault.tool_user(), because("a test"));
    ASSERT_TRUE(enrolled) << why(enrolled);
    const auto service = enroll_service(vault,
                                        {.service_id = std::string(kService),
                                         .signing_keys = {key().public_key().value()},
                                         .valid_until_utc = std::nullopt,
                                         .test_keys = true},
                                        vault.tool_user(), because("a test"));
    ASSERT_TRUE(service) << why(service);
    auto ingestor = Ingestor::open(vault, {});
    ASSERT_TRUE(ingestor) << why(ingestor);
    testing::SimulatedSource source;
    source.produce(5);
    const auto stored = ingestor.value()->ingest(source.submitter(), source.batch(1, 3, 1));
    ASSERT_TRUE(stored) << why(stored);
    ASSERT_EQ(stored.value().status, IngestStatus::accepted) << stored.value().detail;
    const auto registration = receive_request(
        vault, signed_request(then.clock.now_utc(), "case_scope.register",
                              JsonValue::object({{"case_scope", access::case_scope_to_json(scope_)},
                                                 {"resolution", nullptr}})));
    ASSERT_TRUE(registration.call.has_value());
    const auto registered =
        EvidenceAccess(*ingestor.value()->store(kTenantA), {}).serve(*registration.call);
    ASSERT_FALSE(registered.refusal.has_value()) << registered.refusal->detail;

    options_.root = scratch_.at("vault");
    options_.socket = scratch_.at("run") + "/a.sock";
    options_.allowed_user = process_user();
    options_.upkeep_every = std::chrono::milliseconds(100);
  }
  void TearDown() override { stop(); }

  [[nodiscard]] static evidence::Ed25519PrivateKey key() {
    return evidence::testing::test_key("control-plane-a");
  }
  [[nodiscard]] std::string signed_request(evidence::UtcTime now, const std::string& operation,
                                           JsonValue query) {
    ++requests_;
    access::AccessRequest request;
    request.audience = "test-vault";
    request.service_id = kService;
    request.operation = operation;
    request.tenant_id = scope_.tenant_id;
    request.case_id = scope_.case_id;
    request.scope_version = scope_.scope_version;
    request.scope_digest = access::case_scope_digest(scope_).value();
    request.principal = {.type = access::PrincipalType::service,
                         .id = std::string(kService),
                         .session_ref = std::nullopt,
                         .client_id = "forge-control-plane",
                         .auth_time_utc = std::nullopt,
                         .mfa = std::nullopt};
    request.decision = {.decision_id = "pdc_01j0000000e008000000000001",
                        .policy_version = "policy-1",
                        .approval_id = std::nullopt};
    request.purpose = scope_.purpose;
    request.correlation_id = testing_id("req");
    request.access_id = testing_id("acc");
    request.idempotency_key = "key-" + std::to_string(requests_);
    request.attempt = 1;
    request.query_hash = access::access_query_hash(query).value();
    request.query = std::move(query);
    request.issued_at_utc = now;
    request.expires_at_utc = evidence::add_seconds(now, 10);
    evidence::Bytes nonce(16);
    EXPECT_TRUE(nonces_.fill(nonce));
    request.nonce = evidence::to_base64url(nonce);
    request.key_id = evidence::derive_key_id("ed25519", key().public_key().value()).value();
    request.alg = "ed25519";
    const auto signed_one = access::sign_access_request(std::move(request), key());
    EXPECT_TRUE(signed_one);
    return evidence::canonicalize(access::signed_access_request_to_json(signed_one.value()))
        .value();
  }
  [[nodiscard]] std::string testing_id(std::string_view prefix) const {
    const auto digits = std::to_string(requests_);
    return std::string(prefix) + "_01j0000000e008" + std::string(12 - digits.size(), '0') + digits;
  }
  [[nodiscard]] std::string listing() {
    evidence::SystemClock clock;
    return signed_request(clock.now_utc(), "evidence.list",
                          JsonValue::object({{"limit", 100},
                                             {"cursor", nullptr},
                                             {"source_ids", nullptr},
                                             {"event_types", nullptr},
                                             {"ingest_from_utc", nullptr},
                                             {"ingest_until_utc", nullptr}}));
  }

  void start() {
    stop_.store(false);
    server_ = std::thread([this] {
      const auto listen = [this](const std::string& path) {
        auto real = listen_local(path);
        return real ? VaultResult<std::unique_ptr<LocalListener>>::success(
                          std::make_unique<NamingListener>(std::move(real).value(), next_caller_,
                                                           before_the_answer_))
                    : std::move(real);
      };
      exit_status_ = run_accessd(options_, listen, stop_, log_, complaints_);
    });
  }
  /// The lock of another program, with nobody else in the way.
  [[nodiscard]] static std::unique_ptr<FileLock> lock_of_another(const std::string& path) {
    const auto files = make_posix_file_system(SyncMode::process_crash_only);
    auto held = files->lock(path, std::chrono::milliseconds(1'000), "a test");
    EXPECT_TRUE(held) << why(held);
    return held ? std::move(held).value() : nullptr;
  }
  /// One listing, and how long its caller waited for the answer.
  [[nodiscard]] std::pair<Called, Clock::duration> timed_listing() {
    const auto question = listing();
    const auto began = Clock::now();
    auto called = call(options_.socket, FrameKind::access, question);
    return {std::move(called), Clock::now() - began};
  }
  /// Ends the program and waits for it. Its log may be read afterwards.
  void stop() {
    stop_.store(true);
    if (server_.joinable()) {
      server_.join();
    }
  }
  /// What the vault on disk says about the case, read by a program of its own while the service
  /// does not run.
  struct OnDisk {
    /// The batches under a hold of the case.
    std::set<std::string> held;
    std::size_t holds_in_force = 0;
    std::size_t holds = 0;
    std::size_t scope_versions = 0;
    bool in_conflict = false;
    /// Is the newest version of the scope a revocation?
    bool revoked = false;
  };
  [[nodiscard]] OnDisk on_disk(bool place_a_hold = false) const {
    OnDisk found;
    const auto files = make_posix_file_system(SyncMode::process_crash_only);
    SystemSources now;
    auto reopened = recover_vault(*files, scratch_.at("vault"), now.get(), testing::test_tool());
    EXPECT_TRUE(reopened) << why(reopened);
    if (!reopened) {
      return found;
    }
    auto& vault = *reopened.value().vault;
    const auto opened = TenantStore::open(vault, std::string(kTenantA));
    EXPECT_TRUE(opened) << why(opened);
    if (!opened) {
      return found;
    }
    auto& store = *opened.value();
    if (place_a_hold) {
      const auto placed = place_hold(store, std::string(kCase), "a test", vault.tool_user());
      EXPECT_TRUE(placed) << why(placed);
    }
    const auto& custody = store.custody().state();
    const auto* registered = custody.find_case(kCase);
    EXPECT_NE(registered, nullptr);
    if (registered == nullptr) {
      return found;
    }
    evidence::SystemClock clock;
    for (const auto& batch : store.ledger().state().batches()) {
      if (!retention_of(store, batch, clock.now_utc(), kCase).hold_custody_ids.empty()) {
        found.held.insert(batch.batch_id);
      }
    }
    for (const auto& hold : custody.holds()) {
      ++found.holds;
      found.holds_in_force += hold.released ? 0 : 1;
    }
    found.scope_versions = registered->versions.size();
    found.in_conflict = registered->conflict.has_value();
    found.revoked = registered->versions.back().scope.status == access::CaseStatus::revoked;
    return found;
  }
  /// How each phase of this access is on the tenant's custody ledger, read from its files after the
  /// service has ended.
  [[nodiscard]] std::vector<std::pair<std::string, std::string>> phases_of(
      const std::string& access_id) const {
    std::set<std::string> segments;
    for (const auto& file : fs::recursive_directory_iterator(scratch_.at("vault/tenants/") +
                                                             std::string(kTenantA) + "/custody")) {
      if (file.is_regular_file()) {
        segments.insert(file.path().string());
      }
    }
    std::vector<std::pair<std::string, std::string>> found;
    for (const auto& segment : segments) {
      std::ifstream lines(segment);
      for (std::string line; std::getline(lines, line);) {
        const auto entry = evidence::parse_json(line);
        EXPECT_TRUE(entry) << line;
        if (entry && text(entry.value(), "body.access.access_id") == access_id) {
          found.emplace_back(text(entry.value(), "body.phase"),
                             text(entry.value(), "body.outcome_code"));
        }
      }
    }
    return found;
  }
  /// Two requests that two callers send at the same time.
  [[nodiscard]] std::array<Called, 2> at_once(const std::string& one,
                                              const std::string& other) const {
    std::array<Called, 2> answers;
    std::thread first([&] { answers[0] = call(options_.socket, FrameKind::access, one); });
    answers[1] = call(options_.socket, FrameKind::access, other);
    first.join();
    return answers;
  }
  [[nodiscard]] static bool appended(const Called& called) {
    const auto parsed = document(called);
    const auto* result = parsed.find("result");
    const auto* flag = result == nullptr || result->is_null() ? nullptr : result->find("appended");
    return flag != nullptr && flag->if_bool() != nullptr && *flag->if_bool();
  }
  [[nodiscard]] static std::string now_utc() {
    evidence::SystemClock clock;
    return evidence::format_utc(clock.now_utc());
  }
  /// Asks for the state until the program serves, or for ten seconds.
  [[nodiscard]] bool serves() const { return answers_with(ToolStatus::ok); }
  [[nodiscard]] bool answers_with(ToolStatus wanted) const {
    const auto until = Clock::now() + std::chrono::seconds(10);
    while (Clock::now() < until) {
      if (call(options_.socket, FrameKind::status).status == wanted) {
        return true;
      }
      std::this_thread::sleep_for(std::chrono::milliseconds(20));
    }
    return false;
  }
  [[nodiscard]] static JsonValue document(const Called& called) {
    EXPECT_FALSE(called.out.empty()) << called.err;
    EXPECT_EQ(std::ranges::count(called.out, '\n'), 1);
    auto parsed = evidence::parse_json(
        std::string_view(called.out).substr(0, called.out.empty() ? 0 : called.out.size() - 1));
    EXPECT_TRUE(parsed) << called.out;
    return parsed ? std::move(parsed).value() : JsonValue();
  }
  [[nodiscard]] static std::string text(const JsonValue& value, std::string_view path) {
    const auto* at = &value;
    for (std::size_t start = 0; at != nullptr && start <= path.size();) {
      const auto end = std::min(path.find('.', start), path.size());
      at = at->find(path.substr(start, end - start));
      start = end + 1;
    }
    const auto* found = at == nullptr ? nullptr : at->if_string();
    return found == nullptr ? "" : *found;
  }

  TemporaryDirectory scratch_;
  access::CaseScope scope_;
  AccessdOptions options_;
  std::atomic<bool> stop_{false};
  std::atomic<Peer> next_caller_{Peer::as_it_is};
  BeforeTheAnswer before_the_answer_;
  std::thread server_;
  int exit_status_ = -1;
  std::ostringstream log_;
  std::ostringstream complaints_;
  int requests_ = 0;
  evidence::testing::DeterministicRandom nonces_{"program nonces"};
};

TEST_F(AccessdProgramTest, ASignedRequestOverTheSocketIsServedOnce) {
  start();
  ASSERT_TRUE(serves()) << complaints_.str();

  const auto state = call(options_.socket, FrameKind::status);
  EXPECT_EQ(text(document(state), "state"), "ready");
  EXPECT_EQ(text(document(state), "serves"), "reads_and_statements");

  const auto question = listing();
  const auto answer = call(options_.socket, FrameKind::access, question);
  ASSERT_EQ(answer.status, ToolStatus::ok) << answer.out << answer.err;
  const auto served = document(answer);
  EXPECT_EQ(text(served, "status"), "served");
  EXPECT_EQ(served.find("result")->find("items")->if_array()->size(), 3U);

  const auto again = call(options_.socket, FrameKind::access, question);
  EXPECT_EQ(again.status, ToolStatus::refused);
  EXPECT_EQ(text(document(again), "error.code"), "request_replayed");

  const auto nonsense = call(options_.socket, FrameKind::access, "not a request");
  EXPECT_EQ(nonsense.status, ToolStatus::refused);
  EXPECT_EQ(text(document(nonsense), "error.code"), "request_invalid");

  const auto too_large =
      call(options_.socket, FrameKind::access, std::string(kMaxRequestBytes + 1, 'x'));
  EXPECT_EQ(too_large.status, ToolStatus::refused);
  EXPECT_EQ(text(document(too_large), "error.code"), "request_invalid");

  // A second program on the same socket is refused, and the first one goes on.
  std::ostringstream out;
  std::ostringstream err;
  const std::atomic<bool> never{false};
  EXPECT_EQ(run_accessd(options_, listen_local, never, out, err), 4) << err.str();
  EXPECT_EQ(call(options_.socket, FrameKind::access, listing()).status, ToolStatus::ok);

  stop();
  EXPECT_EQ(exit_status_, 0) << complaints_.str();
  EXPECT_FALSE(fs::exists(options_.socket));
  for (const std::string_view event : {"listening", "verified", "ready", "stopped"}) {
    EXPECT_NE(log_.str().find("\"event\":\"" + std::string(event) + "\""), std::string::npos)
        << event;
  }
  EXPECT_EQ(log_.str().find("evd_"), std::string::npos) << "the log holds no evidence";
  // The vault is as a program that opens it for one call finds it: whole.
  const auto files = make_posix_file_system(SyncMode::process_crash_only);
  SystemSources now;
  auto reopened = recover_vault(*files, scratch_.at("vault"), now.get(), testing::test_tool());
  ASSERT_TRUE(reopened) << why(reopened);
  const auto store = TenantStore::open(*reopened.value().vault, std::string(kTenantA));
  ASSERT_TRUE(store) << why(store);
}

// How long a request is, its header says. One that is too long is refused by that alone: the
// service neither waits for the rest nor makes room for it.
TEST_F(AccessdProgramTest, ARequestThatIsTooLongIsRefusedByItsHeader) {
  start();
  ASSERT_TRUE(serves()) << complaints_.str();
  const auto whole = encode_request(FrameKind::access, std::string(kMaxRequestBytes + 1, 'x'));
  const auto connected = connect_local(options_.socket);
  ASSERT_TRUE(connected) << why(connected);
  auto& connection = *connected.value();

  ASSERT_TRUE(connection.write_all(ByteView(whole).first(kRequestHeaderBytes), soon()));

  Bytes head(kReplyHeaderBytes);
  ASSERT_TRUE(connection.read_exact(head, soon())) << "it waited for a request it cannot take";
  const auto length = decode_reply_header(head);
  ASSERT_TRUE(length) << why(length);
  ASSERT_GT(length.value(), 0U);
  Bytes answer(length.value());
  ASSERT_TRUE(connection.read_exact(answer, soon()));
  const auto refusal = evidence::parse_json(text_of(answer).substr(0, answer.size() - 1));
  ASSERT_TRUE(refusal) << text_of(answer);
  EXPECT_EQ(text(refusal.value(), "error.code"), "request_invalid");
  Bytes status(1);
  ASSERT_TRUE(connection.read_exact(status, soon()));
  EXPECT_EQ(status.front(), static_cast<std::uint8_t>(ToolStatus::refused));

  EXPECT_EQ(call(options_.socket, FrameKind::access, listing()).status, ToolStatus::ok);
}

// The service and the command that opens the vault for one call answer alike: the same documents,
// apart from what is new for every call, and the same exit status.
TEST_F(AccessdProgramTest, TheServiceAnswersAsTheCommandForOneCallDoes) {
  start();
  ASSERT_TRUE(serves()) << complaints_.str();
  evidence::SystemClock clock;
  const auto get = [&](const std::string& evidence_id) {
    return signed_request(clock.now_utc(), "evidence.get",
                          JsonValue::object({{"evidence_id", evidence_id}}));
  };
  const auto first_id = [&] {
    const auto all = document(call(options_.socket, FrameKind::access, listing()));
    return text(all.find("result")->find("items")->if_array()->front(), "envelope.evidence_id");
  }();
  ASSERT_FALSE(first_id.empty());
  const auto old = [&] {
    auto a_minute_ago = clock.now_utc();
    a_minute_ago.seconds -= 60;
    return signed_request(a_minute_ago, "evidence.get",
                          JsonValue::object({{"evidence_id", first_id}}));
  };
  const auto of_an_unknown_version = [&] {
    const auto kept = scope_;
    scope_.scope_version = 9;
    auto signed_one = listing();
    scope_ = kept;
    return signed_one;
  };
  const auto of_an_unknown_tenant = [&] {
    const auto kept = scope_;
    scope_.tenant_id = "tnt_01j0000000e008000000000007";
    auto signed_one = listing();
    scope_ = kept;
    return signed_one;
  };
  struct Case {
    std::string name;
    std::function<std::string()> request;
    ToolStatus status;
    std::string code;
  };
  const std::vector<Case> cases{
      {"a list", [&] { return listing(); }, ToolStatus::ok, ""},
      {"one record", [&] { return get(first_id); }, ToolStatus::ok, ""},
      {"no such record", [&] { return get("evd_01j0000000e00800000000000z"); }, ToolStatus::refused,
       "not_found"},
      {"an old request", old, ToolStatus::refused, "request_expired"},
      {"an unknown version of the scope", of_an_unknown_version, ToolStatus::refused,
       "scope_version_unregistered"},
      {"another tenant", of_an_unknown_tenant, ToolStatus::refused, "case_not_registered"},
      {"no request", [] { return std::string("not a request"); }, ToolStatus::refused,
       "request_invalid"},
  };
  // What is new for every call.
  const auto comparable = [](JsonValue answer) {
    for (const std::string_view name : {"access_id", "custody_id"}) {
      if (const auto* value = answer.find(name); value != nullptr && !value->is_null()) {
        answer.set(std::string(name), JsonValue("set"));
      }
    }
    return evidence::canonicalize(answer).value();
  };
  for (const auto& one : cases) {
    SCOPED_TRACE(one.name);
    const auto by_service = call(options_.socket, FrameKind::access, one.request());
    const auto root = scratch_.at("vault");
    const auto keys = scratch_.at("keys");
    const std::vector<std::string_view> arguments{"access", "--keystore", keys, "--root", root};
    std::istringstream in(one.request());
    std::ostringstream out;
    std::ostringstream err;
    const auto by_command = evidence_tool_main(arguments, in, out, err);
    EXPECT_EQ(by_service.status, one.status);
    EXPECT_EQ(by_command, one.status) << err.str();
    EXPECT_EQ(text(document(by_service), "error.code"), one.code);
    EXPECT_EQ(
        comparable(document(by_service)),
        comparable(document(Called{.status = by_command, .out = out.str(), .err = err.str()})));
  }
}

// One thread serves every tenant, so a lock that another program holds is not waited for as long as
// the call would allow: its caller is told at once, and whoever waits behind it is served.
TEST_F(AccessdProgramTest, AHeldLockIsAnsweredLongBeforeTheTimeLimit) {
  start();
  ASSERT_TRUE(serves()) << complaints_.str();
  const auto files = make_posix_file_system(SyncMode::process_crash_only);
  auto held = files->lock(scratch_.at("vault/tenants/") + std::string(kTenantA) + "/lock",
                          std::chrono::milliseconds(1'000), "a test");
  ASSERT_TRUE(held) << why(held);

  const auto began = std::chrono::steady_clock::now();
  const auto refused = call(options_.socket, FrameKind::access, listing());
  const auto waited = std::chrono::steady_clock::now() - began;

  EXPECT_EQ(text(document(refused), "error.code"), "lock_timeout") << refused.out;
  EXPECT_LT(waited, std::chrono::milliseconds(3'000)) << "the limit of the call is six seconds";
  held.value().reset();
  EXPECT_EQ(call(options_.socket, FrameKind::access, listing()).status, ToolStatus::ok);
}

// The thread that serves also looks after the vault while nobody asks. It must not wait long for a
// lock then either: a call that comes meanwhile waits with it. Five seconds is the vault's usual
// wait, so a call that is answered within two did not stand behind one.
TEST_F(AccessdProgramTest, AHeldRegistryLockBetweenTwoCallsHoldsUpNobody) {
  start();
  ASSERT_TRUE(serves()) << complaints_.str();
  auto held = lock_of_another(scratch_.at("vault/registry.lock"));
  ASSERT_NE(held, nullptr);
  // Upkeep comes every tenth of a second here, so by now it has met the lock.
  std::this_thread::sleep_for(std::chrono::milliseconds(300));

  const auto [refused, waited] = timed_listing();

  EXPECT_EQ(text(document(refused), "error.code"), "lock_timeout") << refused.out;
  EXPECT_LT(waited, std::chrono::seconds(2));
  held.reset();
  EXPECT_EQ(call(options_.socket, FrameKind::access, listing()).status, ToolStatus::ok);
}

// The tenant's lock file is a link at first, which no program of the vault follows. So the tenant
// is refused at the start without a wait, and is tried again in every round. The held lock then
// takes the place of the link in one step.
TEST_F(AccessdProgramTest, TheHeldLockOfATenantThatIsTriedAgainHoldsUpNobody) {
  options_.service.retry_refused = std::chrono::seconds(0);
  options_.service.retry_busy = std::chrono::seconds(0);
  const auto lock_file = scratch_.at("vault/tenants/") + std::string(kTenantA) + "/lock";
  const auto aside = scratch_.at("run") + "/lock";
  fs::remove(lock_file);
  fs::create_symlink("nowhere", lock_file);
  start();
  ASSERT_TRUE(serves()) << complaints_.str();
  EXPECT_EQ(text(document(call(options_.socket, FrameKind::access, listing())), "error.code"),
            "vault_unverified");
  auto held = lock_of_another(aside);
  ASSERT_NE(held, nullptr);
  fs::rename(aside, lock_file);
  std::this_thread::sleep_for(std::chrono::milliseconds(300));

  const auto [refused, waited] = timed_listing();

  EXPECT_EQ(text(document(refused), "error.code"), "vault_unverified") << refused.out;
  EXPECT_LT(waited, std::chrono::seconds(2));
  held.reset();
  const auto until = Clock::now() + std::chrono::seconds(10);
  auto status = ToolStatus::vault;
  while (status != ToolStatus::ok && Clock::now() < until) {
    std::this_thread::sleep_for(std::chrono::milliseconds(50));
    status = call(options_.socket, FrameKind::access, listing()).status;
  }
  EXPECT_EQ(status, ToolStatus::ok) << "verified by itself once the lock was free";
  stop();
  EXPECT_NE(log_.str().find("another writer holds the lock"), std::string::npos)
      << "the held lock was met";
}

// A caller of another user is told no at once. Its note waits for a lock, and with it whoever comes
// next.
TEST_F(AccessdProgramTest, TheNoteOfACallerTurnedAwayHoldsUpNobody) {
  start();
  ASSERT_TRUE(serves()) << complaints_.str();
  auto held = lock_of_another(scratch_.at("vault/_unattributed/lock"));
  ASSERT_NE(held, nullptr);
  next_caller_.store(Peer::another_user);
  const auto stranger = call(options_.socket, FrameKind::access, listing());
  EXPECT_EQ(text(document(stranger), "error.code"), "caller_not_authenticated");

  const auto [served, waited] = timed_listing();

  EXPECT_EQ(served.status, ToolStatus::ok) << served.out;
  EXPECT_LT(waited, std::chrono::seconds(2));
  held.reset();
  next_caller_.store(Peer::another_user);
  static_cast<void>(call(options_.socket, FrameKind::access, listing()));
  EXPECT_EQ(call(options_.socket, FrameKind::access, listing()).status, ToolStatus::ok);
  stop();
  const auto user = std::to_string(process_user() + 1);
  EXPECT_NE(log_.str().find(R"({"recorded":false,"user":")" + user + "\"}"), std::string::npos);
  EXPECT_NE(log_.str().find(R"({"recorded":true,"user":")" + user + "\"}"), std::string::npos);
}

// Twelve callers at once, one second for each, and a lock that is never free. One wait takes a
// quarter of a second. The callers are answered within about their one second, because the time in
// the queue is part of it. Were it not, the last one would wait for twelve waits, three seconds.
TEST_F(AccessdProgramTest, WhoWaitsBehindOthersIsAnsweredWithinItsOwnTime) {
  options_.service.time_limit_seconds = 1;
  start();
  ASSERT_TRUE(serves()) << complaints_.str();
  const auto files = make_posix_file_system(SyncMode::process_crash_only);
  auto held = files->lock(scratch_.at("vault/tenants/") + std::string(kTenantA) + "/lock",
                          std::chrono::milliseconds(1'000), "a test");
  ASSERT_TRUE(held) << why(held);
  std::vector<std::string> questions(12);
  std::ranges::generate(questions, [this] { return listing(); });
  std::vector<Called> answers(questions.size());

  const auto began = Clock::now();
  std::vector<std::thread> callers;
  for (std::size_t one = 0; one < questions.size(); ++one) {
    callers.emplace_back([this, &answers, &questions, one] {
      answers[one] = call(options_.socket, FrameKind::access, questions[one]);
    });
  }
  std::ranges::for_each(callers, [](std::thread& caller) { caller.join(); });
  const auto took = Clock::now() - began;

  EXPECT_LT(took, std::chrono::milliseconds(2'500));
  for (const auto& answer : answers) {
    EXPECT_EQ(answer.status, ToolStatus::vault) << answer.err;
    EXPECT_EQ(text(document(answer), "error.code"), "lock_timeout") << answer.out;
  }
  held.value().reset();
  EXPECT_EQ(call(options_.socket, FrameKind::access, listing()).status, ToolStatus::ok);
}

// The thread that owns the vault waits here for a lock that this test holds, in the middle of the
// first verification. The state is answered all the same, and says that nothing is served yet.
TEST_F(AccessdProgramTest, TheStateIsAnsweredWhileTheVaultsThreadIsHeld) {
  const auto files = make_posix_file_system(SyncMode::process_crash_only);
  auto held = files->lock(scratch_.at("vault/tenants/") + std::string(kTenantA) + "/lock",
                          std::chrono::milliseconds(1'000), "a test");
  ASSERT_TRUE(held) << why(held);
  start();
  ASSERT_TRUE(answers_with(ToolStatus::vault)) << complaints_.str();

  const auto began = Clock::now();
  const auto state = call(options_.socket, FrameKind::status);
  const auto busy = call(options_.socket, FrameKind::access, listing());

  EXPECT_LT(Clock::now() - began, std::chrono::seconds(3));
  EXPECT_EQ(state.status, ToolStatus::vault);
  EXPECT_EQ(text(document(state), "state"), "verifying");
  EXPECT_TRUE(document(state).find("last_finished_at_utc")->is_null());
  EXPECT_EQ(text(document(busy), "error.code"), "lock_timeout");

  held.value().reset();
  ASSERT_TRUE(serves()) << complaints_.str();
  const auto ready = document(call(options_.socket, FrameKind::status));
  EXPECT_FALSE(text(ready, "last_finished_at_utc").empty());
  // While it serves, the time moves without any call.
  const auto first = text(ready, "last_finished_at_utc");
  const auto until = Clock::now() + std::chrono::seconds(10);
  auto later = first;
  while (later == first && Clock::now() < until) {
    std::this_thread::sleep_for(std::chrono::milliseconds(50));
    later = text(document(call(options_.socket, FrameKind::status)), "last_finished_at_utc");
  }
  EXPECT_NE(later, first);
}

// Callers do not wait for each other before they send. The service takes one request at a time,
// each under the tenant's lock, so two statements at once are two statements one after the other.
TEST_F(AccessdProgramTest, TwoStatementsAtTheSameTimeAreTakenOneAfterTheOther) {
  start();
  ASSERT_TRUE(serves()) << complaints_.str();
  evidence::SystemClock clock;

  // What the statements below speak of: one read, served and recorded.
  const auto read = call(options_.socket, FrameKind::access, listing());
  ASSERT_EQ(read.status, ToolStatus::ok) << read.out << read.err;
  const auto read_access = testing_id("acc");
  const auto listed = document(read);
  const auto evidence_id =
      text(listed.find("result")->find("items")->if_array()->front(), "envelope.evidence_id");
  ASSERT_FALSE(evidence_id.empty());

  // Two reports of an access by the control plane: both are on record, each with its own record.
  const auto report = [&] {
    evidence::JsonArray ids;
    ids.emplace_back(evidence_id);
    return signed_request(clock.now_utc(), "custody.record_access",
                          JsonValue::object({{"evidence_ids", std::move(ids)},
                                             {"access_kind", "cached_metadata"},
                                             {"occurred_at_utc", now_utc()}}));
  };
  const auto reports = at_once(report(), report());
  for (const auto& answer : reports) {
    ASSERT_EQ(answer.status, ToolStatus::ok) << answer.out << answer.err;
    EXPECT_TRUE(appended(answer));
  }
  EXPECT_NE(text(document(reports[0]), "result.recorded_custody_id"),
            text(document(reports[1]), "result.recorded_custody_id"));

  // Two statements of an outcome for the read above, which has its outcome: both are told which
  // one is on record, and neither adds one.
  const auto outcome = [&] {
    return signed_request(clock.now_utc(), "custody.record_outcome",
                          JsonValue::object({{"target_access_id", read_access},
                                             {"target_attempt", 1},
                                             {"phase", "release_failed"},
                                             {"outcome_code", "caller_restarted"},
                                             {"observed_at_utc", now_utc()}}));
  };
  const auto outcomes = at_once(outcome(), outcome());
  for (const auto& answer : outcomes) {
    ASSERT_EQ(answer.status, ToolStatus::ok) << answer.out << answer.err;
    EXPECT_FALSE(appended(answer));
  }
  EXPECT_EQ(text(document(outcomes[0]), "result.recorded_custody_id"),
            text(document(outcomes[1]), "result.recorded_custody_id"));

  // Two registrations of the same new scope version: one appends it, the other is told that it
  // is registered. From here on the requests name the new version.
  scope_.scope_version = 2;
  scope_.source_ids = {"src-a", "src-b"};
  const auto registration = [&] {
    return signed_request(clock.now_utc(), "case_scope.register",
                          JsonValue::object({{"case_scope", access::case_scope_to_json(scope_)},
                                             {"resolution", nullptr}}));
  };
  const auto registrations = at_once(registration(), registration());
  int appending = 0;
  for (const auto& answer : registrations) {
    ASSERT_EQ(answer.status, ToolStatus::ok) << answer.out << answer.err;
    appending += appended(answer) ? 1 : 0;
    EXPECT_EQ(text(document(answer), "result.registered.scope_version"), "2");
  }
  EXPECT_EQ(appending, 1);
  EXPECT_EQ(call(options_.socket, FrameKind::access, listing()).status, ToolStatus::ok)
      << "the new version is the registered one";

  stop();
  EXPECT_EQ(exit_status_, 0) << complaints_.str();
  // What all of that left is a vault that verifies.
  const auto files = make_posix_file_system(SyncMode::process_crash_only);
  SystemSources now;
  auto reopened = recover_vault(*files, scratch_.at("vault"), now.get(), testing::test_tool());
  ASSERT_TRUE(reopened) << why(reopened);
  const auto store = TenantStore::open(*reopened.value().vault, std::string(kTenantA));
  ASSERT_TRUE(store) << why(store);
  EXPECT_FALSE(store.value()->custody().state().find_case(kCase)->registered.versions.empty());
}

// A case under hold, and two callers at the same moment: one narrows its scope, the other revokes
// it. The service takes one request at a time under the tenant's lock, so one of the two becomes
// the next version. The other one is refused: after a narrowing it is other content under a
// registered number, a conflict on record, and after a revocation nothing follows. Whatever the
// order, what was protected stays protected and nobody reads the case.
TEST_F(AccessdProgramTest, TwoChangesAtOnceToACaseUnderHoldLeaveWhatWasProtected) {
  const auto before = on_disk(true);
  ASSERT_EQ(before.held.size(), 1U) << "the one batch of the case";
  ASSERT_EQ(before.holds_in_force, 1U);
  start();
  ASSERT_TRUE(serves()) << complaints_.str();
  evidence::SystemClock clock;
  ASSERT_EQ(call(options_.socket, FrameKind::access, listing()).status, ToolStatus::ok);

  const auto registered = scope_;
  const auto registering = [&](const access::CaseScope& proposed) {
    scope_ = proposed;
    return signed_request(clock.now_utc(), "case_scope.register",
                          JsonValue::object({{"case_scope", access::case_scope_to_json(proposed)},
                                             {"resolution", nullptr}}));
  };
  auto narrower = registered;
  narrower.scope_version += 1;
  narrower.source_ids = {"src-b"};
  auto revoked = registered;
  revoked.scope_version += 1;
  revoked.status = access::CaseStatus::revoked;
  const auto one = registering(narrower);
  const auto other = registering(revoked);
  int taken = 0;
  for (const auto& answer : at_once(one, other)) {
    if (answer.status == ToolStatus::ok) {
      EXPECT_TRUE(appended(answer));
      ++taken;
    } else {
      EXPECT_EQ(answer.status, ToolStatus::refused) << answer.out << answer.err;
    }
  }
  EXPECT_EQ(taken, 1);
  scope_ = registered;
  EXPECT_EQ(call(options_.socket, FrameKind::access, listing()).status, ToolStatus::refused);

  stop();
  EXPECT_EQ(exit_status_, 0) << complaints_.str();
  // What that left: a vault that verifies, the hold as it was placed, and under it everything that
  // was under it before.
  const auto after = on_disk();
  EXPECT_TRUE(std::ranges::includes(after.held, before.held));
  EXPECT_EQ(after.holds, 1U);
  EXPECT_EQ(after.holds_in_force, 1U);
  EXPECT_EQ(after.scope_versions, 2U);
  EXPECT_NE(after.revoked, after.in_conflict) << "the revocation came first, or a conflict stands";
}

TEST_F(AccessdProgramTest, AnotherLocalUserIsTurnedAwayBeforeItsRequestCounts) {
  options_.allowed_user = process_user() + 1;
  start();
  // This user is not the one served, so even the question about the state is refused.
  ASSERT_TRUE(answers_with(ToolStatus::refused)) << complaints_.str();

  const auto turned_away = call(options_.socket, FrameKind::access, listing());

  EXPECT_EQ(turned_away.status, ToolStatus::refused);
  const auto refusal = document(turned_away);
  EXPECT_EQ(text(refusal, "error.code"), "caller_not_authenticated");
  EXPECT_TRUE(refusal.find("result")->is_null());
  // Not even the state is said to someone else.
  EXPECT_EQ(text(document(call(options_.socket, FrameKind::status)), "error.code"),
            "caller_not_authenticated");
  stop();
  EXPECT_NE(log_.str().find("\"event\":\"turned_away\""), std::string::npos);
}

// The notes of such callers wait for the vault's thread. One waits here when the program is ended,
// and one finds no place among those that wait. Both are said, and the first one is on record.
TEST_F(AccessdProgramTest, NoNoteOfACallerTurnedAwayIsLostInSilence) {
  options_.allowed_user = process_user() + 1;
  options_.queue = 1;
  // The vault's thread waits for this lock at its start, and takes no note meanwhile.
  auto held = lock_of_another(scratch_.at("vault/tenants/") + std::string(kTenantA) + "/lock");
  ASSERT_NE(held, nullptr);
  start();
  ASSERT_TRUE(answers_with(ToolStatus::refused)) << complaints_.str();
  EXPECT_EQ(call(options_.socket, FrameKind::status).status, ToolStatus::refused);
  stop_.store(true);
  held.reset();

  stop();

  const auto log = log_.str();
  const auto user = std::to_string(process_user());
  const auto no_place = log.find(R"({"recorded":false,"user":")" + user + "\"}");
  const auto noted = log.find(R"({"recorded":true,"user":")" + user + "\"}");
  EXPECT_NE(no_place, std::string::npos) << log;
  EXPECT_NE(noted, std::string::npos) << log;
  EXPECT_LT(no_place, noted) << "the second caller's note had no place";
}

// Whom the system does not name is not served, and is not noted as user 0, the administrator.
TEST_F(AccessdProgramTest, ACallerWhomTheSystemDoesNotNameIsTurnedAwayAsNotKnown) {
  start();
  ASSERT_TRUE(serves()) << complaints_.str();
  next_caller_.store(Peer::not_known);

  const auto turned_away = call(options_.socket, FrameKind::access, listing());

  EXPECT_EQ(turned_away.status, ToolStatus::refused);
  EXPECT_EQ(text(document(turned_away), "error.code"), "caller_not_authenticated");
  EXPECT_EQ(call(options_.socket, FrameKind::access, listing()).status, ToolStatus::ok);
  stop();
  EXPECT_NE(log_.str().find(R"({"recorded":true,"user":null})"), std::string::npos);
}

// The one thread at the door waits up to two seconds for the first caller's request. The others
// come and leave meanwhile, so each of them is gone before it is taken.
TEST_F(AccessdProgramTest, CallersThatLeaveBeforeTheyAreTakenDoNotEndTheService) {
  start();
  ASSERT_TRUE(serves()) << complaints_.str();
  {
    const auto silent = connect_local(options_.socket);
    ASSERT_TRUE(silent) << why(silent);
    for (int one = 0; one < 5; ++one) {
      EXPECT_TRUE(connect_local(options_.socket));
    }
  }

  EXPECT_EQ(call(options_.socket, FrameKind::access, listing()).status, ToolStatus::ok);

  stop();
  EXPECT_EQ(exit_status_, 0);
  EXPECT_EQ(log_.str().find("listener_failed"), std::string::npos) << log_.str();
}

// The answer is ready, its attempt is on record, and the service hands it to a socket whose other
// end has just gone. That write fails, and the record says so: a release that nobody received is
// never on record as completed.
TEST_F(AccessdProgramTest, ACallerWhoLeftBeforeItsAnswerIsOnRecordAsAFailedRelease) {
  start();
  ASSERT_TRUE(serves()) << complaints_.str();
  struct Caller {
    std::unique_ptr<LocalConnection> connection;
    std::promise<void> has_sent;
    std::promise<void> has_left;
  };
  const auto caller = std::make_shared<Caller>();
  before_the_answer_.set([caller] {
    caller->has_sent.get_future().wait();
    caller->connection.reset();
    caller->has_left.set_value();
  });

  const auto question = listing();
  const auto left_early = testing_id("acc");
  auto connected = connect_local(options_.socket);
  ASSERT_TRUE(connected) << why(connected);
  caller->connection = std::move(connected).value();
  const auto sent =
      caller->connection->write_all(encode_request(FrameKind::access, question), soon());
  caller->has_sent.set_value();
  EXPECT_TRUE(sent) << why(sent);
  ASSERT_EQ(caller->has_left.get_future().wait_until(soon()), std::future_status::ready)
      << "the service was about to answer";

  // The service goes on, and the next caller has its answer.
  const auto answered = call(options_.socket, FrameKind::access, listing());
  const auto stayed = testing_id("acc");
  EXPECT_EQ(answered.status, ToolStatus::ok) << answered.err;
  stop();
  EXPECT_EQ(exit_status_, 0) << complaints_.str();

  using Phases = std::vector<std::pair<std::string, std::string>>;
  const auto recorded = phases_of(left_early);
  ASSERT_EQ(recorded.size(), 2U);
  EXPECT_EQ(recorded.front().first, "release_attempted");
  EXPECT_EQ(recorded.back(), Phases::value_type("release_failed", "response_write_failed"));
  const auto complete = phases_of(stayed);
  ASSERT_EQ(complete.size(), 2U);
  EXPECT_EQ(complete.back().first, "release_completed");
}

TEST_F(AccessdProgramTest, TheSocketMustNotLieInTheVault) {
  options_.socket = scratch_.at("vault") + "/a.sock";
  const std::atomic<bool> never{false};
  EXPECT_EQ(run_accessd(options_, listen_local, never, log_, complaints_), 3);
  EXPECT_NE(complaints_.str().find("must not lie in the vault"), std::string::npos);
  EXPECT_FALSE(fs::exists(options_.socket));

  options_.root = scratch_.at("no-vault");
  options_.socket = scratch_.at("run") + "/a.sock";
  EXPECT_EQ(run_accessd(options_, listen_local, never, log_, complaints_), 3);
}

}  // namespace
}  // namespace agentforge::forensics
