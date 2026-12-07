#include "agentforge/sensor/fixture_loader.hpp"

#include <algorithm>
#include <array>
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <exception>
#include <filesystem>
#include <fstream>
#include <functional>
#include <ios>
#include <istream>
#include <limits>
#include <map>
#include <optional>
#include <set>
#include <span>
#include <string>
#include <string_view>
#include <system_error>
#include <utility>
#include <vector>

#include <nlohmann/json.hpp>

#include "agentforge/sensor/event.hpp"

namespace agentforge::sensor {

std::string_view to_string(FixtureErrorCode code) noexcept {
  const auto index = static_cast<std::size_t>(code);
  return index < kFixtureErrorCodeNames.size() ? kFixtureErrorCodeNames[index]
                                               : std::string_view{"internal_error"};
}

namespace {

using Json = nlohmann::json;

constexpr std::int64_t kMaxUnsigned32 = std::numeric_limits<std::uint32_t>::max();
constexpr std::int64_t kMinSigned32 = std::numeric_limits<std::int32_t>::min();
constexpr std::int64_t kMaxSigned32 = std::numeric_limits<std::int32_t>::max();
constexpr std::size_t kMaxDecimalU64Digits = 20;
constexpr std::size_t kMaxMinorDigits = 9;
constexpr std::string_view kByteOrderMark = "\xEF\xBB\xBF";

// ----------------------------------------------------------------------------------------------
// Framing: splits input on LF while holding at most max_line_bytes of one line.

class BoundedLineReader {
 public:
  enum class Status : std::uint8_t { line, too_long, end, io_error };

  BoundedLineReader(std::istream& input, std::size_t max_line_bytes)
      : input_(input), max_line_bytes_(max_line_bytes) {}

  // A final LF does not start another line; a final line without LF is returned as a line.
  Status next(std::string& line) {
    line.clear();
    bool started = false;
    while (true) {
      if (position_ == length_ && !refill()) {
        if (failed_) {
          return Status::io_error;
        }
        return started ? Status::line : Status::end;
      }
      started = true;
      const auto available = std::string_view(buffer_.data(), length_).substr(position_);
      const auto newline = available.find('\n');
      const auto take = newline == std::string_view::npos ? available.size() : newline;
      if (line.size() + take > max_line_bytes_) {
        return Status::too_long;
      }
      line.append(available.substr(0, take));
      if (newline != std::string_view::npos) {
        position_ += newline + 1;
        return Status::line;
      }
      position_ = length_;
    }
  }

 private:
  bool refill() {
    auto& input = input_.get();
    input.read(buffer_.data(), static_cast<std::streamsize>(buffer_.size()));
    if (input.bad()) {
      failed_ = true;
      return false;
    }
    position_ = 0;
    length_ = static_cast<std::size_t>(input.gcount());
    return length_ > 0;
  }

  static constexpr std::size_t kChunkBytes = 8192;

  std::reference_wrapper<std::istream> input_;
  std::size_t max_line_bytes_;
  std::array<char, kChunkBytes> buffer_{};
  std::size_t position_{0};
  std::size_t length_{0};
  bool failed_{false};
};

// ----------------------------------------------------------------------------------------------
// Per-record errors: at most one per field, the most specific one wins.

int priority(FixtureErrorCode code) noexcept {
  switch (code) {
    case FixtureErrorCode::missing_field:
      return 0;
    case FixtureErrorCode::invalid_type:
      return 1;
    case FixtureErrorCode::invalid_value:
      return 2;
    case FixtureErrorCode::constraint_violation:
      return 3;
    case FixtureErrorCode::unknown_field:
      return 4;
    default:
      return 9;
  }
}

class FieldErrors {
 public:
  void add(std::string_view field, FixtureErrorCode code, std::string_view message) {
    const auto existing = errors_.find(field);
    if (existing == errors_.end()) {
      errors_.emplace(std::string(field), Entry{code, std::string(message)});
    } else if (priority(code) < priority(existing->second.code)) {
      existing->second = Entry{code, std::string(message)};
    }
  }

  [[nodiscard]] bool has(std::string_view field) const { return errors_.contains(field); }
  [[nodiscard]] bool empty() const noexcept { return errors_.empty(); }

