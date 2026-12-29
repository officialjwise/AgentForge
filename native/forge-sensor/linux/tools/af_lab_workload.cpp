// af_lab_workload: the synthetic file and loopback TCP workload of the Phase 1C lab run and of
// the owner demonstration (Linux only). It needs no privilege and loads nothing into the kernel.
//
// It makes a fixed sequence of system calls inside one synthetic directory and over loopback
// sockets it opens itself, checks that each call returned what the sequence expects, and writes a
// manifest of what a ForgeSensor that observes this process must report. forge_sensor_lab_check
// compares the manifest with the sensor's events.
//
// The manifest holds the path text the sensor is expected to WRITE under the lab redaction policy
// (--print-policy), never a name the policy hides: the three markers given on the command line
// (a file name, file content, a TCP payload) appear in what this process does and must appear in
// no sensor output and not in the manifest.
//
// Exit codes: 0 every call behaved as expected; 1 a call did not; 2 usage.

#include <algorithm>
#include <array>
#include <cerrno>
#include <charconv>
#include <chrono>
#include <cstddef>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <exception>
#include <fstream>
#include <iostream>
#include <memory>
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
#include <linux/openat2.h>
#include <netinet/in.h>
#include <nlohmann/json.hpp>
#include <sys/socket.h>
#include <sys/stat.h>
#include <sys/syscall.h>
#include <sys/time.h>
#include <unistd.h>

#include "control_pacing.hpp"

