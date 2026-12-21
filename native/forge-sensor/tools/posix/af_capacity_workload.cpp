// af_capacity_workload: the paced synthetic workloads of the capacity evaluation (1D-P, capacity
// methodology section 3, prerequisite P-k): W-file, W-exec and W-net, each writing a ground-truth
// manifest in format 1.1 (native/forge-sensor/tests/lab/GROUND-TRUTH.md) on stdout. W-mix is three
// instances under separate workload IDs, started by the harness.
//
// Lab tooling and research oracle, not product code. It needs no privilege, loads nothing into the
// kernel and never reads the sensor's output. Each operation's identity comes from this process's
// own system calls: the PID and thread ID of an open, the child's PID of an exec and exit, the
// local port and peer of a connection.
//
// Setup (creating the files, the listener) happens before started_monotonic_ns, and the header
// records generator_pid, so that the reconciliation can exclude this process's own startup and
// teardown by rule (GROUND-TRUTH.md). Inside the window, everything this process and its children
// do that the sensor observes is in the manifest:
//   - file: openat(O_RDONLY) of one of --files pre-created files under --root, then close.
//   - exec: posix_spawn of --program (no arguments, empty environment), then waitpid. A
//     dynamically linked program opens its libraries, which the manifest does not list: use a
//     statically linked one, or those opens show as unexpected events and the trial is invalid.
//   - net: connect to this process's own IPv4 loopback listener, accept, close the client, then
//     read the client's FIN and close the server side. The sensor tracks connections from a
//     connect call only, so the server side is not observed.
//
// Pacing: operations due by elapsed * rate are issued, then the loop sleeps 200 us, so a slow
// interval is caught up; the trailer states the count and rate actually achieved.
//
// Exit codes: 0 every operation succeeded; 1 an operation did not, or the manifest could not be
// written (the manifest says which operation); 2 usage.

#include <algorithm>
#include <array>
#include <cerrno>
#include <charconv>
#include <chrono>
#include <cstddef>
#include <cstdint>
#include <cstring>
#include <ctime>
#include <exception>
#include <fstream>
#include <functional>
#include <iostream>
#include <map>
#include <optional>
#include <span>
#include <string>
#include <string_view>
#include <system_error>
#include <thread>
#include <utility>
#include <vector>

#include <arpa/inet.h>
#include <fcntl.h>
#include <netinet/in.h>
#include <spawn.h>
#include <sys/socket.h>
#include <sys/stat.h>
#include <sys/wait.h>
#include <unistd.h>
#if defined(__linux__)
#include <sys/syscall.h>
#else
#include <pthread.h>
#endif

