#include "verify_tool.hpp"

#include <algorithm>
#include <array>
#include <cstddef>
#include <filesystem>
#include <fstream>
#include <ios>
#include <optional>
#include <system_error>
#include <utility>
#include <vector>

#include "agentforge/evidence/canonical.hpp"
#include "agentforge/evidence/encoding.hpp"
#include "agentforge/evidence/json.hpp"
#include "agentforge/evidence/time.hpp"
#include "agentforge/forensics/bundle/bundle.hpp"
#include "agentforge/forensics/verifier/trust_file.hpp"
#include "agentforge/forensics/verifier/verifier.hpp"
#include "agentforge/provenance/graph.hpp"
#include "agentforge/provenance/timeline.hpp"
#include "examine.hpp"

namespace agentforge::forensics::verifier {
namespace {

namespace fs = std::filesystem;
using evidence::VerificationStatus;

constexpr std::string_view kUsage =
    "forge-evidence-verify - checks an exported evidence bundle without a network.\n"
    "\n"
    "Usage: forge-evidence-verify verify --bundle DIR --trust FILE [options]\n"
    "       forge-evidence-verify graph --bundle DIR --trust FILE --out FILE [options]\n"
    "       forge-evidence-verify timeline --bundle DIR --trust FILE --out FILE [options]\n"
    "\n"
    "verify    checks the bundle and says pass, fail or incomplete.\n"
    "graph     does the same, and writes what the records state about processes, files and "
    "connections.\n"
    "timeline  does the same, and writes which order of the records is proven and which is not.\n"
    "\n"
    "  --bundle DIR              the exported bundle\n"
    "  --trust FILE              the keys and checkpoints you trust, obtained apart from the "
    "bundle\n"
    "  --report FILE             writes the whole report as canonical JSON; FILE must not exist\n"
    "  --verification-time TIME  a UTC time you vouch for, such as 2026-12-26T08:00:00Z\n"
    "  --missing-keys fail|unverifiable\n"
    "                            what a signature by a key that you do not trust counts as\n"
    "                            (default: fail)\n"
    "  --allow-warnings          lets a bundle with warnings pass; the warnings stay visible\n"
    "  --allow-local-anchors     lets an anchor of the vault itself show when something existed\n"
    "  --allow-test-keys         accepts keys that are marked as test keys\n"
    "\n"
    "graph and timeline only:\n"
    "  --out FILE                writes the graph or the timeline as canonical JSON\n"
    "graph only:\n"
    "  --mermaid FILE            also draws the graph, without the records themselves\n"
    "  --max-nodes N             refuses to draw more nodes than this (default: 200)\n"
    "timeline only:\n"
    "  --assume-max-skew-ms N    assumes that a stated time is at most N from the event, where "
    "the\n"
    "                            source gives no bound for the event; the timeline says so\n"
    "\n"
    "Exit status: 0 pass, 1 fail, 2 incomplete, 64 usage, 70 internal error, 74 a file cannot be\n"
    "read or written. A gap in the evidence is never a pass, whatever the options say. The status "
    "of\n"
    "graph and timeline is the verdict too. They write their file for every verdict, and records "
    "that\n"
    "failed a check are left out of it and listed.\n";

constexpr std::string_view kLimits =
    "\nWhat no verdict says: a signature shows who holds a key, not that the source told the "
    "truth.\n"
    "A compromised machine can change or hold back events before they are signed. Events that the\n"
    "kernel dropped before they were numbered leave no gap; only the source's own loss counts "
    "show them.\n";

enum class Command : std::uint8_t { verify, graph, timeline };

struct Request {
  Command command = Command::verify;
  std::string bundle;
  std::string trust;
  std::string report;
  /// Of a graph or a timeline.
  std::string out;
  std::string mermaid;
  std::size_t max_nodes = 200;
  provenance::TimelineOptions timeline;
  Options options;
};

/// The value of an option, or nullopt with a problem on `err`.
class ArgumentReader {
 public:
  ArgumentReader(std::span<const std::string_view> given, std::ostream& err)
      : given_(given), err_(&err) {}