  // Appends in field order, so the output does not depend on key order in the input.
  void append_to(std::size_t line, std::vector<FixtureError>& out) const {
    for (const auto& [field, entry] : errors_) {
      out.push_back(FixtureError{line, field, entry.code, entry.message});
    }
  }

 private:
  struct Entry {
    FixtureErrorCode code;
    std::string message;
  };
  std::map<std::string, Entry, std::less<>> errors_;
};

// ----------------------------------------------------------------------------------------------
// Value rules that the schema expresses as patterns, plus the ones it cannot express.

bool is_identifier(std::string_view text) noexcept {
  if (text.empty() || text.size() > kMaxIdentifierLength) {
    return false;
  }
  return std::all_of(text.begin(), text.end(), [](char character) {
    return (character >= 'A' && character <= 'Z') || (character >= 'a' && character <= 'z') ||
           (character >= '0' && character <= '9') || character == '.' || character == '_' ||
           character == '-';
  });
}

bool is_digit(char character) noexcept { return character >= '0' && character <= '9'; }

bool is_digits(std::string_view text) noexcept {
  return !text.empty() && std::all_of(text.begin(), text.end(), is_digit);
}

// Canonical decimal form (no sign, no leading zero) and at most 2^64 - 1.
std::optional<std::uint64_t> parse_decimal_u64(std::string_view text) noexcept {
  if (!is_digits(text) || text.size() > kMaxDecimalU64Digits ||
      (text.size() > 1 && text.front() == '0')) {
    return std::nullopt;
  }
  constexpr std::uint64_t kMax = std::numeric_limits<std::uint64_t>::max();
  std::uint64_t value = 0;
  for (const char character : text) {
    const auto digit = static_cast<std::uint64_t>(character - '0');
    if (value > (kMax - digit) / 10) {
      return std::nullopt;
    }
    value = (value * 10) + digit;
  }
  return value;
}

int two_digits(std::string_view text, std::size_t offset) noexcept {
  return ((text[offset] - '0') * 10) + (text[offset + 1] - '0');
}

bool is_leap_year(int year) noexcept {
  return (year % 4 == 0 && year % 100 != 0) || year % 400 == 0;
}

int days_in_month(int year, int month) noexcept {
  constexpr std::array<int, 12> kDays{31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31};
  if (month == 2 && is_leap_year(year)) {
    return 29;
  }
  return kDays[static_cast<std::size_t>(month - 1)];
}

// YYYY-MM-DDTHH:MM:SS[.fraction of 1 to 9 digits]Z, and a real calendar date and time.
bool is_rfc3339_utc(std::string_view text) noexcept {
  constexpr std::string_view kShape = "dddd-dd-ddTdd:dd:dd";
  if (text.size() < kShape.size() + 1) {
    return false;
  }
  for (std::size_t offset = 0; offset < kShape.size(); ++offset) {
    const bool matches =
        kShape[offset] == 'd' ? is_digit(text[offset]) : text[offset] == kShape[offset];
    if (!matches) {
      return false;
    }
  }
  std::size_t offset = kShape.size();
  if (text[offset] == '.') {
    const auto fraction_start = ++offset;
    while (offset < text.size() && is_digit(text[offset])) {
      ++offset;
    }
    const auto fraction_digits = offset - fraction_start;
    if (fraction_digits < 1 || fraction_digits > 9) {
      return false;
    }
  }
  if (offset + 1 != text.size() || text[offset] != 'Z') {
    return false;
  }
  const int year = (two_digits(text, 0) * 100) + two_digits(text, 2);
  const int month = two_digits(text, 5);
  const int day = two_digits(text, 8);
  if (month < 1 || month > 12 || day < 1 || day > days_in_month(year, month)) {
    return false;
  }
  return two_digits(text, 11) <= 23 && two_digits(text, 14) <= 59 && two_digits(text, 17) <= 59;
}

// "1.<minor>" with minor 0 or [1-9][0-9]{0,8}; anything else is an unsupported version.
std::optional<std::uint32_t> parse_v1_minor(std::string_view version) noexcept {
  constexpr std::string_view kPrefix = "1.";
  if (!version.starts_with(kPrefix)) {
    return std::nullopt;
  }
  std::string_view minor = version;
  minor.remove_prefix(kPrefix.size());
  if (!is_digits(minor) || minor.size() > kMaxMinorDigits ||
      (minor.size() > 1 && minor.front() == '0')) {
    return std::nullopt;
  }
  // At most nine digits, so the value always fits.
  std::uint32_t value = 0;
  for (const char character : minor) {
    value = (value * 10U) + static_cast<std::uint32_t>(character - '0');
  }
  return value;
}

enum class IntegerStatus : std::uint8_t { ok, wrong_type, out_of_range };

struct IntegerCheck {
  IntegerStatus status;
  std::int64_t value;
};

// JSON Schema "integer": any number with a zero fractional part, so 4100.0 is the integer 4100.
IntegerCheck check_integer(const Json& value, std::int64_t min, std::int64_t max) noexcept {
  if (const auto* unsigned_value = value.get_ptr<const Json::number_unsigned_t*>()) {
    if (max < 0 || *unsigned_value > static_cast<std::uint64_t>(max)) {
      return {IntegerStatus::out_of_range, 0};
    }
    const auto signed_value = static_cast<std::int64_t>(*unsigned_value);
    return signed_value < min ? IntegerCheck{IntegerStatus::out_of_range, 0}
                              : IntegerCheck{IntegerStatus::ok, signed_value};
  }
  if (const auto* signed_value = value.get_ptr<const Json::number_integer_t*>()) {
    return *signed_value < min || *signed_value > max
               ? IntegerCheck{IntegerStatus::out_of_range, 0}
               : IntegerCheck{IntegerStatus::ok, *signed_value};
  }
  if (const auto* float_value = value.get_ptr<const Json::number_float_t*>()) {
    if (!std::isfinite(*float_value) || std::trunc(*float_value) != *float_value) {
      return {IntegerStatus::wrong_type, 0};
    }
    if (*float_value < static_cast<double>(min) || *float_value > static_cast<double>(max)) {
      return {IntegerStatus::out_of_range, 0};
    }
    return {IntegerStatus::ok, static_cast<std::int64_t>(*float_value)};
  }
  return {IntegerStatus::wrong_type, 0};
}

bool is_integer_valued(const Json& value) noexcept {
  return check_integer(value, std::numeric_limits<std::int64_t>::min(),
                       std::numeric_limits<std::int64_t>::max())
             .status != IntegerStatus::wrong_type;
}

// ----------------------------------------------------------------------------------------------
// Duplicate keys: nlohmann-json keeps the last value silently, so they are tracked while parsing.

class DuplicateKeyTracker {
 public:
  bool on_event(Json::parse_event_t event, const Json& parsed) {
    switch (event) {
      case Json::parse_event_t::object_start:
        frames_.push_back(Frame{true, {}, {}});
        break;
      case Json::parse_event_t::array_start:
        frames_.push_back(Frame{false, {}, {}});
        break;
      case Json::parse_event_t::object_end:
      case Json::parse_event_t::array_end:
        if (!frames_.empty()) {
          frames_.pop_back();
        }
        break;
      case Json::parse_event_t::key:
        on_key(parsed);
        break;
      case Json::parse_event_t::value:
        break;
    }
    return true;
  }

