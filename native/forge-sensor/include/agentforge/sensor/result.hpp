#pragma once

#include <string>
#include <utility>

#include "agentforge/sensor/error.hpp"
#include "agentforge/transport/result.hpp"

namespace agentforge::sensor {

/// The sensor's result type: the shared template (agentforge/transport/result.hpp), with the
/// sensor library's Error as the default error type.
template <typename T, typename E = Error>
using Result = agentforge::transport::Result<T, E>;

/// Shorthand for a failed Result<T, Error>.
template <typename T>
[[nodiscard]] Result<T> fail(ErrorCode code, std::string message) {
  return Result<T>::failure(Error{code, std::move(message)});
}

}  // namespace agentforge::sensor
