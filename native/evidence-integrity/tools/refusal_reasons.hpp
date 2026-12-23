#pragma once

// Why each refused example is refused. An example can be refused for another reason than the one it
// is named after, and then the rule it stands for is not tested. The generators therefore compare
// the library's own words with this expectation. Tool code only.

#include <iostream>
#include <span>
#include <string_view>

namespace agentforge::evidence::vectors {

struct RefusalReason {
  std::string_view example;
  std::string_view words;  // part of the error detail
};

/// Reports an example that is not listed or that was refused for another reason.
inline bool refused_as_expected(std::span<const RefusalReason> reasons, std::string_view example,
                                std::string_view detail) {
  for (const auto& reason : reasons) {
    if (reason.example == example) {
      if (detail.find(reason.words) != std::string_view::npos) {
        return true;
      }
      std::cerr << "refused for another reason: " << example << "\n  expected: " << reason.words
                << "\n  actual:   " << detail << '\n';
      return false;
    }
  }
  std::cerr << "no expected reason for: " << example << "\n  actual:   " << detail << '\n';
  return false;
}

}  // namespace agentforge::evidence::vectors