  [[nodiscard]] const std::optional<std::string>& duplicate() const noexcept { return duplicate_; }

 private:
  struct Frame {
    bool is_object;
    std::set<std::string, std::less<>> keys;
    std::string current_key;
  };

  void on_key(const Json& parsed) {
    const auto* key = parsed.get_ptr<const Json::string_t*>();
    if (key == nullptr || frames_.empty() || !frames_.back().is_object) {
      return;
    }
    auto& frame = frames_.back();
    if (!frame.keys.insert(*key).second && !duplicate_.has_value()) {
      duplicate_ = path_to(*key);
    }
    frame.current_key = *key;
  }

  // Dotted path of the key; array levels are written as "[]".
  [[nodiscard]] std::string path_to(const std::string& leaf) const {
    std::string path;
    for (std::size_t index = 0; index + 1 < frames_.size(); ++index) {
      path += frames_[index].is_object ? frames_[index].current_key : std::string{"[]"};
      path += '.';
    }
    return path + leaf;
  }

  std::vector<Frame> frames_;
  std::optional<std::string> duplicate_;
};

// ----------------------------------------------------------------------------------------------
// Record validation. Each check records at most one error per field and fills the event; the
// event is used only when no error was recorded.

std::string join_path(std::string_view prefix, std::string_view name) {
  if (prefix.empty()) {
    return std::string(name);
  }
  std::string path(prefix);
  path += '.';
  path += name;
  return path;
}

const Json* member(const Json& object, std::string_view name) {
  const auto found = object.find(name);
  return found == object.end() ? nullptr : &*found;
}

class RecordReader {
 public:
  RecordReader(const Json& record, std::size_t line, std::uint32_t minor,
               std::vector<IgnoredField>& ignored)
      : record_(record), line_(line), ignore_unknown_(minor > 0), ignored_(ignored) {
    event_.schema_minor = minor;
  }

