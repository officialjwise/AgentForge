#include <chrono>
#include <exception>
#include <iostream>
#include <string_view>
#include <vector>

#include "agentforge/evidence/time.hpp"
#include "agentforge/sensor/spool/file_system.hpp"
#include "signing_tool.hpp"

namespace {

class SystemClock final : public agentforge::evidence::Clock {
 public:
  [[nodiscard]] agentforge::evidence::UtcTime now_utc() override {
    const auto now = std::chrono::system_clock::now().time_since_epoch();
    return {.seconds = std::chrono::duration_cast<std::chrono::seconds>(now).count(),
            .nanoseconds = 0};
  }
};

}  // namespace

int main(int argc, char** argv) {
  namespace signing = agentforge::sensor::signing;
  try {
    // NOLINTNEXTLINE(cppcoreguidelines-pro-bounds-pointer-arithmetic): the arguments of main().
    const std::vector<std::string_view> given(argv + (argc > 0 ? 1 : 0), argv + argc);
    const auto files = agentforge::sensor::spool::make_posix_file_system();
    agentforge::evidence::OpenSslRandomSource random;
    SystemClock clock;
    return static_cast<int>(signing::signing_tool_main(
        given, {.files = files.get(), .random = &random, .clock = &clock}, std::cout, std::cerr));
  } catch (const std::exception& error) {
    std::cerr << "forge-sensor-signing: " << error.what() << '\n';
  }
  return static_cast<int>(signing::ToolStatus::refused);
}
