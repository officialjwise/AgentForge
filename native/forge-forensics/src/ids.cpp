#include "agentforge/forensics/ids.hpp"

#include <cstddef>
#include <string>
#include <string_view>

#include "agentforge/evidence/encoding.hpp"
#include "agentforge/evidence/ids.hpp"

namespace agentforge::forensics {

VaultResult<std::string> new_id(evidence::IdGenerator& ids, std::string_view prefix) {
  const auto uuid = ids.next();
  if (!uuid) {
    return VaultResult<std::string>::failure(
        vault_error(VaultErrorCode::internal_error, "identifier", uuid.error()));
  }
  return VaultResult<std::string>::success(evidence::format_id(prefix, uuid.value()));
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
