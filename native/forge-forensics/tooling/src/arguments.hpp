#pragma once

#include <cstdint>
#include <map>
#include <span>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

#include "agentforge/forensics/error.hpp"

namespace agentforge::forensics {

/// The arguments of a command line: words, options with a value ("--name value" or "--name=value")
/// and flags without one. Every error is invalid_argument and says what to change.
class Arguments {
 public:
  struct Known {
    std::vector<std::string_view> options;
    /// Options that may be given more than once.
    std::vector<std::string_view> repeated;
    std::vector<std::string_view> flags;
  };
  [[nodiscard]] static VaultResult<Arguments> parse(std::span<const std::string_view> given,
                                                    const Known& known);

  /// What stands before, between and after the options.
  [[nodiscard]] const std::vector<std::string>& words() const noexcept { return words_; }
  [[nodiscard]] bool has(std::string_view name) const { return values_.contains(name); }
  /// Empty when the option is missing.
  [[nodiscard]] std::string text(std::string_view name, std::string_view fallback = "") const;
  [[nodiscard]] std::vector<std::string> all(std::string_view name) const;
  [[nodiscard]] VaultResult<std::string> required(std::string_view name) const;
  [[nodiscard]] VaultResult<std::uint64_t> number(std::string_view name, std::uint64_t fallback,
                                                  std::uint64_t low, std::uint64_t high) const;

 private:
  std::vector<std::string> words_;
  std::map<std::string, std::vector<std::string>, std::less<>> values_;
};

/// "HOST:PORT", or "[HOST]:PORT" for an IPv6 address.
[[nodiscard]] VaultResult<std::pair<std::string, std::uint16_t>> parse_host_and_port(
    std::string_view text);

/// The arguments of main() without the program's name.
[[nodiscard]] std::vector<std::string_view> arguments_of(int argc, char** argv);

}  // namespace agentforge::forensics
