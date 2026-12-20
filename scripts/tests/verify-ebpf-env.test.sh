#!/usr/bin/env bash
# Tests for scripts/verify-ebpf-env.sh (prompts/00-engineering-foundation.md section 15.3).
#
#   bash scripts/tests/verify-ebpf-env.test.sh
#
# Plain Bash, compatible with 3.2 (macOS) and 5.x (Linux); no test framework. Each case runs the
# script under `env -i` with a PATH that holds only test doubles (fixtures/verify-ebpf-env) and
# links to basic utilities, fake sysfs, proc and boot trees and a fake vcpkg checkout, all inside
# one temporary directory that is removed at the end. JSON output is parsed with python3 or node.
# VERIFY_EBPF_ENV_BASH selects the Bash that runs the script under test (default: this Bash).
# Exit status: 0 when every assertion passes, 1 otherwise, 2 when a prerequisite is missing.

set -u
set -o pipefail

TEST_DIR=$(cd -P -- "$(dirname -- "$0")" && pwd -P) || exit 2
REPO_ROOT=$(cd -P -- "$TEST_DIR/../.." && pwd -P) || exit 2
SCRIPT="$REPO_ROOT/scripts/verify-ebpf-env.sh"
FIXTURES="$TEST_DIR/fixtures/verify-ebpf-env"
BASH_UNDER_TEST=${VERIFY_EBPF_ENV_BASH:-$BASH}
BASELINE=$(sed -n 's/.*"builtin-baseline"[[:space:]]*:[[:space:]]*"\([0-9a-f]\{40\}\)".*/\1/p' "$REPO_ROOT/vcpkg.json")
CHECK_COUNT=17
TRIPWIRES="sudo su doas pkexec curl wget nc apt apt-get dnf yum brew pip pip3 npm pnpm mount umount modprobe insmod sysctl setcap"

if [ -z "$BASELINE" ]; then
  printf 'cannot read builtin-baseline from %s\n' "$REPO_ROOT/vcpkg.json" >&2
  exit 2
fi

JSON_TOOL=""
if command -v python3 >/dev/null 2>&1 && python3 -c 'import json' >/dev/null 2>&1; then
  JSON_TOOL=python3
elif command -v node >/dev/null 2>&1; then
  JSON_TOOL=node
else
  printf 'python3 or node is needed to parse JSON output\n' >&2
  exit 2
fi

WORK=$(mktemp -d "${TMPDIR:-/tmp}/verify-ebpf-env-test.XXXXXX") || exit 2
WORK=$(cd -P -- "$WORK" && pwd -P) || exit 2
# shellcheck disable=SC2317,SC2329 # invoked at exit by the scenario ledger below
cleanup() {
  chmod -R u+rwx "$WORK" 2>/dev/null
  rm -rf -- "$WORK"
}
# The scenario ledger judges at exit that every section ran once, in order, to its end, with no
# failed check: a run that stops early with status 0 cannot pass (scripts/testing/scenario-ledger.sh).
# shellcheck source=scripts/testing/scenario-ledger.sh
. "$TEST_DIR/../testing/scenario-ledger.sh"
ledger_on_exit cleanup
ledger_init verify-ebpf-env.test.sh 1 2 3 4 5 6 7 8 9 10

PASSED=0
FAILED=0
SKIPPED=0

pass() {
  PASSED=$((PASSED + 1))
  printf 'ok    %s\n' "$1"
}

fail() {
  FAILED=$((FAILED + 1))
  ledger_failed 1
  printf 'FAIL  %s\n' "$1"
  if [ -n "${2:-}" ]; then
    printf '      %s\n' "$2"
  fi
}

skip() {
  SKIPPED=$((SKIPPED + 1))
  printf 'skip  %s (%s)\n' "$1" "$2"
}

check() {
  # check <label> <command...>: passes when the command succeeds.
  local label=$1
  shift
  if "$@"; then
    pass "$label"
  else
    fail "$label"
  fi
}

# ------------------------------------------------------------------------------------------------
# JSON helpers: print "key=value" lines so assertions can use grep.

PY_JSON='import json, sys
data = json.load(open(sys.argv[1]))
def show(value):
    return "null" if value is None else str(value)
if sys.argv[2] == "report":
    for entry in data["checks"]:
        for key in ("status", "group", "version", "detail"):
            print("%s:%s=%s" % (key, entry["name"], show(entry[key])))
    print("count=%d" % len(data["checks"]))
    for key in ("tool", "script_version", "mode", "portable_build_ready", "ebpf_build_ready", "ebpf_live_ready"):
        print("top:%s=%s" % (key, show(data[key])))
