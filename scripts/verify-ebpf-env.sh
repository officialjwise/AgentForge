#!/usr/bin/env bash
# verify-ebpf-env.sh: read-only inventory of the AgentForge native build and eBPF build
# prerequisites on this host. Documentation: docs/operations/linux-validation.md.
#
# Default mode is safe on any host. It never uses sudo, installs nothing, makes no network request,
# changes no kernel setting, mounts nothing, loads or attaches no BPF program and writes no file:
# no here-documents or here-strings (Bash may back them with temporary files), compiler checks
# read a snippet from a pipe with -fsyntax-only, and the vcpkg checkout is read from .git files
# instead of running git or vcpkg. The lab-only --generate-vmlinux mode is the only mode that
# writes, and only into a validated output directory.
#
# Compatible with Bash 3.2 (macOS): no associative arrays, mapfile, case conversion or |&.
# Each command is checked explicitly instead of relying on set -e.

set -u
set -o pipefail

readonly SCRIPT_NAME="verify-ebpf-env"
readonly SCRIPT_VERSION="0.1.0"

readonly EXIT_READY=0
readonly EXIT_EBPF_NOT_READY=1
readonly EXIT_PORTABLE_NOT_READY=2
readonly EXIT_USAGE=64
readonly EXIT_INTERNAL=70
readonly EXIT_CANNOT_CREATE=73

readonly COMMAND_TIMEOUT_SECONDS=20
readonly GENERATE_TIMEOUT_SECONDS=300
readonly MIN_CMAKE_MAJOR=3
readonly MIN_CMAKE_MINOR=28

# Test-only seams: the tests point the kernel interfaces at fake trees. Default: the real root.
SYSFS_ROOT=${AGENTFORGE_VERIFY_SYSFS_ROOT:-/}
PROC_ROOT=${AGENTFORGE_VERIFY_PROC_ROOT:-/}
BOOT_ROOT=${AGENTFORGE_VERIFY_BOOT_ROOT:-/}

readonly NL=$'\n'
readonly VERSION_PATTERN='([0-9]+\.[0-9]+(\.[0-9]+)?)'
readonly SHA1_PATTERN='^[0-9a-f]{40}$'
readonly BASELINE_PATTERN='"builtin-baseline"[[:space:]]*:[[:space:]]*"([0-9a-f]{40})"'
readonly BPF_TARGET_PATTERN="${NL}[[:space:]]*bpf[[:space:]]"

SCRIPT_DIR=$(cd -P -- "$(dirname -- "$0")" 2>/dev/null && pwd -P) || SCRIPT_DIR=""
MANIFEST=""
if [ -n "$SCRIPT_DIR" ]; then
  MANIFEST="$SCRIPT_DIR/../vcpkg.json"
fi

SCRIPT_COMPLETED=0
HEADER_TMP=""
META_TMP=""

finish() {
  SCRIPT_COMPLETED=1
  exit "$1"
}

# shellcheck disable=SC2317,SC2329 # invoked by the EXIT trap below
on_exit() {
  local status=$?
  if [ -n "$HEADER_TMP" ]; then
    rm -f -- "$HEADER_TMP"
  fi
  if [ -n "$META_TMP" ]; then
    rm -f -- "$META_TMP"
  fi
  if [ "$SCRIPT_COMPLETED" -ne 1 ]; then
    printf '%s: internal error (status %s)\n' "$SCRIPT_NAME" "$status" >&2
    exit "$EXIT_INTERNAL"
  fi
}
trap on_exit EXIT
trap 'SCRIPT_COMPLETED=1; exit 130' INT
trap 'SCRIPT_COMPLETED=1; exit 143' TERM

usage() {
  printf '%s\n' \
    "Usage: bash scripts/verify-ebpf-env.sh [--json | --quiet]" \
    "       bash scripts/verify-ebpf-env.sh --generate-vmlinux --output-dir <dir> [--force] [--quiet]" \
    "       bash scripts/verify-ebpf-env.sh --help | --version" \
    "" \
    "Default mode: read-only inventory of the portable native build and eBPF build prerequisites." \
    "It never uses sudo, installs nothing, makes no network request, changes no kernel setting," \
    "loads or attaches no BPF program and writes no file. Every check reports one status:" \
    "  available     present and working" \
    "  missing       not present (a status, never a request to install anything)" \
    "  unsupported   not applicable on this host (for example eBPF on macOS)" \
    "  not_verified  present but could not be checked (unreadable, or the tool failed)" \
    "Checks in group 'info' are reported but do not affect readiness. ebpf_live_ready is always" \
    "not_verified: this script never proves that loading or attaching a BPF program works." \
    "" \
    "Options:" \
    "  --json        print one JSON object (checks, portable_build_ready, ebpf_build_ready," \
    "                ebpf_live_ready) instead of a table" \
    "  --quiet       print nothing; use the exit status only" \
    "  --version     print the script version" \
    "  --help        print this help" \
    "" \
    "Lab-only generation mode (the authorized isolated Linux lab only, never a production host):" \
    "  --generate-vmlinux --output-dir <dir> [--force]" \
    "      Runs 'bpftool btf dump file /sys/kernel/btf/vmlinux format c' and writes vmlinux.h and" \
    "      vmlinux.h.meta.json (kernel release, architecture, SHA-256 of the BTF and the header," \
    "      bpftool version, script version, UTC time) into <dir> through temporary files and a" \
    "      rename. <dir> must be inside the repository's build/ tree, or an absolute path outside" \
    "      the repository with no symlink in it. '..', a symlinked directory or file, and paths" \
    "      tracked by Git are refused; existing files are replaced only with --force. Never" \
    "      elevates privileges. A header proves only that one was produced for this kernel: not" \
    "      CO-RE relocation, loading or attachment." \
    "" \
    "Exit status:" \
    "  0   portable build and eBPF build prerequisites available (generation: files written)" \
    "  1   portable build ready; eBPF build prerequisites missing, unsupported or not verified" \
    "      (the expected result on macOS)" \
    "  2   portable build prerequisites missing or not verified" \
    "  64  usage error, including a refused --output-dir or generation on a non-Linux host" \
    "  70  internal error" \
    "  73  generation failed (BTF unreadable, bpftool failed, or a metadata value could not be" \
    "      read: then the files are written with null for that value)" \
    "" \
    "Test-only environment variables (point kernel interfaces at fake trees; default /):" \
    "  AGENTFORGE_VERIFY_SYSFS_ROOT, AGENTFORGE_VERIFY_PROC_ROOT, AGENTFORGE_VERIFY_BOOT_ROOT"
}

