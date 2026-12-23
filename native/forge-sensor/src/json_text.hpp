#pragma once

// forwarding header, S1; remove when the sensor includes agentforge/transport directly (register
// DC-SEN-058, recorded in coordination records not yet published)

#include "agentforge/transport/detail/json_text.hpp"

namespace agentforge::sensor::detail {

using agentforge::transport::detail::append_json_string;
using agentforge::transport::detail::JsonObjectWriter;

}  // namespace agentforge::sensor::detail
