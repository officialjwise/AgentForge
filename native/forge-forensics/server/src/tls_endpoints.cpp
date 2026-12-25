#include "tls_endpoints.hpp"

#include "agentforge/sensor/tls/tls.hpp"

namespace agentforge::forensics {

sensor::Result<std::unique_ptr<sensor::transport::Listener>, sensor::transport::ConnectionError>
listen_with_tls(const IngestdOptions& options) {
  sensor::tls::ServerOptions server;
  server.bind_address = options.listen_host;
  server.port = options.listen_port;
  server.ca_file = options.ca_file;
  server.certificate_file = options.certificate_file;
  server.key_file = options.key_file;
  return sensor::tls::make_listener(server);
}

sensor::Result<std::unique_ptr<sensor::transport::Connector>, sensor::transport::ConnectionError>
connect_with_tls(const IngestClientOptions& options) {
  sensor::tls::ClientOptions client;
  client.host = options.host;
  client.port = options.port;
  client.server_name = options.server_name;
  client.ca_file = options.ca_file;
  client.certificate_file = options.certificate_file;
  client.key_file = options.key_file;
  return sensor::tls::make_connector(client);
}

}  // namespace agentforge::forensics