usage_error() {
  printf '%s: %s\n' "$SCRIPT_NAME" "$1" >&2
  printf 'Run with --help for usage.\n' >&2
  finish "$EXIT_USAGE"
}

# ------------------------------------------------------------------------------------------------
# Helpers

TIMEOUT_COMMAND=""
if command -v timeout >/dev/null 2>&1; then
  TIMEOUT_COMMAND="timeout"
fi

# Runs a command with a time limit where `timeout` exists (not on stock macOS), keeping stdin.
run_bounded_stdin() {
  local seconds=$1
  shift
  if [ -n "$TIMEOUT_COMMAND" ]; then
    "$TIMEOUT_COMMAND" "$seconds" "$@"
  else
    "$@"
  fi
}

# Same, with stdin from /dev/null.
run_bounded() {
  run_bounded_stdin "$@" </dev/null
}

# Sets CAPTURED (stdout and stderr) and CAPTURED_STATUS. Never aborts the inventory.
capture() {
  CAPTURED=$(run_bounded "$COMMAND_TIMEOUT_SECONDS" "$@" 2>&1)
  CAPTURED_STATUS=$?
}

first_line() {
  printf '%s' "${1%%"$NL"*}"
}

# Single-line, bounded text for reports: control characters become spaces.
one_line() {
  local text
  text=$(printf '%s' "$1" | LC_ALL=C tr '\001-\037\177' ' ')
  if [ "${#text}" -gt 200 ]; then
    text="${text:0:197}..."
  fi
  printf '%s' "$text"
}

version_in() {
  if [[ $1 =~ $VERSION_PATTERN ]]; then
    printf '%s' "${BASH_REMATCH[1]}"
  fi
}

under_root() {
  local root=${1%/}
  printf '%s%s' "$root" "$2"
}

# Commit of a Git checkout, read from its .git files: running git could write caches or config.
read_checkout_commit() {
  local git_dir="$1/.git" head="" ref line
  if [ ! -d "$git_dir" ] || [ ! -r "$git_dir/HEAD" ]; then
    return 1
  fi
  IFS= read -r head <"$git_dir/HEAD" || [ -n "$head" ] || return 1
  case $head in
    "ref: refs/"*)
      ref=${head#ref: }
      case $ref in
        *..*) return 1 ;;
      esac
      head=""
      if [ -r "$git_dir/$ref" ]; then
        IFS= read -r head <"$git_dir/$ref" || [ -n "$head" ] || return 1
      elif [ -r "$git_dir/packed-refs" ]; then
        while IFS= read -r line || [ -n "$line" ]; do
          case $line in
            *" $ref")
              head=${line%% *}
              break
              ;;
          esac
        done <"$git_dir/packed-refs"
      fi
      ;;
  esac
  if [[ $head =~ $SHA1_PATTERN ]]; then
    printf '%s' "$head"
    return 0
  fi
  return 1
}

read_manifest_baseline() {
  local line
  if [ -z "$MANIFEST" ] || [ ! -r "$MANIFEST" ]; then
    return 1
  fi
  while IFS= read -r line || [ -n "$line" ]; do
    if [[ $line =~ $BASELINE_PATTERN ]]; then
      printf '%s' "${BASH_REMATCH[1]}"
      return 0
    fi
  done <"$MANIFEST"
  return 1
}

CHECK_NAMES=()
CHECK_GROUPS=()
CHECK_STATUSES=()
CHECK_VERSIONS=()
CHECK_DETAILS=()

# record <name> <group: portable|ebpf|info> <status> <version> <detail>
record() {
  CHECK_NAMES+=("$1")
  CHECK_GROUPS+=("$2")
  CHECK_STATUSES+=("$3")
  CHECK_VERSIONS+=("$(one_line "$4")")
  CHECK_DETAILS+=("$(one_line "$5")")
}

