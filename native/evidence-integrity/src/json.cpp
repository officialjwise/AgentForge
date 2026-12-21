#include "agentforge/evidence/json.hpp"

#include <algorithm>
#include <cstddef>
#include <cstdint>
#include <numeric>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

#include "utf8.hpp"

namespace agentforge::evidence {

JsonValue JsonValue::object(std::initializer_list<std::pair<std::string_view, JsonValue>> members) {
  JsonObject object;
  object.reserve(members.size());
  for (const auto& [name, value] : members) {
    object.push_back(JsonMember{std::string(name), value});
  }
  return JsonValue(std::move(object));
}

JsonValue JsonValue::array(std::initializer_list<JsonValue> items) {
  return JsonValue(JsonArray(items));
}

const JsonValue* JsonValue::find(std::string_view name) const noexcept {
  const auto* object = if_object();
  if (object == nullptr) {
    return nullptr;
  }
  for (const auto& member : *object) {
    if (member.name == name) {
      return &member.value;
    }
  }
  return nullptr;
}

bool JsonValue::set(std::string_view name, JsonValue value) {
  auto* object = if_object();
  if (object == nullptr) {
    return false;
  }
  for (auto& member : *object) {
    if (member.name == name) {
      member.value = std::move(value);
      return true;
    }
  }
  object->push_back(JsonMember{std::string(name), std::move(value)});
  return true;
}

bool operator==(const JsonValue& left, const JsonValue& right) {
  return left.storage_ == right.storage_;
}

namespace {

class Parser {
 public:
  Parser(std::string_view text, const ParseLimits& limits) : text_(text), limits_(limits) {}

  Result<JsonValue> parse_document() {
    skip_whitespace();
    auto value = parse_value(0);
    if (!value) {
      return value;
    }
    skip_whitespace();
    if (pos_ != text_.size()) {
      return failure(ErrorCode::json_trailing_data);
    }
    return value;
  }

 private:
  [[nodiscard]] Result<JsonValue> failure(ErrorCode code) const {
    return fail<JsonValue>(code, "at byte offset " + std::to_string(pos_));
  }

  [[nodiscard]] bool at_end() const noexcept { return pos_ >= text_.size(); }
  [[nodiscard]] char peek() const noexcept { return text_[pos_]; }

  void skip_whitespace() noexcept {
    while (!at_end()) {
      const char c = peek();
      if (c != ' ' && c != '\t' && c != '\n' && c != '\r') {
        return;
      }
      ++pos_;
    }
  }

  bool consume_literal(std::string_view literal) noexcept {
    if (text_.substr(pos_, literal.size()) == literal) {
      pos_ += literal.size();
      return true;
    }
    return false;
  }

  Result<JsonValue> parse_value(std::size_t depth) {
    if (at_end()) {
      return failure(ErrorCode::json_unexpected_end);
    }
    switch (peek()) {
      case '{':
        return parse_object(depth + 1);
      case '[':
        return parse_array(depth + 1);
      case '"': {
        auto text = parse_string();
        if (!text) {
          return Result<JsonValue>::failure(std::move(text).error());
        }
        return Result<JsonValue>::success(JsonValue(std::move(text).value()));
      }
      case 't':
        if (consume_literal("true")) {
          return Result<JsonValue>::success(JsonValue(true));
        }
        return literal_failure("true");
      case 'f':
        if (consume_literal("false")) {
          return Result<JsonValue>::success(JsonValue(false));
        }
        return literal_failure("false");
      case 'n':
        if (consume_literal("null")) {
          return Result<JsonValue>::success(JsonValue(nullptr));
        }
        return literal_failure("null");
      default:
        if (peek() == '-' || (peek() >= '0' && peek() <= '9')) {
          return parse_number();
        }
        return failure(ErrorCode::json_invalid_syntax);
    }
  }

  // A truncated literal at the end of input is unexpected_end; anything else is syntax.
  Result<JsonValue> literal_failure(std::string_view literal) {
    const auto rest = text_.substr(pos_);
    if (rest.size() < literal.size() && literal.substr(0, rest.size()) == rest) {
      pos_ = text_.size();
      return failure(ErrorCode::json_unexpected_end);
    }
    return failure(ErrorCode::json_invalid_syntax);
  }

