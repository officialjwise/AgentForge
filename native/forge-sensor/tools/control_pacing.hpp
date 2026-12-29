#pragma once

#include <cstdint>

/// The schedule of the lab workload's control: one open and close pair per period, from `start`
/// on. It never catches up: a pair whose period has passed is skipped, so that the pairs done
/// against the pairs planned show how well it kept its rate, and it never makes a burst.
namespace agentforge::sensor::lab {

/// Pairs due from the start until `elapsed_ns` later, the one at the start included.
[[nodiscard]] constexpr std::uint64_t control_pairs_planned(std::uint64_t elapsed_ns,
                                                            std::uint64_t period_ns) noexcept {
  return elapsed_ns / period_ns + 1;
}

/// When the next pair is due, in nanoseconds from the start: the first period boundary after now.
[[nodiscard]] constexpr std::uint64_t control_next_due_ns(std::uint64_t elapsed_ns,
                                                          std::uint64_t period_ns) noexcept {
  return (elapsed_ns / period_ns + 1) * period_ns;
}

}  // namespace agentforge::sensor::lab
