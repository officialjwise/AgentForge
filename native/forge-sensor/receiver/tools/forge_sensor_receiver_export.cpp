// forge-sensor-receiver-export (Phase 1D): writes the records one collector delivered to the
// development receiver, read back from the receiver's batch log, as JSON lines for the lab checker,
// and a report of what the log holds (receiver/log_export.hpp). Run it only while no receiver uses
// the state directory: it opens the log as the receiver does and repairs what the receiver's next
// start would (a torn final entry).
//
//   forge-sensor-receiver-export --state-dir DIR --collector ID --events-out FILE
//       --lifecycle-out FILE [--report-out FILE]
//
// Outputs are written to a temporary file of mode 0600 and renamed. The report is also printed as
// one JSON line. Exit codes: 0 exported; 2 usage; 3 the log could not be read (missing, not
// private, damaged); 4 an output could not be written.

#include <cstddef>
#include <exception>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <memory>
#include <span>
#include <string>
#include <string_view>
#include <system_error>
#include <utility>
#include <vector>

#include "agentforge/sensor/receiver/log_export.hpp"
#include "agentforge/sensor/spool/file_system.hpp"

namespace {

namespace fs = std::filesystem;
namespace receiver = agentforge::sensor::receiver;
namespace sensor = agentforge::sensor;

constexpr std::string_view kTool = "forge-sensor-receiver-export";
constexpr int kExitOk = 0;
constexpr int kExitUsage = 2;
constexpr int kExitLog = 3;
constexpr int kExitOutput = 4;

struct Options {
  std::string state_dir;
  std::string collector;
  std::string events_out;
  std::string lifecycle_out;
  std::string report_out;
};

void usage(std::ostream& out) {
  out << "usage: " << kTool
      << " --state-dir DIR --collector ID --events-out FILE --lifecycle-out FILE\n"
         "           [--report-out FILE]\n"
         "Reads the development receiver's batch log (run it only while no receiver uses it) and\n"
         "writes the collector's records as JSON lines in log order: lifecycle records to\n"
         "--lifecycle-out, all others to --events-out; a batch stored twice is written once.\n"
         "exit: 0 exported, 2 usage, 3 the log could not be read, 4 an output could not be "
         "written\n";
}

bool parse(const std::vector<std::string_view>& arguments, Options& options) {
  for (std::size_t index = 0; index < arguments.size(); ++index) {
    const std::string_view name = arguments[index];
    if (name == "--help") {
      usage(std::cout);
      return false;
    }
    if (index + 1 >= arguments.size()) {
      std::cerr << kTool << ": " << name << " needs a value\n";
      return false;
    }
    const std::string value(arguments[++index]);
    std::string* target = nullptr;
    if (name == "--state-dir") {
      target = &options.state_dir;
    } else if (name == "--collector") {
      target = &options.collector;
    } else if (name == "--events-out") {
      target = &options.events_out;
    } else if (name == "--lifecycle-out") {
      target = &options.lifecycle_out;
    } else if (name == "--report-out") {
      target = &options.report_out;
    }
    if (target == nullptr) {
      std::cerr << kTool << ": unknown option " << name << "\n";
      return false;
    }
    if (!target->empty() || value.empty()) {
      std::cerr << kTool << ": " << name << " is given twice or empty\n";
      return false;
    }
    *target = value;
  }
  if (options.state_dir.empty() || options.collector.empty() || options.events_out.empty() ||
      options.lifecycle_out.empty()) {
    std::cerr << kTool
              << ": --state-dir, --collector, --events-out and --lifecycle-out are "
                 "required\n";
    return false;
  }
  return true;
}

// A file of mode 0600 at `path` + ".tmp", renamed to `path` by commit().
class PrivateOutput {
 public:
  explicit PrivateOutput(std::string path) : path_(std::move(path)), temporary_(path_ + ".tmp") {}

  [[nodiscard]] bool open() {
    stream_.open(temporary_, std::ios::binary | std::ios::trunc);
    if (!stream_) {
      return false;
    }
    std::error_code error;
    fs::permissions(temporary_, fs::perms::owner_read | fs::perms::owner_write,
                    fs::perm_options::replace, error);
    return !error;
  }

  [[nodiscard]] std::ostream& stream() noexcept { return stream_; }

  [[nodiscard]] bool commit() {
    stream_.close();
    if (!stream_) {
      return false;
    }
    std::error_code error;
    fs::rename(temporary_, path_, error);
    return !error;
  }

  void discard() noexcept {
    stream_.close();
    std::error_code ignored;
    fs::remove(temporary_, ignored);
  }

 private:
  std::string path_;
  std::string temporary_;
  std::ofstream stream_;
};

int run(const Options& options) {
  PrivateOutput events(options.events_out);
  PrivateOutput lifecycle(options.lifecycle_out);
  if (!events.open() || !lifecycle.open()) {
    std::cerr << kTool << ": cannot create the outputs\n";
    events.discard();
    lifecycle.discard();
    return kExitOutput;
  }
  const std::unique_ptr<sensor::spool::SpoolFileSystem> file_system =
      sensor::spool::make_posix_file_system();
  receiver::ExportOptions export_options;
  export_options.state_directory = options.state_dir;
  export_options.collector_id = options.collector;
  auto report =
      receiver::export_log(export_options, *file_system, events.stream(), lifecycle.stream());
  if (!report) {
    const bool output_failed = !events.stream().good() || !lifecycle.stream().good();
    events.discard();
    lifecycle.discard();
    std::cerr << kTool << ": " << report.error().message << "\n";
    return output_failed ? kExitOutput : kExitLog;
  }
  if (!events.commit() || !lifecycle.commit()) {
    std::cerr << kTool << ": cannot write the outputs\n";
    return kExitOutput;
  }
  const std::string text = report.value().to_json();
  if (!options.report_out.empty()) {
    PrivateOutput out(options.report_out);
    if (!out.open()) {
      std::cerr << kTool << ": cannot write the report\n";
      return kExitOutput;
    }
    out.stream() << text << '\n';
    if (!out.commit()) {
      std::cerr << kTool << ": cannot write the report\n";
      return kExitOutput;
    }
  }
  std::cout << text << '\n';
  return kExitOk;
}

}  // namespace

int main(int argc, char** argv) {
  try {
    const std::span<char*> raw(argv, static_cast<std::size_t>(argc));
    std::vector<std::string_view> arguments;
    arguments.reserve(raw.size());
    for (std::size_t index = 1; index < raw.size(); ++index) {
      arguments.emplace_back(raw[index]);
    }
    Options options;
    if (!parse(arguments, options)) {
      return arguments.size() == 1 && arguments.front() == "--help" ? kExitOk : kExitUsage;
    }
    return run(options);
  } catch (const std::exception& error) {
    std::cerr << kTool << ": " << error.what() << "\n";
  } catch (...) {
    std::cerr << kTool << ": unexpected failure\n";
  }
  return kExitLog;
}