  [[nodiscard]] std::optional<Request> read() {
    const auto command = given_.empty() ? std::nullopt : command_named(given_.front());
    if (!command.has_value()) {
      return complain("the commands are verify, graph and timeline");
    }
    Request request;
    request.command = *command;
    for (std::size_t index = 1; index < given_.size(); ++index) {
      const auto name = given_[index];
      if (std::ranges::count(given_, name) > 1 && name.starts_with("--")) {
        return complain(std::string(name) + " is there twice");
      }
      if (set_flag(name, request.options.policy)) {
        continue;
      }
      if (!takes(*command, name)) {
        return complain("no such option of this command: " + printable(name));
      }
      ++index;
      if (index == given_.size() || given_[index].empty()) {
        return complain(std::string(name) + " needs a value");
      }
      if (!set_value(name, given_[index], request)) {
        return complain(std::string(name) + ": not a value it takes");
      }
    }
    if (request.bundle.empty() || request.trust.empty()) {
      return complain("--bundle and --trust are needed");
    }
    if (*command != Command::verify && request.out.empty()) {
      return complain("--out is needed");
    }
    return request;
  }

  /// Text for a terminal: whatever is not a printable ASCII character could command it.
  [[nodiscard]] static std::string printable(std::string_view text) {
    std::string shown(text);
    std::ranges::replace_if(shown, [](char c) { return c < ' ' || c > '~'; }, '?');
    return shown;
  }

 private:
  [[nodiscard]] static std::optional<Command> command_named(std::string_view name) {
    if (name == "verify") {
      return Command::verify;
    }
    if (name == "graph") {
      return Command::graph;
    }
    return name == "timeline" ? std::optional(Command::timeline) : std::nullopt;
  }

  /// The options with a value.
  [[nodiscard]] static bool takes(Command command, std::string_view name) {
    constexpr std::array<std::string_view, 5> kOfAll{"--bundle", "--trust", "--report",
                                                     "--verification-time", "--missing-keys"};
    if (std::ranges::find(kOfAll, name) != kOfAll.end()) {
      return true;
    }
    switch (command) {
      case Command::graph:
        return name == "--out" || name == "--mermaid" || name == "--max-nodes";
      case Command::timeline:
        return name == "--out" || name == "--assume-max-skew-ms";
      case Command::verify:
        break;
    }
    return false;
  }

  [[nodiscard]] std::optional<Request> complain(const std::string& what) {
    *err_ << kVerifyToolName << ": " << what << "\n\n" << kUsage;
    return std::nullopt;
  }

  [[nodiscard]] static bool set_flag(std::string_view name, evidence::VerificationPolicy& policy) {
    if (name == "--allow-warnings") {
      policy.allow_warnings = true;
    } else if (name == "--allow-local-anchors") {
      policy.allow_non_independent_anchors = true;
    } else if (name == "--allow-test-keys") {
      policy.allow_test_keys = true;
    } else {
      return false;
    }
    return true;
  }

  [[nodiscard]] static bool set_value(std::string_view name, std::string_view value,
                                      Request& request) {
    if (name == "--bundle") {
      request.bundle = value;
    } else if (name == "--trust") {
      request.trust = value;
    } else if (name == "--report") {
      request.report = value;
    } else if (name == "--out") {
      request.out = value;
    } else if (name == "--mermaid") {
      request.mermaid = value;
    } else if (name == "--max-nodes" || name == "--assume-max-skew-ms") {
      return set_number(name, value, request);
    } else if (name == "--verification-time") {
      const auto time = evidence::parse_utc(value);
      if (!time) {
        return false;
      }
      request.options.verification_time_utc = time.value();
    } else {
      if (value != "fail" && value != "unverifiable") {
        return false;
      }
      request.options.policy.unknown_key = value == "fail"
                                               ? evidence::UnknownKeyOutcome::failed
                                               : evidence::UnknownKeyOutcome::unverifiable;
    }
    return true;
  }
  [[nodiscard]] static bool set_number(std::string_view name, std::string_view value,
                                       Request& request) {
    const auto number = evidence::parse_decimal_u64(value);
    if (!number || number.value() == 0) {
      return false;  // A time without any error is not something to assume.
    }
    if (name == "--max-nodes") {
      request.max_nodes = static_cast<std::size_t>(number.value());
    } else {
      request.timeline.assume_max_skew_ms = number.value();
    }
    return true;
  }

