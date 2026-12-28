# Reads the files of an export bundle (Phase 2C). It knows no contract and has no way to write.

add_library(agentforge_evidence_bundle STATIC src/bundle.cpp)
add_library(agentforge::evidence_bundle ALIAS agentforge_evidence_bundle)
target_include_directories(agentforge_evidence_bundle
                           PUBLIC "$<BUILD_INTERFACE:${CMAKE_CURRENT_SOURCE_DIR}/include>")
target_link_libraries(
  agentforge_evidence_bundle
  PUBLIC agentforge::evidence_integrity
  PRIVATE agentforge::warnings agentforge::sanitizers)
