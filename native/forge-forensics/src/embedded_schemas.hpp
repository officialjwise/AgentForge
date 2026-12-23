#pragma once

#include <cstdint>
#include <span>
#include <string_view>

// Contracts the vault needs when it runs, taken from packages/contracts when it is built.
namespace agentforge::forensics::detail {

struct EmbeddedSchema {
  std::string_view event_type;
  /// Of major version 1. Every minor released when this program was built is here.
  std::uint32_t minor_version;
  std::string_view document;
};

[[nodiscard]] std::span<const EmbeddedSchema> embedded_event_schemas() noexcept;
[[nodiscard]] std::string_view embedded_envelope_schema() noexcept;
/// schemas/evidence/export-redaction.json: every redaction policy, the newest last.
[[nodiscard]] std::string_view embedded_export_redaction() noexcept;

}  // namespace agentforge::forensics::detail