  Result<JsonValue> parse_number() {
    const std::size_t start = pos_;
    bool negative = false;
    if (peek() == '-') {
      negative = true;
      ++pos_;
    }
    if (at_end()) {
      return failure(ErrorCode::json_unexpected_end);
    }
    if (peek() < '0' || peek() > '9') {
      return failure(ErrorCode::json_invalid_number);
    }
    const std::size_t digits_start = pos_;
    while (!at_end() && peek() >= '0' && peek() <= '9') {
      ++pos_;
    }
    const std::string_view digits = text_.substr(digits_start, pos_ - digits_start);
    if (digits.size() > 1 && digits.front() == '0') {
      pos_ = digits_start;
      return failure(ErrorCode::json_invalid_number);
    }
    if (!at_end() && peek() == '.') {
      return failure(ErrorCode::json_number_fraction);
    }
    if (!at_end() && (peek() == 'e' || peek() == 'E')) {
      return failure(ErrorCode::json_number_exponent);
    }
    // At most 16 digits can stay within 2^53 - 1 (16 digits); longer is out of range.
    std::int64_t magnitude = 0;
    if (digits.size() > 16) {
      pos_ = start;
      return failure(ErrorCode::json_number_out_of_range);
    }
    for (const char digit : digits) {
      magnitude = magnitude * 10 + static_cast<std::int64_t>(digit - '0');
    }
    if (magnitude > kMaxSafeInteger) {
      pos_ = start;
      return failure(ErrorCode::json_number_out_of_range);
    }
    return Result<JsonValue>::success(JsonValue(negative ? -magnitude : magnitude));
  }

  // Reads exactly four hex digits after "\u".
  std::optional<std::uint32_t> read_hex4() noexcept {
    if (text_.size() - pos_ < 4) {
      return std::nullopt;
    }
    std::uint32_t value = 0;
    for (std::size_t index = 0; index < 4; ++index) {
      const char c = text_[pos_ + index];
      std::uint32_t nibble = 0;
      if (c >= '0' && c <= '9') {
        nibble = static_cast<std::uint32_t>(c - '0');
      } else if (c >= 'a' && c <= 'f') {
        nibble = static_cast<std::uint32_t>(c - 'a' + 10);
      } else if (c >= 'A' && c <= 'F') {
        nibble = static_cast<std::uint32_t>(c - 'A' + 10);
      } else {
        return std::nullopt;
      }
      value = (value << 4U) | nibble;
    }
    pos_ += 4;
    return value;
  }

  Result<std::string> string_failure(ErrorCode code) const {
    return fail<std::string>(code, "at byte offset " + std::to_string(pos_));
  }

  Result<std::string> parse_string() {
    ++pos_;  // Opening quote.
    std::string out;
    while (true) {
      if (at_end()) {
        return string_failure(ErrorCode::json_unexpected_end);
      }
      const auto byte = static_cast<std::uint8_t>(peek());
      if (byte == '"') {
        ++pos_;
        return Result<std::string>::success(std::move(out));
      }
      if (byte < 0x20U) {
        return string_failure(ErrorCode::json_control_character);
      }
      if (byte == '\\') {
        auto escaped = parse_escape(out);
        if (!escaped) {
          return Result<std::string>::failure(std::move(escaped).error());
        }
      } else if (byte < 0x80U) {
        out.push_back(static_cast<char>(byte));
        ++pos_;
      } else {
        const std::size_t start = pos_;
        if (!detail::decode_utf8(text_, pos_).has_value()) {
          return string_failure(ErrorCode::json_invalid_utf8);
        }
        out.append(text_.substr(start, pos_ - start));
      }
      if (out.size() > limits_.max_string_bytes) {
        return string_failure(ErrorCode::json_string_too_long);
      }
    }
  }

  Result<void> parse_escape(std::string& out) {
    const auto escape_failure = [this](ErrorCode code) {
      return Result<void>::failure(Error{code, "at byte offset " + std::to_string(pos_)});
    };
    ++pos_;  // Backslash.
    if (at_end()) {
      return escape_failure(ErrorCode::json_unexpected_end);
    }
    const char c = peek();
    ++pos_;
    switch (c) {
      case '"':
        out.push_back('"');
        return Result<void>::success();
      case '\\':
        out.push_back('\\');
        return Result<void>::success();
      case '/':
        out.push_back('/');
        return Result<void>::success();
      case 'b':
        out.push_back('\b');
        return Result<void>::success();
      case 'f':
        out.push_back('\f');
        return Result<void>::success();
      case 'n':
        out.push_back('\n');
        return Result<void>::success();
      case 'r':
        out.push_back('\r');
        return Result<void>::success();
      case 't':
        out.push_back('\t');
        return Result<void>::success();
      case 'u':
        break;
      default:
        --pos_;
        return escape_failure(ErrorCode::json_invalid_escape);
    }
    const auto first = read_hex4();
    if (!first.has_value()) {
      return escape_failure(ErrorCode::json_invalid_escape);
    }
    if (*first >= 0xDC00U && *first <= 0xDFFFU) {
      return escape_failure(ErrorCode::json_lone_surrogate);
    }
    if (*first < 0xD800U || *first > 0xDBFFU) {
      detail::append_utf8(out, static_cast<char32_t>(*first));
      return Result<void>::success();
    }
    // A high surrogate must be followed immediately by an escaped low surrogate.
    if (text_.substr(pos_, 2) != "\\u") {
      return escape_failure(ErrorCode::json_lone_surrogate);
    }
    pos_ += 2;
    const auto second = read_hex4();
    if (!second.has_value()) {
      return escape_failure(ErrorCode::json_invalid_escape);
    }
    if (*second < 0xDC00U || *second > 0xDFFFU) {
      return escape_failure(ErrorCode::json_lone_surrogate);
    }
    const std::uint32_t scalar = 0x10000U + ((*first - 0xD800U) << 10U) + (*second - 0xDC00U);
    detail::append_utf8(out, static_cast<char32_t>(scalar));
    return Result<void>::success();
  }

