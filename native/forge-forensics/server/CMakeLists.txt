# The vault's ingestion service (Phase 2B, ADR-0040 section 4): sessions of collectors over
# transport protocol 1.0, one writer for the vault, and the command lines of forge-ingestd and of its
# test client as library code. Written against transport::Listener and transport::Connection, so it is
# tested without sockets.

add_library(
  agentforge_forge_ingestion STATIC
  src/ingest_client.cpp
  src/ingestd_tool.cpp
  src/service.cpp
  src/service_log.cpp
  src/service_status.cpp
  src/session.cpp
  src/signed_files.cpp
  src/vault_writer.cpp
  src/wire_answer.cpp
  src/wire_client.cpp)
add_library(agentforge::forge_ingestion ALIAS agentforge_forge_ingestion)
target_include_directories(agentforge_forge_ingestion
                           PUBLIC "$<BUILD_INTERFACE:${CMAKE_CURRENT_SOURCE_DIR}/src>")
target_link_libraries(
  agentforge_forge_ingestion
  PUBLIC agentforge::forge_forensics agentforge::sensor_transport
  PRIVATE agentforge::forge_forensics_tooling agentforge::warnings agentforge::sanitizers)

# The TLS 1.3 ends, apart from the rest so that nothing else depends on sockets.
add_library(agentforge_forge_ingestion_tls STATIC src/tls_endpoints.cpp)
add_library(agentforge::forge_ingestion_tls ALIAS agentforge_forge_ingestion_tls)
target_link_libraries(
  agentforge_forge_ingestion_tls
  PUBLIC agentforge::forge_ingestion
  PRIVATE agentforge::sensor_tls agentforge::warnings agentforge::sanitizers)

add_executable(forge_ingestd tools/forge_ingestd.cpp)
set_target_properties(forge_ingestd PROPERTIES OUTPUT_NAME forge-ingestd)
add_executable(forge_ingest_test_client tools/forge_ingest_test_client.cpp)
set_target_properties(forge_ingest_test_client PROPERTIES OUTPUT_NAME forge-ingest-test-client)
foreach(tool forge_ingestd forge_ingest_test_client)
  target_link_libraries(
    ${tool} PRIVATE agentforge::forge_ingestion_tls agentforge::forge_forensics_tooling
                    agentforge::warnings agentforge::sanitizers)
endforeach()

add_executable(forge_ingestion_tests tests/ingest_client_test.cpp tests/service_test.cpp
                                     tests/wire_answer_test.cpp)
target_include_directories(forge_ingestion_tests
                           PRIVATE "${CMAKE_CURRENT_SOURCE_DIR}/../tests")
target_link_libraries(
  forge_ingestion_tests
  PRIVATE agentforge::forge_ingestion
          agentforge::forge_forensics_testing
          agentforge::evidence_testing
          agentforge::sensor_transport_testing
          GTest::gtest_main
          agentforge::warnings
          agentforge::sanitizers)
gtest_discover_tests(
  forge_ingestion_tests
  TEST_PREFIX "Ingest."
  DISCOVERY_MODE PRE_TEST
  DISCOVERY_TIMEOUT 60
  PROPERTIES LABELS portable TIMEOUT 120)

# The service as it really runs: files, TLS on 127.0.0.1, and the sensor's spool and sender.
add_executable(forge_ingestion_loopback_tests tests/loopback_test.cpp)
target_include_directories(forge_ingestion_loopback_tests
                           PRIVATE "${CMAKE_CURRENT_SOURCE_DIR}/../tests")
target_link_libraries(
  forge_ingestion_loopback_tests
  PRIVATE agentforge::forge_ingestion_tls
          agentforge::forge_forensics_tooling
          agentforge::forge_forensics_posix
          agentforge::forge_forensics_testing
          agentforge::evidence_testing
          agentforge::sensor_sender
          agentforge::sensor_tls
          GTest::gtest_main
          agentforge::warnings
          agentforge::sanitizers)
gtest_discover_tests(
  forge_ingestion_loopback_tests
  TEST_PREFIX "Ingest."
  DISCOVERY_MODE PRE_TEST
  DISCOVERY_TIMEOUT 60
  PROPERTIES LABELS portable TIMEOUT 120)
