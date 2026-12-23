# Native components. Each one is an independent target with explicit dependencies.
add_subdirectory(event-processing)
add_subdirectory(forge-sensor)
# The evidence engine's local anchor uses POSIX files; on Windows it waits for milestone W-2.
if(AGENTFORGE_POSIX_COMPONENTS)
  add_subdirectory(evidence-integrity)
endif()
