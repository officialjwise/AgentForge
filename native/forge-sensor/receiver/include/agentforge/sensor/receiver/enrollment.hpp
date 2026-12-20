#pragma once

// The collectors a development receiver accepts (Phase 1D, ADR-0023 decisions 3 and 13).
//
// The receiver maps the collector ID taken from the client certificate's URI SAN
// (`urn:agentforge:collector:<id>`) to a record here. It never takes an identity or a tenant from
// a payload. Tenant assignment from enrollment records belongs to Phase 2B; this file only lists
// collector IDs.
//
// File format: one strict JSON object (UTF-8; unknown or duplicate members, wrong types and extra
// values are rejected):
//
//   {"format":"agentforge.sensor.receiver_enrollment","version":1,
//    "collectors":["collector-a","collector-b"]}
//
// `collectors` holds 0 to 10,000 distinct collector IDs, each matching ^[A-Za-z0-9._-]{1,128}$.

#include <cstddef>
#include <cstdint>
#include <functional>
#include <set>
#include <string>
#include <string_view>
#include <vector>

#include "agentforge/sensor/result.hpp"

namespace agentforge::sensor::receiver {

class Enrollment {
 public:
  static constexpr std::string_view kFormat = "agentforge.sensor.receiver_enrollment";
  static constexpr std::uint32_t kVersion = 1;
  static constexpr std::size_t kMaxCollectors = 10'000;
  /// Largest enrollment file read.
  static constexpr std::size_t kMaxFileBytes = std::size_t{2} * 1024 * 1024;

  /// Parses the file format above; fails with invalid_argument, naming the problem.
  [[nodiscard]] static Result<Enrollment> parse(std::string_view text);
  /// Builds an enrollment from IDs (tests and tools); the same rules as parse().
  [[nodiscard]] static Result<Enrollment> from_ids(const std::vector<std::string>& ids);

  [[nodiscard]] bool contains(std::string_view collector_id) const;
  [[nodiscard]] std::size_t size() const noexcept { return ids_.size(); }

 private:
  std::set<std::string, std::less<>> ids_;
};

}  // namespace agentforge::sensor::receiver
