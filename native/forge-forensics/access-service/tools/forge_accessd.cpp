#include <csignal>
#include <exception>
#include <iostream>

#include "accessd_tool.hpp"
#include "arguments.hpp"
#include "local_channel.hpp"

int main(int argc, char** argv) {
  namespace forensics = agentforge::forensics;
  // A reader that goes away is an outcome to report, not a reason to die.
  static_cast<void>(std::signal(SIGPIPE, SIG_IGN));
  try {
    return forensics::accessd_main(forensics::arguments_of(argc, argv), forensics::listen_local,
                                   forensics::connect_local, forensics::process_user(), std::cin,
                                   std::cout, std::cerr);
  } catch (const std::exception& error) {
    std::cerr << forensics::kAccessdName << ": " << error.what() << '\n';
  }
  return static_cast<int>(forensics::ToolStatus::release_unfinished);
}
