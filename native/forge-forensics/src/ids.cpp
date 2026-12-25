#include "agentforge/forensics/ids.hpp"

#include <algorithm>
#include <cstddef>
#include <cstdint>
#include <ranges>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

#include "agentforge/evidence/encoding.hpp"
#include "agentforge/evidence/ids.hpp"

namespace agentforge::forensics {
namespace {

// One more than the number the identifier encodes. false: there is none.
[[nodiscard]] bool increment(evidence::Uuid& id) {
  for (auto& digit : std::views::reverse(id)) {
    if (digit != 0xFFU) {
      digit = static_cast<std::uint8_t>(digit + 1U);
      return true;
    }
    digit = 0;
  }
  return false;
}

}  // namespace

VaultResult<std::string> new_id(evidence::IdGenerator& ids, std::string_view prefix) {
  const auto uuid = ids.next();
  if (!uuid) {
    return VaultResult<std::string>::failure(
        vault_error(VaultErrorCode::internal_error, "identifier", uuid.error()));
  }
  return VaultResult<std::string>::success(evidence::format_id(prefix, uuid.value()));
}

VaultResult<std::vector<std::string>> consecutive_ids(evidence::IdGenerator& ids,
                                                      std::string_view prefix,
                                                      std::string_view after, std::size_t count) {
  using Made = VaultResult<std::vector<std::string>>;
  const auto none_left = [] {
    return vault_fail<std::vector<std::string>>(VaultErrorCode::internal_error,
                                                "no identifier is left");
  };
  const auto generated = ids.next();
  if (!generated) {
    return Made::failure(
        vault_error(VaultErrorCode::internal_error, "identifier", generated.error()));
  }
  auto next = generated.value();
  if (!after.empty()) {
    auto held = evidence::parse_id(prefix, after);
    if (!held || !increment(held.value())) {
      return none_left();
    }
    next = std::max(next, held.value());
  }
  std::vector<std::string> made;
  made.reserve(count);
  for (std::size_t index = 0; index < count; ++index) {
    if (index > 0 && !increment(next)) {
      return none_left();
    }
    made.push_back(evidence::format_id(prefix, next));
  }
  return Made::success(std::move(made));
}

bool is_approval_id(std::string_view text) {
  return evidence::parse_id(kApprovalIdPrefix, text).has_value();
}

VaultResult<std::string> random_hex(evidence::RandomSource& random, std::size_t bytes) {
  evidence::Bytes buffer(bytes);
  if (auto filled = random.fill(buffer); !filled) {
    return VaultResult<std::string>::failure(
        vault_error(VaultErrorCode::internal_error, "randomness", filled.error()));
  }
  return VaultResult<std::string>::success(evidence::to_hex(buffer));
}

}  // namespace agentforge::forensics
