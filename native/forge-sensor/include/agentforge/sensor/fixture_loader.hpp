#pragma once

#include <array>
#include <cstddef>
#include <cstdint>
#include <filesystem>
#include <iosfwd>
#include <string>
#include <string_view>
#include <vector>

#include "agentforge/sensor/event.hpp"
#include "agentforge/sensor/result.hpp"

namespace agentforge::sensor {

/// Stable error codes shared with the TypeScript reader in packages/contracts and listed in
/// packages/contracts/fixtures/sensor/expectations.json. Never rename or reorder; add at the end.
enum class FixtureErrorCode : std::uint8_t {
  io_error,
  line_too_long,
  too_many_records,
  too_many_errors,
  malformed_json,
  duplicate_key,
  unsupported_schema,
  unsupported_schema_version,
  missing_field,
  unknown_field,
  invalid_type,
  invalid_value,
  constraint_violation,
  fixture_policy,
  internal_error,
};

/// Contract spelling of each error code, in declaration order.
inline constexpr std::array<std::string_view, 15> kFixtureErrorCodeNames{
    "io_error",
    "line_too_long",
    "too_many_records",
    "too_many_errors",
    "malformed_json",
    "duplicate_key",
    "unsupported_schema",
    "unsupported_schema_version",
    "missing_field",
    "unknown_field",
    "invalid_type",
    "invalid_value",
    "constraint_violation",
    "fixture_policy",
    "internal_error"};

[[nodiscard]] std::string_view to_string(FixtureErrorCode code) noexcept;

struct FixtureError {
  /// 1-based line number; 0 when the error is not about a line (for example io_error).
  std::size_t line{};
  /// Dotted path such as "process.pid"; empty when the error is not about one field.
  std::string field;
  FixtureErrorCode code{FixtureErrorCode::internal_error};
  /// For people. Tests compare line, field and code only.
  std::string message;
};

/// A field that a later 1.x record carried and this 1.0 reader ignored.
struct IgnoredField {
  std::size_t line{};
  std::string field;
};

/// Bounds for one fixture read. The reader never holds more than max_line_bytes of one line.
struct FixtureLimits {
  std::size_t max_line_bytes = 4096;
  std::size_t max_records = 100'000;
  std::size_t max_errors = 1'000;
};

struct FixtureContents {
  std::vector<ProcessEventV1> events;
  std::vector<IgnoredField> ignored_fields;
};

using FixtureResult = Result<FixtureContents, std::vector<FixtureError>>;

/// Reads a synthetic process event fixture: JSON Lines, UTF-8 without a byte order mark.
///
/// Every record is checked against contract v1 and the fixture policy (source_kind must be
/// synthetic_fixture). A file with any error yields every error found, in line order, and no
/// events; no record is skipped silently. The rules match the TypeScript reader in
/// packages/contracts (see its README) so that both produce the same results for every fixture.
[[nodiscard]] FixtureResult load_process_fixture(const std::filesystem::path& path,
                                                 const FixtureLimits& limits = {}) noexcept;

/// Same as load_process_fixture, reading from an already open stream.
[[nodiscard]] FixtureResult read_process_fixture(std::istream& input,
                                                 const FixtureLimits& limits = {}) noexcept;

}  // namespace agentforge::sensor
