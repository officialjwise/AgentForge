# The offline verifier of export bundles (Phase 2C, ADR-0053). It links the rules of evidence-integrity,
# the contracts and the bundle reader. It never links the vault, and nothing here opens a connection,
# reads a clock or writes into a bundle.

set(_contracts "${PROJECT_SOURCE_DIR}/packages/contracts/schemas/evidence")
foreach(_document IN ITEMS "LEDGER_ENTRY_SCHEMA:ledger-entry.v1.schema.json" "LEDGER_ENTRY_TYPES:ledger-entry-types.json"
                           "CUSTODY_RECORD_SCHEMA:custody-record.v1.schema.json" "CUSTODY_ACTIONS:custody-actions.json")
  string(REPLACE ":" ";" _parts "${_document}")
  list(GET _parts 0 _name)
  list(GET _parts 1 _file)
  file(READ "${_contracts}/${_file}" "AGENTFORGE_${_name}")
  set_property(DIRECTORY APPEND PROPERTY CMAKE_CONFIGURE_DEPENDS "${_contracts}/${_file}")
endforeach()
configure_file(cmake/embedded_logs.cpp.in "${CMAKE_CURRENT_BINARY_DIR}/embedded_logs.cpp" @ONLY)

add_library(
  agentforge_evidence_verifier STATIC
  "${CMAKE_CURRENT_BINARY_DIR}/embedded_logs.cpp"
  src/batches.cpp
  src/checkpoints.cpp
  src/contents.cpp
  src/contracts.cpp
  src/derivation.cpp
  src/logs.cpp
  src/provenance_input.cpp
  src/records.cpp
  src/trust_file.cpp
  src/verifier.cpp
  src/verify_tool.cpp)
add_library(agentforge::evidence_verifier ALIAS agentforge_evidence_verifier)
target_include_directories(
  agentforge_evidence_verifier
  PUBLIC "$<BUILD_INTERFACE:${CMAKE_CURRENT_SOURCE_DIR}/include>"
  PRIVATE "${CMAKE_CURRENT_SOURCE_DIR}/src" "${CMAKE_CURRENT_SOURCE_DIR}/../src")
target_link_libraries(
  agentforge_evidence_verifier
  PUBLIC agentforge::evidence_bundle agentforge::evidence_export agentforge::evidence_integrity
  PRIVATE agentforge::evidence_access agentforge::evidence_ledger agentforge::forge_forensics_contracts
          agentforge::provenance_engine agentforge::warnings agentforge::sanitizers)

target_compile_definitions(agentforge_evidence_verifier PRIVATE AGENTFORGE_VERSION="${PROJECT_VERSION}")

add_executable(forge_evidence_verify tools/forge_evidence_verify.cpp)
set_target_properties(forge_evidence_verify PROPERTIES OUTPUT_NAME forge-evidence-verify)
target_include_directories(forge_evidence_verify PRIVATE "${CMAKE_CURRENT_SOURCE_DIR}/src")
target_link_libraries(forge_evidence_verify PRIVATE agentforge::evidence_verifier agentforge::warnings
                                                    agentforge::sanitizers)

# None of our libraries behind the verifier calls a network function. The TLS library of the sensor does,
# and shows that the check finds one. A sanitizer brings functions of its own, so only without one.
if(NOT AGENTFORGE_SANITIZE AND UNIX)
  set(_check bash "${PROJECT_SOURCE_DIR}/scripts/testing/check-no-network-symbols.sh")
  add_test(
    NAME Forensics.Verify.CallsNoNetworkFunction
    COMMAND
      ${_check} $<TARGET_FILE:agentforge_evidence_verifier> $<TARGET_FILE:agentforge_evidence_bundle>
      $<TARGET_FILE:agentforge_forge_forensics_contracts> $<TARGET_FILE:agentforge_evidence_access>
      $<TARGET_FILE:agentforge_evidence_export> $<TARGET_FILE:agentforge_evidence_ledger>
      $<TARGET_FILE:agentforge_evidence_integrity> $<TARGET_FILE:agentforge_provenance_engine>)
  add_test(NAME Forensics.Verify.TheNetworkCheckFindsOne COMMAND ${_check} $<TARGET_FILE:agentforge_sensor_tls>)
  set_tests_properties(Forensics.Verify.TheNetworkCheckFindsOne
                       PROPERTIES PASS_REGULAR_EXPRESSION "calls network functions")
  set_tests_properties(Forensics.Verify.CallsNoNetworkFunction Forensics.Verify.TheNetworkCheckFindsOne
                       PROPERTIES LABELS portable TIMEOUT 60)
endif()

# The tests make their bundles with the vault's own export, and one of them signs with the sensor's
# own code. Only the tests link all three.
add_executable(
  evidence_verifier_tests
  tests/alteration/alteration_test.cpp
  tests/alteration/bundle_editor.cpp
  tests/alteration/edit_script.cpp
  tests/bundle_test.cpp
  tests/provenance_input_test.cpp
  tests/sample_documents_test.cpp
  tests/sensor_to_verdict_test.cpp
  tests/trust_file_test.cpp
  tests/verifier_test.cpp
  tests/verify_tool_test.cpp)
target_include_directories(
  evidence_verifier_tests PRIVATE "${CMAKE_CURRENT_SOURCE_DIR}/tests" "${CMAKE_CURRENT_SOURCE_DIR}/src" "${CMAKE_CURRENT_SOURCE_DIR}/../src"
                                  "${CMAKE_CURRENT_SOURCE_DIR}/../tests")
target_link_libraries(
  evidence_verifier_tests
  PRIVATE agentforge::evidence_verifier
          agentforge::provenance_engine
          agentforge::forge_forensics
          agentforge::forge_forensics_testing
          agentforge::evidence_testing
          agentforge::sensor_signing
          agentforge::sensor_spool_testing
          GTest::gtest_main
          agentforge::warnings
          agentforge::sanitizers)
target_compile_definitions(
  evidence_verifier_tests PRIVATE AGENTFORGE_CONTRACTS_DIR="${PROJECT_SOURCE_DIR}/packages/contracts")
gtest_discover_tests(
  evidence_verifier_tests
  TEST_PREFIX "Forensics.Verify."
  DISCOVERY_MODE PRE_TEST
  DISCOVERY_TIMEOUT 60
  PROPERTIES LABELS portable TIMEOUT 300)

add_subdirectory(fuzz)
