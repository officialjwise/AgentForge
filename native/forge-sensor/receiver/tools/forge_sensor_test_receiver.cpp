// forge-sensor-test-receiver (Phase 1D): the development and test receiver of transport protocol
// v1, over TLS 1.3 with mutual authentication. Loopback addresses only (ADR-0023 decision 13); it
// is not an ingestion endpoint. Everything except the listener is library code (receiver/tool.hpp),
// tested without sockets; this file only builds the TLS listener the options name.

#include <cstddef>
#include <exception>
#include <iostream>
#include <memory>
#include <span>
#include <string_view>
#include <vector>

#include "agentforge/sensor/receiver/tool.hpp"
#include "agentforge/sensor/result.hpp"
#include "agentforge/sensor/tls/tls.hpp"
#include "agentforge/sensor/transport/connection.hpp"

namespace {

namespace receiver = agentforge::sensor::receiver;
namespace tls = agentforge::sensor::tls;
namespace transport = agentforge::sensor::transport;

agentforge::sensor::Result<std::unique_ptr<transport::Listener>, transport::ConnectionError>
make_tls_listener(const receiver::ToolOptions& options) {
  tls::ServerOptions server;
  server.bind_address = options.listen_host;
  server.port = options.listen_port;
  server.ca_file = options.ca_file;
  server.certificate_file = options.cert_file;
  server.key_file = options.key_file;
  return tls::make_listener(server);
}

}  // namespace

int main(int argc, char** argv) {
  try {
    const std::span<char*> raw(argv, static_cast<std::size_t>(argc));
    std::vector<std::string_view> arguments;
    arguments.reserve(raw.size());
    for (std::size_t index = 1; index < raw.size(); ++index) {
      arguments.emplace_back(raw[index]);
    }
    return receiver::tool_main(arguments, make_tls_listener, std::cout, std::cerr);
  } catch (const std::exception& error) {
    std::cerr << receiver::kToolName << ": " << error.what() << "\n";
  } catch (...) {
    std::cerr << receiver::kToolName << ": unexpected failure\n";
  }
  return receiver::kExitRuntime;
}