  Result<JsonValue> parse_array(std::size_t depth) {
    if (depth > limits_.max_depth) {
      return failure(ErrorCode::json_depth_exceeded);
    }
    ++pos_;  // '['
    JsonArray items;
    skip_whitespace();
    if (!at_end() && peek() == ']') {
      ++pos_;
      return Result<JsonValue>::success(JsonValue(std::move(items)));
    }
    while (true) {
      skip_whitespace();
      auto item = parse_value(depth);
      if (!item) {
        return item;
      }
      items.push_back(std::move(item).value());
      skip_whitespace();
      if (at_end()) {
        return failure(ErrorCode::json_unexpected_end);
      }
      if (peek() == ',') {
        ++pos_;
        continue;
      }
      if (peek() == ']') {
        ++pos_;
        return Result<JsonValue>::success(JsonValue(std::move(items)));
      }
      return failure(ErrorCode::json_invalid_syntax);
    }
  }

  Result<JsonValue> parse_object(std::size_t depth) {
    if (depth > limits_.max_depth) {
      return failure(ErrorCode::json_depth_exceeded);
    }
    const std::size_t object_start = pos_;
    ++pos_;  // '{'
    JsonObject members;
    skip_whitespace();
    if (!at_end() && peek() == '}') {
      ++pos_;
      return Result<JsonValue>::success(JsonValue(std::move(members)));
    }
    while (true) {
      skip_whitespace();
      if (at_end()) {
        return failure(ErrorCode::json_unexpected_end);
      }
      if (peek() != '"') {
        return failure(ErrorCode::json_invalid_syntax);
      }
      auto name = parse_string();
      if (!name) {
        return Result<JsonValue>::failure(std::move(name).error());
      }
      skip_whitespace();
      if (at_end()) {
        return failure(ErrorCode::json_unexpected_end);
      }
      if (peek() != ':') {
        return failure(ErrorCode::json_invalid_syntax);
      }
      ++pos_;
      skip_whitespace();
      auto value = parse_value(depth);
      if (!value) {
        return value;
      }
      members.push_back(JsonMember{std::move(name).value(), std::move(value).value()});
      skip_whitespace();
      if (at_end()) {
        return failure(ErrorCode::json_unexpected_end);
      }
      if (peek() == ',') {
        ++pos_;
        continue;
      }
      if (peek() == '}') {
        ++pos_;
        break;
      }
      return failure(ErrorCode::json_invalid_syntax);
    }
    // Duplicate names, compared after unescaping (the names are already decoded).
    std::vector<std::size_t> order(members.size());
    std::iota(order.begin(), order.end(), std::size_t{0});
    std::sort(order.begin(), order.end(), [&](std::size_t left, std::size_t right) {
      return members[left].name < members[right].name;
    });
    for (std::size_t index = 1; index < order.size(); ++index) {
      if (members[order[index - 1]].name == members[order[index]].name) {
        return fail<JsonValue>(ErrorCode::json_duplicate_key,
                               "in the object at byte offset " + std::to_string(object_start));
      }
    }
    return Result<JsonValue>::success(JsonValue(std::move(members)));
  }

  std::string_view text_;
  ParseLimits limits_;
  std::size_t pos_ = 0;
};

}  // namespace

Result<JsonValue> parse_json(std::string_view text, const ParseLimits& limits) {
  if (limits.max_depth > kMaxNestingDepth || limits.max_string_bytes > kMaxStringBytes ||
      limits.max_document_bytes > kMaxDocumentBytes) {
    return fail<JsonValue>(ErrorCode::invalid_argument,
                           "a parse limit exceeds the profile maximum");
  }
  if (text.size() > limits.max_document_bytes) {
    return fail<JsonValue>(ErrorCode::json_document_too_large,
                           "document of " + std::to_string(text.size()) + " bytes");
  }
  if (text.substr(0, 3) == "\xEF\xBB\xBF") {
    return fail<JsonValue>(ErrorCode::json_byte_order_mark, "at byte offset 0");
  }
  return Parser(text, limits).parse_document();
}

}  // namespace agentforge::evidence