  // Returns the event, or appends this record's errors to `errors` and returns nullopt.
  std::optional<ProcessEventV1> read(std::vector<FixtureError>& errors) {
    check_members(record(), kProcessEventFieldNames, "");
    read_enums();
    read_identity();
    read_counters();
    read_process();
    read_parent();
    read_optional_fields();
    check_exit_code_constraint();
    check_fixture_policy();
    if (errors_.empty()) {
      return std::move(event_);
    }
    errors_.append_to(line_, errors);
    return std::nullopt;
  }

 private:
  [[nodiscard]] const Json& record() const noexcept { return record_.get(); }

  // Unknown members are errors in a 1.0 record and ignored (and recorded) in a later 1.x record.
  void check_members(const Json& object, std::span<const std::string_view> known,
                     std::string_view prefix) {
    for (const auto& item : object.items()) {
      const std::string& key = item.key();
      if (std::find(known.begin(), known.end(), key) != known.end()) {
        continue;
      }
      if (ignore_unknown_) {
        ignored_.get().push_back(IgnoredField{line_, join_path(prefix, key)});
      } else {
        errors_.add(join_path(prefix, key), FixtureErrorCode::unknown_field,
                    "field is not part of contract 1.0");
      }
    }
    for (const auto name : known) {
      if (!object.contains(name)) {
        errors_.add(join_path(prefix, name), FixtureErrorCode::missing_field,
                    "required field is missing");
      }
    }
  }

  const std::string* string_value(const Json* value, std::string_view path) {
    if (value == nullptr) {
      return nullptr;
    }
    const auto* text = value->get_ptr<const Json::string_t*>();
    if (text == nullptr) {
      errors_.add(path, FixtureErrorCode::invalid_type, "expected a string");
    }
    return text;
  }

  std::optional<std::uint64_t> u64_value(const Json* value, std::string_view path) {
    const auto* text = string_value(value, path);
    if (text == nullptr) {
      return std::nullopt;
    }
    auto parsed = parse_decimal_u64(*text);
    if (!parsed.has_value()) {
      errors_.add(path, FixtureErrorCode::invalid_value,
                  "expected a canonical decimal unsigned 64-bit integer");
    }
    return parsed;
  }

  std::optional<std::int64_t> integer_value(const Json* value, std::string_view path,
                                            std::int64_t min, std::int64_t max) {
    if (value == nullptr) {
      return std::nullopt;
    }
    const auto checked = check_integer(*value, min, max);
    switch (checked.status) {
      case IntegerStatus::ok:
        return checked.value;
      case IntegerStatus::wrong_type:
        errors_.add(path, FixtureErrorCode::invalid_type, "expected an integer");
        return std::nullopt;
      case IntegerStatus::out_of_range:
        errors_.add(path, FixtureErrorCode::invalid_value, "integer out of range");
        return std::nullopt;
    }
    return std::nullopt;
  }

  std::optional<std::uint32_t> u32_value(const Json* value, std::string_view path,
                                         std::int64_t min) {
    const auto parsed = integer_value(value, path, min, kMaxUnsigned32);
    if (!parsed.has_value()) {
      return std::nullopt;
    }
    return static_cast<std::uint32_t>(*parsed);
  }

