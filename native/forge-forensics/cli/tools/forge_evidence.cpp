#include <csignal>
#include <exception>
#include <iostream>

#include "arguments.hpp"
#include "evidence_tool.hpp"

int main(int argc, char** argv) {
  namespace forensics = agentforge::forensics;
  // A reader that goes away is an outcome to record, not a reason to die.
  static_cast<void>(std::signal(SIGPIPE, SIG_IGN));
  try {
    return static_cast<int>(forensics::evidence_tool_main(forensics::arguments_of(argc, argv),
                                                          std::cin, std::cout, std::cerr));
  } catch (const std::exception& error) {
    std::cerr << forensics::kEvidenceToolName << ": " << error.what() << '\n';
  }
  return static_cast<int>(forensics::ToolStatus::release_unfinished);
}
