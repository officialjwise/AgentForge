// Compile-time checks of the S1 forwarding headers: names used without a qualifier inside
// agentforge::sensor::transport mean the types they meant before the codec moved. There is nothing
// to run. Remove this file together with the forwarding headers.

#include <string_view>
#include <type_traits>

#include "agentforge/sensor/lifecycle.hpp"
#include "agentforge/sensor/result.hpp"
#include "agentforge/sensor/transport/connection.hpp"
#include "agentforge/sensor/transport/protocol_v1.hpp"
#include "agentforge/transport/protocol_v1.hpp"
#include "agentforge/transport/result.hpp"

namespace agentforge::sensor::transport {
namespace {

// Two names of one object. Compared through references, because GCC takes a direct comparison of
// the two addresses for a mistake.
template <typename T>
[[nodiscard]] consteval bool same_object(const T& left, const T& right) {
  return &left == &right;
}

// Result is the sensor's alias, whose default error type is the sensor's Error.
static_assert(std::is_same_v<Result<int>, agentforge::transport::Result<int, sensor::Error>>);
static_assert(
    std::is_same_v<Result<int, ProtocolError>,
                   agentforge::transport::Result<int, agentforge::transport::ProtocolError>>);

// lifecycle.hpp declares types of the same names in the enclosing namespace.
static_assert(std::is_same_v<LossMarker, agentforge::transport::LossMarker>);
static_assert(!std::is_same_v<LossMarker, sensor::LossMarker>);
static_assert(std::is_same_v<LossStage, agentforge::transport::LossStage>);
static_assert(!std::is_same_v<LossStage, sensor::LossStage>);
static_assert(same_object(kLossStageNames, agentforge::transport::kLossStageNames));

// connection.hpp declares a to_string here; the codec's overloads stay visible beside it.
static_assert(std::is_same_v<decltype(transport::to_string(MessageType::hello)), std::string_view>);
static_assert(
    std::is_same_v<decltype(transport::to_string(ConnectionErrorCode{})), std::string_view>);

}  // namespace
}  // namespace agentforge::sensor::transport
