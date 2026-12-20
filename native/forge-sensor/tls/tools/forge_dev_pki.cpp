// forge-dev-pki: writes the development PKI of the loopback test receiver (Phase 1D, ADR-0023
// decision 3). Development use only; the rules are in agentforge/sensor/tls/dev_pki.hpp.
//
//   forge-dev-pki --out <directory> --collector <id> [--collector <id> ...]
//                 [--server-name <dns-name>] [--days <1-90>] [--no-negative] [--force]
//
// Prints the paths it wrote, one per line, and never key material. Exit codes: 0 written; 1
// refused or failed (see the message; nothing is written when a file exists without --force);
// 2 usage error.

#include <charconv>
#include <chrono>
#include <cstddef>
#include <exception>
#include <iostream>
#include <optional>
#include <span>
#include <string>
#include <string_view>
#include <system_error>

#include "agentforge/sensor/tls/dev_pki.hpp"

namespace {

namespace dev_pki = agentforge::sensor::tls::dev_pki;

constexpr int kRefused = 1;
constexpr int kUsage = 2;
constexpr int kMaximumDays = 90;

void print_usage(std::ostream& out) {
  out << "usage: forge-dev-pki --out <directory> --collector <id> [--collector <id> ...]\n"
         "                     [--server-name <dns-name>] [--days <1-90>] [--no-negative] "
         "[--force]\n"
         "\n"
         "Writes a development CA certificate (its key is never written), a receiver certificate\n"
         "for DNS:<dns-name> (default localhost) and IP:127.0.0.1, one client certificate per\n"
         "collector ID (URI urn:agentforge:collector:<id>) and, unless --no-negative, negative\n"
         "fixtures under negative/. Keys are ECDSA P-256 in files of mode 0600; the directory has\n"
         "mode 0700. Nothing is replaced without --force. Inside a Git work tree only paths below\n"
         "its build/ directory are accepted. For development and tests only, never production.\n";
}

std::optional<int> parse_days(std::string_view text) {
  int days = 0;
  const auto* const end = text.data() + text.size();  // NOLINT(*-pointer-arithmetic)
  const auto [rest, error] = std::from_chars(text.data(), end, days);
  if (error != std::errc{} || rest != end || days < 1 || days > kMaximumDays) {
    return std::nullopt;
  }
  return days;
}

/// Returns false (after printing why) on a usage error.
bool parse_arguments(std::span<char*> arguments, dev_pki::Options& options) {
  for (std::size_t index = 1; index < arguments.size(); ++index) {
    const std::string_view name{arguments[index]};
    if (name == "--no-negative") {
      options.negative_fixtures = false;
      continue;
    }
    if (name == "--force") {
      options.force = true;
      continue;
    }
    if (name != "--out" && name != "--collector" && name != "--server-name" && name != "--days") {
      std::cerr << "forge-dev-pki: unknown argument '" << name << "'\n";
      return false;
    }
    if (index + 1 >= arguments.size()) {
      std::cerr << "forge-dev-pki: " << name << " needs a value\n";
      return false;
    }
    const std::string_view value{arguments[++index]};
    if (name == "--out") {
      options.output_directory = std::string(value);
    } else if (name == "--collector") {
      options.collector_ids.emplace_back(value);
    } else if (name == "--server-name") {
      options.server_name = std::string(value);
    } else if (const auto days = parse_days(value)) {
      options.validity = std::chrono::hours{24} * *days;
    } else {
      std::cerr << "forge-dev-pki: --days takes a whole number from 1 to " << kMaximumDays << "\n";
      return false;
    }
  }
  if (options.output_directory.empty() || options.collector_ids.empty()) {
    std::cerr << "forge-dev-pki: --out and at least one --collector are required\n";
    return false;
  }
  return true;
}

}  // namespace

int main(int argc, char** argv) {
  try {
    const std::span<char*> arguments(argv, static_cast<std::size_t>(argc));
    for (std::size_t index = 1; index < arguments.size(); ++index) {
      const std::string_view argument{arguments[index]};
      if (argument == "--help" || argument == "-h") {
        print_usage(std::cout);
        return 0;
      }
    }
    dev_pki::Options options;
    if (!parse_arguments(arguments, options)) {
      print_usage(std::cerr);
      return kUsage;
    }
    auto generated = dev_pki::generate(options);
    if (!generated) {
      std::cerr << "forge-dev-pki: " << generated.error().message << "\n";
      return kRefused;
    }
    for (const auto& path : generated.value().files) {
      std::cout << path.string() << "\n";
    }
    return 0;
  } catch (const std::exception& error) {
    std::cerr << "forge-dev-pki: " << error.what() << "\n";
    return kRefused;
  }
}
