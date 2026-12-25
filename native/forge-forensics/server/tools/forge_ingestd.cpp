#include <exception>
#include <iostream>

#include "arguments.hpp"
#include "tls_endpoints.hpp"

int main(int argc, char** argv) {
  namespace forensics = agentforge::forensics;
  try {
    return static_cast<int>(forensics::ingestd_main(
        forensics::arguments_of(argc, argv), forensics::listen_with_tls, std::cout, std::cerr));
  } catch (const std::exception& error) {
    std::cerr << forensics::kIngestdName << ": " << error.what() << '\n';
  }
  return static_cast<int>(forensics::ExitStatus::run);
}
