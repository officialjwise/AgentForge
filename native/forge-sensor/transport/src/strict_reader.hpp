#pragma once

// forwarding header, S1; remove when the sensor includes agentforge/transport directly (register
// DC-SEN-058, recorded in coordination records not yet published)

#include "agentforge/sensor/transport/protocol_v1.hpp"
#include "agentforge/transport/detail/strict_reader.hpp"

namespace agentforge::sensor::transport::detail {

using agentforge::transport::detail::any_string;
using agentforge::transport::detail::DuplicateKeys;
using agentforge::transport::detail::Fields;
using agentforge::transport::detail::index_of;
using agentforge::transport::detail::is_detail;
using agentforge::transport::detail::is_identifier;
using agentforge::transport::detail::is_lower_hex;
using agentforge::transport::detail::is_reason;
using agentforge::transport::detail::Json;
using agentforge::transport::detail::kMaxDecimalU64Digits;
using agentforge::transport::detail::kMaxIdentifierBytes;
using agentforge::transport::detail::kMaxReasonBytes;
using agentforge::transport::detail::kMaxVersionComponentDigits;
using agentforge::transport::detail::kRandomIdHexChars;
using agentforge::transport::detail::kSha256HexChars;
using agentforge::transport::detail::kSha256Prefix;
using agentforge::transport::detail::malformed;
using agentforge::transport::detail::parse_decimal_u64;
using agentforge::transport::detail::parse_object;
using agentforge::transport::detail::parse_version;
using agentforge::transport::detail::parse_version_component;
using agentforge::transport::detail::valid_boot_id;
using agentforge::transport::detail::valid_detail;
using agentforge::transport::detail::valid_digest;
using agentforge::transport::detail::valid_identifier;
using agentforge::transport::detail::valid_random_id;
using agentforge::transport::detail::valid_reason;
using agentforge::transport::detail::valid_version;

}  // namespace agentforge::sensor::transport::detail