else:
    for key in data:
        print("%s=%s" % (key, show(data[key])))'

JS_JSON='const data = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
const show = (value) => (value === null ? "null" : String(value));
if (process.argv[2] === "report") {
  for (const entry of data.checks)
    for (const key of ["status", "group", "version", "detail"])
      console.log(key + ":" + entry.name + "=" + show(entry[key]));
  console.log("count=" + data.checks.length);
  for (const key of ["tool", "script_version", "mode", "portable_build_ready", "ebpf_build_ready", "ebpf_live_ready"])
    console.log("top:" + key + "=" + show(data[key]));
} else {
  for (const key of Object.keys(data)) console.log(key + "=" + show(data[key]));
}'

# json_lines <report|flat> <file>
json_lines() {
  if [ "$JSON_TOOL" = python3 ]; then
    python3 -c "$PY_JSON" "$2" "$1"
  else
    node -e "$JS_JSON" "$2" "$1"
  fi
}

sha256() {
  local output
  if command -v sha256sum >/dev/null 2>&1; then
    output=$(sha256sum -- "$1")
  else
    output=$(shasum -a 256 -- "$1")
  fi
  printf '%s' "${output%% *}"
}

git_quiet() {
  GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1 git "$@" >/dev/null 2>&1
}

# ------------------------------------------------------------------------------------------------
# Sandboxes