  void read_enums() {
    if (const auto* text = string_value(member(record(), "event_type"), "event_type")) {
      if (const auto type = parse_event_type(*text)) {
        event_.event_type = *type;
      } else {
        errors_.add("event_type", FixtureErrorCode::invalid_value, "unknown event_type");
      }
    }
    if (const auto* text = string_value(member(record(), "source_kind"), "source_kind")) {
      if (const auto kind = parse_source_kind(*text)) {
        event_.source_kind = *kind;
      } else {
        errors_.add("source_kind", FixtureErrorCode::invalid_value, "unknown source_kind");
      }
    }
  }

  void read_identity() {
    if (const auto* text = string_value(member(record(), "collector_id"), "collector_id")) {
      if (is_identifier(*text)) {
        event_.collector_id = *text;
      } else {
        errors_.add("collector_id", FixtureErrorCode::invalid_value,
                    "expected 1 to 128 characters of [A-Za-z0-9._-]");
      }
    }
    if (const auto* text = string_value(member(record(), "boot_id"), "boot_id")) {
      if (const auto boot_id = BootId::parse(*text)) {
        event_.boot_id = *boot_id;
      } else {
        errors_.add("boot_id", FixtureErrorCode::invalid_value, "expected a lowercase UUID");
      }
    }
  }

  void read_counters() {
    if (const auto value = u64_value(member(record(), "stream_epoch"), "stream_epoch")) {
      event_.stream_epoch = *value;
    }
    if (const auto value = u64_value(member(record(), "sequence"), "sequence")) {
      event_.sequence = *value;
    }
    if (const auto value = u64_value(member(record(), "monotonic_ns"), "monotonic_ns")) {
      event_.monotonic_ns = *value;
    }
  }

  void read_process() {
    const Json* process = member(record(), "process");
    if (process == nullptr) {
      return;
    }
    if (!process->is_object()) {
      errors_.add("process", FixtureErrorCode::invalid_type, "expected an object");
      return;
    }
    check_members(*process, kProcessInfoFieldNames, "process");
    if (const auto pid = u32_value(member(*process, "pid"), "process.pid", 1)) {
      event_.process.pid = *pid;
    }
    if (const auto start = u64_value(member(*process, "start_time_ns"), "process.start_time_ns")) {
      event_.process.start_time_ns = *start;
    }
    if (const auto uid = u32_value(member(*process, "uid"), "process.uid", 0)) {
      event_.process.uid = *uid;
    }
    const Json* comm = member(*process, "comm");
    if (comm == nullptr || comm->is_null()) {
      return;
    }
    if (const auto* text = string_value(comm, "process.comm")) {
      if (text->size() <= kMaxCommBytes) {
        event_.process.comm = *text;
      } else {
        errors_.add("process.comm", FixtureErrorCode::invalid_value,
                    "longer than 16 bytes of UTF-8");
      }
    }
  }

  void read_parent() {
    const Json* parent = member(record(), "parent");
    if (parent == nullptr || parent->is_null()) {
      return;
    }
    if (!parent->is_object()) {
      errors_.add("parent", FixtureErrorCode::invalid_type, "expected an object or null");
      return;
    }
    check_members(*parent, kProcessRefFieldNames, "parent");
    ProcessRef reference;
    if (const auto pid = u32_value(member(*parent, "pid"), "parent.pid", 1)) {
      reference.pid = *pid;
    }
    if (const auto start = u64_value(member(*parent, "start_time_ns"), "parent.start_time_ns")) {
      reference.start_time_ns = *start;
    }
    event_.parent = reference;
  }

  void read_optional_fields() {
    if (const Json* observed = member(record(), "observed_time_utc");
        observed != nullptr && !observed->is_null()) {
      if (const auto* text = string_value(observed, "observed_time_utc")) {
        if (is_rfc3339_utc(*text)) {
          event_.observed_time_utc = *text;
        } else {
          errors_.add("observed_time_utc", FixtureErrorCode::invalid_value,
                      "expected a real RFC 3339 UTC time ending in Z");
        }
      }
    }
    if (const Json* cgroup = member(record(), "cgroup_id");
        cgroup != nullptr && !cgroup->is_null()) {
      event_.cgroup_id = u64_value(cgroup, "cgroup_id");
    }
    if (const Json* exit_code = member(record(), "exit_code");
        exit_code != nullptr && !exit_code->is_null()) {
      if (const auto value = integer_value(exit_code, "exit_code", kMinSigned32, kMaxSigned32)) {
        event_.exit_code = static_cast<std::int32_t>(*value);
      }
    }
    if (const Json* workload = member(record(), "synthetic_workload_id");
        workload != nullptr && !workload->is_null()) {
      if (const auto* text = string_value(workload, "synthetic_workload_id")) {
        if (is_identifier(*text)) {
          event_.synthetic_workload_id = *text;
        } else {
          errors_.add("synthetic_workload_id", FixtureErrorCode::invalid_value,
                      "expected 1 to 128 characters of [A-Za-z0-9._-]");
        }
      }
    }
  }

