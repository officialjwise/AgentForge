#include "accessd_tool.hpp"

#include <algorithm>
#include <array>
#include <condition_variable>
#include <csignal>
#include <deque>
#include <mutex>
#include <optional>
#include <sstream>
#include <thread>
#include <utility>
#include <vector>

#include "agentforge/evidence/access/errors.hpp"
#include "agentforge/evidence/encoding.hpp"
#include "agentforge/forensics/access_door.hpp"
#include "agentforge/forensics/deadline_file_system.hpp"
#include "arguments.hpp"
#include "opened_vault.hpp"
#include "release_to.hpp"

namespace agentforge::forensics {
namespace {

using evidence::JsonValue;
using evidence::access::AccessErrorCode;
using evidence::access::AccessRefusal;
using Time = std::chrono::steady_clock::time_point;

constexpr int kOk = 0;
constexpr int kUsage = 2;
constexpr int kConfiguration = 3;
constexpr int kListener = 4;
constexpr int kRun = 5;

constexpr std::uint64_t kLongestTimeLimit = 30;
constexpr std::uint64_t kLongestWait = 60;
constexpr std::uint64_t kDefaultWait = 35;
constexpr std::uint64_t kLargestQueue = 1024;
/// The largest response document of evidence-access-v1, with its line feed.
constexpr std::size_t kLargestReply = std::size_t{1} << 20U;
/// How long a caller has to send its request once it has connected.
constexpr std::chrono::seconds kRequestWait{2};
/// How long the service waits for a caller to take the last byte of a reply, or a refusal that
/// comes after the end of its call.
constexpr std::chrono::seconds kStatusWait{1};
constexpr std::chrono::milliseconds kAcceptWait{200};

/// Set by the signal handler, which may touch nothing else.
std::atomic<bool> signal_received{false};  // NOLINT(*-avoid-non-const-global-variables)
static_assert(std::atomic<bool>::is_always_lock_free);
extern "C" void note_signal(int /*number*/) { signal_received.store(true); }

[[nodiscard]] Time now() { return std::chrono::steady_clock::now(); }

/// A caller that was turned away because of who it is.
struct TurnedAway {
  /// Unset when the operating system could not say.
  std::optional<std::uint32_t> user;
};

/// A request that waits for the thread that owns the vault, or the note of a caller turned away.
struct Job {
  std::unique_ptr<LocalConnection> connection;
  std::string document;
  Receipt receipt;
  std::optional<TurnedAway> turned_away;
};

class Waiting {
 public:
  explicit Waiting(std::size_t capacity) : capacity_(capacity) {}

  /// False when the queue is full: the job is still the caller's.
  [[nodiscard]] bool push(Job& job) {
    {
      const std::scoped_lock guard(mutex_);
      if (jobs_.size() >= capacity_) {
        return false;
      }
      jobs_.push_back(std::move(job));
    }
    arrived_.notify_one();
    return true;
  }
  [[nodiscard]] std::optional<Job> pop(std::chrono::milliseconds wait) {
    std::unique_lock guard(mutex_);
    if (!arrived_.wait_for(guard, wait, [this] { return !jobs_.empty(); })) {
      return std::nullopt;
    }
    Job job = std::move(jobs_.front());
    jobs_.pop_front();
    return job;
  }

 private:
  std::mutex mutex_;
  std::condition_variable arrived_;
  std::deque<Job> jobs_;
  std::size_t capacity_;
};

/// The whole reply: header, document, status.
void send_reply(LocalConnection& connection, std::string_view document, ToolStatus status,
                Time until) {
  auto frame = encode_reply_header(document.size());
  frame.insert(frame.end(), document.begin(), document.end());
  frame.push_back(static_cast<std::uint8_t>(status));
  static_cast<void>(connection.write_all(frame, until));
}

/// A refusal of which nothing but the code is said, as for a request that nobody authenticated.
void send_refusal(LocalConnection& connection, AccessErrorCode code, Time until) {
  const auto text = encode_unauthenticated(
      {.code = code, .detail = {}, .registered_scope_version = std::nullopt});
  if (text) {
    send_reply(connection, text.value(), cli::status_of(code), until);
  }
}

/// Collects what serve() writes and sends it as the document of a reply when it is flushed.
/// The document of a release leaves until the end of the call and no longer. A refusal releases
/// nothing, and a call that took too long must be told so: it may leave a little later.
class ReplyBuffer final : public std::stringbuf {
 public:
  ReplyBuffer(LocalConnection& connection, const AccessService& service, Time until)
      : connection_(&connection), service_(&service), until_(until) {}

