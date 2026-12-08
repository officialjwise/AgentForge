# AGENTFORGE_ENABLE_EBPF=ON: verify the eBPF build prerequisites (Phase 0B), now including bpftool
# for skeleton generation (Phase 1B). native/forge-sensor/ebpf/CMakeLists.txt then adds the BPF
# targets. Fails closed with one message that lists everything missing; it never installs anything.

if(NOT CMAKE_SYSTEM_NAME STREQUAL "Linux")
  message(
    FATAL_ERROR
      "AGENTFORGE_ENABLE_EBPF=ON is only valid on Linux (this host: ${CMAKE_SYSTEM_NAME}). "
      "Use the dev preset here; eBPF builds run on Linux CI and in the validation lab.")
endif()

set(_agentforge_ebpf_missing "")

find_program(
  AGENTFORGE_BPF_CLANG
  NAMES clang clang-18
  DOC "Clang used to compile BPF programs (needs the bpf target)")
if(AGENTFORGE_BPF_CLANG)
  execute_process(
    COMMAND "${AGENTFORGE_BPF_CLANG}" -print-targets
    OUTPUT_VARIABLE _agentforge_clang_targets
    RESULT_VARIABLE _agentforge_clang_result
    ERROR_QUIET TIMEOUT 30)
  if(NOT _agentforge_clang_result EQUAL 0 OR NOT _agentforge_clang_targets MATCHES "(^|\n)[ \t]*bpf[ \t]")
    list(APPEND _agentforge_ebpf_missing "Clang with the BPF target ('${AGENTFORGE_BPF_CLANG} -print-targets' does not list bpf)")
  endif()
else()
  list(APPEND _agentforge_ebpf_missing "clang with the BPF target (not found on PATH)")
endif()

# bpftool generates the skeleton headers. On Ubuntu, /usr/sbin/bpftool is a wrapper that needs the
# linux-tools package of the running kernel; a hosted runner can point AGENTFORGE_BPFTOOL at the
# binary under /usr/lib/linux-tools/<version>/ instead.
find_program(
  AGENTFORGE_BPFTOOL
  NAMES bpftool
  PATHS /usr/sbin /usr/local/sbin
  DOC "bpftool used to generate BPF skeleton headers")
if(AGENTFORGE_BPFTOOL)
  execute_process(
    COMMAND "${AGENTFORGE_BPFTOOL}" version
    OUTPUT_VARIABLE _agentforge_bpftool_version_text
    RESULT_VARIABLE _agentforge_bpftool_result
    ERROR_QUIET TIMEOUT 30)
  if(_agentforge_bpftool_result EQUAL 0 AND _agentforge_bpftool_version_text MATCHES "v([0-9]+\\.[0-9]+\\.[0-9]+)")
    set(AGENTFORGE_BPFTOOL_VERSION "${CMAKE_MATCH_1}")
  else()
    list(APPEND _agentforge_ebpf_missing "a working bpftool ('${AGENTFORGE_BPFTOOL} version' failed)")
  endif()
else()
  list(APPEND _agentforge_ebpf_missing "bpftool (not found on PATH, /usr/sbin or /usr/local/sbin)")
endif()

find_package(PkgConfig QUIET)
if(PKG_CONFIG_FOUND)
  pkg_check_modules(AGENTFORGE_LIBBPF QUIET libbpf)
  pkg_check_modules(AGENTFORGE_LIBELF QUIET libelf)
  if(NOT AGENTFORGE_LIBBPF_FOUND)
    list(APPEND _agentforge_ebpf_missing "libbpf development files ('pkg-config libbpf' failed)")
  else()
    # The BPF programs include <bpf/bpf_helpers.h> from here; pkg-config omits /usr/include from
    # --cflags, and clang -target bpf does not search the host's system directories by itself.
    pkg_get_variable(AGENTFORGE_LIBBPF_INCLUDEDIR libbpf includedir)
  endif()
  if(NOT AGENTFORGE_LIBELF_FOUND)
    list(APPEND _agentforge_ebpf_missing "libelf development files ('pkg-config libelf' failed)")
  endif()
else()
  list(APPEND _agentforge_ebpf_missing "pkg-config")
endif()

if(_agentforge_ebpf_missing)
  list(JOIN _agentforge_ebpf_missing "\n  - " _agentforge_ebpf_missing_text)
  message(
    FATAL_ERROR
      "AGENTFORGE_ENABLE_EBPF=ON, but eBPF build prerequisites are missing:\n  - ${_agentforge_ebpf_missing_text}\n"
      "Nothing was installed. See docs/operations/linux-validation.md.")
endif()

message(
  STATUS
    "eBPF build prerequisites found: ${AGENTFORGE_BPF_CLANG} (bpf target), libbpf ${AGENTFORGE_LIBBPF_VERSION}, "
    "libelf ${AGENTFORGE_LIBELF_VERSION}, bpftool ${AGENTFORGE_BPFTOOL_VERSION} (${AGENTFORGE_BPFTOOL}).")
