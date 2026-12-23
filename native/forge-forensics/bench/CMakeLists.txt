# The vault on this machine's disk (Phase 2B, measurements of ADR-0040 section 13). Built only with
# AGENTFORGE_BUILD_BENCHMARKS=ON (bench preset). It runs whole vaults and reports percentiles of
# single batches, so it is a program of its own and not a Google Benchmark.

add_executable(forge_vault_bench vault_bench.cpp)
set_target_properties(forge_vault_bench PROPERTIES OUTPUT_NAME forge-vault-bench)
target_compile_definitions(
  forge_vault_bench
  PRIVATE AGENTFORGE_BUILD_TYPE="$<CONFIG>"
          AGENTFORGE_COMPILER="${CMAKE_CXX_COMPILER_ID} ${CMAKE_CXX_COMPILER_VERSION}")
target_link_libraries(
  forge_vault_bench
  PRIVATE agentforge::forge_ingestion_tls
          agentforge::forge_forensics_tooling
          agentforge::forge_forensics_posix
          agentforge::sensor_tls
          agentforge::warnings)
