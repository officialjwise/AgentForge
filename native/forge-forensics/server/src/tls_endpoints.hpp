#pragma once

#include <memory>
#include <string>

#include "agentforge/sensor/result.hpp"
#include "agentforge/sensor/transport/connection.hpp"
#include "ingest_client.hpp"
#include "ingestd_tool.hpp"

/// The TLS 1.3 ends of the ingestion service and of its test client, from the sensor's TLS layer.
/// It has no way to switch the verification of the peer off, and it listens on loopback only.
namespace agentforge::forensics {

[[nodiscard]] sensor::Result<std::unique_ptr<sensor::transport::Listener>,
                             sensor::transport::ConnectionError>
listen_with_tls(const IngestdOptions& options);

[[nodiscard]] sensor::Result<std::unique_ptr<sensor::transport::Connector>,
                             sensor::transport::ConnectionError>
connect_with_tls(const IngestClientOptions& options);

}  // namespace agentforge::forensics
