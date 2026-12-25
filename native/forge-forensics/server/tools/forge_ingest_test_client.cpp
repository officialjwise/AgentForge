#include <exception>
#include <iostream>

#include "arguments.hpp"
#include "tls_endpoints.hpp"

int main(int argc, char** argv) {
  namespace forensics = agentforge::forensics;
  try {
    return static_cast<int>(forensics::ingest_client_main(
        forensics::arguments_of(argc, argv), forensics::connect_with_tls, std::cout, std::cerr));
  } catch (const std::exception& error) {
    std::cerr << forensics::kIngestClientName << ": " << error.what() << '\n';
  }
  return static_cast<int>(forensics::ExitStatus::run);
}