namespace {

using json = nlohmann::ordered_json;

constexpr int kExitOk = 0;
constexpr int kExitUnexpected = 1;
constexpr int kExitUsage = 2;

constexpr std::string_view kManifestSchema = "agentforge.sensor.lab_file_net_manifest";
constexpr std::string_view kPolicySchema = "agentforge.sensor.redaction_policy";
constexpr std::string_view kPolicyVersion = "lab-file-net-1";
constexpr std::string_view kRedactedMarker = "<redacted>";
/// Bytes of a requested path the kernel program keeps.
constexpr std::size_t kPathFieldBytes = 255;
constexpr std::size_t kMaxRootBytes = 150;
constexpr std::uint32_t kMaxBurst = 100000;
/// Paced open rate (DC-SEN-023 capacity steps): opens per second and duration bounds.
constexpr std::uint32_t kMaxRate = 1000000;
constexpr std::uint32_t kMaxRateSeconds = 60;
/// The control of a capacity step (--control-opens): pairs per second, and its longest run.
constexpr std::uint32_t kMaxControlRate = 1000;
constexpr std::chrono::seconds kMaxControlRun{600};

struct Arguments {
  std::string root;
  std::string manifest;
  bool print_policy{false};
  std::uint32_t burst{0};
  std::uint32_t time_opens{0};
  std::uint32_t rate_opens{0};
  std::uint32_t rate_seconds{0};
  std::uint32_t control_opens{0};
  std::string started_file;
  std::string stop_file;
  std::string name_marker{"name-marker"};
  std::string content_marker{"content-marker"};
  std::string payload_marker{"payload-marker"};
};

void usage(std::ostream& out) {
  out << "usage: af_lab_workload --root <absolute dir> --print-policy\n"
         "       af_lab_workload --root <absolute dir> --manifest <file> [--burst <n>]\n"
         "                       [--name-marker <text>] [--content-marker <text>]\n"
         "                       [--payload-marker <text>] [--argv-marker <text>]\n"
         "       af_lab_workload --root <absolute dir> --time-opens <n>\n"
         "       af_lab_workload --root <absolute dir> --rate-opens <per second> --seconds <n>\n"
         "       af_lab_workload --root <absolute dir> --control-opens <per second>\n"
         "                       --started-file <file> --stop-file <file>\n"
         "Synthetic lab workload: file operations under <dir> and loopback TCP connections.\n"
         "--time-opens opens and closes one file under <dir> <n> times and prints the time "
         "taken.\n"
         "--rate-opens paces open and close pairs of one file at the given rate for <n> seconds "
         "and prints the rate achieved (capacity measurement, DC-SEN-023).\n"
         "--control-opens does the same slowly, outside the observed scope, until <stop-file> "
         "exists;\nit creates <started-file> after its first pair, sleeps between pairs and never "
         "catches up.\n";
}

bool marker_ok(std::string_view text) {
  if (text.empty() || text.size() > 64) {
    return false;
  }
  return std::ranges::all_of(text, [](char c) {
    return (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') || c == '-' ||
           c == '_';
  });
}

// An absolute path without a trailing slash, "." or ".." components, as a redaction rule needs.
bool root_ok(std::string_view root) {
  if (root.size() < 2 || root.size() > kMaxRootBytes || root.front() != '/' || root.back() == '/' ||
      root.find("//") != std::string_view::npos || root.find("/./") != std::string_view::npos ||
      root.find("/../") != std::string_view::npos || root.ends_with("/.") ||
      root.ends_with("/..")) {
    return false;
  }
  return std::ranges::all_of(root, [](char c) {
    return static_cast<unsigned char>(c) >= 0x20 && c != '"' && c != '\\' && c != 0x7f;
  });
}

// A count option: minimum to kMaxBurst, or nullopt with a message.
std::optional<std::uint32_t> parse_count(std::string_view name, std::string_view value,
                                         std::uint32_t minimum) {
  std::uint32_t count = 0;
  const char* const end = std::to_address(value.end());
  const auto [pointer, error] = std::from_chars(value.data(), end, count);
  if (error != std::errc{} || pointer != end || count < minimum || count > kMaxBurst) {
    std::cerr << "af_lab_workload: " << name << " is " << minimum << " to " << kMaxBurst << "\n";
    return std::nullopt;
  }
  return count;
}

// Stores one option that takes a value. False, with a message, for an unknown option or a bad
// value.
bool set_option(Arguments& parsed, std::string_view name, const std::string& value) {
  static constexpr std::array<std::pair<std::string_view, std::string Arguments::*>, 7> kText{
      {{"--root", &Arguments::root},
       {"--manifest", &Arguments::manifest},
       {"--name-marker", &Arguments::name_marker},
       {"--content-marker", &Arguments::content_marker},
       {"--payload-marker", &Arguments::payload_marker},
       {"--started-file", &Arguments::started_file},
       {"--stop-file", &Arguments::stop_file}}};
  for (const auto& [option, member] : kText) {
    if (name == option) {
      parsed.*member = value;
      return true;
    }
  }
  if (name == "--argv-marker") {
    return true;  // present in argv only: the sensor must not report it (privacy check)
  }
  if (name == "--burst" || name == "--time-opens") {
    const bool burst = name == "--burst";
    const auto count = parse_count(name, value, burst ? 0U : 1U);
    if (!count.has_value()) {
      return false;
    }
    (burst ? parsed.burst : parsed.time_opens) = *count;
    return true;
  }
  if (name == "--rate-opens" || name == "--seconds") {
    const bool rate = name == "--rate-opens";
    const std::uint32_t maximum = rate ? kMaxRate : kMaxRateSeconds;
    std::uint32_t number = 0;
    const char* const end = std::to_address(value.end());
    const auto [pointer, error] = std::from_chars(value.data(), end, number);
    if (error != std::errc{} || pointer != end || number < 1 || number > maximum) {
      std::cerr << "af_lab_workload: " << name << " is 1 to " << maximum << "\n";
      return false;
    }
    (rate ? parsed.rate_opens : parsed.rate_seconds) = number;
    return true;
  }
  if (name == "--control-opens") {
    const auto rate = parse_count(name, value, 1U);
    if (!rate.has_value() || *rate > kMaxControlRate) {
      std::cerr << "af_lab_workload: " << name << " is 1 to " << kMaxControlRate << "\n";
      return false;
    }
    parsed.control_opens = *rate;
    return true;
  }
  std::cerr << "af_lab_workload: unknown option " << name << "\n";
  return false;
}

bool arguments_valid(const Arguments& parsed) {
  if (!root_ok(parsed.root)) {
    std::cerr << "af_lab_workload: --root must be an absolute path of at most " << kMaxRootBytes
              << " bytes without a trailing slash\n";
    return false;
  }
  if ((parsed.rate_opens == 0) != (parsed.rate_seconds == 0)) {
    std::cerr << "af_lab_workload: --rate-opens and --seconds go together\n";
    return false;
  }
  const bool control_files = !parsed.started_file.empty() && !parsed.stop_file.empty();
  if ((parsed.control_opens != 0) != control_files ||
      parsed.started_file.empty() != parsed.stop_file.empty()) {
    std::cerr << "af_lab_workload: --control-opens, --started-file and --stop-file go together\n";
    return false;
  }
  if (!parsed.print_policy && parsed.time_opens == 0 && parsed.rate_opens == 0 &&
      parsed.control_opens == 0 && parsed.manifest.empty()) {
    std::cerr << "af_lab_workload: --manifest is required\n";
    return false;
  }
  if (!marker_ok(parsed.name_marker) || !marker_ok(parsed.content_marker) ||
      !marker_ok(parsed.payload_marker)) {
    std::cerr << "af_lab_workload: a marker is 1 to 64 letters, digits, '-' or '_'\n";
    return false;
  }
  return true;
}

std::optional<Arguments> parse_arguments(std::span<char*> arguments) {
  Arguments parsed;
  for (std::size_t index = 1; index < arguments.size(); ++index) {
    const std::string_view name{arguments[index]};
    if (name == "--print-policy") {
      parsed.print_policy = true;
      continue;
    }
    if (index + 1 >= arguments.size()) {
      std::cerr << "af_lab_workload: " << name << " needs a value\n";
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

/// The lab redaction policy for a root: <root>/secret is dropped, <root>/private keeps its
/// prefix only, the rest of <root> is written in full, everything else is redacted.
json lab_policy(const std::string& root) {
  return {{"schema", kPolicySchema},
          {"schema_version", "1.0"},
          {"policy_version", kPolicyVersion},
          {"rules", json::array({{{"prefix", root + "/secret"}, {"action", "drop_event"}},
                                 {{"prefix", root + "/private"}, {"action", "prefix_only"}},
                                 {{"prefix", root}, {"action", "verbatim"}}})},
          {"default_action", "prefix_only"}};
}

/// Result of one system call: the returned value and errno (0 on success).
struct Outcome {
  long value{-1};
  int error{0};
};

template <typename... Args>
Outcome raw_syscall(long number, Args... args) {
  errno = 0;
  // The point of this tool is to make exact system calls, which only syscall(2) allows.
  // NOLINTNEXTLINE(cppcoreguidelines-pro-type-vararg)
  const long value = ::syscall(number, args...);
  return Outcome{value, value < 0 ? errno : 0};
}

void close_fd(long fd) {
  if (fd >= 0) {
    ::close(static_cast<int>(fd));
  }
}

/// What the sensor is expected to write for one requested path.
struct ExpectedPath {
  std::optional<std::string> text;
  std::string redaction;
  bool truncated{false};
  bool dropped{false};
};

struct FileStep {
  std::string step;
  std::string operation;
  std::string via;
  long tid{0};
  int dirfd{AT_FDCWD};
  ExpectedPath path;
  std::optional<int> new_dirfd;
  std::optional<ExpectedPath> new_path;
  std::uint64_t flags{0};
  /// Set when the open asks for creation: the permission bits requested.
  std::optional<std::uint32_t> mode;
  int error{0};
  std::vector<std::string> flag_names;
};

struct TcpStep {
  std::string step;
  std::string family;
  std::string address;
  std::uint16_t dst_port{0};
  std::optional<std::uint16_t> src_port;
  bool established{false};
};

json dirfd_json(int dirfd) { return dirfd == AT_FDCWD ? json(nullptr) : json(dirfd); }

json path_json(const ExpectedPath& path) {
  return path.text.has_value() ? json(*path.text) : json(nullptr);
}

json to_json(const FileStep& step) {
  const bool emitted = !step.path.dropped && !(step.new_path.has_value() && step.new_path->dropped);
  json record{{"step", step.step},
              {"operation", step.operation},
              {"via", step.via},
              {"emitted", emitted},
              {"tid", step.tid},
              {"dirfd", dirfd_json(step.dirfd)},
              {"path", emitted ? path_json(step.path) : json(nullptr)},
              {"path_redaction", emitted ? json(step.path.redaction) : json(nullptr)},
              {"path_truncated", step.path.truncated},
              {"new_dirfd", nullptr},
              {"new_path", nullptr},
              {"new_path_redaction", nullptr},
              {"flags", std::to_string(step.flags)},
              {"flag_names", step.flag_names},
              {"mode", step.mode.has_value() ? json(*step.mode) : json(nullptr)},
              {"errno", step.error}};
  if (emitted && step.new_path.has_value()) {
    record["new_dirfd"] = dirfd_json(step.new_dirfd.value_or(AT_FDCWD));
    record["new_path"] = path_json(*step.new_path);
    record["new_path_redaction"] = step.new_path->redaction;
  }
  return record;
}

json to_json(const TcpStep& step) {
  return {{"step", step.step},
          {"family", step.family},
          {"dst_addr", step.address},
          {"dst_port", step.dst_port},
          {"src_port", step.src_port.has_value() ? json(*step.src_port) : json(nullptr)},
          {"established", step.established}};
}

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

/// Runs the sequence and collects the manifest.
class Workload {
 public:
  explicit Workload(Arguments arguments) : arguments_(std::move(arguments)) {}

  /// False when a call did not behave as the sequence expects (already reported on stderr).
  bool run() {
    if (!prepare()) {
      return false;
    }
    file_sequence();
    tcp_exchange(AF_INET, "ipv4_exchange");
    tcp_refused();
    tcp_exchange(AF_INET6, "ipv6_exchange");
    burst();
    return ok_;
  }

  [[nodiscard]] json manifest() const {
    json files = json::array();
    std::size_t dropped = 0;
    for (const auto& step : file_steps_) {
      files.push_back(to_json(step));
      dropped += files.back().at("emitted").get<bool>() ? 0U : 1U;
    }
    json tcp = json::array();
    for (const auto& step : tcp_steps_) {
      tcp.push_back(to_json(step));
    }
    const auto cgroup = own_cgroup_id();
    return {{"schema", kManifestSchema},
            {"schema_version", "1.0"},
            {"pid", ::getpid()},
            {"ppid", ::getppid()},
            {"uid", ::getuid()},
            {"cgroup_id", cgroup.has_value() ? json(*cgroup) : json(nullptr)},
            {"comm", "af_lab_workload"},
            {"root", arguments_.root},
            {"policy_version", kPolicyVersion},
            {"file_ops", files},
            {"dropped_by_policy", dropped},
            {"tcp", tcp},
            {"ipv6", ipv6_},
            {"burst", arguments_.burst},
            {"done", ok_}};
  }

 private:
  [[nodiscard]] std::string in_root(std::string_view name) const {
    return arguments_.root + "/" + std::string{name};
  }

  /// What the lab policy makes of a requested path (lab_policy()).
  [[nodiscard]] ExpectedPath expect(const std::string& requested) const {
    const std::string& root = arguments_.root;
    const auto below = [&](const std::string& prefix) {
      return requested == prefix || requested.starts_with(prefix + "/");
    };
    if (below(root + "/secret")) {
      return ExpectedPath{std::nullopt, "", false, true};
    }
    const bool truncated = requested.size() > kPathFieldBytes;
    if (below(root + "/private")) {
      const std::string text = requested == root + "/private"
                                   ? requested
                                   : root + "/private/" + std::string{kRedactedMarker};
      return ExpectedPath{text, "prefix_only", truncated, false};
    }
    if (below(root)) {
      return ExpectedPath{requested.substr(0, kPathFieldBytes), "verbatim", truncated, false};
    }
    return ExpectedPath{std::string{kRedactedMarker}, "redacted", truncated, false};
  }

  void unexpected(const std::string& step, const Outcome& outcome, int expected_error) {
    std::cerr << "af_lab_workload: step " << step << ": expected errno " << expected_error
              << ", got " << outcome.error << "\n";
    ok_ = false;
  }

  static long tid() { return raw_syscall(SYS_gettid).value; }

  bool prepare() {
    struct stat info {};
    if (::stat(arguments_.root.c_str(), &info) != 0 || !S_ISDIR(info.st_mode) ||
        info.st_uid != ::getuid()) {
      std::cerr << "af_lab_workload: --root must be an existing directory owned by the caller\n";
      return false;
    }
    // mkdir is not a system call the sensor decodes (coverage: other_path_syscalls).
    for (const char* name : {"private", "secret"}) {
      if (::mkdir(in_root(name).c_str(), 0700) != 0 && errno != EEXIST) {
        std::cerr << "af_lab_workload: cannot create " << name << " under the root\n";
        return false;
      }
    }
    return true;
  }

  /// openat. Returns the descriptor (the caller closes it) or -1.
  long open_step(const std::string& step, int dirfd, const std::string& path, int flags,
                 mode_t mode, int expected_error, std::vector<std::string> flag_names = {}) {
    const Outcome outcome = raw_syscall(SYS_openat, dirfd, path.c_str(), flags, mode);
    if (outcome.error != expected_error) {
      unexpected(step, outcome, expected_error);
    }
    FileStep record;
    record.step = step;
    record.operation = "open";
    record.via = "openat";
    record.tid = tid();
    record.dirfd = dirfd;
    record.path = expect(path);
    record.flags = static_cast<std::uint32_t>(flags);
    if ((flags & O_CREAT) != 0) {
      record.mode = mode & 07777U;
    }
    record.error = outcome.error;
    record.flag_names = std::move(flag_names);
    file_steps_.push_back(std::move(record));
    return outcome.value;
  }

  void unlink_step(const std::string& step, const std::string& path, int flags,
                   int expected_error) {
    const Outcome outcome = raw_syscall(SYS_unlinkat, AT_FDCWD, path.c_str(), flags);
    if (outcome.error != expected_error) {
      unexpected(step, outcome, expected_error);
    }
    FileStep record;
    record.step = step;
    record.operation = "unlink";
    record.via = "unlinkat";
    record.tid = tid();
    record.path = expect(path);
    record.flags = static_cast<std::uint32_t>(flags);
    record.error = outcome.error;
    if ((flags & AT_REMOVEDIR) != 0) {
      record.flag_names = {"AT_REMOVEDIR"};
    }
    file_steps_.push_back(std::move(record));
  }

  /// renameat2 when `rename_flags` is set, else renameat.
  void rename_step(const std::string& step, const std::string& from, const std::string& to,
                   std::optional<unsigned> rename_flags, int expected_error) {
    const Outcome outcome =
        rename_flags.has_value()
            ? raw_syscall(SYS_renameat2, AT_FDCWD, from.c_str(), AT_FDCWD, to.c_str(),
                          *rename_flags)
            : raw_syscall(SYS_renameat, AT_FDCWD, from.c_str(), AT_FDCWD, to.c_str());
    if (outcome.error != expected_error) {
      unexpected(step, outcome, expected_error);
    }
    FileStep record;
    record.step = step;
    record.operation = "rename";
    record.via = rename_flags.has_value() ? "renameat2" : "renameat";
    record.tid = tid();
    record.path = expect(from);
    record.new_dirfd = AT_FDCWD;
    record.new_path = expect(to);
    record.flags = rename_flags.value_or(0);
    record.error = outcome.error;
    if ((record.flags & 1U) != 0) {
      record.flag_names = {"RENAME_NOREPLACE"};
    }
    file_steps_.push_back(std::move(record));
  }

  void openat2_step() {
    const std::string path = in_root("b.txt");
    open_how how{};
    how.flags = O_WRONLY | O_CREAT | O_CLOEXEC;
    how.mode = 0644;
    const Outcome outcome = raw_syscall(SYS_openat2, AT_FDCWD, path.c_str(), &how, sizeof(how));
    if (outcome.error != 0) {
      unexpected("openat2", outcome, 0);
    }
    close_fd(outcome.value);
    FileStep record;
    record.step = "openat2";
    record.operation = "open";
    record.via = "openat2";
    record.tid = tid();
    record.path = expect(path);
    record.flags = how.flags;
    record.mode = 0644;
    record.error = outcome.error;
    record.flag_names = {"O_WRONLY", "O_CREAT"};
    file_steps_.push_back(std::move(record));
  }

  /// A path pointer the kernel cannot read: the call fails with EFAULT and the sensor reports
  /// the open without a path.
  void bad_pointer_step() {
    // NOLINTNEXTLINE(performance-no-int-to-ptr,cppcoreguidelines-pro-type-reinterpret-cast)
    const char* unreadable = reinterpret_cast<const char*>(std::uintptr_t{1});
    const Outcome outcome = raw_syscall(SYS_openat, AT_FDCWD, unreadable, O_RDONLY | O_CLOEXEC, 0);
    if (outcome.error != EFAULT) {
      unexpected("bad_pointer", outcome, EFAULT);
    }
    close_fd(outcome.value);
    FileStep record;
    record.step = "bad_pointer";
    record.operation = "open";
    record.via = "openat";
    record.tid = tid();
    record.path = ExpectedPath{std::nullopt, "unavailable", false, false};
    record.flags = static_cast<std::uint32_t>(O_RDONLY | O_CLOEXEC);
    record.error = outcome.error;
    file_steps_.push_back(std::move(record));
  }

  void file_sequence() {
    const std::string a = in_root("a.txt");
    const int create = O_WRONLY | O_CREAT | O_EXCL | O_CLOEXEC;

    // Create a file and write the content marker: the sensor never reads file content.
    long fd = open_step("create", AT_FDCWD, a, create, 0640, 0, {"O_WRONLY", "O_CREAT", "O_EXCL"});
    if (fd >= 0 && ::write(static_cast<int>(fd), arguments_.content_marker.data(),
                           arguments_.content_marker.size()) < 0) {
      std::cerr << "af_lab_workload: cannot write the content marker\n";
      ok_ = false;
    }
    close_fd(fd);
    fd = open_step("read", AT_FDCWD, a, O_RDONLY | O_CLOEXEC, 0, 0, {"O_RDONLY"});
    std::array<char, 128> content{};
    if (fd >= 0 && ::read(static_cast<int>(fd), content.data(), content.size()) < 0) {
      ok_ = false;
    }
    close_fd(fd);
    close_fd(
        open_step("missing", AT_FDCWD, in_root("missing.txt"), O_RDONLY | O_CLOEXEC, 0, ENOENT));
    close_fd(open_step("exists", AT_FDCWD, a, create, 0600, EEXIST));

    // A path relative to a directory descriptor: its target cannot be told from the text, so the
    // policy redacts it, and the event carries the descriptor number.
    const long root_fd =
        open_step("root_dir", AT_FDCWD, arguments_.root, O_RDONLY | O_DIRECTORY | O_CLOEXEC, 0, 0,
                  {"O_RDONLY", "O_DIRECTORY"});
    if (root_fd >= 0) {
      close_fd(open_step("relative", static_cast<int>(root_fd),
                         "relative-" + arguments_.name_marker + ".txt",
                         O_WRONLY | O_CREAT | O_CLOEXEC, 0600, 0));
    }
    close_fd(root_fd);

    openat2_step();
    // A name longer than the 255 bytes the kernel program keeps: cut and marked truncated.
    close_fd(open_step("long_name", AT_FDCWD, in_root(std::string(300, 'x')), O_RDONLY | O_CLOEXEC,
                       0, ENAMETOOLONG));
    // This file stays after the run and holds the content marker, so the harness can show that
    // the markers were really used while no sensor output carries them.
    fd = open_step("private", AT_FDCWD, in_root("private/p-" + arguments_.name_marker + ".txt"),
                   O_WRONLY | O_CREAT | O_CLOEXEC, 0600, 0);
    if (fd >= 0 && ::write(static_cast<int>(fd), arguments_.content_marker.data(),
                           arguments_.content_marker.size()) < 0) {
      std::cerr << "af_lab_workload: cannot write the content marker\n";
      ok_ = false;
    }
    close_fd(fd);
    close_fd(open_step("secret", AT_FDCWD, in_root("secret/s-" + arguments_.name_marker + ".txt"),
                       O_WRONLY | O_CREAT | O_CLOEXEC, 0600, 0));
    bad_pointer_step();

    // The same process on another thread: the event keeps the process key and carries the tid.
    std::thread worker([this] {
      close_fd(open_step("thread", AT_FDCWD, in_root("thread.txt"), O_WRONLY | O_CREAT | O_CLOEXEC,
                         0600, 0));
    });
    worker.join();

    rename_step("rename_noreplace", a, in_root("c.txt"), 1U, 0);  // RENAME_NOREPLACE
    rename_step("rename_missing", in_root("missing.txt"), in_root("d.txt"), 0U, ENOENT);
    rename_step("renameat", in_root("c.txt"), in_root("e.txt"), std::nullopt, 0);
    unlink_step("unlink", in_root("e.txt"), 0, 0);
    unlink_step("unlink_missing", in_root("missing.txt"), 0, ENOENT);
    if (::mkdir(in_root("dir").c_str(), 0700) != 0) {
      ok_ = false;
    }
    unlink_step("remove_dir", in_root("dir"), AT_REMOVEDIR, 0);
  }

  struct Endpoint {
    sockaddr_storage storage{};
    socklen_t length{0};
  };

  static Endpoint loopback(int family, std::uint16_t port) {
    Endpoint endpoint;
    if (family == AF_INET) {
      sockaddr_in address{};
      address.sin_family = AF_INET;
      address.sin_port = htons(port);
      address.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
      std::memcpy(&endpoint.storage, &address, sizeof(address));
      endpoint.length = sizeof(address);
    } else {
      sockaddr_in6 address{};
      address.sin6_family = AF_INET6;
      address.sin6_port = htons(port);
      address.sin6_addr = in6addr_loopback;
      std::memcpy(&endpoint.storage, &address, sizeof(address));
      endpoint.length = sizeof(address);
    }
    return endpoint;
  }

  static const sockaddr* as_sockaddr(const Endpoint& endpoint) {
    // NOLINTNEXTLINE(cppcoreguidelines-pro-type-reinterpret-cast): the sockets API requires it
    return reinterpret_cast<const sockaddr*>(&endpoint.storage);
  }

  /// The local port of a bound or connected socket, or nullopt.
  static std::optional<std::uint16_t> local_port(int fd, int family) {
    Endpoint endpoint;
    endpoint.length = sizeof(endpoint.storage);
    // NOLINTNEXTLINE(cppcoreguidelines-pro-type-reinterpret-cast): the sockets API requires it
    if (::getsockname(fd, reinterpret_cast<sockaddr*>(&endpoint.storage), &endpoint.length) != 0) {
      return std::nullopt;
    }
    if (family == AF_INET) {
      sockaddr_in address{};
      std::memcpy(&address, &endpoint.storage, sizeof(address));
      return ntohs(address.sin_port);
    }
    sockaddr_in6 address{};
    std::memcpy(&address, &endpoint.storage, sizeof(address));
    return ntohs(address.sin6_port);
  }

  /// A loopback TCP socket with send and receive time limits, so the workload can never hang.
  static int tcp_socket(int family) {
    const int fd = ::socket(family, SOCK_STREAM | SOCK_CLOEXEC, 0);
    if (fd >= 0) {
      const timeval limit{5, 0};
      ::setsockopt(fd, SOL_SOCKET, SO_RCVTIMEO, &limit, sizeof(limit));
      ::setsockopt(fd, SOL_SOCKET, SO_SNDTIMEO, &limit, sizeof(limit));
    }
    return fd;
  }

  /// A socket bound to an ephemeral loopback port; listening when `listening`.
  static std::optional<std::pair<int, std::uint16_t>> bound_socket(int family, bool listening) {
    const int fd = tcp_socket(family);
    if (fd < 0) {
      return std::nullopt;
    }
    const Endpoint any_port = loopback(family, 0);
    const auto port = ::bind(fd, as_sockaddr(any_port), any_port.length) == 0
                          ? local_port(fd, family)
                          : std::nullopt;
    if (!port.has_value() || (listening && ::listen(fd, 4) != 0)) {
      ::close(fd);
      return std::nullopt;
    }
    return std::pair{fd, *port};
  }

  /// Listens on a loopback port, connects to it, exchanges one request and one response that
  /// both carry the payload marker, and closes the client first.
  void tcp_exchange(int family, const std::string& step) {
    const bool ipv6 = family == AF_INET6;
    const auto listener = bound_socket(family, true);
    if (!listener.has_value()) {
      if (ipv6) {
        ipv6_ = "unavailable";  // no IPv6 loopback on this host: recorded, not a failure
        return;
      }
      std::cerr << "af_lab_workload: step " << step << ": cannot listen on loopback\n";
      ok_ = false;
      return;
    }
    if (ipv6) {
      ipv6_ = "used";
    }
    const int client = tcp_socket(family);
    const Endpoint server_address = loopback(family, listener->second);
    TcpStep record{
        step, ipv6 ? "ipv6" : "ipv4", ipv6 ? "::1" : "127.0.0.1", listener->second, std::nullopt,
        false};
    if (client >= 0 && ::connect(client, as_sockaddr(server_address), server_address.length) == 0) {
      record.established = true;
      record.src_port = local_port(client, family);
      const int server = ::accept4(listener->first, nullptr, nullptr, SOCK_CLOEXEC);
      const std::string request = "GET /" + arguments_.payload_marker + " HTTP/1.0\r\n\r\n";
      const std::string response = "HTTP/1.0 200 OK\r\n\r\n" + arguments_.payload_marker;
      std::array<char, 256> buffer{};
      const bool exchanged = server >= 0 &&
                             ::send(client, request.data(), request.size(), MSG_NOSIGNAL) > 0 &&
                             ::recv(server, buffer.data(), buffer.size(), 0) > 0 &&
                             ::send(server, response.data(), response.size(), MSG_NOSIGNAL) > 0 &&
                             ::recv(client, buffer.data(), buffer.size(), 0) > 0;
      ::close(client);
      // The server reads the client's FIN before closing, so both sides close in order.
      if (server >= 0) {
        static_cast<void>(::recv(server, buffer.data(), buffer.size(), 0));
        ::close(server);
      }
      if (!exchanged) {
        std::cerr << "af_lab_workload: step " << step << ": the exchange failed\n";
        ok_ = false;
      }
    } else {
      std::cerr << "af_lab_workload: step " << step << ": connect failed (errno " << errno << ")\n";
      ok_ = false;
      close_fd(client);
    }
    ::close(listener->first);
    tcp_steps_.push_back(std::move(record));
  }

  /// Connects to a loopback port that is bound but not listening: the connect is refused.
  void tcp_refused() {
    const auto closed = bound_socket(AF_INET, false);
    if (!closed.has_value()) {
      std::cerr << "af_lab_workload: step ipv4_refused: cannot bind on loopback\n";
      ok_ = false;
      return;
    }
    const int client = tcp_socket(AF_INET);
    const Endpoint address = loopback(AF_INET, closed->second);
    errno = 0;
    const bool refused = client >= 0 &&
                         ::connect(client, as_sockaddr(address), address.length) != 0 &&
                         errno == ECONNREFUSED;
    if (!refused) {
      std::cerr << "af_lab_workload: step ipv4_refused: expected ECONNREFUSED, errno " << errno
                << "\n";
      ok_ = false;
    }
    close_fd(client);
    ::close(closed->first);
    tcp_steps_.push_back(
        TcpStep{"ipv4_refused", "ipv4", "127.0.0.1", closed->second, std::nullopt, false});
  }

  /// Overflow runs: many read-only opens of one file, to fill a small ring buffer.
  void burst() {
    const std::string path = in_root("b.txt");
    for (std::uint32_t index = 0; index < arguments_.burst; ++index) {
      close_fd(raw_syscall(SYS_openat, AT_FDCWD, path.c_str(), O_RDONLY | O_CLOEXEC, 0).value);
    }
  }

  Arguments arguments_;
  std::vector<FileStep> file_steps_;
  std::vector<TcpStep> tcp_steps_;
  std::string ipv6_{"not_run"};
  bool ok_{true};
};

/// One moment on both clocks: steady_clock is CLOCK_MONOTONIC on Linux.
struct Moment {
  std::chrono::steady_clock::time_point steady;
  std::chrono::system_clock::time_point utc;
};

Moment now_moment() {
  const auto utc = std::chrono::system_clock::now();
  return Moment{std::chrono::steady_clock::now(), utc};
}

std::uint64_t elapsed_ns(std::chrono::steady_clock::time_point from,
                         std::chrono::steady_clock::time_point to) {
  return static_cast<std::uint64_t>(
      std::chrono::duration_cast<std::chrono::nanoseconds>(to - from).count());
}

std::string padded(std::uint64_t value, std::size_t width) {
  std::string text = std::to_string(value);
  return text.size() < width ? std::string(width - text.size(), '0') + text : text;
}

/// RFC 3339 in UTC with nine digits. By calendar arithmetic: gmtime_r() may open the time zone
/// file, which the sensor would report as an open of the workload.
std::string rfc3339(std::chrono::system_clock::time_point utc) {
  using namespace std::chrono;  // NOLINT(google-build-using-namespace): calendar types only
  const auto day = floor<days>(utc);
  const year_month_day date{day};
  const hh_mm_ss time{duration_cast<nanoseconds>(utc - day)};
  return padded(static_cast<std::uint64_t>(static_cast<int>(date.year())), 4) + "-" +
         padded(static_cast<unsigned>(date.month()), 2) + "-" +
         padded(static_cast<unsigned>(date.day()), 2) + "T" +
         padded(static_cast<std::uint64_t>(time.hours().count()), 2) + ":" +
         padded(static_cast<std::uint64_t>(time.minutes().count()), 2) + ":" +
         padded(static_cast<std::uint64_t>(time.seconds().count()), 2) + "." +
         padded(static_cast<std::uint64_t>(time.subseconds().count()), 9) + "Z";
}

json moment_json(const Moment& moment) {
  const auto monotonic =
      std::chrono::duration_cast<std::chrono::nanoseconds>(moment.steady.time_since_epoch());
  return {{"utc", rfc3339(moment.utc)}, {"monotonic_ns", std::to_string(monotonic.count())}};
}

/// Opens (read-only) and closes one synthetic file `count` times and prints the time taken. Run
/// with and without the sensor attached, it gives an indicative cost of the file hooks.
int time_opens(const std::string& root, std::uint32_t count) {
  const std::string path = root + "/timing.txt";
  // NOLINTNEXTLINE(cppcoreguidelines-pro-type-vararg): open(2) is variadic
  const int created = ::open(path.c_str(), O_WRONLY | O_CREAT | O_CLOEXEC, 0600);
  if (created < 0) {
    std::cerr << "af_lab_workload: cannot create " << path << "\n";
    return kExitUnexpected;
  }
  ::close(created);
  std::uint32_t failed = 0;
  const Moment begin = now_moment();
  const auto start = begin.steady;
  for (std::uint32_t index = 0; index < count; ++index) {
    // NOLINTNEXTLINE(cppcoreguidelines-pro-type-vararg): open(2) is variadic
    const int fd = ::open(path.c_str(), O_RDONLY | O_CLOEXEC);
    if (fd < 0) {
      ++failed;
    } else {
      ::close(fd);
    }
  }
  const Moment finish = now_moment();
  const auto elapsed =
      std::chrono::duration_cast<std::chrono::nanoseconds>(finish.steady - start).count();
  std::cout << json{{"schema", "agentforge.sensor.lab_open_timing"},
                    {"schema_version", "1.1"},
                    {"opens", count},
                    {"failed", failed},
                    {"elapsed_ns", elapsed},
                    {"ns_per_open_close", elapsed / static_cast<long long>(count)},
                    {"start", moment_json(begin)},
                    {"end", moment_json(finish)}}
                   .dump()
            << "\n";
  return failed == 0 ? kExitOk : kExitUnexpected;
}

/// One control pair: 1 when the open succeeded, else 0.
std::uint64_t control_pair(const std::string& path) {
  // NOLINTNEXTLINE(cppcoreguidelines-pro-type-vararg): open(2) is variadic
  const int fd = ::open(path.c_str(), O_RDONLY | O_CLOEXEC);
  if (fd < 0) {
    return 0;
  }
  ::close(fd);
  return 1;
}

/// The control of a capacity step (1D-P): opens and closes one file `rate` times per second from
/// before the measured load until after it, in a cgroup the sensor must not report. It sleeps until
/// the next pair is due and never catches up (control_pacing.hpp), so pairs done against pairs
/// planned show whether it really ran. Ends when `stop_file` exists, or after kMaxControlRun.
int control_opens(const Arguments& arguments) {
  const std::string path = arguments.root + "/control.txt";
  // NOLINTNEXTLINE(cppcoreguidelines-pro-type-vararg): open(2) is variadic
  const int created = ::open(path.c_str(), O_WRONLY | O_CREAT | O_CLOEXEC, 0600);
  if (created < 0) {
    std::cerr << "af_lab_workload: cannot create " << path << "\n";
    return kExitUnexpected;
  }
  ::close(created);
  using agentforge::sensor::lab::control_next_due_ns;
  using agentforge::sensor::lab::control_pairs_planned;
  const std::uint64_t period_ns = std::uint64_t{1'000'000'000} / arguments.control_opens;
  std::uint64_t operations = 0;
  std::uint64_t tried = 0;
  std::uint64_t planned = 0;
  bool stopped = false;
  const Moment start = now_moment();
  while (true) {
    const std::uint64_t due_at = elapsed_ns(start.steady, std::chrono::steady_clock::now());
    planned = control_pairs_planned(due_at, period_ns);
    operations += control_pair(path);
    ++tried;
    if (tried == 1 && !std::ofstream(arguments.started_file)) {
      std::cerr << "af_lab_workload: cannot create the started file\n";
      return kExitUnexpected;
    }
    stopped = ::access(arguments.stop_file.c_str(), F_OK) == 0;
    const std::uint64_t now = elapsed_ns(start.steady, std::chrono::steady_clock::now());
    if (stopped || std::chrono::nanoseconds(now) >= kMaxControlRun) {
      break;
    }
    std::this_thread::sleep_until(start.steady +
                                  std::chrono::nanoseconds(control_next_due_ns(now, period_ns)));
  }
  const Moment end = now_moment();
  std::cout << json{{"schema", "agentforge.sensor.lab_control"},
                    {"schema_version", "1.0"},
                    {"rate_per_second", arguments.control_opens},
                    {"planned", planned},
                    {"operations", operations},
                    {"failed", tried - operations},
                    {"stopped_by_file", stopped},
                    {"pid", ::getpid()},
                    {"start", moment_json(start)},
                    {"end", moment_json(end)}}
                   .dump()
            << "\n";
  return stopped && operations == tried ? kExitOk : kExitUnexpected;
}

/// Opens (read-only) and closes one synthetic file at `rate` pairs per second for `seconds`
/// seconds. The schedule catches up after a slow interval, so the offered count follows
/// rate * elapsed; the output states the count and rate actually achieved, which can be lower
/// than requested when the guest cannot keep up (the sensor shares its two vCPUs).
int rate_opens(const std::string& root, std::uint32_t rate, std::uint32_t seconds) {
  const std::string path = root + "/capacity.txt";
  // NOLINTNEXTLINE(cppcoreguidelines-pro-type-vararg): open(2) is variadic
  const int created = ::open(path.c_str(), O_WRONLY | O_CREAT | O_CLOEXEC, 0600);
  if (created < 0) {
    std::cerr << "af_lab_workload: cannot create " << path << "\n";
    return kExitUnexpected;
  }
  ::close(created);
  using Clock = std::chrono::steady_clock;
  const auto duration = std::chrono::seconds(seconds);
  const std::uint64_t target_total = static_cast<std::uint64_t>(rate) * seconds;
  std::uint64_t done = 0;
  std::uint64_t failed = 0;
  std::int64_t max_lag = 0;
  const Moment begin = now_moment();
  const auto start = begin.steady;
  const auto stop_at = start + duration;
  for (auto now = start; now < stop_at && done < target_total; now = Clock::now()) {
    const auto elapsed_ns =
        std::chrono::duration_cast<std::chrono::nanoseconds>(now - start).count();
    // Pairs due by now; issue them, then sleep briefly so the rate stays paced.
    const auto due = std::min<std::uint64_t>(
        target_total,
        static_cast<std::uint64_t>((static_cast<long double>(elapsed_ns) * rate) / 1e9L) + 1);
    max_lag = std::max<std::int64_t>(max_lag, static_cast<std::int64_t>(due - std::min(due, done)));
    for (; done < due; ++done) {
      // NOLINTNEXTLINE(cppcoreguidelines-pro-type-vararg): open(2) is variadic
      const int fd = ::open(path.c_str(), O_RDONLY | O_CLOEXEC);
      if (fd < 0) {
        ++failed;
      } else {
        ::close(fd);
      }
    }
    std::this_thread::sleep_for(std::chrono::microseconds(200));
  }
  const Moment finish = now_moment();
  const auto elapsed =
      std::chrono::duration_cast<std::chrono::nanoseconds>(finish.steady - start).count();
  const double achieved =
      elapsed > 0 ? static_cast<double>(done) * 1e9 / static_cast<double>(elapsed) : 0.0;
  std::cout << json{{"schema", "agentforge.sensor.lab_open_rate"},
                    {"schema_version", "1.1"},
                    {"requested_per_second", rate},
                    {"requested_seconds", seconds},
                    {"opens", done},
                    {"failed", failed},
                    {"elapsed_ns", elapsed},
                    {"achieved_per_second", static_cast<std::uint64_t>(achieved)},
                    {"max_backlog_opens", max_lag},
                    {"met_requested_rate",
                     done >= target_total && achieved >= 0.95 * static_cast<double>(rate)},
                    {"start", moment_json(begin)},
                    {"end", moment_json(finish)}}
                   .dump()
            << "\n";
  return failed == 0 ? kExitOk : kExitUnexpected;
}

int run(std::span<char*> arguments) {
  const auto parsed = parse_arguments(arguments);
  if (!parsed.has_value()) {
    usage(std::cerr);
    return kExitUsage;
  }
  if (parsed->print_policy) {
    std::cout << lab_policy(parsed->root).dump(2) << "\n";
    return kExitOk;
  }
  if (parsed->time_opens != 0) {
    return time_opens(parsed->root, parsed->time_opens);
  }
  if (parsed->rate_opens != 0) {
    return rate_opens(parsed->root, parsed->rate_opens, parsed->rate_seconds);
  }
  if (parsed->control_opens != 0) {
    return control_opens(*parsed);
  }
  Workload workload(*parsed);
  const bool ok = workload.run();
  const std::string temporary = parsed->manifest + ".tmp";
  {
    std::ofstream output(temporary, std::ios::binary | std::ios::trunc);
    output << workload.manifest().dump(2) << "\n";
    if (!output) {
      std::cerr << "af_lab_workload: cannot write the manifest\n";
      return kExitUnexpected;
    }
  }
  if (std::rename(temporary.c_str(), parsed->manifest.c_str()) != 0) {
    std::cerr << "af_lab_workload: cannot write the manifest\n";
    return kExitUnexpected;
  }
  return ok ? kExitOk : kExitUnexpected;
}

}  // namespace

int main(int argc, char** argv) {
  try {
    return run(std::span<char*>(argv, static_cast<std::size_t>(argc)));
  } catch (const std::exception& error) {
    std::cerr << "af_lab_workload: unexpected error: " << error.what() << "\n";
  } catch (...) {
    std::cerr << "af_lab_workload: unexpected error\n";
  }
  return kExitUnexpected;
}
