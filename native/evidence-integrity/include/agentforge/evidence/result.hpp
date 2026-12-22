#pragma once

#include <cstddef>
#include <cstdlib>
#include <optional>
#include <string>
#include <utility>
#include <variant>

#include "agentforge/evidence/errors.hpp"

namespace agentforge::evidence {

/// Either a value or an error, returned by every public function that can fail.
///
/// The same design as the sensor's Result (native/forge-sensor/include/agentforge/sensor/
/// result.hpp), defined here instead of shared because evidence-integrity must not depend on
/// forge-sensor (prompt 2A section 3; decision recorded in ADR-0024). A stand-in for C++23
/// std::expected. Reading the alternative that is not held terminates the process: no exception
/// crosses this library's public interface.
template <typename T, typename E = Error>
class [[nodiscard]] Result {
 public:
  [[nodiscard]] static Result success(T value) {
    return Result(std::in_place_index<kValueIndex>, std::move(value));
  }
  [[nodiscard]] static Result failure(E error) {
    return Result(std::in_place_index<kErrorIndex>, std::move(error));
  }

  [[nodiscard]] bool has_value() const noexcept { return storage_.index() == kValueIndex; }
  explicit operator bool() const noexcept { return has_value(); }

  [[nodiscard]] T& value() & noexcept { return held<kValueIndex>(); }
  [[nodiscard]] const T& value() const& noexcept { return held<kValueIndex>(); }
  [[nodiscard]] T&& value() && noexcept { return std::move(held<kValueIndex>()); }

  [[nodiscard]] E& error() & noexcept { return held<kErrorIndex>(); }
  [[nodiscard]] const E& error() const& noexcept { return held<kErrorIndex>(); }
  [[nodiscard]] E&& error() && noexcept { return std::move(held<kErrorIndex>()); }

 private:
  static constexpr std::size_t kValueIndex = 0;
  static constexpr std::size_t kErrorIndex = 1;

  Result(std::in_place_index_t<kValueIndex> tag, T value) : storage_(tag, std::move(value)) {}
  Result(std::in_place_index_t<kErrorIndex> tag, E error) : storage_(tag, std::move(error)) {}

  template <std::size_t Index>
  [[nodiscard]] auto& held() noexcept {
    auto* alternative = std::get_if<Index>(&storage_);
    if (alternative == nullptr) {
      std::abort();
    }
    return *alternative;
  }

  template <std::size_t Index>
  [[nodiscard]] const auto& held() const noexcept {
    const auto* alternative = std::get_if<Index>(&storage_);
    if (alternative == nullptr) {
      std::abort();
    }
    return *alternative;
  }

  std::variant<T, E> storage_;
};

/// Success without a value, or an error.
template <typename E>
class [[nodiscard]] Result<void, E> {
 public:
  [[nodiscard]] static Result success() { return Result(std::nullopt); }
  [[nodiscard]] static Result failure(E error) { return Result(std::move(error)); }

  [[nodiscard]] bool has_value() const noexcept { return !error_.has_value(); }
  explicit operator bool() const noexcept { return has_value(); }

  [[nodiscard]] E& error() & noexcept { return held(); }
  [[nodiscard]] const E& error() const& noexcept { return held(); }
  [[nodiscard]] E&& error() && noexcept { return std::move(held()); }

 private:
  explicit Result(std::optional<E> error) : error_(std::move(error)) {}

  [[nodiscard]] E& held() noexcept {
    if (!error_.has_value()) {
      std::abort();
    }
    return *error_;
  }
  [[nodiscard]] const E& held() const noexcept {
    if (!error_.has_value()) {
      std::abort();
    }
    return *error_;
  }

  std::optional<E> error_;
};

/// Shorthand for a failed Result<T, Error>.
template <typename T>
[[nodiscard]] Result<T> fail(ErrorCode code, std::string detail) {
  return Result<T>::failure(Error{code, std::move(detail)});
}

}  // namespace agentforge::evidence