namespace {

constexpr int kExitOk = 0;
constexpr int kExitFailed = 1;
constexpr int kExitUsage = 2;

constexpr std::string_view kTool = "af_capacity_workload";
constexpr std::string_view kGeneratorVersion = "1";
constexpr std::uint32_t kMaxRate = 1000000;
constexpr std::uint32_t kMaxSeconds = 3600;
constexpr std::uint32_t kMaxFiles = 4096;
constexpr std::size_t kMaxRootBytes = 150;
/// About 190 bytes a line: 20 million operations make a manifest of about 4 GB. A longer or
/// faster step needs a compact manifest form, which is not designed yet.
constexpr std::uint64_t kMaxOperations = 20000000;
constexpr std::size_t kOutputBuffer = std::size_t{1} << 20U;

enum class Mode : std::uint8_t { file, exec, net };

struct Arguments {
  Mode mode{Mode::file};
  bool mode_set{false};
  std::string workload_id;
  std::uint32_t rate{0};
  std::uint32_t seconds{0};
  std::string root;
  std::uint32_t files{64};
  std::string program;
};

void usage(std::ostream& out) {
  out << "usage: af_capacity_workload --mode file --workload-id <id> --rate <per second>\n"
         "                            --seconds <n> --root <absolute dir> [--files <k>]\n"
         "       af_capacity_workload --mode exec --workload-id <id> --rate <per second>\n"
         "                            --seconds <n> --program <absolute path>\n"
         "       af_capacity_workload --mode net --workload-id <id> --rate <per second>\n"
         "                            --seconds <n>\n"
         "Paced synthetic workload of the capacity evaluation; writes a ground-truth manifest "
         "(format 1.1) on stdout.\n";
}

bool workload_id_ok(std::string_view id) {
  return !id.empty() && id.size() <= 128 && std::ranges::all_of(id, [](char c) {
    return (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') || c == '.' ||
           c == '_' || c == '-';
  });
}

// An absolute path without a trailing slash, "." or ".." components or characters JSON would
// have to escape, so the manifest can carry it as written.
bool absolute_path_ok(std::string_view path) {
  if (path.size() < 2 || path.size() > kMaxRootBytes || path.front() != '/' || path.back() == '/' ||
      path.find("//") != std::string_view::npos || path.find("/./") != std::string_view::npos ||
      path.find("/../") != std::string_view::npos || path.ends_with("/.") ||
      path.ends_with("/..")) {
    return false;
  }
  return std::ranges::all_of(path, [](char c) {
    return static_cast<unsigned char>(c) >= 0x20 && c != '"' && c != '\\' && c != 0x7f;
  });
}

std::optional<std::uint32_t> parse_number(std::string_view name, std::string_view value,
                                          std::uint32_t maximum) {
  std::uint32_t number = 0;
  const char* const end = std::to_address(value.end());
  const auto [pointer, error] = std::from_chars(value.data(), end, number);
  if (error != std::errc{} || pointer != end || number < 1 || number > maximum) {
    std::cerr << kTool << ": " << name << " is 1 to " << maximum << "\n";
    return std::nullopt;
  }
  return number;
}

bool set_option(Arguments& parsed, std::string_view name, const std::string& value) {
  if (name == "--mode") {
    static const std::map<std::string, Mode, std::less<>> kModes{
        {"file", Mode::file}, {"exec", Mode::exec}, {"net", Mode::net}};
    const auto found = kModes.find(value);
    if (found == kModes.end()) {
      std::cerr << kTool << ": --mode is file, exec or net\n";
      return false;
    }
    parsed.mode = found->second;
    parsed.mode_set = true;
    return true;
  }
  static constexpr std::array<std::pair<std::string_view, std::string Arguments::*>, 3> kText{
      {{"--workload-id", &Arguments::workload_id},
       {"--root", &Arguments::root},
       {"--program", &Arguments::program}}};
  for (const auto& [option, member] : kText) {
    if (name == option) {
      parsed.*member = value;
      return true;
    }
  }
  struct Number {
    std::string_view option;
    std::uint32_t Arguments::*member;
    std::uint32_t maximum;
  };
  static constexpr std::array<Number, 3> kNumbers{{{"--rate", &Arguments::rate, kMaxRate},
                                                   {"--seconds", &Arguments::seconds, kMaxSeconds},
                                                   {"--files", &Arguments::files, kMaxFiles}}};
  for (const auto& [option, member, maximum] : kNumbers) {
    if (name == option) {
      const auto number = parse_number(name, value, maximum);
      if (!number.has_value()) {
        return false;
      }
      parsed.*member = *number;
      return true;
    }
  }
  std::cerr << kTool << ": unknown option " << name << "\n";
  return false;
}

bool arguments_valid(const Arguments& parsed) {
  if (!parsed.mode_set || parsed.rate == 0 || parsed.seconds == 0) {
    std::cerr << kTool << ": --mode, --rate and --seconds are required\n";
    return false;
  }
  if (!workload_id_ok(parsed.workload_id)) {
    std::cerr << kTool << ": --workload-id must match ^[A-Za-z0-9._-]{1,128}$\n";
    return false;
  }
  if (static_cast<std::uint64_t>(parsed.rate) * parsed.seconds > kMaxOperations) {
    std::cerr << kTool << ": --rate times --seconds is at most " << kMaxOperations << "\n";
    return false;
  }
  if (parsed.mode == Mode::file && !absolute_path_ok(parsed.root)) {
    std::cerr << kTool << ": --mode file needs --root, an absolute directory path\n";
    return false;
  }
  if (parsed.mode == Mode::exec && !absolute_path_ok(parsed.program)) {
    std::cerr << kTool << ": --mode exec needs --program, an absolute path\n";
    return false;
  }
  return true;
}

std::optional<Arguments> parse_arguments(std::span<char*> arguments) {
  Arguments parsed;
  for (std::size_t index = 1; index < arguments.size(); ++index) {
    const std::string_view name{arguments[index]};
    if (index + 1 >= arguments.size()) {
      std::cerr << kTool << ": " << name << " needs a value\n";
      return std::nullopt;
    }
    if (!set_option(parsed, name, std::string{arguments[++index]})) {
      return std::nullopt;
    }
  }
  if (!arguments_valid(parsed)) {
    return std::nullopt;
  }
  return parsed;
}

std::uint64_t now_ns(clockid_t clock) {
  timespec value{};
  ::clock_gettime(clock, &value);
  return (static_cast<std::uint64_t>(value.tv_sec) * 1000000000ULL) +
         static_cast<std::uint64_t>(value.tv_nsec);
}

std::uint64_t thread_id() {
#if defined(__linux__)
  // NOLINTNEXTLINE(cppcoreguidelines-pro-type-vararg): syscall(2) is variadic
  return static_cast<std::uint64_t>(::syscall(SYS_gettid));
#else
  std::uint64_t id = 0;
  ::pthread_threadid_np(nullptr, &id);
  return id;
#endif
}

/// The errno name the manifest writes for a failed call.
std::string errno_name(int error) {
  static const std::map<int, std::string_view> kNames{
      {EACCES, "EACCES"},
      {EADDRINUSE, "EADDRINUSE"},
      {EADDRNOTAVAIL, "EADDRNOTAVAIL"},
      {EAGAIN, "EAGAIN"},
      {ECONNREFUSED, "ECONNREFUSED"},
      {ECONNRESET, "ECONNRESET"},
      {EINTR, "EINTR"},
      {EMFILE, "EMFILE"},
      {ENFILE, "ENFILE"},
      {ENOENT, "ENOENT"},
      {ENOMEM, "ENOMEM"},
      {ETIMEDOUT, "ETIMEDOUT"},
  };
  const auto found = kNames.find(error);
  return found != kNames.end() ? std::string{found->second} : "errno_" + std::to_string(error);
}

std::string json_text(std::string_view text) {
  // Every text written is checked to need no escaping (absolute_path_ok, workload_id_ok).
  return "\"" + std::string{text} + "\"";
}

std::string decimal(std::uint64_t value) { return json_text(std::to_string(value)); }

std::optional<std::string> own_cgroup_id() {
  std::ifstream input("/proc/self/cgroup");
  std::string line;
  while (std::getline(input, line)) {
    if (line.starts_with("0::")) {
      struct stat info {};
      const std::string directory = "/sys/fs/cgroup" + line.substr(3);
      if (::stat(directory.c_str(), &info) == 0) {
        return std::to_string(info.st_ino);
      }
    }
  }
  return std::nullopt;
}

/// The manifest on stdout, buffered here so that writing it costs few system calls (write(2) is
/// not a call the sensor observes).
class Manifest {
 public:
  Manifest() { pending_.reserve(kOutputBuffer + 512); }
  Manifest(const Manifest&) = delete;
  Manifest& operator=(const Manifest&) = delete;
  Manifest(Manifest&&) = delete;
  Manifest& operator=(Manifest&&) = delete;
  // run() flushes explicitly. A manifest an exception cut short has no trailer, so it is
  // incomplete and invalid whether or not its lines reach the file.
  ~Manifest() = default;

  void write(const std::string& line) {
    pending_ += line;
    pending_ += '\n';
    if (pending_.size() >= kOutputBuffer) {
      static_cast<void>(flush());
    }
  }

  /// False when a write failed, now or earlier.
  bool flush() {
    std::size_t written = 0;
    while (ok_ && written < pending_.size()) {
      const std::string_view rest = std::string_view{pending_}.substr(written);
      const ssize_t result = ::write(STDOUT_FILENO, rest.data(), rest.size());
      if (result < 0 && errno == EINTR) {
        continue;
      }
      if (result <= 0) {
        ok_ = false;
        break;
      }
      written += static_cast<std::size_t>(result);
    }
    pending_.clear();
    return ok_;
  }

  /// One operation line. `result` is "ok", an errno name or a child's status; `identity` the
  /// members of its identity object, or nullopt when it has none (it could not be determined,
  /// or the operation has nothing to identify).
  void operation(std::string_view op, std::string_view target, const std::string& result,
                 const std::optional<std::string>& identity) {
    const std::uint64_t mono = now_ns(CLOCK_MONOTONIC);
    const std::uint64_t real = now_ns(CLOCK_REALTIME);
    ++count_;
    ++by_op_[std::string{op}];
    if (result != "ok") {
      ++failed_;
    }
    write("{\"n\":" + std::to_string(count_) + ",\"op\":" + json_text(op) +
          ",\"monotonic_ns\":" + decimal(mono) + ",\"realtime_ns\":" + decimal(real) +
          ",\"target\":" + json_text(target) + ",\"result\":" + json_text(result) +
          (identity.has_value() ? ",\"identity\":{" + *identity + "}" : std::string{}) + "}");
  }

  [[nodiscard]] std::uint64_t count() const { return count_; }
  [[nodiscard]] std::uint64_t failed() const { return failed_; }
  [[nodiscard]] const std::map<std::string, std::uint64_t>& by_op() const { return by_op_; }

 private:
  std::string pending_;
  std::uint64_t count_{0};
  std::uint64_t failed_{0};
  std::map<std::string, std::uint64_t> by_op_;
  bool ok_{true};
};

std::string result_of(int error) { return error == 0 ? std::string{"ok"} : errno_name(error); }

std::string pid_identity(long pid) { return "\"pid\":" + std::to_string(pid); }

/// One mode's setup and its operation; each operation writes its own manifest lines.
class Generator {
 public:
  Generator(const Arguments& arguments, Manifest& manifest)
      : arguments_(arguments), manifest_(manifest) {}
  Generator(const Generator&) = delete;
  Generator& operator=(const Generator&) = delete;
  Generator(Generator&&) = delete;
  Generator& operator=(Generator&&) = delete;
  ~Generator() {
    if (listener_ >= 0) {
      ::close(listener_);
    }
  }

  /// Before the window: false, with a message, when the mode cannot run here.
  bool set_up() {
    switch (arguments_.mode) {
      case Mode::file:
        return set_up_files();
      case Mode::exec:
        if (::access(arguments_.program.c_str(), X_OK) != 0) {
          std::cerr << kTool << ": --program is not executable\n";
          return false;
        }
        return true;
      case Mode::net:
        return set_up_listener();
    }
    return false;
  }

  void operate(std::uint64_t index) {
    switch (arguments_.mode) {
      case Mode::file:
        open_one(index);
        return;
      case Mode::exec:
        spawn_one();
        return;
      case Mode::net:
        connect_one();
        return;
    }
  }

  [[nodiscard]] std::string mode_name() const {
    switch (arguments_.mode) {
      case Mode::file:
        return "w-file";
      case Mode::exec:
        return "w-exec";
      case Mode::net:
        return "w-net";
    }
    return "unknown";
  }

  [[nodiscard]] std::string mode_fields() const {
    switch (arguments_.mode) {
      case Mode::file:
        return ",\"root\":" + json_text(arguments_.root) +
               ",\"files\":" + std::to_string(arguments_.files);
      case Mode::exec:
        return ",\"program\":" + json_text(arguments_.program);
      case Mode::net:
        return ",\"listener\":" + json_text(target_);
    }
    return "";
  }

 private:
  bool set_up_files() {
    struct stat info {};
    if (::stat(arguments_.root.c_str(), &info) != 0 || !S_ISDIR(info.st_mode) ||
        info.st_uid != ::getuid()) {
      std::cerr << kTool << ": --root must be an existing directory owned by the caller\n";
      return false;
    }
    for (std::uint32_t index = 0; index < arguments_.files; ++index) {
      const std::string number = std::to_string(index);
      std::string path = arguments_.root + "/f-" +
                         std::string(number.size() < 4 ? 4 - number.size() : 0, '0') + number;
      // NOLINTNEXTLINE(cppcoreguidelines-pro-type-vararg): open(2) is variadic
      const int fd = ::open(path.c_str(), O_WRONLY | O_CREAT | O_CLOEXEC, 0600);
      if (fd < 0) {
        std::cerr << kTool << ": cannot create " << path << "\n";
        return false;
      }
      ::close(fd);
      paths_.push_back(std::move(path));
    }
    return true;
  }

  bool set_up_listener() {
    listener_ = ::socket(AF_INET, SOCK_STREAM, 0);
    sockaddr_in address{};
    address.sin_family = AF_INET;
    address.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
    socklen_t length = sizeof(address);
    // NOLINTBEGIN(cppcoreguidelines-pro-type-reinterpret-cast): the sockets API requires it
    if (listener_ < 0 ||
        ::bind(listener_, reinterpret_cast<const sockaddr*>(&address), sizeof(address)) != 0 ||
        ::listen(listener_, 128) != 0 ||
        ::getsockname(listener_, reinterpret_cast<sockaddr*>(&address), &length) != 0) {
      // NOLINTEND(cppcoreguidelines-pro-type-reinterpret-cast)
      std::cerr << kTool << ": cannot listen on IPv4 loopback\n";
      return false;
    }
    listener_address_ = address;
    port_ = ntohs(address.sin_port);
    target_ = "127.0.0.1:" + std::to_string(port_);
    return true;
  }

  void open_one(std::uint64_t index) {
    const std::string& path = paths_[index % paths_.size()];
    // NOLINTNEXTLINE(cppcoreguidelines-pro-type-vararg): open(2) is variadic
    const int fd = ::open(path.c_str(), O_RDONLY | O_CLOEXEC);
    const int error = fd < 0 ? errno : 0;
    manifest_.operation("file_open", path, result_of(error),
                        pid_identity(::getpid()) + ",\"tid\":" + std::to_string(tid_));
    if (fd >= 0) {
      ::close(fd);
      manifest_.operation("file_close", path, "ok", std::nullopt);
    }
  }

  void spawn_one() {
    pid_t child = 0;
    std::array<char*, 2> argv{program_.data(), nullptr};
    std::array<char*, 1> environment{nullptr};
    const int error = ::posix_spawn(&child, arguments_.program.c_str(), nullptr, nullptr,
                                    argv.data(), environment.data());
    if (error != 0) {
      // No child, so nothing to identify: the line has no identity rather than an invented one.
      manifest_.operation("exec", arguments_.program, result_of(error), std::nullopt);
      return;
    }
    manifest_.operation("exec", arguments_.program, "ok", pid_identity(child));
    int status = 0;
    pid_t waited = ::waitpid(child, &status, 0);
    while (waited < 0 && errno == EINTR) {
      waited = ::waitpid(child, &status, 0);
    }
    std::string result = "ok";
    if (waited != child) {
      result = "wait_failed";
    } else if (!WIFEXITED(status)) {
      result = "signal_" + std::to_string(WTERMSIG(status));
    } else if (WEXITSTATUS(status) != 0) {
      result = "exit_status_" + std::to_string(WEXITSTATUS(status));
    }
    manifest_.operation("exit", arguments_.program, result, pid_identity(child));
  }

  void connect_one() {
    const int client = ::socket(AF_INET, SOCK_STREAM, 0);
    std::uint16_t local = 0;
    int error = client < 0 ? errno : 0;
    // NOLINTBEGIN(cppcoreguidelines-pro-type-reinterpret-cast): the sockets API requires it
    if (error == 0 && ::connect(client, reinterpret_cast<const sockaddr*>(&listener_address_),
                                sizeof(listener_address_)) != 0) {
      error = errno;
    }
    if (error == 0) {
      sockaddr_in own{};
      socklen_t length = sizeof(own);
      if (::getsockname(client, reinterpret_cast<sockaddr*>(&own), &length) == 0) {
        local = ntohs(own.sin_port);
      }
    }
    // NOLINTEND(cppcoreguidelines-pro-type-reinterpret-cast)
    // Without its local port the connection has no identity; it is still an operation.
    const std::optional<std::string> identity =
        local == 0 ? std::nullopt
                   : std::optional<std::string>{R"("src_port":)" + std::to_string(local) +
                                                R"(,"dst_addr":"127.0.0.1","dst_port":)" +
                                                std::to_string(port_)};
    manifest_.operation("tcp_connect", target_, result_of(error), identity);
    if (error != 0) {
      if (client >= 0) {
        ::close(client);
      }
      return;
    }
    const int server = ::accept(listener_, nullptr, nullptr);
    ::close(client);
    manifest_.operation("tcp_close", target_, "ok", identity);
    if (server >= 0) {
      // Read the client's FIN, so both sides close in order, then close the server side.
      std::array<char, 16> buffer{};
      static_cast<void>(::recv(server, buffer.data(), buffer.size(), 0));
      ::close(server);
    }
  }

  const Arguments& arguments_;
  Manifest& manifest_;
  /// posix_spawn takes a mutable argv.
  std::string program_{arguments_.program};
  std::vector<std::string> paths_;
  std::uint64_t tid_{thread_id()};
  int listener_{-1};
  sockaddr_in listener_address_{};
  std::uint16_t port_{0};
  std::string target_;
};

int run(std::span<char*> arguments) {
  const auto parsed = parse_arguments(arguments);
  if (!parsed.has_value()) {
    usage(std::cerr);
    return kExitUsage;
  }
  Manifest manifest;
  Generator generator(*parsed, manifest);
  const auto cgroup = own_cgroup_id();
  if (!generator.set_up()) {
    return kExitFailed;
  }
  using Clock = std::chrono::steady_clock;
  const std::uint64_t offered_total = static_cast<std::uint64_t>(parsed->rate) * parsed->seconds;
  const std::uint64_t started_monotonic = now_ns(CLOCK_MONOTONIC);
  const std::uint64_t started_realtime = now_ns(CLOCK_REALTIME);
  manifest.write(
      "{\"schema\":\"agentforge.sensor.lab_ground_truth\",\"schema_version\":\"1.1\","
      "\"workload_id\":" +
      json_text(parsed->workload_id) + ",\"generator\":" + json_text(kTool) +
      ",\"generator_version\":" + json_text(kGeneratorVersion) + ",\"mode\":" +
      json_text(generator.mode_name()) + ",\"generator_pid\":" + std::to_string(::getpid()) +
      ",\"cgroup_id\":" + (cgroup.has_value() ? json_text(*cgroup) : "null") +
      ",\"offered_per_second\":" + std::to_string(parsed->rate) +
      ",\"seconds\":" + std::to_string(parsed->seconds) + generator.mode_fields() +
      ",\"started_monotonic_ns\":" + decimal(started_monotonic) +
      ",\"started_realtime_ns\":" + decimal(started_realtime) + "}");
  std::uint64_t done = 0;
  std::uint64_t max_backlog = 0;
  const auto start = Clock::now();
  const auto stop_at = start + std::chrono::seconds(parsed->seconds);
  for (auto now = start; now < stop_at && done < offered_total; now = Clock::now()) {
    const auto elapsed_ns =
        std::chrono::duration_cast<std::chrono::nanoseconds>(now - start).count();
    const auto due = std::min<std::uint64_t>(
        offered_total,
        static_cast<std::uint64_t>((static_cast<long double>(elapsed_ns) * parsed->rate) / 1e9L) +
            1);
    max_backlog = std::max(max_backlog, due - std::min(due, done));
    for (; done < due; ++done) {
      generator.operate(done);
    }
    std::this_thread::sleep_for(std::chrono::microseconds(200));
  }
  const std::uint64_t finished_monotonic = now_ns(CLOCK_MONOTONIC);
  const std::uint64_t finished_realtime = now_ns(CLOCK_REALTIME);
  const std::uint64_t elapsed = finished_monotonic - started_monotonic;
  const std::uint64_t achieved =
      elapsed > 0 ? static_cast<std::uint64_t>(static_cast<long double>(done) * 1e9L /
                                               static_cast<long double>(elapsed))
                  : 0;
  std::string by_op;
  for (const auto& [op, count] : manifest.by_op()) {
    by_op += (by_op.empty() ? "" : ",") + json_text(op) + ":" + std::to_string(count);
  }
  manifest.write(R"({"end":true,"operations":)" + std::to_string(manifest.count()) +
                 ",\"by_op\":{" + by_op + "},\"offered_operations\":" +
                 std::to_string(offered_total) + ",\"paced_operations\":" + std::to_string(done) +
                 ",\"achieved_per_second\":" + std::to_string(achieved) + ",\"max_backlog\":" +
                 std::to_string(max_backlog) + ",\"failed\":" + std::to_string(manifest.failed()) +
                 ",\"finished_monotonic_ns\":" + decimal(finished_monotonic) +
                 ",\"finished_realtime_ns\":" + decimal(finished_realtime) + "}");
  if (!manifest.flush()) {
    std::cerr << kTool << ": cannot write the manifest\n";
    return kExitFailed;
  }
  std::cerr << kTool << ": " << generator.mode_name() << " offered " << offered_total << ", paced "
            << done << ", achieved " << achieved << "/s, failed " << manifest.failed() << "\n";
  return manifest.failed() == 0 ? kExitOk : kExitFailed;
}

}  // namespace

int main(int argc, char** argv) {
  try {
    return run(std::span<char*>(argv, static_cast<std::size_t>(argc)));
  } catch (const std::exception& error) {
    std::cerr << kTool << ": unexpected error: " << error.what() << "\n";
  } catch (...) {
    std::cerr << kTool << ": unexpected error\n";
  }
  return kExitFailed;
}