link_tools() {
  # link_tools <dir> <tool...>: links the host's utilities that the script and the doubles need.
  local dir=$1 tool location
  shift
  mkdir -p "$dir"
  for tool in "$@"; do
    location=$(command -v "$tool" 2>/dev/null) || continue
    case $location in
      /*) ln -s "$location" "$dir/$tool" ;;
    esac
  done
}

BASIC_TOOLS="cat chmod date dirname git grep gzip mkdir mktemp mv rm sed timeout tr"
TOOLS="$WORK/tools"
TOOLS_NO_SHA="$WORK/tools-no-sha"
# shellcheck disable=SC2086 # deliberate word splitting of the tool list
link_tools "$TOOLS" $BASIC_TOOLS sha256sum shasum
# shellcheck disable=SC2086
link_tools "$TOOLS_NO_SHA" $BASIC_TOOLS

install_double() {
  # install_double <fixture> <dir> <name>
  cp "$FIXTURES/$1" "$2/$3" && chmod 755 "$2/$3"
}

# make_case <name> <linux|macos>: creates a sandbox in $C and resets the per-case settings.
make_case() {
  C="$WORK/$1"
  mkdir -p "$C/bin" "$C/cwd" "$C/tmp" "$C/home" "$C/root/sys/kernel/btf" \
    "$C/root/proc/sys/kernel" "$C/root/boot" "$C/vcpkg/scripts" "$C/vcpkg/.git"
  local tool tools
  case $2 in
    linux) tools="uname cc c++ clang llc cmake ninja pkg-config bpftool" ;;
    macos) tools="uname cc c++ clang cmake ninja" ;;
  esac
  for tool in $tools; do
    install_double tool-shim.sh "$C/bin" "$tool"
  done
  for tool in $TRIPWIRES; do
    install_double tripwire.sh "$C/bin" "$tool"
  done
  printf 'fake BTF blob for %s\n' "$1" >"$C/root/sys/kernel/btf/vmlinux"
  printf '%s\n' CONFIG_BPF=y CONFIG_BPF_SYSCALL=y CONFIG_BPF_JIT=y CONFIG_DEBUG_INFO_BTF=y \
    >"$C/root/boot/config-6.8.0-155-generic"
  printf '2\n' >"$C/root/proc/sys/kernel/unprivileged_bpf_disabled"
  install_double tripwire.sh "$C/vcpkg" vcpkg
  printf 'VCPKG_TOOL_RELEASE_TAG=2026-11-30\n' >"$C/vcpkg/scripts/vcpkg-tool-metadata.txt"
  printf 'ref: refs/heads/master\n' >"$C/vcpkg/.git/HEAD"
  printf '# pack-refs with: peeled fully-peeled sorted\n%s refs/heads/master\n' "$BASELINE" \
    >"$C/vcpkg/.git/packed-refs"
  CASE_ENV=()
  CASE_CWD="$C/cwd"
  CASE_TOOLS=$TOOLS
  SCRIPT_UNDER_TEST=$SCRIPT
}

# run_script <args...>: runs the script under test in sandbox $C with a clean environment plus
# CASE_ENV. Sets STATUS; stdout and stderr go to $C/out and $C/err.
run_script() {
  (
    cd "$CASE_CWD" || exit 2
    env -i \
      HOME="$C/home" \
      PATH="$C/bin:$CASE_TOOLS" \
      TMPDIR="$C/tmp" \
      LC_ALL=C \
      GIT_CEILING_DIRECTORIES="$WORK" \
      GIT_CONFIG_NOSYSTEM=1 \
      SHIM_TRIPWIRE_LOG="$C/tripwire.log" \
      AGENTFORGE_VERIFY_SYSFS_ROOT="$C/root" \
      AGENTFORGE_VERIFY_PROC_ROOT="$C/root" \
      AGENTFORGE_VERIFY_BOOT_ROOT="$C/root" \
      VCPKG_ROOT="$C/vcpkg" \
      ${CASE_ENV[@]+"${CASE_ENV[@]}"} \
      "$BASH_UNDER_TEST" "$SCRIPT_UNDER_TEST" "$@"
  ) >"$C/out" 2>"$C/err"
  STATUS=$?
}

expect_status() {
  # expect_status <expected> <label>
  if [ "$STATUS" -eq "$1" ]; then
    pass "$2 (exit $1)"
  else
    fail "$2 (exit $1)" "got exit $STATUS; stderr: $(head -c 400 "$C/err" | tr '\n' ' ')"
  fi
}

# summarize: parses $C/out as a JSON report into $C/summary.
summarize() {
  if json_lines report "$C/out" >"$C/summary" 2>"$C/summary.err"; then
    return 0
  fi
  fail "JSON output parses" "$(head -c 400 "$C/summary.err" | tr '\n' ' ')"
  : >"$C/summary"
  return 1
}

expect_line() {
  # expect_line <file> <exact line> <label>
  if grep -F -x -q -- "$2" "$1"; then
    pass "$3"
  else
    fail "$3" "no line '$2' in $(basename "$1")"
  fi
}

expect_prefix() {
  # expect_prefix <file> <line prefix> <label>
  local line found=0
  while IFS= read -r line || [ -n "$line" ]; do
    case $line in
      "$2"*) found=1 ;;
    esac
  done <"$1"
  if [ "$found" -eq 1 ]; then
    pass "$3"
  else
    fail "$3" "no line starting with '$2' in $(basename "$1")"
  fi
}

expect_statuses() {
  # expect_statuses <status> <label> <check...>
  local status=$1 label=$2 name
  shift 2
  for name in "$@"; do
    expect_line "$C/summary" "status:$name=$status" "$label: $name is $status"
  done
}

expect_listing() {
  # expect_listing <dir> <expected names separated by spaces> <label>
  local actual
  actual=$(cd "$1" 2>/dev/null && find . -mindepth 1 -maxdepth 1 -print | sed 's|^\./||' |
    LC_ALL=C sort | tr '\n' ' ')
  if [ "$actual" = "$2 " ] || { [ -z "$2" ] && [ -z "$actual" ]; }; then
    pass "$3"
  else
    fail "$3" "directory holds '$actual', expected '$2'"
  fi
}

expect_absent() {
  # expect_absent <path> <label>
  if [ -e "$1" ] || [ -L "$1" ]; then
    fail "$2" "$1 exists"
  else
    pass "$2"
  fi
}

# shellcheck disable=SC2317,SC2329 # invoked through check
stderr_mentions() {
  grep -F -q -- "$1" "$C/err"
}

ALL_CHECKS="os kernel_release architecture kernel_btf kernel_bpf_config unprivileged_bpf c_compiler cxx_compiler cxx20 cmake ninja vcpkg pkg_config clang_bpf_target libbpf libelf bpftool"

# shellcheck disable=SC2016 # $BASH_VERSION is expanded by the Bash under test
printf 'verify-ebpf-env tests: script under test runs with Bash %s; JSON checked with %s\n' \
  "$("$BASH_UNDER_TEST" -c 'printf %s "$BASH_VERSION"')" "$JSON_TOOL"

# ------------------------------------------------------------------------------------------------
ledger_begin 1
# 1. macOS profile: eBPF checks unsupported, portable checks available, exit 1.

make_case macos macos
CASE_ENV=(SHIM_OS=Darwin SHIM_KERNEL=25.5.0 SHIM_ARCH=arm64)
run_script --json
expect_status 1 "1 macOS profile"
if summarize; then
  expect_line "$C/summary" "count=$CHECK_COUNT" "1 macOS: every check is reported"
  # shellcheck disable=SC2086
  expect_statuses unsupported "1 macOS" kernel_btf clang_bpf_target libbpf libelf bpftool \
    kernel_bpf_config unprivileged_bpf
  expect_statuses available "1 macOS" os kernel_release architecture c_compiler cxx_compiler cxx20 \
    cmake ninja vcpkg
  expect_line "$C/summary" "version:architecture=arm64" "1 macOS: architecture reported exactly"
  expect_line "$C/summary" "group:pkg_config=info" "1 macOS: pkg-config does not gate portable builds"
  expect_line "$C/summary" "top:portable_build_ready=available" "1 macOS: portable build ready"
  expect_line "$C/summary" "top:ebpf_build_ready=unsupported" "1 macOS: eBPF build unsupported"
  expect_line "$C/summary" "top:ebpf_live_ready=not_verified" "1 macOS: live readiness never claimed"
fi
run_script
expect_status 1 "1 macOS table output"
check "1 macOS table names the eBPF result" grep -q '^ebpf_build_ready: *unsupported' "$C/out"
run_script --quiet
expect_status 1 "1 macOS --quiet"
check "1 macOS --quiet prints nothing" test ! -s "$C/out" -a ! -s "$C/err"

ledger_end 1

# ------------------------------------------------------------------------------------------------
ledger_begin 2
# 2. Linux full profile: everything available, exit 0, JSON parses, live readiness not verified.

make_case linux linux
run_script --json
expect_status 0 "2 Linux full profile"
if summarize; then
  expect_line "$C/summary" "count=$CHECK_COUNT" "2 Linux: every check is reported"
  # shellcheck disable=SC2086
  expect_statuses available "2 Linux" $ALL_CHECKS
  expect_line "$C/summary" "version:architecture=aarch64" "2 Linux: architecture reported exactly"
  expect_line "$C/summary" "version:kernel_release=6.8.0-155-generic" "2 Linux: kernel release"
  expect_line "$C/summary" "version:vcpkg=2026-11-30" "2 Linux: vcpkg tool release from metadata"
  expect_line "$C/summary" "detail:vcpkg=checkout $BASELINE (equal to the vcpkg.json builtin-baseline)" \
    "2 Linux: vcpkg checkout read from packed-refs and compared with the baseline"
  expect_line "$C/summary" "version:libbpf=1.3.0" "2 Linux: libbpf version from pkg-config"
  expect_line "$C/summary" "top:portable_build_ready=available" "2 Linux: portable build ready"
  expect_line "$C/summary" "top:ebpf_build_ready=available" "2 Linux: eBPF build ready"
  expect_line "$C/summary" "top:ebpf_live_ready=not_verified" "2 Linux: live readiness still not verified"
  expect_line "$C/summary" "top:script_version=0.1.0" "2 Linux: script version recorded"
fi
CASE_ENV=(SHIM_ARCH=x86_64)
run_script --json
if summarize; then
  expect_line "$C/summary" "version:architecture=x86_64" "2 Linux x86_64: architecture reported exactly"
fi
run_script
expect_status 0 "2 Linux table output"

ledger_end 2

# ------------------------------------------------------------------------------------------------
ledger_begin 3
# 3. Clang BPF backend.

make_case nobpf linux
CASE_ENV=(SHIM_NO_BPF_TARGET=1)
run_script --json
expect_status 1 "3 no bpf target in clang or llc"
if summarize; then
  expect_statuses missing "3 no bpf target" clang_bpf_target
  expect_line "$C/summary" "top:ebpf_build_ready=missing" "3 no bpf target: eBPF build not ready"
  expect_line "$C/summary" "top:portable_build_ready=available" "3 no bpf target: portable build unaffected"
fi
rm -f "$C/bin/clang"
CASE_ENV=()
run_script --json
expect_status 0 "3 llc alone lists bpf"
if summarize; then
  expect_line "$C/summary" "detail:clang_bpf_target=llc --version lists bpf" "3 llc fallback is used"
fi
rm -f "$C/bin/llc"
run_script --json
expect_status 1 "3 neither clang nor llc"
if summarize; then
  expect_line "$C/summary" "detail:clang_bpf_target=clang not found" "3 missing clang is reported"
fi

ledger_end 3

# ------------------------------------------------------------------------------------------------
ledger_begin 4
# 4. Kernel BTF absent, then present but unreadable.

make_case btf linux
rm -f "$C/root/sys/kernel/btf/vmlinux"
run_script --json
expect_status 1 "4 BTF absent"
if summarize; then
  expect_statuses missing "4 BTF absent" kernel_btf
fi
printf 'unreadable BTF\n' >"$C/root/sys/kernel/btf/vmlinux"
chmod 000 "$C/root/sys/kernel/btf/vmlinux"
if [ -r "$C/root/sys/kernel/btf/vmlinux" ]; then
  skip "4 BTF unreadable" "this user can read a mode 000 file (root)"
else
  run_script --json
  expect_status 1 "4 BTF unreadable"
  if summarize; then
    expect_statuses not_verified "4 BTF unreadable" kernel_btf
    expect_line "$C/summary" "top:ebpf_build_ready=not_verified" "4 BTF unreadable: eBPF build not verified"
  fi
fi
chmod 644 "$C/root/sys/kernel/btf/vmlinux"
rm -f "$C/root/boot/config-6.8.0-155-generic"
run_script --json
expect_status 0 "4 kernel config unreadable is informational only"
if summarize; then
  expect_statuses not_verified "4 kernel config unreadable" kernel_bpf_config
fi
if command -v gzip >/dev/null 2>&1; then
  mkdir -p "$C/root/proc"
  printf '%s\n' CONFIG_BPF=y CONFIG_BPF_SYSCALL=y "# CONFIG_DEBUG_INFO_BTF is not set" |
    gzip -c >"$C/root/proc/config.gz"
  run_script --json
  if summarize; then
    expect_statuses missing "4 /proc/config.gz without BTF debug info" kernel_bpf_config
    expect_line "$C/summary" \
      "detail:kernel_bpf_config=/proc/config.gz: CONFIG_BPF=y CONFIG_BPF_SYSCALL=y CONFIG_DEBUG_INFO_BTF=not_set" \
      "4 /proc/config.gz values are reported"
  fi
else
  skip "4 /proc/config.gz fallback" "gzip not installed"
fi

ledger_end 4

# ------------------------------------------------------------------------------------------------
ledger_begin 5
# 5. A tool that exits non-zero: not_verified with detail; the inventory continues.

make_case failing linux
CASE_ENV=("SHIM_FAIL=cmake bpftool" "SHIM_FAIL_MESSAGE=bad \"quote\" \\path$(printf '\t')tab é")
run_script --json
expect_status 2 "5 failing cmake and bpftool"
if summarize; then
  expect_line "$C/summary" "count=$CHECK_COUNT" "5 inventory continues after a failure"
  expect_statuses not_verified "5 failing tools" cmake bpftool
  expect_statuses available "5 later checks still run" ninja vcpkg libbpf libelf
  expect_prefix "$C/summary" "detail:cmake=cmake --version exited 3: cmake: bad \"quote\" \\path tab" \
    "5 detail keeps the exit status and message, JSON-escaped"
  expect_line "$C/summary" "top:portable_build_ready=not_verified" "5 portable build not verified"
fi

ledger_end 5

# ------------------------------------------------------------------------------------------------
ledger_begin 6
# 6. Portable prerequisites missing: exit 2.

make_case nocxx20 linux
CASE_ENV=(SHIM_NO_CXX20=1)
run_script --json
expect_status 2 "6 no C++20 support"
if summarize; then
  expect_statuses missing "6 no C++20" cxx20
  expect_line "$C/summary" "top:portable_build_ready=missing" "6 portable build missing"
fi
CASE_ENV=(SHIM_CMAKE_VERSION=3.22.1)
run_script --json
expect_status 2 "6 CMake older than 3.28"
if summarize; then
  expect_statuses unsupported "6 old CMake" cmake
fi
CASE_ENV=("VCPKG_ROOT=")
run_script --json
expect_status 2 "6 VCPKG_ROOT not set"
if summarize; then
  expect_statuses missing "6 no vcpkg" vcpkg
fi
CASE_ENV=("SHIM_PKG_MISSING=libbpf")
run_script --json
expect_status 1 "6 libbpf not found by pkg-config"
if summarize; then
  expect_statuses missing "6 no libbpf" libbpf
fi

ledger_end 6

# ------------------------------------------------------------------------------------------------
ledger_begin 7
# 7. Default mode safety: no sudo, network or package tools; nothing written anywhere.

make_case safety linux
mkdir -p "$C/repo/scripts"
cp "$SCRIPT" "$C/repo/scripts/verify-ebpf-env.sh"
cp "$REPO_ROOT/vcpkg.json" "$C/repo/vcpkg.json"
SCRIPT_UNDER_TEST="$C/repo/scripts/verify-ebpf-env.sh"
WATCHED="cwd tmp home repo vcpkg root"
for dir in $WATCHED; do
  printf 'sentinel\n' >"$C/$dir/sentinel.txt"
  (cd "$C/$dir" && find . -print | LC_ALL=C sort) >"$C/before.$dir"
done
touch "$C/marker"
sleep 1
CASE_ENV=("SHIM_CALL_LOG=$C/calls.log")
run_script
expect_status 0 "7 safety: table mode"
run_script --json
expect_status 0 "7 safety: JSON mode"
run_script --quiet
expect_status 0 "7 safety: quiet mode"
CASE_ENV=("SHIM_CALL_LOG=$C/calls.log" SHIM_OS=Darwin)
run_script --json
expect_status 1 "7 safety: macOS profile"
CASE_ENV=("SHIM_CALL_LOG=$C/calls.log" "SHIM_FAIL=uname cc c++ cmake ninja pkg-config clang llc bpftool")
run_script --json
expect_status 2 "7 safety: every tool failing"
for dir in $WATCHED; do
  (cd "$C/$dir" && find . -print | LC_ALL=C sort) >"$C/after.$dir"
  check "7 safety: no file added or removed in $dir" cmp -s "$C/before.$dir" "$C/after.$dir"
  newer=$(find "$C/$dir" -newer "$C/marker" -print)
  check "7 safety: nothing in $dir modified" test -z "$newer"
done
expect_absent "$C/tripwire.log" "7 safety: no sudo, network, package, mount or vcpkg command ran"
unexpected=$(grep -E '^bpftool' "$C/calls.log" | grep -v -x 'bpftool version')
check "7 safety: bpftool only reports its version" test -z "$unexpected"
check "7 safety: the doubles were really called" grep -q '^cmake --version' "$C/calls.log"

ledger_end 7

# ------------------------------------------------------------------------------------------------
ledger_begin 8
# 8. Usage errors exit 64; help and version exit 0.

make_case usage linux
run_script --bogus
expect_status 64 "8 unknown option"
check "8 unknown option is named" stderr_mentions "unknown option: --bogus"
run_script --json --quiet
expect_status 64 "8 --json with --quiet"
run_script --output-dir build/x
expect_status 64 "8 --output-dir without --generate-vmlinux"
run_script --force
expect_status 64 "8 --force without --generate-vmlinux"
run_script --generate-vmlinux
expect_status 64 "8 --generate-vmlinux without --output-dir"
run_script --generate-vmlinux --output-dir
expect_status 64 "8 --output-dir without a value"
run_script --generate-vmlinux --json --output-dir build/x
expect_status 64 "8 --json with --generate-vmlinux"
run_script --help
expect_status 0 "8 --help"
check "8 --help documents the exit codes" grep -q '^  73 ' "$C/out"
run_script --version
expect_status 0 "8 --version"
check "8 --version prints the script version" grep -q -x 'verify-ebpf-env 0.1.0' "$C/out"

ledger_end 8

# ------------------------------------------------------------------------------------------------
ledger_begin 9
# 9. Lab-only generation mode, against a fake BTF file and a bpftool double.

make_case generate linux
R="$C/repo"
BTF="$C/root/sys/kernel/btf/vmlinux"
mkdir -p "$R/scripts" "$R/build/tracked" "$R/native" "$C/outside-real" "$C/elsewhere"
cp "$SCRIPT" "$R/scripts/verify-ebpf-env.sh"
printf 'tracked\n' >"$R/build/tracked/keep.txt"
if git_quiet init -q "$R" && git_quiet -C "$R" add -f scripts/verify-ebpf-env.sh build/tracked/keep.txt; then
  pass "9 set up a Git repository for the generation tests"
else
  fail "9 set up a Git repository for the generation tests"
fi
SCRIPT_UNDER_TEST="$R/scripts/verify-ebpf-env.sh"
CASE_CWD=$R
G="$R/build/linux-integration/generated"

run_script --generate-vmlinux --output-dir build/linux-integration/generated
expect_status 0 "9 generate into build/"
expect_listing "$G" "vmlinux.h vmlinux.h.meta.json" "9 only the header and metadata remain (no temporary file)"
check "9 the header is bpftool's output" grep -q "AgentForge test double" "$G/vmlinux.h"
if json_lines flat "$G/vmlinux.h.meta.json" >"$C/meta" 2>"$C/meta.err"; then
  pass "9 metadata is valid JSON"
  expect_line "$C/meta" "btf_sha256=$(sha256 "$BTF")" "9 metadata holds the SHA-256 of the BTF file"
  expect_line "$C/meta" "header_sha256=$(sha256 "$G/vmlinux.h")" "9 metadata holds the SHA-256 of the header"
  expect_line "$C/meta" "kernel_release=6.8.0-155-generic" "9 metadata holds the kernel release"
  expect_line "$C/meta" "architecture=aarch64" "9 metadata holds the architecture"
  expect_line "$C/meta" "bpftool_version=bpftool v7.4.0" "9 metadata holds the bpftool version"
  expect_line "$C/meta" "script_version=0.1.0" "9 metadata holds the script version"
  check "9 metadata holds a UTC generation time" \
    grep -E -q '^generated_at_utc=[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z$' "$C/meta"
else
  fail "9 metadata is valid JSON" "$(head -c 400 "$C/meta.err" | tr '\n' ' ')"
fi

old_header=$(sha256 "$G/vmlinux.h")
old_meta=$(sha256 "$G/vmlinux.h.meta.json")
printf 'changed fake BTF blob\n' >"$BTF"
run_script --generate-vmlinux --output-dir build/linux-integration/generated
expect_status 64 "9 refuses to replace an existing vmlinux.h without --force"
check "9 the refused run left the header unchanged" test "$(sha256 "$G/vmlinux.h")" = "$old_header"
check "9 the refused run left the metadata unchanged" test "$(sha256 "$G/vmlinux.h.meta.json")" = "$old_meta"
run_script --generate-vmlinux --output-dir build/linux-integration/generated --force
expect_status 0 "9 --force replaces the files"
if json_lines flat "$G/vmlinux.h.meta.json" >"$C/meta" 2>/dev/null; then
  expect_line "$C/meta" "btf_sha256=$(sha256 "$BTF")" "9 --force wrote metadata for the new BTF"
fi
expect_listing "$G" "vmlinux.h vmlinux.h.meta.json" "9 --force left no temporary file"

run_script --generate-vmlinux --output-dir build/tracked
expect_status 64 "9 refuses a directory with files tracked by Git"
check "9 the tracked-path refusal says why" stderr_mentions "tracked by Git"
expect_listing "$R/build/tracked" "keep.txt" "9 nothing written into the tracked directory"

ln -s "$C/elsewhere" "$R/build/link"
run_script --generate-vmlinux --output-dir build/link
expect_status 64 "9 refuses a symlinked output directory"
run_script --generate-vmlinux --output-dir build/link/sub
expect_status 64 "9 refuses a path through a symlink that leaves the repository"
expect_listing "$C/elsewhere" "" "9 nothing written through the symlinks"
ln -s "$C/outside-real" "$C/outside-link"
run_script --generate-vmlinux --output-dir "$C/outside-link/gen"
expect_status 64 "9 refuses an absolute path through a symlink"
expect_absent "$C/outside-real/gen" "9 nothing created through the absolute symlink"

mkdir -p "$R/build/linkfile"
ln -s "$C/elsewhere/target.h" "$R/build/linkfile/vmlinux.h"
run_script --generate-vmlinux --output-dir build/linkfile --force
expect_status 64 "9 refuses a symlinked vmlinux.h even with --force"
expect_absent "$C/elsewhere/target.h" "9 nothing written through the symlinked file"

run_script --generate-vmlinux --output-dir build/../build/dotdot
expect_status 64 "9 refuses '..' in a relative path"
run_script --generate-vmlinux --output-dir "$C/outside-real/../outside-real/dotdot"
expect_status 64 "9 refuses '..' in an absolute path"
expect_absent "$R/build/dotdot" "9 nothing created for the '..' paths"

run_script --generate-vmlinux --output-dir native/gen
expect_status 64 "9 refuses a repository path outside build/"
expect_absent "$R/native/gen" "9 nothing created outside build/"

printf 'not a directory\n' >"$R/build/afile"
run_script --generate-vmlinux --output-dir build/afile
expect_status 64 "9 refuses an output path that is a file"

mkdir -p "$R/build/metaonly"
printf '{}\n' >"$R/build/metaonly/vmlinux.h.meta.json"
run_script --generate-vmlinux --output-dir build/metaonly
expect_status 64 "9 refuses to replace existing metadata without --force"

CASE_CWD="$C/cwd"
run_script --generate-vmlinux --output-dir gen
expect_status 64 "9 refuses a relative path outside the repository"
expect_absent "$C/cwd/gen" "9 nothing created for the relative outside path"
CASE_CWD=$R

run_script --generate-vmlinux --output-dir "$C/outside-real/gen"
expect_status 0 "9 generates into an absolute path outside the repository"
expect_listing "$C/outside-real/gen" "vmlinux.h vmlinux.h.meta.json" "9 outside path holds the two files"

CASE_ENV=(SHIM_BPFTOOL_DUMP=fail)
run_script --generate-vmlinux --output-dir build/failing
expect_status 73 "9 bpftool failure"
check "9 the bpftool failure is reported" stderr_mentions "bpftool exited 1"
expect_listing "$R/build/failing" "" "9 bpftool failure leaves no header or temporary file"
CASE_ENV=()

mv "$BTF" "$BTF.away"
run_script --generate-vmlinux --output-dir build/nobtf
expect_status 73 "9 BTF absent"
expect_absent "$R/build/nobtf" "9 BTF absent: nothing created"
mv "$BTF.away" "$BTF"

CASE_ENV=(SHIM_OS=Darwin)
run_script --generate-vmlinux --output-dir build/darwin
expect_status 64 "9 refuses generation on Darwin"
check "9 the Darwin refusal is a warning" stderr_mentions "warning"
expect_absent "$R/build/darwin" "9 Darwin: nothing created"
CASE_ENV=()

CASE_TOOLS=$TOOLS_NO_SHA
run_script --generate-vmlinux --output-dir build/nosha
expect_status 73 "9 a metadata value that cannot be read makes the run fail"
if json_lines flat "$R/build/nosha/vmlinux.h.meta.json" >"$C/meta" 2>/dev/null; then
  expect_line "$C/meta" "btf_sha256=null" "9 an unreadable value is written as null, never invented"
  expect_line "$C/meta" "kernel_release=6.8.0-155-generic" "9 the readable values are still recorded"
else
  fail "9 metadata with a null value is valid JSON"
fi
expect_listing "$R/build/nosha" "vmlinux.h vmlinux.h.meta.json" "9 no temporary file after a metadata failure"
CASE_TOOLS=$TOOLS

mkdir -p "$C/plain/scripts"
cp "$SCRIPT" "$C/plain/scripts/verify-ebpf-env.sh"
SCRIPT_UNDER_TEST="$C/plain/scripts/verify-ebpf-env.sh"
CASE_CWD="$C/plain"
run_script --generate-vmlinux --output-dir build/gen
expect_status 64 "9 refuses when tracked paths cannot be checked (not a Git checkout)"
expect_absent "$C/plain/build" "9 not a Git checkout: nothing created"

leftovers=$(find "$WORK" -name '.vmlinux.h*' -print)
check "9 no temporary file anywhere" test -z "$leftovers"
expect_absent "$C/tripwire.log" "9 generation never ran sudo or another forbidden command"

ledger_end 9

# ------------------------------------------------------------------------------------------------
ledger_begin 10
# 10. shellcheck (CI installs it; skipped where it is not installed).

if command -v shellcheck >/dev/null 2>&1; then
  # From the repository root, so that the source directive of the scenario ledger resolves.
  if (cd -- "$REPO_ROOT" && shellcheck "$SCRIPT" "$TEST_DIR/verify-ebpf-env.test.sh" \
    "$FIXTURES/tool-shim.sh" "$FIXTURES/tripwire.sh" scripts/testing/scenario-ledger.sh) \
    >"$WORK/shellcheck.out" 2>&1; then
    pass "10 shellcheck $(shellcheck --version | sed -n 's/^version: //p') on the script, tests and doubles"
  else
    fail "10 shellcheck on the script, tests and doubles" "$(head -c 600 "$WORK/shellcheck.out")"
  fi
else
  skip "10 shellcheck" "shellcheck not installed"
fi

ledger_end 10

printf '\nverify-ebpf-env tests: %d passed, %d failed, %d skipped\n' "$PASSED" "$FAILED" "$SKIPPED"
if [ "$FAILED" -ne 0 ]; then
  exit 1
fi
exit 0