  std::span<const std::string_view> given_;
  std::ostream* err_;
};

/// Is `inner` the directory `outer`, or below it? Both exist, or their parents do.
[[nodiscard]] bool is_inside(const fs::path& inner, const fs::path& outer) {
  std::error_code error;
  const auto below = fs::weakly_canonical(inner, error);
  const auto above = fs::weakly_canonical(outer, error);
  const auto [end, rest] = std::ranges::mismatch(above, below);
  return !error && end == above.end();
}

constexpr std::string_view kPartial = ".partial";

/// The whole text or no file: it gets its name when it is complete.
[[nodiscard]] bool write_file(const std::string& path, std::string_view text) {
  const fs::path partial = path + std::string(kPartial);
  std::error_code error;
  if (fs::exists(fs::symlink_status(partial, error)) ||
      fs::exists(fs::symlink_status(path, error))) {
    return false;  // Whatever it is, it is not to be replaced.
  }
  {
    std::ofstream file(partial, std::ios::binary | std::ios::trunc);
    file << text << '\n';
    file.close();
    if (!file) {
      fs::remove(partial, error);
      return false;
    }
  }
  fs::rename(partial, path, error);
  if (error) {
    std::error_code ignored;
    fs::remove(partial, ignored);
  }
  return !error;
}

void print_items(const evidence::VerificationReport& report, VerificationStatus status,
                 std::string_view title, std::ostream& out) {
  constexpr std::size_t kShown = 50;
  const auto count = static_cast<std::size_t>(
      std::ranges::count(report.items, status, &evidence::VerificationItem::status));
  if (count == 0) {
    return;
  }
  out << '\n' << title << " (" << count << "):\n";
  std::size_t shown = 0;
  for (const auto& item : report.items) {
    if (item.status != status || shown == kShown) {
      continue;
    }
    ++shown;
    out << "  " << ArgumentReader::printable(item.subject) << "  " << item.check << ": "
        << to_string(item.reason) << (item.detail.empty() ? "" : " - ")
        << ArgumentReader::printable(item.detail) << '\n';
  }
  if (count > shown) {
    out << "  and " << count - shown << " more, all of them in the file that --report writes\n";
  }
}

[[nodiscard]] std::string_view headline(evidence::Verdict verdict) {
  switch (verdict) {
    case evidence::Verdict::pass:
      return "PASS: the bundle agrees with itself and with the keys you trust.";
    case evidence::Verdict::fail:
      return "FAIL: something in the bundle was changed, is contradicted or is not allowed.";
    case evidence::Verdict::incomplete:
      break;
  }
  return "INCOMPLETE: nothing is contradicted, but something is missing or cannot be checked.";
}

void print_summary(const evidence::VerificationReport& report, std::ostream& out) {
  out << headline(report.verdict) << '\n';
  const auto good = std::ranges::count(report.items, VerificationStatus::verified,
                                       &evidence::VerificationItem::status);
  out << good << " of " << report.items.size() << " checks are verified without a caveat.\n";
  print_items(report, VerificationStatus::failed, "Failed", out);
  print_items(report, VerificationStatus::unverifiable, "Missing or not verifiable", out);
  print_items(report, VerificationStatus::warning, "Warnings", out);
  out << kLimits;
}

[[nodiscard]] VerifyStatus status_of(evidence::Verdict verdict) {
  switch (verdict) {
    case evidence::Verdict::pass:
      return VerifyStatus::pass;
    case evidence::Verdict::fail:
      return VerifyStatus::fail;
    case evidence::Verdict::incomplete:
      break;
  }
  return VerifyStatus::incomplete;
}

/// A file to write, and its text.
struct Output {
  std::string_view what;
  std::string path;
  std::string text;
};

/// What a command makes besides the verdict.
struct Made {
  std::vector<Output> files;
  std::string summary;
};

class Run {
 public:
  Run(const Request& request, std::ostream& out, std::ostream& err)
      : request_(&request), out_(&out), err_(&err) {}

