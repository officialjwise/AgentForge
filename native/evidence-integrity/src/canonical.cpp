#include "agentforge/evidence/canonical.hpp"

#include <algorithm>
#include <cstddef>
#include <cstdint>
#include <numeric>
#include <string>
#include <string_view>
#include <vector>

#include "utf8.hpp"

namespace agentforge::evidence {
namespace {

constexpr std::string_view kHexDigits = "0123456789abcdef";

class Canonicalizer {
 public:
  Result<void> write(const JsonValue& value, std::size_t depth) {
    switch (value.kind()) {
      case JsonValue::Kind::null:
        out_ += "null";
        return Result<void>::success();
      case JsonValue::Kind::boolean:
        out_ += *value.if_bool() ? "true" : "false";
        return Result<void>::success();
      case JsonValue::Kind::integer:
        return write_integer(*value.if_integer());
      case JsonValue::Kind::string:
        return write_string(*value.if_string());
      case JsonValue::Kind::array:
        return write_array(*value.if_array(), depth + 1);
      case JsonValue::Kind::object:
        return write_object(*value.if_object(), depth + 1);
    }
    return Result<void>::failure(Error{ErrorCode::internal_error, "unknown JSON kind"});
  }

  std::string take() { return std::move(out_); }

 private:
  static Result<void> failure(ErrorCode code, std::string detail) {
    return Result<void>::failure(Error{code, std::move(detail)});
  }

  Result<void> write_integer(std::int64_t value) {
    if (value > kMaxSafeInteger || value < -kMaxSafeInteger) {
      return failure(ErrorCode::json_number_out_of_range, "integer outside the safe range");
    }
    // -0 cannot exist in an int64; std::to_string writes plain decimal with a leading '-' only.
    out_ += std::to_string(value);
    return Result<void>::success();
  }

  Result<void> write_string(std::string_view text) {
    if (text.size() > kMaxStringBytes) {
      return failure(ErrorCode::json_string_too_long,
                     "string of " + std::to_string(text.size()) + " bytes");
    }
    if (!detail::is_valid_utf8(text)) {
      return failure(ErrorCode::json_invalid_utf8, "string is not valid UTF-8");
    }
    out_.push_back('"');
    for (const char c : text) {
      const auto byte = static_cast<std::uint8_t>(c);
      switch (byte) {
        case '"':
          out_ += "\\\"";
          break;
        case '\\':
          out_ += "\\\\";
          break;
        case '\b':
          out_ += "\\b";
          break;
        case '\t':
          out_ += "\\t";
          break;
        case '\n':
          out_ += "\\n";
          break;
        case '\f':
          out_ += "\\f";
          break;
        case '\r':
          out_ += "\\r";
          break;
        default:
          if (byte < 0x20U) {
            out_ += "\\u00";
            out_.push_back(kHexDigits[byte >> 4U]);
            out_.push_back(kHexDigits[byte & 0x0FU]);
          } else {
            out_.push_back(c);  // Everything else, UTF-8 multibyte sequences included, as is.
          }
      }
    }
    out_.push_back('"');
    return Result<void>::success();
  }

  Result<void> write_array(const JsonArray& items, std::size_t depth) {
    if (depth > kMaxNestingDepth) {
      return failure(ErrorCode::json_depth_exceeded, "nesting depth " + std::to_string(depth));
    }
    out_.push_back('[');
    bool first = true;
    for (const auto& item : items) {
      if (!first) {
        out_.push_back(',');
      }
      first = false;
      auto written = write(item, depth);
      if (!written) {
        return written;
      }
    }
    out_.push_back(']');
    return Result<void>::success();
  }

  Result<void> write_object(const JsonObject& members, std::size_t depth) {
    if (depth > kMaxNestingDepth) {
      return failure(ErrorCode::json_depth_exceeded, "nesting depth " + std::to_string(depth));
    }
    // Names are validated before conversion: to_utf16() assumes valid UTF-8.
    for (const auto& member : members) {
      if (member.name.size() > kMaxStringBytes) {
        return failure(ErrorCode::json_string_too_long, "member name too long");
      }
      if (!detail::is_valid_utf8(member.name)) {
        return failure(ErrorCode::json_invalid_utf8, "member name is not valid UTF-8");
      }
    }
    std::vector<std::u16string> keys;
    keys.reserve(members.size());
    for (const auto& member : members) {
      keys.push_back(detail::to_utf16(member.name));
    }
    std::vector<std::size_t> order(members.size());
    std::iota(order.begin(), order.end(), std::size_t{0});
    std::sort(order.begin(), order.end(),
              [&](std::size_t left, std::size_t right) { return keys[left] < keys[right]; });
    for (std::size_t index = 1; index < order.size(); ++index) {
      if (keys[order[index - 1]] == keys[order[index]]) {
        return failure(ErrorCode::json_duplicate_key, "duplicate member name");
      }
    }
    out_.push_back('{');
    bool first = true;
    for (const std::size_t index : order) {
      if (!first) {
        out_.push_back(',');
      }
      first = false;
      const auto& member = members[index];
      auto name = write_string(member.name);
      if (!name) {
        return name;
      }
      out_.push_back(':');
      auto written = write(member.value, depth);
      if (!written) {
        return written;
      }
    }
    out_.push_back('}');
    return Result<void>::success();
  }

  std::string out_;
};

}  // namespace

Result<std::string> canonicalize_unbounded(const JsonValue& value) {
  Canonicalizer canonicalizer;
  auto written = canonicalizer.write(value, 0);
  if (!written) {
    return Result<std::string>::failure(std::move(written).error());
  }
  return Result<std::string>::success(canonicalizer.take());
}

Result<std::string> canonicalize(const JsonValue& value) {
  auto canonical = canonicalize_unbounded(value);
  if (canonical && canonical.value().size() > kMaxDocumentBytes) {
    return fail<std::string>(
        ErrorCode::json_document_too_large,
        "canonical form of " + std::to_string(canonical.value().size()) + " bytes");
  }
  return canonical;
}

Result<std::string> canonicalize_json_text(std::string_view text, const ParseLimits& limits) {
  auto value = parse_json(text, limits);
  if (!value) {
    return Result<std::string>::failure(std::move(value).error());
  }
  return canonicalize(value.value());
}

}  // namespace agentforge::evidence
