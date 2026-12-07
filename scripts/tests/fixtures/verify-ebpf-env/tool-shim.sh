#!/bin/sh
# Test double for the external tools scripts/verify-ebpf-env.sh runs. The test runner copies this
# file under each tool's name (uname, cc, c++, clang, llc, cmake, ninja, pkg-config, bpftool) into
# a temporary bin directory; SHIM_* variables choose the behavior. It writes only to stdout and
# stderr, and to SHIM_CALL_LOG when the test sets it. Used only by verify-ebpf-env.test.sh.
#
#   SHIM_OS, SHIM_KERNEL, SHIM_ARCH   uname -s, -r, -m (default Linux, 6.8.0-155-generic, aarch64)
#   SHIM_FAIL                         space-separated tool names that exit 3
#   SHIM_FAIL_MESSAGE                 what a failing tool prints to stderr
#   SHIM_NO_CXX20=1                   c++ rejects -std=c++20
#   SHIM_NO_BPF_TARGET=1              clang and llc do not list the bpf target
#   SHIM_CMAKE_VERSION                cmake --version (default 3.28.3)
#   SHIM_PKG_MISSING                  space-separated pkg-config modules that are not found
#   SHIM_BPFTOOL_DUMP=fail            bpftool btf dump prints half a header, then exits 1
#   SHIM_CALL_LOG                     file that records every call as "<tool> <arguments>"

name=${0##*/}

if [ -n "${SHIM_CALL_LOG:-}" ]; then
  printf '%s %s\n' "$name" "$*" >>"$SHIM_CALL_LOG"
fi

case " ${SHIM_FAIL:-} " in
  *" $name "*)
    printf '%s: %s\n' "$name" "${SHIM_FAIL_MESSAGE:-failing on purpose (test double)}" >&2
    exit 3
    ;;
esac

print_targets() {
  printf '%s\n' "  Registered Targets:" "    aarch64    - AArch64 (little endian)"
  if [ "${SHIM_NO_BPF_TARGET:-0}" != 1 ]; then
    printf '%s\n' "    bpf        - BPF (host endian)" "    bpfeb      - BPF (big endian)" \
      "    bpfel      - BPF (little endian)"
  fi
  printf '%s\n' "    x86-64     - 64-bit X86: EM_X86_64"
}

case $name in
  uname)
    case ${1:-} in
      -s) printf '%s\n' "${SHIM_OS:-Linux}" ;;
      -r) printf '%s\n' "${SHIM_KERNEL:-6.8.0-155-generic}" ;;
      -m) printf '%s\n' "${SHIM_ARCH:-aarch64}" ;;
      *)
        printf 'uname (test double): unsupported arguments: %s\n' "$*" >&2
        exit 1
        ;;
    esac
    ;;
  cc | c++)
    if [ "${1:-}" = --version ]; then
      printf '%s\n' "shim-$name (AgentForge test double) 13.3.0"
      exit 0
    fi
    # A syntax check reads the snippet from stdin, as the real compiler does.
    cat >/dev/null
    if [ "$name" = c++ ] && [ "${SHIM_NO_CXX20:-0}" = 1 ]; then
      for argument in "$@"; do
        if [ "$argument" = -std=c++20 ]; then
          printf '%s\n' "error: invalid value 'c++20' in '-std=c++20' (test double)" >&2
          exit 1
        fi
      done
    fi
    ;;
  clang)
    case ${1:-} in
      --version) printf '%s\n' "clang version 18.1.3 (AgentForge test double)" ;;
      -print-targets) print_targets ;;
      *) exit 1 ;;
    esac
    ;;
  llc)
    printf '%s\n' "LLVM (http://llvm.org/):" "  LLVM version 18.1.3 (AgentForge test double)" ""
    print_targets
    ;;
  cmake)
    printf '%s\n' "cmake version ${SHIM_CMAKE_VERSION:-3.28.3}" "" "(AgentForge test double)"
    ;;
  ninja)
    printf '%s\n' "1.11.1"
    ;;
  pkg-config)
    case ${1:-} in
      --version) printf '%s\n' "1.8.1" ;;
      --modversion)
        case " ${SHIM_PKG_MISSING:-} " in
          *" ${2:-} "*)
            printf 'Package %s was not found in the pkg-config search path (test double)\n' "${2:-}" >&2
            exit 1
            ;;
        esac
        case ${2:-} in
          libbpf) printf '%s\n' "1.3.0" ;;
          libelf) printf '%s\n' "0.190" ;;
          *) exit 1 ;;
        esac
        ;;
      *) exit 1 ;;
    esac
    ;;
  bpftool)
    case ${1:-} in
      version)
        printf '%s\n' "bpftool v7.4.0" "using libbpf v1.4" "features: (AgentForge test double)"
        ;;
      btf)
        if [ "${2:-}" != dump ] || [ "${3:-}" != file ] || [ "${5:-}" != format ] || [ "${6:-}" != c ]; then
          printf 'bpftool (test double): unexpected arguments: %s\n' "$*" >&2
          exit 2
        fi
        if [ ! -r "${4:-}" ]; then
          printf 'Error: failed to load BTF from %s (test double)\n' "${4:-}" >&2
          exit 2
        fi
        printf '%s\n' "#ifndef __VMLINUX_H__" "#define __VMLINUX_H__"
        if [ "${SHIM_BPFTOOL_DUMP:-ok}" = fail ]; then
          printf '%s\n' "Error: stopped halfway (test double)" >&2
          exit 1
        fi
        printf '%s\n' "/* AgentForge test double: not a real kernel header */" \
          "typedef unsigned int __u32;" "#endif /* __VMLINUX_H__ */"
        ;;
      *)
        printf 'bpftool (test double): unexpected arguments: %s\n' "$*" >&2
        exit 2
        ;;
    esac
    ;;
  *)
    printf '%s: no behavior defined in the test double\n' "$name" >&2
    exit 1
    ;;
esac
exit 0