  [[nodiscard]] VerifyStatus run() {
    if (!paths_are_free()) {
      return VerifyStatus::io;
    }
    const auto text = bundle::read_file(request_->trust, evidence::kMaxDocumentBytes);
    if (!text) {
      return complain("the trust file: " + text.error().detail, VerifyStatus::io);
    }
    const auto trust = read_trust_file(text.value());
    if (!trust) {
      return complain("not a trust file: " + std::string(to_string(trust.error().code)) + ": " +
                          trust.error().detail,
                      VerifyStatus::usage);
    }
    const auto bundle = bundle::read_bundle(request_->bundle);
    if (!bundle) {
      return complain("the bundle: " + bundle.error().detail, VerifyStatus::io);
    }
    const auto purpose =
        request_->command == Command::verify ? Purpose::verdict : Purpose::reconstruction;
    const auto examined = examine_bundle(bundle.value(), trust.value(), request_->options, purpose);
    if (!examined) {
      return complain("no verdict: " + examined.error().detail, VerifyStatus::internal);
    }
    // Also without --report: a verdict that cannot be put on record is none.
    auto document = evidence::canonical_report(examined.value().report);
    if (!document) {
      return complain("no verdict: the report cannot be written as JSON", VerifyStatus::internal);
    }
    // Everything is made before the first file is written.
    auto made = make(examined.value(), std::move(document).value());
    if (!made) {
      const bool is_limit = made.error().code == evidence::ErrorCode::invalid_argument;
      return complain(made.error().detail, is_limit ? VerifyStatus::usage : VerifyStatus::internal);
    }
    for (const auto& file : made.value().files) {
      if (!write_file(file.path, file.text)) {
        return complain(std::string(file.what) + " cannot be written", VerifyStatus::io);
      }
    }
    print_summary(examined.value().report, *out_);
    *out_ << made.value().summary;
    if (!out_->flush()) {
      return complain("the summary cannot be written", VerifyStatus::io);
    }
    return status_of(examined.value().report.verdict);
  }

 private:
  [[nodiscard]] VerifyStatus complain(const std::string& what, VerifyStatus status) {
    *err_ << kVerifyToolName << ": " << ArgumentReader::printable(what) << '\n';
    return status;
  }

  [[nodiscard]] evidence::Result<Made> make(const Examined& examined, std::string report) const {
    using Making = evidence::Result<Made>;
    Made made;
    if (!request_->report.empty()) {
      made.files.push_back(
          {.what = "the report", .path = request_->report, .text = std::move(report)});
    }
    if (request_->command == Command::verify) {
      return Making::success(std::move(made));
    }
    if (!examined.input.has_value()) {
      made.summary =
          "\nThere is no graph and no timeline: the export manifest cannot be read, so nothing "
          "says "
          "what the rest of the bundle is.\n";
      return Making::success(std::move(made));
    }
    const auto added = request_->command == Command::graph ? add_graph(*examined.input, made)
                                                           : add_timeline(*examined.input, made);
    return added ? Making::success(std::move(made)) : Making::failure(added.error());
  }

  [[nodiscard]] evidence::Result<void> add_graph(const provenance::Input& input, Made& made) const {
    using Adding = evidence::Result<void>;
    const auto graph = provenance::build_graph(input);
    if (!graph) {
      return Adding::failure(graph.error());
    }
    if (auto added = add_document(provenance::graph_to_json(graph.value(), input), made); !added) {
      return added;
    }
    if (!request_->mermaid.empty()) {
      auto drawing = provenance::graph_to_mermaid(graph.value(), input, request_->max_nodes);
      if (!drawing) {
        return Adding::failure(std::move(drawing).error());
      }
      auto text = std::move(drawing).value();
      text.pop_back();  // The file ends with the line, too.
      made.files.push_back(
          {.what = "the drawing", .path = request_->mermaid, .text = std::move(text)});
    }
    made.summary = "\nThe graph has " + std::to_string(graph.value().nodes.size()) + " nodes and " +
                   std::to_string(graph.value().edges.size()) +
                   " relations. Each relation says how far it is established and by which records."
                   "\n" +
                   left_out(graph.value().excluded_ids.size());
    return Adding::success();
  }

