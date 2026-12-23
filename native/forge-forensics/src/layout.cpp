#include "agentforge/forensics/layout.hpp"

#include <string>
#include <string_view>

#include "agentforge/evidence/encoding.hpp"
#include "agentforge/evidence/ids.hpp"

namespace agentforge::forensics {
namespace {

[[nodiscard]] bool is_inside(std::string_view inner, std::string_view outer) {
  while (outer.size() > 1 && outer.ends_with('/')) {
    outer.remove_suffix(1);
  }
  if (outer == "/") {
    return true;
  }
  return inner.starts_with(outer) && (inner.size() == outer.size() || inner[outer.size()] == '/');
}

}  // namespace

VaultResult<TenantLayout> VaultLayout::tenant(std::string_view tenant_id) const {
  if (!evidence::parse_id("tnt", tenant_id)) {
    return vault_fail<TenantLayout>(VaultErrorCode::invalid_argument, "not a tenant identifier");
  }
  const std::string directory = tenants() + "/" + std::string(tenant_id);
  return VaultResult<TenantLayout>::success(TenantLayout{
      .directory = directory,
      .lock_file = directory + "/lock",
      .ledger = directory + "/ledger",
      .custody = directory + "/custody",
      .rejections = directory + "/rejections",
      .acquired = directory + "/objects/acquired",
      .derived = directory + "/objects/derived",
      .quarantine = directory + "/quarantine",
      .recovery = directory + "/recovery",
  });
}

ObjectName object_name(const evidence::Sha256Digest& digest) {
  const std::string hex = evidence::to_hex(digest.view());
  ObjectName name;
  name.first_level = hex.substr(0, 2);
  name.second_level = name.first_level + "/" + hex.substr(2, 2);
  name.file = name.second_level + "/" + hex;
  return name;
}

bool directories_overlap(std::string_view left, std::string_view right) {
  return is_inside(left, right) || is_inside(right, left);
}

}  // namespace agentforge::forensics