  [[nodiscard]] bool sent() const noexcept { return sent_; }

 protected:
  int sync() override {
    const auto text = str();
    str({});
    if (text.empty()) {
      return 0;
    }
    if (sent_) {
      return -1;  // One document per reply.
    }
    sent_ = true;
    auto frame = encode_reply_header(text.size());
    frame.insert(frame.end(), text.begin(), text.end());
    const auto until = service_->releasing() ? until_ : std::max(until_, now() + kStatusWait);
    return connection_->write_all(frame, until) ? 0 : -1;
  }

 private:
  LocalConnection* connection_;
  const AccessService* service_;
  Time until_;
  bool sent_ = false;
};

struct Callers {
  const AccessdOptions* options;
  LocalListener* listener;
  const StatusBoard* board;
  Waiting* waiting;
  ServiceEvents* events;
  evidence::Clock* clock;
  const std::atomic<bool>* stop;
  std::atomic<bool>* failed;
};

/// One caller, from its first byte to the queue. Never touches the vault.
void take_caller(const Callers& callers, std::unique_ptr<LocalConnection> connection) {
  const auto until = now() + kRequestWait;
  const auto peer = connection->peer_user();
  if (!peer || peer.value() != callers.options->allowed_user) {
    // Who it is counts before anything it sent.
    send_refusal(*connection, AccessErrorCode::caller_not_authenticated, until);
    const TurnedAway caller{.user = peer ? std::optional(peer.value()) : std::nullopt};
    Job note;
    note.turned_away = caller;
    if (!callers.waiting->push(note)) {
      // No place for the note, so it cannot be written down. That is said here.
      callers.events->turned_away(caller.user, false);
    }
    return;
  }
  std::array<std::uint8_t, kRequestHeaderBytes> head{};
  if (!connection->read_exact(head, until)) {
    return;
  }
  const auto header = decode_request_header(head);
  if (!header) {
    send_refusal(*connection, AccessErrorCode::request_invalid, until);
    return;
  }
  const auto state = callers.board->state();
  if (header.value().kind == FrameKind::status) {
    send_reply(*connection, header.value().length == 0 ? callers.board->document() : std::string(),
               state == ServiceState::ready ? ToolStatus::ok : ToolStatus::vault, until);
    return;
  }
  if (header.value().length > kMaxRequestBytes) {
    send_refusal(*connection, AccessErrorCode::request_invalid, until);
    return;
  }
  Job job;
  job.document.resize(header.value().length);
  std::span<std::uint8_t> body(
      // NOLINTNEXTLINE(cppcoreguidelines-pro-type-reinterpret-cast): the bytes of a string.
      reinterpret_cast<std::uint8_t*>(job.document.data()), job.document.size());
  if (!connection->read_exact(body, until)) {
    return;
  }
  job.receipt = {.at_utc = callers.clock->now_utc(), .at = now()};
  if (state == ServiceState::verifying) {
    // Told at once, and not after a wait: the first full verification can take minutes.
    send_refusal(*connection, AccessErrorCode::lock_timeout, until);
    return;
  }
  auto* waiting_connection = connection.get();
  job.connection = std::move(connection);
  if (!callers.waiting->push(job)) {
    send_refusal(*waiting_connection, AccessErrorCode::lock_timeout, until);
  }
}

void answer_callers(const Callers& callers) {
  while (!callers.stop->load()) {
    auto accepted = callers.listener->accept(kAcceptWait);
    if (!accepted) {
      callers.events->write("listener_failed",
                            JsonValue::object({{"problem", accepted.error().detail}}));
      callers.failed->store(true);
      return;
    }
    if (accepted.value() != nullptr) {
      take_caller(callers, std::move(accepted).value());
    }
  }
}

/// Is `path` inside `directory`, or the directory itself?
[[nodiscard]] bool lies_in(const std::string& path, const std::string& directory) {
  return path == directory || (path.size() > directory.size() && path.starts_with(directory) &&
                               path[directory.size()] == '/');
}

[[nodiscard]] int complain(std::ostream& err, std::string_view what, const VaultError& error,
                           int status) {
  err << kAccessdName << ": " << what << ": " << to_string(error.code) << ": " << error.detail
      << '\n';
  return status;
}

}  // namespace

std::string accessd_usage() {
  return R"(forge-accessd: a development vault that stays open for signed access requests.

  forge-accessd serve --root DIR --socket PATH [options]
      Verifies every tenant in full, then serves the operations of evidence-access-v1 on a
      local socket. It has no network address. Only one local user is served. It never ingests,
      deletes, disposes of or exports anything and changes no hold, retention rule or key.
  --allow-user UID            the user whose requests are served (default: the user of this process)
  --time-limit-seconds N      how long a call may take from the receipt of its request, 1 to 30
                              (default 6)
  --verify-every-seconds N    verify a tenant in full again after N seconds; 0 only at the start
                              (default 86400)
  --queue N                   requests that may wait, 1 to 1024 (default 16); one more is refused
  --run-seconds N             stop after N seconds; 0 runs until SIGINT or SIGTERM (default)
  --reads-only                serve only what reads. case_scope.register, custody.record_access
                              and custody.record_outcome are then refused here
                              (operation_unsupported) and stay with `forge-evidence access`
  --call-times                write one event for every call with the time each step took

  forge-accessd call --socket PATH [--wait-seconds N]
      One signed request from standard input, its response document on standard output, and the
      exit code of evidence-access-v1 section 7: 0 served, 1 the reply did not arrive whole,
      2 nothing listens on the socket, 3 refused: the request, 4 refused: the vault cannot serve
      now, 5 internal error. N is 1 to 60 (default 35).

  forge-accessd status --socket PATH
      What state the service is in, as one JSON object. Exit code 0 when it serves, 4 while it
      verifies or refuses, 2 when nothing listens.

  --help

`serve` writes one JSON object per line on standard output. Its exit status: 0 ok, 2 usage,
3 the vault or the settings, 4 the socket, 5 the service ended with an error.
)";
}

