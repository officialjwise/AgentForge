// Writes a small encrypted spool state directory for the keyless cross-check test
// (spool_audit_crosscheck.py): several segments, an in-order and an out-of-order acknowledgment,
// a quarantined record and a loss marker. Test-only; fixture creation with the spool library.
//
// Usage: forge-sensor-spool-audit-fixture NEW_STATE_DIR   (its parent directory must exist)

#include <cstddef>
#include <exception>
#include <filesystem>
#include <iostream>
#include <span>
#include <string>
#include <vector>

#include "spool_audit_fixture.hpp"

namespace {

int run(std::span<char* const> arguments) {
  namespace fixture = agentforge::sensor::spool::audit_fixture;
  if (arguments.size() != 2) {
    std::cerr << "usage: forge-sensor-spool-audit-fixture NEW_STATE_DIR\n";
    return 2;
  }
  auto options = fixture::options_for(std::filesystem::path(arguments[1]));
  options.budget_bytes = 2048;  // small, so that the later batches are dropped with a marker
  fixture::FixtureSpool opened(options);
  if (!opened.ok()) {
    std::cerr << "open failed: " << opened.error() << "\n";
    return 1;
  }
  std::vector<fixture::FixtureBatch> written;
  if (const std::string error = fixture::append_batches(opened.spool(), 20, written);
      !error.empty()) {
    std::cerr << "append failed: " << error << "\n";
    return 1;
  }
  const auto ack = [&](std::size_t index) {
    return opened.spool().acknowledge(written[index].id, true).has_value();
  };
  if (!ack(0) || !ack(1) || !ack(3) || !opened.spool().quarantine(written[4].id) ||
      !opened.spool().close()) {
    std::cerr << "acknowledgment failed\n";
    return 1;
  }
  return 0;
}

}  // namespace

int main(int argc, char** argv) {
  try {
    return run(std::span<char* const>(argv, static_cast<std::size_t>(argc)));
  } catch (const std::exception& error) {
    std::cerr << "forge-sensor-spool-audit-fixture: " << error.what() << "\n";
    return 1;
  }
}
