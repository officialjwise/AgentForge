# ForgeForensics development evidence vault (Phase 2B, ADR-0040): storage, custody and registry on top
# of the pure rules in evidence-integrity. The vault reaches the disk only through VaultFileSystem;
# posix/ is the one directory with operating-system headers.

find_package(GTest CONFIG REQUIRED)
find_package(OpenSSL REQUIRED)

# The schemas records are checked against are the contract files themselves, taken in when CMake
# runs: every released minor of each sensor event, and the envelope.
set(contract_schemas "${PROJECT_SOURCE_DIR}/packages/contracts/schemas")
set(AGENTFORGE_EVENT_SCHEMAS "")
set(AGENTFORGE_EVENT_SCHEMA_COUNT 0)
foreach(event file lifecycle network process)
  file(GLOB released CONFIGURE_DEPENDS
       "${contract_schemas}/sensor/released/${event}-event.v1.*.schema.json")
  list(SORT released COMPARE NATURAL)
  foreach(schema IN LISTS released)
    string(REGEX MATCH "v1\\.([0-9]+)\\.schema" version "${schema}")
    set(minor "${CMAKE_MATCH_1}")
    file(READ "${schema}" document)
    set_property(DIRECTORY APPEND PROPERTY CMAKE_CONFIGURE_DEPENDS "${schema}")
    string(APPEND AGENTFORGE_EVENT_SCHEMAS
           "    {\"sensor.${event}\", ${minor}, R\"schema(${document})schema\"},\n")
    math(EXPR AGENTFORGE_EVENT_SCHEMA_COUNT "${AGENTFORGE_EVENT_SCHEMA_COUNT} + 1")
  endforeach()
endforeach()
set(envelope_schema "${contract_schemas}/evidence/envelope.v1.schema.json")
file(READ "${envelope_schema}" AGENTFORGE_ENVELOPE_SCHEMA)
set_property(DIRECTORY APPEND PROPERTY CMAKE_CONFIGURE_DEPENDS "${envelope_schema}")
set(export_redaction "${contract_schemas}/evidence/export-redaction.json")
file(READ "${export_redaction}" AGENTFORGE_EXPORT_REDACTION)
set_property(DIRECTORY APPEND PROPERTY CMAKE_CONFIGURE_DEPENDS "${export_redaction}")
configure_file(cmake/embedded_schemas.cpp.in "${CMAKE_CURRENT_BINARY_DIR}/embedded_schemas.cpp"
               @ONLY)

# The contracts alone: whether an event or an envelope fits its schema. No storage and no part of the
# vault, so the offline verifier (Phase 2C) uses the same rules without linking the vault.
add_library(
  agentforge_forge_forensics_contracts STATIC
  "${CMAKE_CURRENT_BINARY_DIR}/embedded_schemas.cpp"
  src/event_validator.cpp
  src/json_schema.cpp)
add_library(agentforge::forge_forensics_contracts ALIAS agentforge_forge_forensics_contracts)
target_include_directories(agentforge_forge_forensics_contracts
                           PUBLIC "$<BUILD_INTERFACE:${CMAKE_CURRENT_SOURCE_DIR}/include>"
                           PRIVATE "${CMAKE_CURRENT_SOURCE_DIR}/src")
target_link_libraries(
  agentforge_forge_forensics_contracts
  PUBLIC agentforge::evidence_integrity
  PRIVATE agentforge::warnings agentforge::sanitizers)

add_library(
  agentforge_forge_forensics STATIC
  src/access.cpp
  src/access_door.cpp
  src/access_reads.cpp
  src/actor.cpp
  src/config.cpp
  src/custody.cpp
  src/custody_state.cpp
  src/deadline_file_system.cpp
  src/directories.cpp
  src/disposition.cpp
  src/enrolling.cpp
  src/enrollment.cpp
  src/envelope_builder.cpp
  src/evidence_ledger.cpp
  src/export.cpp
  src/export_files.cpp
  src/export_plan.cpp
  src/export_redaction.cpp
  src/file_system.cpp
  src/ids.cpp
  src/ingestor.cpp
  src/ingestor_upkeep.cpp
  src/keystore.cpp
  src/layout.cpp
  src/ledger_anchor.cpp
  src/ledger_state.cpp
  src/log_watch.cpp
  src/merkle_paths.cpp
  src/object_store.cpp
  src/placement.cpp
  src/recovery.cpp
  src/recovery_area.cpp
  src/registry.cpp
  src/rejection_log.cpp
  src/release.cpp
  src/retention.cpp
  src/retention_policy.cpp
  src/segmented_log.cpp
  src/service_key.cpp
  src/submission.cpp
  src/tenant_checkpoint.cpp
  src/tenant_store.cpp
  src/unattributed.cpp
  src/vault.cpp
  src/verification.cpp)