VaultResult<AccessdOptions> parse_accessd_serve(std::span<const std::string_view> given,
                                                std::uint32_t this_user) {
  using Parsed = VaultResult<AccessdOptions>;
  const auto arguments = Arguments::parse(
      given, {.options = {"--root", "--socket", "--allow-user", "--time-limit-seconds",
                          "--verify-every-seconds", "--queue", "--run-seconds"},
              .repeated = {},
              .flags = {"--reads-only", "--call-times"}});
  if (!arguments) {
    return Parsed::failure(arguments.error());
  }
  const auto& read = arguments.value();
  if (!read.words().empty()) {
    return vault_fail<AccessdOptions>(VaultErrorCode::invalid_argument,
                                      "a value stands without an option");
  }
  const auto root = read.required("--root");
  const auto socket = read.required("--socket");
  constexpr std::uint64_t kLargestNumber = 0xFFFFFFFFULL;
  const auto user = read.number("--allow-user", this_user, 0, kLargestNumber);
  const auto limit = read.number("--time-limit-seconds", 6, 1, kLongestTimeLimit);
  const auto verify = read.number("--verify-every-seconds", 86'400, 0, kLargestNumber);
  const auto queue = read.number("--queue", 16, 1, kLargestQueue);
  const auto run = read.number("--run-seconds", 0, 0, kLargestNumber);
  for (const auto* text : {&root, &socket}) {
    if (!*text) {
      return Parsed::failure(text->error());
    }
  }
  for (const auto* number : {&user, &limit, &verify, &queue, &run}) {
    if (!*number) {
      return Parsed::failure(number->error());
    }
  }
  AccessdOptions options;
  options.root = root.value();
  options.socket = socket.value();
  options.allowed_user = static_cast<std::uint32_t>(user.value());
  options.service.time_limit_seconds = static_cast<std::int64_t>(limit.value());
  options.service.verify_every = std::chrono::seconds(verify.value());
  options.service.serve_statements = !read.has("--reads-only");
  options.service.call_times = read.has("--call-times");
  options.queue = static_cast<std::size_t>(queue.value());
  options.run_for = std::chrono::seconds(run.value());
  return Parsed::success(std::move(options));
}

int run_accessd(const AccessdOptions& options, const ListenLocal& listen,
                const std::atomic<bool>& stop, std::ostream& out, std::ostream& err) {
  SystemSources sources;
  evidence::SystemClock log_clock;
  ServiceEvents events(out, log_clock);

  DeadlineFileSystem* limits = nullptr;
  const auto opened = open_vault(options.root, sources.get(), this_tool(kAccessdName),
                                 [&limits](std::unique_ptr<VaultFileSystem> files) {
                                   auto within =
                                       std::make_unique<DeadlineFileSystem>(std::move(files));
                                   limits = within.get();
                                   return within;
                                 });
  if (!opened) {
    return complain(err, "cannot open the vault", opened.error(), kConfiguration);
  }
  auto& vault = *opened.value().vault;
  // A socket file among the vault's own files would be one more thing there that no log explains.
  const auto slash = options.socket.rfind('/');
  const auto socket_directory =
      vault.files().resolve(slash == std::string::npos ? "." : options.socket.substr(0, slash));
  if (!socket_directory) {
    return complain(err, "cannot use the socket's directory", socket_directory.error(),
                    kConfiguration);
  }
  for (const auto* inside : {&vault.layout().root(), &vault.config().keystore_directory,
                             &vault.config().anchor_directory}) {
    if (lies_in(socket_directory.value(), *inside)) {
      err << kAccessdName << ": the socket must not lie in the vault, its keystore or its anchor\n";
      return kConfiguration;
    }
  }

  const auto listener = listen(options.socket);
  if (!listener) {
    return complain(err, "cannot listen", listener.error(), kListener);
  }
  StatusBoard board;
  AccessService service(vault, limits, options.service, board, events);
  Waiting waiting(options.queue);
  std::atomic<bool> failed{false};
  std::atomic<bool> closing{false};
  const Callers callers{.options = &options,
                        .listener = listener.value().get(),
                        .board = &board,
                        .waiting = &waiting,
                        .events = &events,
                        .clock = &log_clock,
                        .stop = &closing,
                        .failed = &failed};
  events.write("listening",
               JsonValue::object(
                   {{"vault_id", vault.config().vault_id},
                    {"socket", options.socket},
                    {"allowed_user", evidence::to_decimal(std::uint64_t{options.allowed_user})},
                    {"time_limit_seconds", options.service.time_limit_seconds}}));
  std::thread door([&callers] { answer_callers(callers); });

  // Callers are answered from now on: refused, until this has looked at every tenant.
  service.start();

  const auto began = now();
  auto looked = now();
  const auto over = [&] {
    return stop.load() || failed.load() ||
           (options.run_for.count() > 0 && now() - began >= options.run_for);
  };
  while (!over()) {
    // Requests come first, but not without end: what other processes wrote is read in between.
    if (now() - looked >= options.upkeep_every) {
      service.upkeep();
      looked = now();
    }
    auto job = waiting.pop(options.upkeep_every);
    if (!job.has_value()) {
      continue;
    }
    if (job->turned_away.has_value()) {
      service.note_turned_away(job->turned_away->user);
      continue;
    }
    ReplyBuffer buffer(*job->connection, service,
                       job->receipt.at + std::chrono::seconds(options.service.time_limit_seconds));
    std::ostream reply(&buffer);
    const auto status = service.serve(job->document, job->receipt, reply);
    const auto until = now() + kStatusWait;
    if (!buffer.sent()) {
      static_cast<void>(job->connection->write_all(encode_reply_header(0), until));
    }
    const std::array<std::uint8_t, 1> last{static_cast<std::uint8_t>(status)};
    static_cast<void>(job->connection->write_all(last, until));
  }
  closing.store(true);
  door.join();
  // Whoever still waits is told that nothing was released for them. The notes of callers that were
  // turned away are taken as before.
  while (auto job = waiting.pop(std::chrono::milliseconds{0})) {
    if (job->turned_away.has_value()) {
      service.note_turned_away(job->turned_away->user);
    } else {
      send_refusal(*job->connection, AccessErrorCode::lock_timeout, now() + kStatusWait);
    }
  }
  events.write("stopped", JsonValue::object({{"state", std::string(to_string(service.state()))}}));
  return failed.load() ? kRun : kOk;
}

ToolStatus call_accessd(const std::string& socket, FrameKind kind, std::chrono::seconds wait,
                        const ConnectLocal& connect, std::istream& in, std::ostream& out,
                        std::ostream& err) {
  std::string document;
  if (kind == FrameKind::access) {
    // Up to one byte more than a request may have, so that a longer one is refused as such.
    document.resize(kMaxRequestBytes + 1);
    in.read(document.data(), static_cast<std::streamsize>(document.size()));
    document.resize(static_cast<std::size_t>(in.gcount()));
  }
  const auto connected = connect(socket);
  if (!connected) {
    err << kAccessdName << ": " << to_string(connected.error().code) << ": "
        << connected.error().detail << '\n';
    return ToolStatus::usage;
  }
  auto& connection = *connected.value();
  const auto until = now() + wait;
  const auto unfinished = [&err](std::string_view what) {
    err << kAccessdName << ": the reply did not arrive whole: " << what << '\n';
    return ToolStatus::release_unfinished;
  };
  // The service answers a request that is too long after its header and reads no more of it. So a
  // request that could not be sent whole may have an answer all the same.
  const bool sent = static_cast<bool>(connection.write_all(encode_request(kind, document), until));
  std::array<std::uint8_t, kReplyHeaderBytes> head{};
  if (!connection.read_exact(head, until)) {
    return unfinished(sent ? "no reply" : "the request could not be sent");
  }
  const auto length = decode_reply_header(head);
  if (!length || length.value() > kLargestReply) {
    return unfinished("not a reply");
  }
  std::string reply(length.value(), '\0');
  // NOLINTNEXTLINE(cppcoreguidelines-pro-type-reinterpret-cast): the bytes of a string.
  std::span<std::uint8_t> body(reinterpret_cast<std::uint8_t*>(reply.data()), reply.size());
  std::array<std::uint8_t, 1> last{};
  if (!connection.read_exact(body, until) || !connection.read_exact(last, until)) {
    return unfinished("it ended early");
  }
  constexpr std::array kKnown{ToolStatus::ok, ToolStatus::refused, ToolStatus::vault,
                              ToolStatus::internal};
  const auto* const status = std::ranges::find(
      kKnown, last[0], [](ToolStatus one) { return static_cast<std::uint8_t>(one); });
  if (status == kKnown.end()) {
    return unfinished("the vault did not finish the release");
  }
  out.write(reply.data(), static_cast<std::streamsize>(reply.size()));
  out.flush();
  return out.good() ? *status : ToolStatus::release_unfinished;
}

namespace {

[[nodiscard]] int wrong_usage(const VaultError& error, std::ostream& err) {
  err << kAccessdName << ": " << error.detail << "\n\n" << accessd_usage();
  return kUsage;
}

[[nodiscard]] int serve_main(std::span<const std::string_view> arguments, const ListenLocal& listen,
                             std::uint32_t this_user, std::ostream& out, std::ostream& err) {
  const auto options = parse_accessd_serve(arguments, this_user);
  if (!options) {
    return wrong_usage(options.error(), err);
  }
  for (const int number : {SIGINT, SIGTERM}) {
    if (std::signal(number, note_signal) == SIG_ERR) {
      err << kAccessdName << ": cannot handle signals\n";
      return kRun;
    }
  }
  return run_accessd(options.value(), listen, signal_received, out, err);
}

[[nodiscard]] int call_main(FrameKind kind, std::span<const std::string_view> arguments,
                            const ConnectLocal& connect, std::istream& in, std::ostream& out,
                            std::ostream& err) {
  const auto read = Arguments::parse(
      arguments, {.options = {"--socket", "--wait-seconds"}, .repeated = {}, .flags = {}});
  if (!read) {
    return wrong_usage(read.error(), err);
  }
  const auto socket = read.value().required("--socket");
  if (!socket) {
    return wrong_usage(socket.error(), err);
  }
  const auto wait = read.value().number("--wait-seconds", kDefaultWait, 1, kLongestWait);
  if (!wait) {
    return wrong_usage(wait.error(), err);
  }
  if (!read.value().words().empty()) {
    return wrong_usage({VaultErrorCode::invalid_argument, "a value stands without an option"}, err);
  }
  return static_cast<int>(call_accessd(socket.value(), kind, std::chrono::seconds(wait.value()),
                                       connect, in, out, err));
}

}  // namespace

int accessd_main(std::span<const std::string_view> arguments, const ListenLocal& listen,
                 const ConnectLocal& connect, std::uint32_t this_user, std::istream& in,
                 std::ostream& out, std::ostream& err) {
  if (arguments.empty() || std::ranges::find(arguments, "--help") != arguments.end()) {
    (arguments.empty() ? err : out) << accessd_usage();
    return arguments.empty() ? kUsage : kOk;
  }
  const auto command = arguments.front();
  const auto rest = arguments.subspan(1);
  if (command == "serve") {
    return serve_main(rest, listen, this_user, out, err);
  }
  if (command == "call") {
    return call_main(FrameKind::access, rest, connect, in, out, err);
  }
  if (command == "status") {
    return call_main(FrameKind::status, rest, connect, in, out, err);
  }
  err << kAccessdName << ": no such command\n\n" << accessd_usage();
  return kUsage;
}

}  // namespace agentforge::forensics
