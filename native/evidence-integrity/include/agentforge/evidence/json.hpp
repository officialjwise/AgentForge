#pragma once

#include <cstddef>
#include <cstdint>
#include <initializer_list>
#include <string>
#include <string_view>
#include <utility>
#include <variant>
#include <vector>

#include "agentforge/evidence/result.hpp"

namespace agentforge::evidence {

/// Largest integer magnitude the agentforge-jcs-1 profile accepts: 2^53 - 1, the range in which
/// every JSON implementation (JavaScript included) represents integers exactly (RFC 7493 2.2).
inline constexpr std::int64_t kMaxSafeInteger = 9'007'199'254'740'991;

/// Profile maxima (prompt 2A section 9 item 1). A caller may configure lower limits, never higher.
inline constexpr std::size_t kMaxNestingDepth = 32;
inline constexpr std::size_t kMaxStringBytes = 65'536;
inline constexpr std::size_t kMaxDocumentBytes = 1'048'576;

class JsonValue;
struct JsonMember;

using JsonArray = std::vector<JsonValue>;
/// Members in input (or construction) order. Names are unique: the parser rejects duplicates and
/// the canonicalizer rejects them in values built in code.
using JsonObject = std::vector<JsonMember>;

/// A JSON value restricted to the agentforge-jcs-1 data model: null, boolean, integer within
/// plus or minus (2^53 - 1), UTF-8 string, array and object. There are no floating-point numbers.
///
/// Values built in code are not validated on construction; canonicalize() validates every value it
/// serializes (UTF-8, integer range, unique names, depth), so an invalid value can never be hashed
/// or signed.
class JsonValue {
 public:
  enum class Kind : std::uint8_t { null, boolean, integer, string, array, object };

  // Constructors are defined after JsonMember: the variant's constructors instantiate its
  // destructor, which needs every alternative's element type complete.
  JsonValue() noexcept;
  JsonValue(std::nullptr_t) noexcept;      // NOLINT(google-explicit-constructor): JSON null.
  JsonValue(bool value) noexcept;          // NOLINT(google-explicit-constructor)
  JsonValue(std::int64_t value) noexcept;  // NOLINT(google-explicit-constructor)
  JsonValue(int value) noexcept;           // NOLINT(google-explicit-constructor)
  JsonValue(std::string value) noexcept;   // NOLINT(google-explicit-constructor)
  JsonValue(std::string_view value);       // NOLINT(google-explicit-constructor)
  JsonValue(const char* value);            // NOLINT(google-explicit-constructor)
  JsonValue(JsonArray value) noexcept;     // NOLINT(google-explicit-constructor)
  JsonValue(JsonObject value) noexcept;    // NOLINT(google-explicit-constructor)

  /// An object from name and value pairs, in the given order.
  [[nodiscard]] static JsonValue object(
      std::initializer_list<std::pair<std::string_view, JsonValue>> members);
  [[nodiscard]] static JsonValue array(std::initializer_list<JsonValue> items);

  [[nodiscard]] Kind kind() const noexcept { return static_cast<Kind>(storage_.index()); }
  [[nodiscard]] bool is_null() const noexcept { return kind() == Kind::null; }

  /// Typed access: a pointer to the held value, or nullptr when the value has another kind.
  [[nodiscard]] const bool* if_bool() const noexcept { return std::get_if<bool>(&storage_); }
  [[nodiscard]] const std::int64_t* if_integer() const noexcept {
    return std::get_if<std::int64_t>(&storage_);
  }
  [[nodiscard]] const std::string* if_string() const noexcept {
    return std::get_if<std::string>(&storage_);
  }
  [[nodiscard]] const JsonArray* if_array() const noexcept {
    return std::get_if<JsonArray>(&storage_);
  }
  [[nodiscard]] const JsonObject* if_object() const noexcept {
    return std::get_if<JsonObject>(&storage_);
  }
  [[nodiscard]] JsonArray* if_array() noexcept { return std::get_if<JsonArray>(&storage_); }
  [[nodiscard]] JsonObject* if_object() noexcept { return std::get_if<JsonObject>(&storage_); }

  /// The member with this name in an object, or nullptr (also when this value is not an object).
  [[nodiscard]] const JsonValue* find(std::string_view name) const noexcept;

  /// Appends a member to an object, or replaces the value of an existing member with that name.
  /// Returns false when this value is not an object.
  bool set(std::string_view name, JsonValue value);

  friend bool operator==(const JsonValue& left, const JsonValue& right);

 private:
  std::variant<std::monostate, bool, std::int64_t, std::string, JsonArray, JsonObject> storage_;
};

struct JsonMember {
  std::string name;
  JsonValue value;

  friend bool operator==(const JsonMember&, const JsonMember&) = default;
};

// Defaulted outside the class, so not implicitly inline: without `inline` every translation unit
// would define the constructor (clang-tidy 18 reports the specifier as redundant regardless).
// NOLINTNEXTLINE(readability-redundant-inline-specifier)
inline JsonValue::JsonValue() noexcept = default;
inline JsonValue::JsonValue(std::nullptr_t) noexcept {}
inline JsonValue::JsonValue(bool value) noexcept : storage_(value) {}
inline JsonValue::JsonValue(std::int64_t value) noexcept : storage_(value) {}
inline JsonValue::JsonValue(int value) noexcept : storage_(static_cast<std::int64_t>(value)) {}
inline JsonValue::JsonValue(std::string value) noexcept : storage_(std::move(value)) {}
inline JsonValue::JsonValue(std::string_view value) : storage_(std::string(value)) {}
inline JsonValue::JsonValue(const char* value) : storage_(std::string(value)) {}
inline JsonValue::JsonValue(JsonArray value) noexcept : storage_(std::move(value)) {}
inline JsonValue::JsonValue(JsonObject value) noexcept : storage_(std::move(value)) {}

/// Limits applied while parsing. The defaults are the profile maxima; parse_json() rejects a limit
/// above its maximum with invalid_argument.
struct ParseLimits {
  std::size_t max_depth = kMaxNestingDepth;
  std::size_t max_string_bytes = kMaxStringBytes;
  std::size_t max_document_bytes = kMaxDocumentBytes;
};

/// Strict parser for the agentforge-jcs-1 profile (RFC 8259 grammar, RFC 8785 data model).
///
/// Rejects, with the code named: a UTF-8 byte order mark (json_byte_order_mark); invalid UTF-8,
/// including encoded surrogates and overlong forms (json_invalid_utf8); raw control characters in
/// strings (json_control_character); unknown or short escapes (json_invalid_escape); unpaired
/// surrogate escapes (json_lone_surrogate); duplicate member names after unescaping
/// (json_duplicate_key); numbers with a fraction (json_number_fraction) or an exponent
/// (json_number_exponent), checked in that order before the range; integers beyond plus or minus
/// (2^53 - 1) (json_number_out_of_range); leading zeros and other malformed numbers
/// (json_invalid_number); nesting deeper than the limit (json_depth_exceeded, depth 1 is the
/// outermost array or object); strings or names whose decoded UTF-8 exceeds the limit
/// (json_string_too_long); input larger than the limit (json_document_too_large); anything but
/// whitespace after the value (json_trailing_data). `-0` is accepted and becomes 0 (RFC 8785).
///
/// Error details carry only a byte offset, never input text.
[[nodiscard]] Result<JsonValue> parse_json(std::string_view text, const ParseLimits& limits = {});

}  // namespace agentforge::evidence