  [[nodiscard]] evidence::Result<void> add_timeline(const provenance::Input& input,
                                                    Made& made) const {
    using Adding = evidence::Result<void>;
    const auto timeline = provenance::build_timeline(input, request_->timeline);
    if (!timeline) {
      return Adding::failure(timeline.error());
    }
    if (auto added = add_document(provenance::timeline_to_json(timeline.value(), input), made);
        !added) {
      return added;
    }
    const auto& result = timeline.value();
    const bool has_same_moment = std::ranges::any_of(
        result.lanes, [](const provenance::Lane& lane) { return lane.same_moment > 0; });
    made.summary =
        "\nThe timeline has " + std::to_string(result.entries.size()) + " entries in " +
        std::to_string(result.lanes.size()) + " lanes. " +
        (result.undecided.empty()
             ? std::string(has_same_moment ? "The evidence orders all of them, except those of "
                                             "different streams with the same clock value.\n"
                                           : "The evidence orders all of them.\n")
             : "In " + std::to_string(result.undecided.size()) +
                   " parts of the list the evidence cannot order every pair; they are marked.\n") +
        left_out(result.excluded.size());
    return Adding::success();
  }

  [[nodiscard]] evidence::Result<void> add_document(const evidence::JsonValue& document,
                                                    Made& made) const {
    auto text = evidence::canonicalize_unbounded(document);
    if (!text) {
      return evidence::Result<void>::failure(std::move(text).error());
    }
    made.files.push_back(
        {.what = "the result", .path = request_->out, .text = std::move(text).value()});
    return evidence::Result<void>::success();
  }
  [[nodiscard]] static std::string left_out(std::size_t excluded) {
    return excluded == 0 ? std::string()
                         : std::to_string(excluded) +
                               " records failed a check. They are left out and listed.\n";
  }

  /// An earlier file is never overwritten, and none becomes a stranger in the bundle.
  [[nodiscard]] bool paths_are_free() {
    std::vector<fs::path> taken;
    struct Output {
      std::string what;
      std::string path;
    };
    const std::array<Output, 3> outputs{Output{.what = "the report", .path = request_->report},
                                        Output{.what = "the result", .path = request_->out},
                                        Output{.what = "the drawing", .path = request_->mermaid}};
    for (const auto& output : outputs) {
      const auto& path = output.path;
      if (path.empty()) {
        continue;
      }
      std::error_code error;
      const auto complain_about = [&](std::string_view why) {
        static_cast<void>(complain(output.what + " " + std::string(why), VerifyStatus::io));
        return false;
      };
      if (fs::exists(fs::symlink_status(path, error))) {
        return complain_about("exists already");
      }
      if (is_inside(path, request_->bundle)) {
        return complain_about("cannot go into the bundle");
      }
      // While it is written, a file has a name of its own.
      for (const auto& name : {path, path + std::string(kPartial)}) {
        const auto full = fs::weakly_canonical(name, error);
        if (std::ranges::find(taken, full) != taken.end()) {
          return complain_about("has the same name as another file");
        }
        taken.push_back(full);
      }
    }
    return true;
  }

  const Request* request_;
  std::ostream* out_;
  std::ostream* err_;
};

}  // namespace

std::string verify_tool_usage() { return std::string(kUsage); }

VerifyStatus verify_tool_main(std::span<const std::string_view> given, std::ostream& out,
                              std::ostream& err) {
  if (std::ranges::find(given, "--help") != given.end()) {
    out << kUsage;
    return VerifyStatus::pass;
  }
  const auto request = ArgumentReader(given, err).read();
  return request.has_value() ? Run(*request, out, err).run() : VerifyStatus::usage;
}

}  // namespace agentforge::forensics::verifier