  // exit_code must be null for process_exec and an integer for process_exit.
  void check_exit_code_constraint() {
    const Json* type = member(record(), "event_type");
    const Json* exit_code = member(record(), "exit_code");
    if (type == nullptr || exit_code == nullptr || !type->is_string()) {
      return;
    }
    const auto& name = type->get_ref<const Json::string_t&>();
    if (name == to_string(EventType::process_exec) && !exit_code->is_null()) {
      errors_.add("exit_code", FixtureErrorCode::constraint_violation,
                  "process_exec requires exit_code null");
    } else if (name == to_string(EventType::process_exit) && !is_integer_valued(*exit_code)) {
      errors_.add("exit_code", FixtureErrorCode::constraint_violation,
                  "process_exit requires an integer exit_code");
    }
  }

  // Fixture files may only contain synthetic records.
  void check_fixture_policy() {
    if (!errors_.has("source_kind") && member(record(), "source_kind") != nullptr &&
        event_.source_kind != SourceKind::synthetic_fixture) {
      errors_.add("source_kind", FixtureErrorCode::fixture_policy,
                  "fixture records must use source_kind synthetic_fixture");
    }
  }

  std::reference_wrapper<const Json> record_;
  std::size_t line_;
  bool ignore_unknown_;
  std::reference_wrapper<std::vector<IgnoredField>> ignored_;
  FieldErrors errors_;
  ProcessEventV1 event_;
};

// ----------------------------------------------------------------------------------------------

void add_error(std::vector<FixtureError>& errors, std::size_t line, std::string field,
               FixtureErrorCode code, std::string message) {
  errors.push_back(FixtureError{line, std::move(field), code, std::move(message)});
}

// Header first: an unknown contract or major version stops all other checks on the record.
std::optional<std::uint32_t> read_header(const Json& record, std::size_t line,
                                         std::vector<FixtureError>& errors) {
  const Json* schema = member(record, "schema");
  if (schema == nullptr) {
    add_error(errors, line, "schema", FixtureErrorCode::missing_field, "required field is missing");
    return std::nullopt;
  }
  const auto* schema_id = schema->get_ptr<const Json::string_t*>();
  if (schema_id == nullptr) {
    add_error(errors, line, "schema", FixtureErrorCode::invalid_type, "expected a string");
    return std::nullopt;
  }
  if (*schema_id != kProcessEventSchemaId) {
    add_error(errors, line, "schema", FixtureErrorCode::unsupported_schema,
              "not the sensor process event contract");
    return std::nullopt;
  }
  const Json* version = member(record, "schema_version");
  if (version == nullptr) {
    add_error(errors, line, "schema_version", FixtureErrorCode::missing_field,
              "required field is missing");
    return std::nullopt;
  }
  const auto* version_text = version->get_ptr<const Json::string_t*>();
  if (version_text == nullptr) {
    add_error(errors, line, "schema_version", FixtureErrorCode::invalid_type, "expected a string");
    return std::nullopt;
  }
  auto minor = parse_v1_minor(*version_text);
  if (!minor.has_value()) {
    add_error(errors, line, "schema_version", FixtureErrorCode::unsupported_schema_version,
              "this reader supports contract major version 1 only");
  }
  return minor;
}

void read_record(std::string_view text, std::size_t line, FixtureContents& contents,
                 std::vector<FixtureError>& errors) {
  if (text.empty()) {
    add_error(errors, line, "", FixtureErrorCode::malformed_json, "empty line");
    return;
  }
  if (text.starts_with(kByteOrderMark)) {
    add_error(errors, line, "", FixtureErrorCode::malformed_json, "byte order mark");
    return;
  }
  DuplicateKeyTracker tracker;
  const Json::parser_callback_t callback = [&tracker](int /*depth*/, Json::parse_event_t event,
                                                      Json& parsed) {
    return tracker.on_event(event, parsed);
  };
  // Rejects invalid UTF-8, unpaired surrogate escapes, numbers that overflow a double and
  // trailing content; never throws with allow_exceptions = false.
  const Json record = Json::parse(text.begin(), text.end(), callback, /*allow_exceptions=*/false);
  if (record.is_discarded()) {
    add_error(errors, line, "", FixtureErrorCode::malformed_json, "not valid UTF-8 JSON");
    return;
  }
  if (const auto& duplicate = tracker.duplicate()) {
    add_error(errors, line, *duplicate, FixtureErrorCode::duplicate_key, "duplicate object key");
    return;
  }
  if (!record.is_object()) {
    add_error(errors, line, "", FixtureErrorCode::invalid_type, "record must be a JSON object");
    return;
  }
  const auto minor = read_header(record, line, errors);
  if (!minor.has_value()) {
    return;
  }
  RecordReader reader(record, line, *minor, contents.ignored_fields);
  if (auto event = reader.read(errors)) {
    contents.events.push_back(std::move(*event));
  }
}

FixtureResult internal_failure(std::string message) {
  std::vector<FixtureError> errors;
  add_error(errors, 0, "", FixtureErrorCode::internal_error, std::move(message));
  return FixtureResult::failure(std::move(errors));
}

}  // namespace

// Reporting an internal error allocates; if even that fails, the process terminates, which is the
// intended behaviour of this noexcept boundary.
// NOLINTNEXTLINE(bugprone-exception-escape)
FixtureResult read_process_fixture(std::istream& input, const FixtureLimits& limits) noexcept {
  try {
    FixtureContents contents;
    std::vector<FixtureError> errors;
    BoundedLineReader reader(input, limits.max_line_bytes);
    std::string text;
    for (std::size_t line = 1;; ++line) {
      const auto status = reader.next(text);
      if (status == BoundedLineReader::Status::end) {
        break;
      }
      if (status == BoundedLineReader::Status::io_error) {
        add_error(errors, line, "", FixtureErrorCode::io_error, "read failed");
        break;
      }
      // Limits are checked before a line is used, and reported on the first line not read.
      if (errors.size() >= limits.max_errors) {
        add_error(errors, line, "", FixtureErrorCode::too_many_errors, "error limit reached");
        break;
      }
      if (line > limits.max_records) {
        add_error(errors, line, "", FixtureErrorCode::too_many_records, "record limit reached");
        break;
      }
      if (status == BoundedLineReader::Status::too_long) {
        add_error(errors, line, "", FixtureErrorCode::line_too_long,
                  "line longer than max_line_bytes");
        break;
      }
      read_record(text, line, contents, errors);
    }
    if (!errors.empty()) {
      return FixtureResult::failure(std::move(errors));
    }
    return FixtureResult::success(std::move(contents));
  } catch (const std::exception& error) {
    return internal_failure(error.what());
  } catch (...) {
    return internal_failure("unknown exception");
  }
}

// NOLINTNEXTLINE(bugprone-exception-escape): as read_process_fixture.
FixtureResult load_process_fixture(const std::filesystem::path& path,
                                   const FixtureLimits& limits) noexcept {
  try {
    std::error_code error;
    if (!std::filesystem::is_regular_file(path, error)) {
      std::vector<FixtureError> errors;
      add_error(errors, 0, "", FixtureErrorCode::io_error,
                "not a readable regular file: " + path.string());
      return FixtureResult::failure(std::move(errors));
    }
    std::ifstream input(path, std::ios::binary);
    if (!input.is_open()) {
      std::vector<FixtureError> errors;
      add_error(errors, 0, "", FixtureErrorCode::io_error, "cannot open: " + path.string());
      return FixtureResult::failure(std::move(errors));
    }
    return read_process_fixture(input, limits);
  } catch (const std::exception& error) {
    return internal_failure(error.what());
  } catch (...) {
    return internal_failure("unknown exception");
  }
}

}  // namespace agentforge::sensor