add_library(agentforge::forge_forensics ALIAS agentforge_forge_forensics)
target_include_directories(agentforge_forge_forensics
                           PUBLIC "$<BUILD_INTERFACE:${CMAKE_CURRENT_SOURCE_DIR}/include>"
                           PRIVATE "${CMAKE_CURRENT_SOURCE_DIR}/src")
target_link_libraries(
  agentforge_forge_forensics
  PUBLIC agentforge::forge_forensics_contracts
         agentforge::evidence_access agentforge::evidence_export agentforge::evidence_ledger agentforge::evidence_integrity
         agentforge::event_processing
  PRIVATE OpenSSL::Crypto agentforge::warnings agentforge::sanitizers)

add_library(agentforge_forge_forensics_posix STATIC posix/src/posix_file_system.cpp)
add_library(agentforge::forge_forensics_posix ALIAS agentforge_forge_forensics_posix)
target_link_libraries(
  agentforge_forge_forensics_posix
  PUBLIC agentforge::forge_forensics
  PRIVATE agentforge::warnings agentforge::sanitizers)

# Test support: a file system in memory that knows what a flush made durable. Linked only by tests.
add_library(agentforge_forge_forensics_testing STATIC testing/src/memory_file_system.cpp)
add_library(agentforge::forge_forensics_testing ALIAS agentforge_forge_forensics_testing)
target_include_directories(agentforge_forge_forensics_testing
                           PUBLIC "$<BUILD_INTERFACE:${CMAKE_CURRENT_SOURCE_DIR}/testing/include>")
target_link_libraries(
  agentforge_forge_forensics_testing
  PUBLIC agentforge::forge_forensics
  PRIVATE agentforge::warnings agentforge::sanitizers)

add_executable(
  forge_forensics_tests
  tests/access_door_test.cpp
  tests/access_test.cpp
  tests/checkpoint_test.cpp
  tests/custody_state_test.cpp
  tests/custody_test.cpp
  tests/deadline_file_system_test.cpp
  tests/disposition_test.cpp
  tests/envelope_builder_test.cpp
  tests/event_validator_test.cpp
  tests/export_test.cpp
  tests/ids_test.cpp
  tests/ingestor_test.cpp
  tests/isolation_test.cpp
  tests/ledger_state_test.cpp
  tests/log_watch_test.cpp
  tests/posix_file_system_test.cpp
  tests/recovery_test.cpp
  tests/registry_test.cpp
  tests/rejection_log_test.cpp
  tests/retention_test.cpp
  tests/segmented_log_test.cpp
  tests/submission_test.cpp
  tests/vault_test.cpp
  tests/verification_test.cpp
  posix/tests/process_death_test.cpp)
target_include_directories(forge_forensics_tests PRIVATE "${CMAKE_CURRENT_SOURCE_DIR}/tests"
                                                         "${CMAKE_CURRENT_SOURCE_DIR}/src")
target_link_libraries(
  forge_forensics_tests
  PRIVATE agentforge::forge_forensics_posix
          agentforge::forge_forensics_testing
          agentforge::evidence_testing
          GTest::gtest_main
          agentforge::warnings
          agentforge::sanitizers)
target_compile_definitions(
  forge_forensics_tests PRIVATE AGENTFORGE_CONTRACTS_DIR="${PROJECT_SOURCE_DIR}/packages/contracts")
# The tests that stop the vault at every file operation take most of the time and use one thread.
# Their label lets CI run them under AddressSanitizer in a job of their own and leave them out of
# ThreadSanitizer.
set(_crash_matrix
    "*RecoveryPartsTest*:*StopAnywhereTest*:*AStoppedRecovery*:*StoppedExportTest*:*StoppedDispositionTest*:*ProcessDeathTest*:*AnswerAfterAStopTest*")
gtest_discover_tests(
  forge_forensics_tests
  TEST_PREFIX "Forensics."
  TEST_FILTER "-${_crash_matrix}"
  DISCOVERY_MODE PRE_TEST
  DISCOVERY_TIMEOUT 60
  PROPERTIES LABELS portable TIMEOUT 300)
gtest_discover_tests(
  forge_forensics_tests
  TEST_PREFIX "Forensics."
  TEST_FILTER "${_crash_matrix}"
  DISCOVERY_MODE PRE_TEST
  DISCOVERY_TIMEOUT 60
  PROPERTIES LABELS crash-matrix TIMEOUT 600)

add_subdirectory(bundle)
add_subdirectory(verifier)
add_subdirectory(tooling)
add_subdirectory(server)
add_subdirectory(cli)
add_subdirectory(access-service)
add_subdirectory(fuzz)
if(AGENTFORGE_BUILD_BENCHMARKS)
  add_subdirectory(bench)
endif()
