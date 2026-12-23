#pragma once

// Internal helpers that write deterministic contract JSON by hand (fixed key order, no
// floating point). Not part of the public interface.

#include <array>
#include <cstdint>
#include <optional>
#include <string>
#include <string_view>

#include "agentforge/transport/ids.hpp"

namespace agentforge::transport::detail {

/// Appends `text` as a JSON string literal. Control characters, quote and backslash are escaped;
/// other bytes are copied, so callers pass valid UTF-8 only.
inline void append_json_string(std::string& out, std::string_view text) {
  constexpr std::string_view kHex = "0123456789abcdef";
  out.push_back('"');
  for (const char character : text) {
    const auto byte = static_cast<unsigned char>(character);
    switch (character) {
      case '"':
        out += "\\\"";
        break;
      case '\\':
        out += "\\\\";
        break;
      case '\n':
        out += "\\n";
        break;
      case '\r':
        out += "\\r";
        break;
      case '\t':
        out += "\\t";
        break;
      default:
        if (byte < 0x20U) {
          out += "\\u00";
          out.push_back(kHex[byte >> 4U]);
          out.push_back(kHex[byte & 0x0FU]);
        } else {
          out.push_back(character);
        }
    }
  }
  out.push_back('"');
}

/// Writes a JSON object member by member: `"key":value`, separated by commas.
class JsonObjectWriter {
 public:
  explicit JsonObjectWriter(std::string& out) : out_(out) { out_.push_back('{'); }
  JsonObjectWriter(const JsonObjectWriter&) = delete;
  JsonObjectWriter& operator=(const JsonObjectWriter&) = delete;
  JsonObjectWriter(JsonObjectWriter&&) = delete;
  JsonObjectWriter& operator=(JsonObjectWriter&&) = delete;
  ~JsonObjectWriter() = default;

  void finish() { out_.push_back('}'); }

  /// Starts a member and returns the output for its value.
  std::string& key(std::string_view name) {
    if (!first_) {
      out_.push_back(',');
    }
    first_ = false;
    append_json_string(out_, name);
    out_.push_back(':');
    return out_;
  }

  void string(std::string_view name, std::string_view value) {
    append_json_string(key(name), value);
  }
  void optional_string(std::string_view name, const std::optional<std::string>& value) {
    if (value.has_value()) {
      string(name, *value);
    } else {
      null(name);
    }
  }
  /// 64-bit values are decimal strings in every contract.
  void decimal(std::string_view name, std::uint64_t value) { string(name, to_decimal(value)); }
  void optional_decimal(std::string_view name, const std::optional<std::uint64_t>& value) {
    if (value.has_value()) {
      decimal(name, *value);
    } else {
      null(name);
    }
  }
  /// JSON numbers, for values within the exact integer range of every reader (32-bit here).
  void integer(std::string_view name, std::int64_t value) { key(name) += std::to_string(value); }
  void boolean(std::string_view name, bool value) { key(name) += value ? "true" : "false"; }
  void null(std::string_view name) { key(name) += "null"; }

 private:
  std::string& out_;
  bool first_{true};
};

}  // namespace agentforge::transport::detail
