#pragma once

#include <string_view>

// The contracts of the two logs in a bundle, taken from packages/contracts when this is built.
namespace agentforge::forensics::verifier {

[[nodiscard]] std::string_view embedded_ledger_entry_schema() noexcept;
[[nodiscard]] std::string_view embedded_ledger_entry_types() noexcept;
[[nodiscard]] std::string_view embedded_custody_record_schema() noexcept;
[[nodiscard]] std::string_view embedded_custody_actions() noexcept;

}  // namespace agentforge::forensics::verifier
