#include <exception>
#include <iostream>
#include <string_view>
#include <vector>

#include "verify_tool.hpp"

int main(int argc, char** argv) {
  namespace verifier = agentforge::forensics::verifier;
  // Without this, a mistake that ends in an exception would look like a verdict.
  try {
    // NOLINTNEXTLINE(cppcoreguidelines-pro-bounds-pointer-arithmetic): the arguments of main().
    const std::vector<std::string_view> given(argv + (argc > 0 ? 1 : 0), argv + argc);
    return static_cast<int>(verifier::verify_tool_main(given, std::cout, std::cerr));
  } catch (const std::exception& error) {
    std::cerr << verifier::kVerifyToolName << ": no verdict: " << error.what() << '\n';
  }
  return static_cast<int>(verifier::VerifyStatus::internal);
}
