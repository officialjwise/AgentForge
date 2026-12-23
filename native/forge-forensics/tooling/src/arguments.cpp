#include "arguments.hpp"

#include <algorithm>
#include <cstddef>
#include <limits>
#include <optional>

#include "agentforge/evidence/encoding.hpp"

namespace agentforge::forensics {
namespace {

[[nodiscard]] bool contains(const std::vector<std::string_view>& names, std::string_view name) {
  return std::ranges::find(names, name) != names.end();
}

/// For a message: an argument can hold anything.
[[nodiscard]] std::string printable(std::string_view text) {
  std::string shown;
  for (const char character : text.substr(0, 64)) {
    shown += character >= ' ' && character <= '~' ? character : '?';
  }
  return shown;
}

template <typename T>
[[nodiscard]] VaultResult<T> refuse(std::string message) {
  return vault_fail<T>(VaultErrorCode::invalid_argument, std::move(message));
}

}  // namespace

VaultResult<Arguments> Arguments::parse(std::span<const std::string_view> given,
                                        const Known& known) {
  Arguments arguments;
  for (std::size_t index = 0; index < given.size(); ++index) {
    const auto argument = given[index];
    if (!argument.starts_with("--")) {
      arguments.words_.emplace_back(argument);
      continue;
    }
    const auto equals = argument.find('=');
    const auto name = argument.substr(0, equals);
    const bool is_flag = contains(known.flags, name);
    const bool may_repeat = contains(known.repeated, name);
    if (!is_flag && !may_repeat && !contains(known.options, name)) {
      return refuse<Arguments>("unknown option " + printable(name));
    }
    if (is_flag && equals != std::string_view::npos) {
      return refuse<Arguments>(std::string(name) + " takes no value");
    }
    auto& values = arguments.values_[std::string(name)];
    if (!values.empty() && !may_repeat) {
      return refuse<Arguments>(std::string(name) + " is given twice");
    }
    if (is_flag) {
      values.emplace_back();
    } else if (equals != std::string_view::npos) {
      values.emplace_back(argument.substr(equals + 1));
    } else if (index + 1 < given.size()) {
      ++index;
      values.emplace_back(given[index]);
    } else {
      return refuse<Arguments>(std::string(name) + " needs a value");
    }
  }
  return VaultResult<Arguments>::success(std::move(arguments));
}

std::string Arguments::text(std::string_view name, std::string_view fallback) const {
  const auto found = values_.find(name);
  return std::string(found == values_.end() ? fallback : std::string_view(found->second.front()));
}

std::vector<std::string> Arguments::all(std::string_view name) const {
  const auto found = values_.find(name);
  return found == values_.end() ? std::vector<std::string>{} : found->second;
}

VaultResult<std::string> Arguments::required(std::string_view name) const {
  auto value = text(name);
  if (value.empty()) {
    return refuse<std::string>(std::string(name) + " is required");
  }
  return VaultResult<std::string>::success(std::move(value));
}

VaultResult<std::uint64_t> Arguments::number(std::string_view name, std::uint64_t fallback,
                                             std::uint64_t low, std::uint64_t high) const {
  if (!has(name)) {
    return VaultResult<std::uint64_t>::success(fallback);
  }
  const auto value = evidence::parse_decimal_u64(text(name));
  if (!value || value.value() < low || value.value() > high) {
    return refuse<std::uint64_t>(std::string(name) + " must be a number from " +
                                 std::to_string(low) + " to " + std::to_string(high));
  }
  return VaultResult<std::uint64_t>::success(value.value());
}

VaultResult<std::pair<std::string, std::uint16_t>> parse_host_and_port(std::string_view text) {
  using Parsed = std::pair<std::string, std::uint16_t>;
  const auto bad = [] { return refuse<Parsed>("an address must be HOST:PORT or [HOST]:PORT"); };
  const auto colon = text.rfind(':');
  if (colon == std::string_view::npos || colon == 0) {
    return bad();
  }
  auto host = text.substr(0, colon);
  if (host.starts_with('[') && host.ends_with(']')) {
    host = host.substr(1, host.size() - 2);
  } else if (host.find(':') != std::string_view::npos) {
    return bad();
  }
  const auto port = evidence::parse_decimal_u64(text.substr(colon + 1));
  if (host.empty() || !port || port.value() > std::numeric_limits<std::uint16_t>::max()) {
    return bad();
  }
  return VaultResult<Parsed>::success(
      {std::string(host), static_cast<std::uint16_t>(port.value())});
}

std::vector<std::string_view> arguments_of(int argc, char** argv) {
  const std::span<char*> all(argv, static_cast<std::size_t>(std::max(argc, 1)));
  std::vector<std::string_view> arguments;
  for (const char* const argument : all.subspan(1)) {
    arguments.emplace_back(argument);
  }
  return arguments;
}

}  // namespace agentforge::forensics