# ------------------------------------------------------------------------------------------------
# Default-mode checks (read-only)

OS_NAME=""
KERNEL_RELEASE=""
IS_LINUX=0
IS_DARWIN=0

check_host() {
  capture uname -s
  if [ "$CAPTURED_STATUS" -eq 0 ]; then
    OS_NAME=$(first_line "$CAPTURED")
  fi
  case $OS_NAME in
    Linux) IS_LINUX=1 ;;
    Darwin) IS_DARWIN=1 ;;
  esac
  if [ -z "$OS_NAME" ]; then
    record os info not_verified "" "uname -s failed"
  elif [ "$IS_LINUX" -eq 1 ]; then
    local distribution="" line
    if [ -r /etc/os-release ]; then
      while IFS= read -r line || [ -n "$line" ]; do
        case $line in
          PRETTY_NAME=*)
            distribution=${line#PRETTY_NAME=}
            distribution=${distribution#\"}
            distribution=${distribution%\"}
            ;;
        esac
      done </etc/os-release
    fi
    record os info available "$OS_NAME" "${distribution:-distribution not reported (/etc/os-release unreadable)}"
  elif [ "$IS_DARWIN" -eq 1 ]; then
    record os info available "$OS_NAME" "macOS: portable builds only; eBPF is unsupported by design"
  else
    record os info available "$OS_NAME" "not a supported native development host"
  fi

  capture uname -r
  if [ "$CAPTURED_STATUS" -eq 0 ] && [ -n "$CAPTURED" ]; then
    KERNEL_RELEASE=$(first_line "$CAPTURED")
    record kernel_release info available "$KERNEL_RELEASE" ""
  else
    record kernel_release info not_verified "" "uname -r failed"
  fi

  capture uname -m
  if [ "$CAPTURED_STATUS" -eq 0 ] && [ -n "$CAPTURED" ]; then
    record architecture info available "$(first_line "$CAPTURED")" ""
  else
    record architecture info not_verified "" "uname -m failed"
  fi
}

check_kernel_btf() {
  if [ "$IS_LINUX" -ne 1 ]; then
    record kernel_btf ebpf unsupported "" "kernel BTF is a Linux interface"
    return
  fi
  local path
  path=$(under_root "$SYSFS_ROOT" /sys/kernel/btf/vmlinux)
  if [ ! -e "$path" ]; then
    record kernel_btf ebpf missing "" "/sys/kernel/btf/vmlinux is absent"
  elif [ ! -r "$path" ]; then
    record kernel_btf ebpf not_verified "" "/sys/kernel/btf/vmlinux exists but this user cannot read it"
  else
    record kernel_btf ebpf available "" "/sys/kernel/btf/vmlinux is readable"
  fi
}

check_kernel_config() {
  if [ "$IS_LINUX" -ne 1 ]; then
    record kernel_bpf_config info unsupported "" "Linux kernel configuration"
    return
  fi
  case $KERNEL_RELEASE in
    "" | */* | .*)
      record kernel_bpf_config info not_verified "" "kernel release unknown or unusable as a file name"
      return
      ;;
  esac
  local config compressed text="" source=""
  config=$(under_root "$BOOT_ROOT" "/boot/config-$KERNEL_RELEASE")
  compressed=$(under_root "$PROC_ROOT" /proc/config.gz)
  if [ -r "$config" ]; then
    text=$(grep -E '^CONFIG_(BPF|BPF_SYSCALL|DEBUG_INFO_BTF)=' "$config" 2>/dev/null)
    source="/boot/config-$KERNEL_RELEASE"
  elif [ -r "$compressed" ] && command -v gzip >/dev/null 2>&1; then
    text=$(gzip -dc "$compressed" 2>/dev/null | grep -E '^CONFIG_(BPF|BPF_SYSCALL|DEBUG_INFO_BTF)=')
    source="/proc/config.gz"
  else
    record kernel_bpf_config info not_verified "" "no readable /boot/config-$KERNEL_RELEASE or /proc/config.gz"
    return
  fi
  local option values="" all_enabled=1
  for option in CONFIG_BPF CONFIG_BPF_SYSCALL CONFIG_DEBUG_INFO_BTF; do
    case "$NL$text$NL" in
      *"$NL$option=y$NL"*) values="$values $option=y" ;;
      *)
        values="$values $option=not_set"
        all_enabled=0
        ;;
    esac
  done
  if [ "$all_enabled" -eq 1 ]; then
    record kernel_bpf_config info available "" "$source:$values"
  else
    record kernel_bpf_config info missing "" "$source:$values"
  fi
}

check_unprivileged_bpf() {
  if [ "$IS_LINUX" -ne 1 ]; then
    record unprivileged_bpf info unsupported "" "Linux sysctl"
    return
  fi
  local path value="" meaning
  path=$(under_root "$PROC_ROOT" /proc/sys/kernel/unprivileged_bpf_disabled)
  if [ ! -e "$path" ]; then
    record unprivileged_bpf info missing "" "kernel.unprivileged_bpf_disabled is absent"
    return
  fi
  if [ ! -r "$path" ] || ! { IFS= read -r value <"$path" || [ -n "$value" ]; }; then
    record unprivileged_bpf info not_verified "" "kernel.unprivileged_bpf_disabled is not readable"
    return
  fi
  case $value in
    0) meaning="unprivileged BPF allowed" ;;
    1) meaning="unprivileged BPF disabled until reboot" ;;
    2) meaning="unprivileged BPF disabled; privileged users only" ;;
    *) meaning="unrecognized value" ;;
  esac
  record unprivileged_bpf info available "" "kernel.unprivileged_bpf_disabled=$value ($meaning); informational"
}

# syntax_check <compiler> <language> <snippet> [flags...]: compiles nothing, writes nothing.
# Sets SYNTAX_OUTPUT.
syntax_check() {
  local compiler=$1 language=$2 snippet=$3 status
  shift 3
  SYNTAX_OUTPUT=$(printf '%s\n' "$snippet" |
    run_bounded_stdin "$COMMAND_TIMEOUT_SECONDS" "$compiler" -x "$language" "$@" -fsyntax-only - 2>&1)
  status=$?
  return "$status"
}

readonly CXX20_SNIPPET='#include <concepts>
#include <span>
#include <string_view>
template <std::integral T> constexpr T twice(T value) { return value * 2; }
int main() {
  static_assert(twice(2) == 4);
  constexpr std::string_view text = "agentforge";
  static_assert(text.starts_with("agent"));
  std::span<const int> empty{};
  return static_cast<int>(empty.size());
}'

check_compilers() {
  local cc=${CC:-cc} cxx=${CXX:-c++} version
  if ! command -v "$cc" >/dev/null 2>&1; then
    record c_compiler portable missing "" "$cc not found"
  else
    capture "$cc" --version
    version=$(version_in "$(first_line "$CAPTURED")")
    if [ "$CAPTURED_STATUS" -ne 0 ]; then
      record c_compiler portable not_verified "" "$cc --version exited $CAPTURED_STATUS: $(first_line "$CAPTURED")"
    elif syntax_check "$cc" c 'int main(void) { return 0; }'; then
      record c_compiler portable available "$version" "$(first_line "$CAPTURED")"
    else
      record c_compiler portable not_verified "$version" "cannot check a minimal C program: $(first_line "$SYNTAX_OUTPUT")"
    fi
  fi

  if ! command -v "$cxx" >/dev/null 2>&1; then
    record cxx_compiler portable missing "" "$cxx not found"
    record cxx20 portable missing "" "no C++ compiler"
    return
  fi
  capture "$cxx" --version
  version=$(version_in "$(first_line "$CAPTURED")")
  if [ "$CAPTURED_STATUS" -ne 0 ]; then
    record cxx_compiler portable not_verified "" "$cxx --version exited $CAPTURED_STATUS: $(first_line "$CAPTURED")"
  else
    record cxx_compiler portable available "$version" "$(first_line "$CAPTURED")"
  fi
  if syntax_check "$cxx" c++ "$CXX20_SNIPPET" -std=c++20; then
    record cxx20 portable available "" "$cxx accepts -std=c++20 (concepts, span, starts_with)"
  else
    record cxx20 portable missing "" "$cxx rejects a C++20 snippet: $(first_line "$SYNTAX_OUTPUT")"
  fi
}

check_cmake() {
  if ! command -v cmake >/dev/null 2>&1; then
    record cmake portable missing "" "cmake not found"
    return
  fi
  capture cmake --version
  local version
  version=$(version_in "$(first_line "$CAPTURED")")
  if [ "$CAPTURED_STATUS" -ne 0 ] || [ -z "$version" ]; then
    record cmake portable not_verified "$version" "cmake --version exited $CAPTURED_STATUS: $(first_line "$CAPTURED")"
    return
  fi
  local major=${version%%.*} rest=${version#*.} minor
  minor=${rest%%.*}
  if [ "$major" -gt "$MIN_CMAKE_MAJOR" ] ||
    { [ "$major" -eq "$MIN_CMAKE_MAJOR" ] && [ "$minor" -ge "$MIN_CMAKE_MINOR" ]; }; then
    record cmake portable available "$version" ""
  else
    record cmake portable unsupported "$version" "CMake $MIN_CMAKE_MAJOR.$MIN_CMAKE_MINOR or later is required"
  fi
}

# check_simple_tool <name> <group> <command> <args...>
check_simple_tool() {
  local name=$1 group=$2 tool=$3
  shift 3
  if ! command -v "$tool" >/dev/null 2>&1; then
    record "$name" "$group" missing "" "$tool not found"
    return
  fi
  capture "$tool" "$@"
  if [ "$CAPTURED_STATUS" -eq 0 ]; then
    record "$name" "$group" available "$(version_in "$(first_line "$CAPTURED")")" ""
  else
    record "$name" "$group" not_verified "" "$tool $* exited $CAPTURED_STATUS: $(first_line "$CAPTURED")"
  fi
}

check_vcpkg() {
  if [ -z "${VCPKG_ROOT:-}" ]; then
    record vcpkg portable missing "" "VCPKG_ROOT is not set (see DEVELOPMENT.md)"
    return
  fi
  if [ ! -f "$VCPKG_ROOT/vcpkg" ] || [ ! -x "$VCPKG_ROOT/vcpkg" ]; then
    record vcpkg portable missing "" "no executable vcpkg in VCPKG_ROOT (not bootstrapped?)"
    return
  fi
  # vcpkg itself is never run here: some of its commands can contact the network.
  local version="" line detail commit baseline
  local metadata="$VCPKG_ROOT/scripts/vcpkg-tool-metadata.txt"
  if [ -r "$metadata" ]; then
    while IFS= read -r line || [ -n "$line" ]; do
      case $line in
        VCPKG_TOOL_RELEASE_TAG=*) version=${line#VCPKG_TOOL_RELEASE_TAG=} ;;
      esac
    done <"$metadata"
  fi
  if commit=$(read_checkout_commit "$VCPKG_ROOT"); then
    detail="checkout $commit"
    if baseline=$(read_manifest_baseline); then
      if [ "$commit" = "$baseline" ]; then
        detail="$detail (equal to the vcpkg.json builtin-baseline)"
      else
        detail="$detail (vcpkg.json builtin-baseline is $baseline)"
      fi
    fi
  else
    detail="checkout commit not readable from VCPKG_ROOT/.git"
  fi
  if [ -z "$version" ]; then
    detail="$detail; tool release tag not found"
  fi
  record vcpkg portable available "$version" "$detail"
}

check_pkg_config() {
  local group=info
  if [ "$IS_LINUX" -eq 1 ]; then
    group=portable
  fi
  check_simple_tool pkg_config "$group" pkg-config --version
}

lists_bpf_target() {
  [[ "$NL$1" =~ $BPF_TARGET_PATTERN ]]
}

check_clang_bpf() {
  if [ "$IS_LINUX" -ne 1 ]; then
    record clang_bpf_target ebpf unsupported "" "eBPF builds run on Linux only"
    return
  fi
  local clang="" version=""
  if command -v clang >/dev/null 2>&1; then
    clang="clang"
  elif command -v clang-18 >/dev/null 2>&1; then
    clang="clang-18"
  fi
  if [ -n "$clang" ]; then
    capture "$clang" --version
    if [ "$CAPTURED_STATUS" -eq 0 ]; then
      version=$(version_in "$(first_line "$CAPTURED")")
    fi
    capture "$clang" -print-targets
    if [ "$CAPTURED_STATUS" -eq 0 ] && lists_bpf_target "$CAPTURED"; then
      record clang_bpf_target ebpf available "$version" "$clang -print-targets lists bpf"
      return
    fi
  fi
  if command -v llc >/dev/null 2>&1; then
    capture llc --version
    if [ "$CAPTURED_STATUS" -eq 0 ] && lists_bpf_target "$CAPTURED"; then
      record clang_bpf_target ebpf available "$(version_in "$CAPTURED")" "llc --version lists bpf"
      return
    fi
  fi
  if [ -n "$clang" ]; then
    record clang_bpf_target ebpf missing "$version" "$clang does not list the bpf target"
  else
    record clang_bpf_target ebpf missing "" "clang not found"
  fi
}

# check_pkg_module <name> <module>
check_pkg_module() {
  local name=$1 module=$2
  if [ "$IS_LINUX" -ne 1 ]; then
    record "$name" ebpf unsupported "" "eBPF builds run on Linux only"
    return
  fi
  if ! command -v pkg-config >/dev/null 2>&1; then
    record "$name" ebpf missing "" "pkg-config not found, so $module cannot be located"
    return
  fi
  capture pkg-config --modversion "$module"
  if [ "$CAPTURED_STATUS" -eq 0 ]; then
    record "$name" ebpf available "$(first_line "$CAPTURED")" "pkg-config $module"
  else
    record "$name" ebpf missing "" "pkg-config cannot find $module"
  fi
}

check_bpftool() {
  if [ "$IS_LINUX" -ne 1 ]; then
    record bpftool ebpf unsupported "" "eBPF tooling is Linux only"
    return
  fi
  if ! command -v bpftool >/dev/null 2>&1; then
    record bpftool ebpf missing "" "bpftool not found"
    return
  fi
  capture bpftool version
  if [ "$CAPTURED_STATUS" -eq 0 ]; then
    record bpftool ebpf available "$(version_in "$(first_line "$CAPTURED")")" "$(first_line "$CAPTURED")"
  else
    record bpftool ebpf not_verified "" "bpftool version exited $CAPTURED_STATUS: $(first_line "$CAPTURED")"
  fi
}

# readiness <group>: available when every check of the group is available.
readiness() {
  local group=$1 i any_missing=0 any_unverified=0
  for ((i = 0; i < ${#CHECK_NAMES[@]}; i++)); do
    if [ "${CHECK_GROUPS[$i]}" != "$group" ]; then
      continue
    fi
    case ${CHECK_STATUSES[$i]} in
      available) ;;
      missing | unsupported) any_missing=1 ;;
      *) any_unverified=1 ;;
    esac
  done
  if [ "$any_missing" -eq 1 ]; then
    printf 'missing'
  elif [ "$any_unverified" -eq 1 ]; then
    printf 'not_verified'
  else
    printf 'available'
  fi
}

# JSON string: ASCII only (control and non-ASCII bytes are dropped), so the output always parses.
json_string() {
  local text
  text=$(printf '%s' "$1" | LC_ALL=C tr -d '\000-\037\177-\377' |
    LC_ALL=C sed -e 's/\\/\\\\/g' -e 's/"/\\"/g')
  printf '"%s"' "$text"
}

json_string_or_null() {
  if [ -z "$1" ]; then
    printf 'null'
  else
    json_string "$1"
  fi
}

print_json() {
  local portable=$1 ebpf=$2 i separator=""
  printf '{\n  "tool": %s,\n  "script_version": %s,\n  "mode": "default",\n  "checks": [\n' \
    "$(json_string "$SCRIPT_NAME")" "$(json_string "$SCRIPT_VERSION")"
  for ((i = 0; i < ${#CHECK_NAMES[@]}; i++)); do
    printf '%s    {"name": %s, "group": %s, "status": %s, "version": %s, "detail": %s}' \
      "$separator" "$(json_string "${CHECK_NAMES[$i]}")" "$(json_string "${CHECK_GROUPS[$i]}")" \
      "$(json_string "${CHECK_STATUSES[$i]}")" "$(json_string_or_null "${CHECK_VERSIONS[$i]}")" \
      "$(json_string_or_null "${CHECK_DETAILS[$i]}")"
    separator=",$NL"
  done
  printf '\n  ],\n  "portable_build_ready": %s,\n  "ebpf_build_ready": %s,\n' \
    "$(json_string "$portable")" "$(json_string "$ebpf")"
  printf '  "ebpf_live_ready": "not_verified"\n}\n'
}

print_table() {
  local portable=$1 ebpf=$2 i
  printf 'AgentForge native environment preflight (%s %s, default mode: read-only)\n\n' \
    "$SCRIPT_NAME" "$SCRIPT_VERSION"
  printf '%-18s %-9s %-13s %-18s %s\n' CHECK GROUP STATUS VERSION DETAIL
  for ((i = 0; i < ${#CHECK_NAMES[@]}; i++)); do
    printf '%-18s %-9s %-13s %-18s %s\n' "${CHECK_NAMES[$i]}" "${CHECK_GROUPS[$i]}" \
      "${CHECK_STATUSES[$i]}" "${CHECK_VERSIONS[$i]:--}" "${CHECK_DETAILS[$i]}"
  done
  printf '\nportable_build_ready: %s\nebpf_build_ready:     %s\n' "$portable" "$ebpf"
  printf 'ebpf_live_ready:      not_verified (this script never loads or attaches BPF programs)\n'
}

run_inventory() {
  check_host
  check_kernel_btf
  check_kernel_config
  check_unprivileged_bpf
  check_compilers
  check_cmake
  check_simple_tool ninja portable ninja --version
  check_vcpkg
  check_pkg_config
  check_clang_bpf
  check_pkg_module libbpf libbpf
  check_pkg_module libelf libelf
  check_bpftool

  local portable ebpf
  portable=$(readiness portable)
  if [ "$IS_LINUX" -ne 1 ]; then
    ebpf=unsupported
  else
    ebpf=$(readiness ebpf)
  fi

  if [ "$QUIET" -ne 1 ]; then
    if [ "$OUTPUT_FORMAT" = json ]; then
      print_json "$portable" "$ebpf"
    else
      print_table "$portable" "$ebpf"
    fi
  fi

  if [ "$portable" != available ]; then
    finish "$EXIT_PORTABLE_NOT_READY"
  elif [ "$ebpf" != available ]; then
    finish "$EXIT_EBPF_NOT_READY"
  fi
  finish "$EXIT_READY"
}

# ------------------------------------------------------------------------------------------------
# Lab-only generation mode

say() {
  if [ "$QUIET" -ne 1 ]; then
    printf '%s\n' "$1"
  fi
}

refuse() {
  printf '%s: refusing --output-dir: %s\n' "$SCRIPT_NAME" "$1" >&2
  finish "$EXIT_USAGE"
}

generation_failed() {
  printf '%s: generation failed: %s\n' "$SCRIPT_NAME" "$1" >&2
  finish "$EXIT_CANNOT_CREATE"
}

# Absolute path without '.' components or repeated slashes; '..' is refused before this.
normalize_path() {
  local path=$1 part result="" saved_ifs=$IFS
  local parts
  set -f
  IFS=/
  # shellcheck disable=SC2206 # deliberate split on '/'; globbing is off
  parts=($path)
  IFS=$saved_ifs
  set +f
  for part in ${parts[@]+"${parts[@]}"}; do
    case $part in
      "" | .) ;;
      *) result="$result/$part" ;;
    esac
  done
  printf '%s' "${result:-/}"
}

# Physical path of an absolute path whose tail may not exist yet: the deepest existing directory
# is resolved with cd -P and the rest is appended. Fails on a dangling symlink or a non-directory.
physical_path() {
  local path=$1 suffix="" resolved
  while [ ! -d "$path" ]; do
    if [ -e "$path" ] || [ -L "$path" ]; then
      return 1
    fi
    suffix="/${path##*/}$suffix"
    path=${path%/*}
    if [ -z "$path" ]; then
      path=/
    fi
  done
  resolved=$(cd -P -- "$path" 2>/dev/null && pwd -P) || return 1
  if [ "$resolved" = / ]; then
    resolved=""
  fi
  printf '%s%s' "$resolved" "$suffix"
}

# is_within <path> <directory>
is_within() {
  if [ "$1" = "$2" ]; then
    return 0
  fi
  case $1 in
    "$2"/*) return 0 ;;
  esac
  return 1
}

OUTPUT_DIR_PHYSICAL=""

validate_output_dir() {
  local given=$1 logical physical repo="" name
  if [ -z "$given" ]; then
    refuse "it is empty"
  fi
  case $given in
    *"$NL"*) refuse "it contains a newline" ;;
  esac
  case "/$given/" in
    */../*) refuse "'..' is not allowed" ;;
  esac
  case $given in
    /*) logical=$given ;;
    *) logical="$PWD/$given" ;;
  esac
  logical=$(normalize_path "$logical")
  if [ -L "$logical" ]; then
    refuse "the output directory is a symlink"
  fi
  if [ -e "$logical" ] && [ ! -d "$logical" ]; then
    refuse "it exists and is not a directory"
  fi
  for name in vmlinux.h vmlinux.h.meta.json; do
    if [ -L "$logical/$name" ]; then
      refuse "$name in it is a symlink"
    fi
    if [ -e "$logical/$name" ] && [ ! -f "$logical/$name" ]; then
      refuse "$name in it is not a regular file"
    fi
    if [ -e "$logical/$name" ] && [ "$FORCE" -ne 1 ]; then
      refuse "$name already exists there (use --force to replace it)"
    fi
  done
  physical=$(physical_path "$logical") || refuse "it cannot be resolved"

  if [ -n "$SCRIPT_DIR" ]; then
    repo=$(cd -P -- "$SCRIPT_DIR/.." 2>/dev/null && pwd -P) || repo=""
  fi
  if [ -z "$repo" ]; then
    refuse "the repository root cannot be determined"
  fi

  if is_within "$physical" "$repo"; then
    if ! is_within "$physical" "$repo/build"; then
      refuse "inside the repository it must be within build/"
    fi
    if ! command -v git >/dev/null 2>&1; then
      refuse "git is needed to check that the path is not tracked"
    fi
    if ! git -C "$repo" rev-parse --is-inside-work-tree >/dev/null 2>&1; then
      refuse "cannot check tracked paths: the repository is not a usable Git checkout"
    fi
    local relative=${physical#"$repo"/} candidate
    for candidate in "$relative" "$relative/vmlinux.h" "$relative/vmlinux.h.meta.json"; do
      if git -C "$repo" ls-files --error-unmatch -- "$candidate" >/dev/null 2>&1; then
        refuse "$candidate is tracked by Git"
      fi
    done
  else
    case $given in
      /*) ;;
      *) refuse "a directory outside the repository must be given as an absolute path" ;;
    esac
    if [ "$physical" != "$logical" ]; then
      refuse "a directory outside the repository must not pass through a symlink"
    fi
  fi
  OUTPUT_DIR_PHYSICAL=$physical
}

sha256_of() {
  local output
  if command -v sha256sum >/dev/null 2>&1; then
    output=$(sha256sum -- "$1" 2>/dev/null) || return 1
  elif command -v shasum >/dev/null 2>&1; then
    output=$(shasum -a 256 -- "$1" 2>/dev/null) || return 1
  else
    return 1
  fi
  printf '%s' "${output%% *}"
}

generate_vmlinux() {
  local os=""
  capture uname -s
  if [ "$CAPTURED_STATUS" -eq 0 ]; then
    os=$(first_line "$CAPTURED")
  fi
  if [ "$os" != Linux ]; then
    printf '%s: warning: --generate-vmlinux is for the authorized Linux validation lab only (this host: %s)\n' \
      "$SCRIPT_NAME" "${os:-unknown}" >&2
    finish "$EXIT_USAGE"
  fi

  validate_output_dir "$OUTPUT_DIR"

  local btf
  btf=$(under_root "$SYSFS_ROOT" /sys/kernel/btf/vmlinux)
  if [ ! -r "$btf" ]; then
    generation_failed "/sys/kernel/btf/vmlinux is absent or unreadable for this user (no privilege elevation is attempted)"
  fi
  if ! command -v bpftool >/dev/null 2>&1; then
    generation_failed "bpftool not found"
  fi
  if ! mkdir -p -- "$OUTPUT_DIR_PHYSICAL"; then
    generation_failed "cannot create the output directory"
  fi

  local header="$OUTPUT_DIR_PHYSICAL/vmlinux.h" meta="$OUTPUT_DIR_PHYSICAL/vmlinux.h.meta.json"
  local errors status
  HEADER_TMP=$(mktemp "$OUTPUT_DIR_PHYSICAL/.vmlinux.h.XXXXXX") || {
    HEADER_TMP=""
    generation_failed "cannot create a temporary file in the output directory"
  }
  errors=$({ run_bounded "$GENERATE_TIMEOUT_SECONDS" bpftool btf dump file "$btf" format c >"$HEADER_TMP"; } 2>&1)
  status=$?
  if [ "$status" -ne 0 ]; then
    generation_failed "bpftool exited $status: $(one_line "$(first_line "$errors")")"
  fi
  if [ ! -s "$HEADER_TMP" ]; then
    generation_failed "bpftool produced no output"
  fi

  # Metadata is read from real output only; a value that cannot be read is written as null.
  local kernel="" architecture="" btf_sha256="" header_sha256="" bpftool_version="" generated_at=""
  capture uname -r
  if [ "$CAPTURED_STATUS" -eq 0 ]; then kernel=$(first_line "$CAPTURED"); fi
  capture uname -m
  if [ "$CAPTURED_STATUS" -eq 0 ]; then architecture=$(first_line "$CAPTURED"); fi
  btf_sha256=$(sha256_of "$btf") || btf_sha256=""
  header_sha256=$(sha256_of "$HEADER_TMP") || header_sha256=""
  capture bpftool version
  if [ "$CAPTURED_STATUS" -eq 0 ]; then bpftool_version=$(first_line "$CAPTURED"); fi
  generated_at=$(date -u +%Y-%m-%dT%H:%M:%SZ 2>/dev/null) || generated_at=""

  META_TMP=$(mktemp "$OUTPUT_DIR_PHYSICAL/.vmlinux.h.meta.json.XXXXXX") || {
    META_TMP=""
    generation_failed "cannot create a temporary file for the metadata"
  }
  if ! printf '{\n  "generator": %s,\n  "script_version": %s,\n  "kernel_release": %s,\n  "architecture": %s,\n  "btf_source": "/sys/kernel/btf/vmlinux",\n  "btf_sha256": %s,\n  "header_sha256": %s,\n  "bpftool_version": %s,\n  "generated_at_utc": %s,\n  "note": "Specific to this kernel build. Proves only that a header was produced: not CO-RE relocation, loading or attachment. Never commit."\n}\n' \
    "$(json_string "$SCRIPT_NAME")" "$(json_string "$SCRIPT_VERSION")" \
    "$(json_string_or_null "$kernel")" "$(json_string_or_null "$architecture")" \
    "$(json_string_or_null "$btf_sha256")" "$(json_string_or_null "$header_sha256")" \
    "$(json_string_or_null "$bpftool_version")" "$(json_string_or_null "$generated_at")" \
    >"$META_TMP"; then
    generation_failed "cannot write the metadata file"
  fi

  if ! mv -f -- "$HEADER_TMP" "$header"; then
    generation_failed "cannot move the header into place"
  fi
  HEADER_TMP=""
  if ! mv -f -- "$META_TMP" "$meta"; then
    generation_failed "cannot move the metadata file into place"
  fi
  META_TMP=""

  if [ -z "$kernel" ] || [ -z "$architecture" ] || [ -z "$btf_sha256" ] ||
    [ -z "$header_sha256" ] || [ -z "$bpftool_version" ] || [ -z "$generated_at" ]; then
    generation_failed "files written, but a metadata value could not be read and is recorded as null"
  fi
  say "Wrote vmlinux.h and vmlinux.h.meta.json (kernel $kernel, $architecture, BTF SHA-256 $btf_sha256)."
  say "This proves only that a header was produced for this kernel: not CO-RE relocation, loading or attachment."
  finish "$EXIT_READY"
}

# ------------------------------------------------------------------------------------------------
# Arguments

MODE=default
OUTPUT_FORMAT=table
QUIET=0
FORCE=0
OUTPUT_DIR=""
HAVE_OUTPUT_DIR=0

while [ $# -gt 0 ]; do
  case $1 in
    --help | -h)
      usage
      finish "$EXIT_READY"
      ;;
    --version)
      printf '%s %s\n' "$SCRIPT_NAME" "$SCRIPT_VERSION"
      finish "$EXIT_READY"
      ;;
    --json) OUTPUT_FORMAT=json ;;
    --quiet) QUIET=1 ;;
    --generate-vmlinux) MODE=generate ;;
    --force) FORCE=1 ;;
    --output-dir)
      if [ $# -lt 2 ]; then
        usage_error "--output-dir needs a directory"
      fi
      OUTPUT_DIR=$2
      HAVE_OUTPUT_DIR=1
      shift
      ;;
    --output-dir=*)
      OUTPUT_DIR=${1#--output-dir=}
      HAVE_OUTPUT_DIR=1
      ;;
    *) usage_error "unknown option: $1" ;;
  esac
  shift
done

if [ "$OUTPUT_FORMAT" = json ] && [ "$QUIET" -eq 1 ]; then
  usage_error "--json and --quiet cannot be combined"
fi

if [ "$MODE" = generate ]; then
  if [ "$OUTPUT_FORMAT" = json ]; then
    usage_error "--json is not available with --generate-vmlinux"
  fi
  if [ "$HAVE_OUTPUT_DIR" -ne 1 ]; then
    usage_error "--generate-vmlinux needs --output-dir <dir>"
  fi
  generate_vmlinux
fi

if [ "$HAVE_OUTPUT_DIR" -eq 1 ] || [ "$FORCE" -eq 1 ]; then
  usage_error "--output-dir and --force are only valid with --generate-vmlinux"
fi

run_inventory
