#pragma once

// Internal connection helpers of the receiver library. Not public.

#include <chrono>

#include "agentforge/sensor/transport/connection.hpp"
#include "agentforge/sensor/transport/protocol_v1.hpp"

namespace agentforge::sensor::receiver::detail {

/// Encodes and writes one message within `timeout`. False when encoding or writing fails.
[[nodiscard]] bool write_message(transport::Connection& connection,
                                 const transport::MessageV1& message,
                                 std::chrono::milliseconds timeout);

/// Reads and discards input for at most `limit` of real time, until the peer closes, or until
/// 4 MiB were discarded. Used after sending ERROR: on TCP, closing with unread input makes the
/// stack send a reset, and a reset can make the peer discard the ERROR before reading it.
void discard_input(transport::Connection& connection, std::chrono::milliseconds limit);

}  // namespace agentforge::sensor::receiver::detail
