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

#include "agentforge/evidence/json.hpp"
#include "agentforge/evidence/time.hpp"
#include "agentforge/forensics/bundle/bundle.hpp"
#include "agentforge/forensics/verifier/trust_file.hpp"
#include "agentforge/forensics/verifier/verifier.hpp"

namespace agentforge::forensics::verifier {
namespace {

namespace fs = std::filesystem;
using evidence::VerificationStatus;

constexpr std::string_view kUsage =
    "forge-evidence-verify - checks an exported evidence bundle without a network.\n"
    "\n"
    "Usage: forge-evidence-verify verify --bundle DIR --trust FILE [options]\n"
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
    "Exit status: 0 pass, 1 fail, 2 incomplete, 64 usage, 70 internal error, 74 a file cannot be\n"
    "read or written. A gap in the evidence is never a pass, whatever the options say.\n";

constexpr std::string_view kLimits =
    "\nWhat no verdict says: a signature shows who holds a key, not that the source told the "
    "truth.\n"
    "A compromised machine can change or hold back events before they are signed. Events that the\n"
    "kernel dropped before they were numbered leave no gap; only the source's own loss counts "
    "show them.\n";

struct Request {
  std::string bundle;
  std::string trust;
  std::string report;
  Options options;
};

/// The value of an option, or nullopt with a problem on `err`.
class ArgumentReader {
 public:
  ArgumentReader(std::span<const std::string_view> given, std::ostream& err)
      : given_(given), err_(&err) {}

  [[nodiscard]] std::optional<Request> read() {
    if (given_.empty() || given_.front() != "verify") {
      return complain("the only command is verify");
    }
    Request request;
    for (std::size_t index = 1; index < given_.size(); ++index) {
      const auto name = given_[index];
      if (std::ranges::count(given_, name) > 1 && name.starts_with("--")) {
        return complain(std::string(name) + " is there twice");
      }
      if (set_flag(name, request.options.policy)) {
        continue;
      }
      if (std::ranges::find(kWithValue, name) == kWithValue.end()) {
        return complain("no such option: " + printable(name));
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
    return request;
  }

  /// Text for a terminal: whatever is not a printable ASCII character could command it.
  [[nodiscard]] static std::string printable(std::string_view text) {
    std::string shown(text);
    std::ranges::replace_if(shown, [](char c) { return c < ' ' || c > '~'; }, '?');
    return shown;
  }

 private:
  static constexpr std::array<std::string_view, 5> kWithValue{
      "--bundle", "--trust", "--report", "--verification-time", "--missing-keys"};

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

/// The whole report or no file: it gets its name when it is complete.
[[nodiscard]] bool write_report(const std::string& path, std::string_view text) {
  const fs::path partial = path + ".partial";
  std::error_code error;
  if (fs::exists(fs::symlink_status(partial, error))) {
    return false;  // Whatever it is, this run did not write it.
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

class Run {
 public:
  Run(const Request& request, std::ostream& out, std::ostream& err)
      : request_(&request), out_(&out), err_(&err) {}

  [[nodiscard]] VerifyStatus verify() {
    if (!report_path_is_free()) {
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
    const auto report = verify_bundle(bundle.value(), trust.value(), request_->options);
    if (!report) {
      return complain("no verdict: " + report.error().detail, VerifyStatus::internal);
    }
    const auto document = evidence::canonical_report(report.value());
    if (!document) {
      return complain("no verdict: the report cannot be written as JSON", VerifyStatus::internal);
    }
    if (!request_->report.empty() && !write_report(request_->report, document.value())) {
      return complain("the report cannot be written", VerifyStatus::io);
    }
    print_summary(report.value(), *out_);
    if (!out_->flush()) {
      return complain("the summary cannot be written", VerifyStatus::io);
    }
    return status_of(report.value().verdict);
  }

 private:
  [[nodiscard]] VerifyStatus complain(const std::string& what, VerifyStatus status) {
    *err_ << kVerifyToolName << ": " << ArgumentReader::printable(what) << '\n';
    return status;
  }

  /// An earlier report is never overwritten, and a report never becomes a stranger in the bundle.
  [[nodiscard]] bool report_path_is_free() {
    if (request_->report.empty()) {
      return true;
    }
    std::error_code error;
    if (fs::exists(fs::symlink_status(request_->report, error))) {
      static_cast<void>(complain("the report file exists already", VerifyStatus::io));
      return false;
    }
    if (is_inside(request_->report, request_->bundle)) {
      static_cast<void>(complain("the report cannot go into the bundle", VerifyStatus::io));
      return false;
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
  return request.has_value() ? Run(*request, out, err).verify() : VerifyStatus::usage;
}

}  // namespace agentforge::forensics::verifier
