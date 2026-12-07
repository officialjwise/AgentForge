#include "agentforge/sensor/linux/capabilities.hpp"

#include <array>
#include <cstddef>
#include <fstream>
#include <ios>
#include <iterator>
#include <optional>
#include <string>
#include <string_view>
#include <vector>

namespace agentforge::sensor::linux_adapter {
namespace {

constexpr std::size_t kMaxStatusBytes = std::size_t{64} * 1024;

// Names of capabilities 0 to 40 as <linux/capability.h> defines them.
constexpr std::array<std::string_view, 41> kNames{"cap_chown",
                                                  "cap_dac_override",
                                                  "cap_dac_read_search",
                                                  "cap_fowner",
                                                  "cap_fsetid",
                                                  "cap_kill",
                                                  "cap_setgid",
                                                  "cap_setuid",
                                                  "cap_setpcap",
                                                  "cap_linux_immutable",
                                                  "cap_net_bind_service",
                                                  "cap_net_broadcast",
                                                  "cap_net_admin",
                                                  "cap_net_raw",
                                                  "cap_ipc_lock",
                                                  "cap_ipc_owner",
                                                  "cap_sys_module",
                                                  "cap_sys_rawio",
                                                  "cap_sys_chroot",
                                                  "cap_sys_ptrace",
                                                  "cap_sys_pacct",
                                                  "cap_sys_admin",
                                                  "cap_sys_boot",
                                                  "cap_sys_nice",
                                                  "cap_sys_resource",
                                                  "cap_sys_time",
                                                  "cap_sys_tty_config",
                                                  "cap_mknod",
                                                  "cap_lease",
                                                  "cap_audit_write",
                                                  "cap_audit_control",
                                                  "cap_setfcap",
                                                  "cap_mac_override",
                                                  "cap_mac_admin",
                                                  "cap_syslog",
                                                  "cap_wake_alarm",
                                                  "cap_block_suspend",
                                                  "cap_audit_read",
                                                  "cap_perfmon",
                                                  "cap_bpf",
                                                  "cap_checkpoint_restore"};

std::optional<std::uint64_t> parse_hex_mask(std::string_view text) {
  if (text.empty() || text.size() > 16) {
    return std::nullopt;
  }
  std::uint64_t value = 0;
  for (const char character : text) {
    std::uint64_t digit = 0;
    if (character >= '0' && character <= '9') {
      digit = static_cast<std::uint64_t>(character - '0');
    } else if (character >= 'a' && character <= 'f') {
      digit = static_cast<std::uint64_t>(character - 'a') + 10U;
    } else if (character >= 'A' && character <= 'F') {
      digit = static_cast<std::uint64_t>(character - 'A') + 10U;
    } else {
      return std::nullopt;
    }
    value = (value << 4U) | digit;
  }
  return value;
}

std::string_view trim(std::string_view text) {
  while (!text.empty() && (text.front() == ' ' || text.front() == '\t')) {
    text.remove_prefix(1);
  }
  while (!text.empty() && (text.back() == ' ' || text.back() == '\t' || text.back() == '\r')) {
    text.remove_suffix(1);
  }
  return text;
}

}  // namespace

Result<CapabilitySets> parse_proc_status_capabilities(std::string_view status_text) {
  struct Field {
    std::string_view key;
    std::uint64_t CapabilitySets::*member;
    bool seen;
  };
  std::array<Field, 5> fields{{{"CapInh", &CapabilitySets::inheritable, false},
                               {"CapPrm", &CapabilitySets::permitted, false},
                               {"CapEff", &CapabilitySets::effective, false},
                               {"CapBnd", &CapabilitySets::bounding, false},
                               {"CapAmb", &CapabilitySets::ambient, false}}};
  CapabilitySets sets;
  while (!status_text.empty()) {
    const std::size_t end = status_text.find('\n');
    const std::string_view line = status_text.substr(0, end);
    status_text = end == std::string_view::npos ? std::string_view{} : status_text.substr(end + 1);
    const std::size_t colon = line.find(':');
    if (colon == std::string_view::npos) {
      continue;
    }
    const std::string_view key = line.substr(0, colon);
    for (Field& field : fields) {
      if (key != field.key) {
        continue;
      }
      if (field.seen) {
        return fail<CapabilitySets>(ErrorCode::invalid_record,
                                    "duplicate " + std::string{key} + " line");
      }
      const auto mask = parse_hex_mask(trim(line.substr(colon + 1)));
      if (!mask.has_value()) {
        return fail<CapabilitySets>(ErrorCode::invalid_record,
                                    "malformed " + std::string{key} + " line");
      }
      sets.*field.member = *mask;
      field.seen = true;
    }
  }
  for (const Field& field : fields) {
    if (!field.seen) {
      return fail<CapabilitySets>(ErrorCode::invalid_record,
                                  "missing " + std::string{field.key} + " line");
    }
  }
  return Result<CapabilitySets>::success(sets);
}

Result<CapabilitySets> read_own_capabilities() {
  std::ifstream input("/proc/self/status", std::ios::binary);
  if (!input) {
    return fail<CapabilitySets>(ErrorCode::io_error, "cannot open /proc/self/status");
  }
  std::string text;
  text.resize(kMaxStatusBytes);
  input.read(text.data(), static_cast<std::streamsize>(text.size()));
  text.resize(static_cast<std::size_t>(input.gcount()));
  if (input.bad()) {
    return fail<CapabilitySets>(ErrorCode::io_error, "cannot read /proc/self/status");
  }
  return parse_proc_status_capabilities(text);
}

std::vector<std::string> capability_names(std::uint64_t mask) {
  std::vector<std::string> names;
  for (unsigned bit = 0; bit < 64; ++bit) {
    if (!has_capability(mask, bit)) {
      continue;
    }
    if (bit < kNames.size()) {
      names.emplace_back(kNames[bit]);
    } else {
      names.push_back("cap_" + std::to_string(bit));
    }
  }
  return names;
}

std::string describe_effective(const CapabilitySets& sets) {
  const auto names = capability_names(sets.effective);
  if (names.empty()) {
    return "none";
  }
  std::string text;
  for (const auto& name : names) {
    if (!text.empty()) {
      text += ',';
    }
    text += name;
  }
  return text;
}

}  // namespace agentforge::sensor::linux_adapter
