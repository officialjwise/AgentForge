#!/usr/bin/env bash
# Tests for scripts/lab/probe-ebpf-features.sh --from-file (classification of a saved probe).
#
#   bash scripts/tests/probe-ebpf-features.test.sh
#
# Plain Bash, compatible with 3.2 (macOS) and 5.x (Linux); no test framework. The fixtures are
# synthetic: written here in the plain-text layout of `bpftool feature probe kernel` as printed by
# bpftool v7.4.0 (src/feature.c: "<name> is [NOT ]available" lines, "eBPF helpers supported for
# program type <type>:" sections with "\t- <helper>" entries, and the "\tCould not determine which
# helpers are available" line for program types libbpf cannot probe). They are not lab output.
# A sudo test double on PATH records any call, so the tests also show --from-file never elevates.
# Exit status: 0 when every assertion passes, 1 otherwise, 2 when a prerequisite is missing.

set -u
set -o pipefail

TEST_DIR=$(cd -P -- "$(dirname -- "$0")" && pwd -P) || exit 2
REPO_ROOT=$(cd -P -- "$TEST_DIR/../.." && pwd -P) || exit 2
SCRIPT="$REPO_ROOT/scripts/lab/probe-ebpf-features.sh"

WORK=$(mktemp -d "${TMPDIR:-/tmp}/probe-ebpf-features-test.XXXXXX") || exit 2
# shellcheck disable=SC2317,SC2329 # invoked at exit by the scenario ledger below
cleanup() {
  rm -rf -- "$WORK"
}
# The scenario ledger judges at exit that both parts ran once, in order, to their end, with no
# failed check: a run that stops early with status 0 cannot pass (scripts/testing/scenario-ledger.sh).
# shellcheck source=scripts/testing/scenario-ledger.sh
. "$TEST_DIR/../testing/scenario-ledger.sh"
ledger_on_exit cleanup
ledger_init probe-ebpf-features.test.sh helper-reports usage-errors

mkdir -p "$WORK/bin" || exit 2
SUDO_MARKER="$WORK/sudo-called"
cat >"$WORK/bin/sudo" <<EOF
#!/bin/sh
: >"$SUDO_MARKER"
exit 99
EOF
chmod +x "$WORK/bin/sudo" || exit 2

PASSED=0
FAILED=0
pass() {
  PASSED=$((PASSED + 1))
  printf 'ok    %s\n' "$1"
}
fail() {
  FAILED=$((FAILED + 1))
  ledger_failed 1
  printf 'FAIL  %s\n' "$1"
}

ALL_HELPERS="bpf_map_lookup_elem bpf_ringbuf_reserve bpf_ringbuf_submit bpf_get_current_pid_tgid \
bpf_get_current_uid_gid bpf_get_current_cgroup_id bpf_get_current_comm bpf_ktime_get_ns \
bpf_get_smp_processor_id bpf_probe_read_kernel"

# helper_block <program type> <helper list or the word NONE>
helper_block() {
  printf 'eBPF helpers supported for program type %s:' "$1"
  if [ "$2" = "NONE" ]; then
    printf '\n\tCould not determine which helpers are available\n'
  else
    for h in $2; do
      printf '\n\t- %s' "$h"
    done
    printf '\n'
  fi
}

# write_fixture <file> <ringbuf word: "" or "NOT "> <tracing helpers or NONE> <raw_tracepoint helpers>
write_fixture() {
  {
    printf 'Scanning system configuration...\n'
    printf 'bpf() syscall restricted to privileged users (admin can change)\n'
    printf 'JIT compiler is enabled\n'
    printf 'CONFIG_BPF_SYSCALL is set to y\n'
    printf 'CONFIG_DEBUG_INFO_BTF is set to y\n'
    printf '\n'
    printf 'Scanning eBPF program types...\n'
    printf 'eBPF program_type kprobe is available\n'
    printf 'eBPF program_type raw_tracepoint is available\n'
    printf 'eBPF program_type tracing is available\n'
    printf '\n'
    printf 'Scanning eBPF map types...\n'
    printf 'eBPF map_type hash is available\n'
    printf 'eBPF map_type percpu_array is available\n'
    printf 'eBPF map_type ringbuf is %savailable\n' "$2"
    printf '\n'
    printf 'Scanning eBPF helper functions...\n'
    helper_block kprobe "bpf_map_lookup_elem bpf_ktime_get_ns"
    helper_block raw_tracepoint "$4"
    helper_block tracing "$3"
    helper_block ext NONE
  } >"$1"
}

# run_case <name> <fixture> <expected exit> <expected text...>
run_case() {
  local name="$1" fixture="$2" expected="$3"
  shift 3
  rm -f -- "$SUDO_MARKER"
  local out rc
  out=$(PATH="$WORK/bin:$PATH" bash "$SCRIPT" --from-file "$fixture" 2>&1)
  rc=$?
  if [ "$rc" -ne "$expected" ]; then
    fail "$name: exit $rc, expected $expected"
    printf '%s\n' "$out" | sed 's/^/      /'
    return
  fi
  local text
  for text in "$@"; do
    if ! grep -qF -- "$text" <<<"$out"; then
      fail "$name: output lacks \"$text\""
      printf '%s\n' "$out" | sed 's/^/      /'
      return
    fi
  done
  if [ -e "$SUDO_MARKER" ]; then
    fail "$name: sudo was called in --from-file mode"
    return
  fi
  pass "$name"
}

MISSING_CGROUP=""
for h in $ALL_HELPERS; do
  [ "$h" = bpf_get_current_cgroup_id ] || MISSING_CGROUP="$MISSING_CGROUP $h"
done

write_fixture "$WORK/not-probeable.txt" "" NONE "$ALL_HELPERS"
write_fixture "$WORK/proxy-missing.txt" "" NONE "$MISSING_CGROUP"
write_fixture "$WORK/tracing-listed.txt" "" "$ALL_HELPERS" ""
write_fixture "$WORK/tracing-listed-missing.txt" "" "$MISSING_CGROUP" "$ALL_HELPERS"
write_fixture "$WORK/ringbuf-missing.txt" "NOT " NONE "$ALL_HELPERS"
grep -v 'program_type tracing' "$WORK/not-probeable.txt" >"$WORK/no-tracing.txt"

ledger_begin helper-reports
run_case "tracing helpers not probeable, proxy complete: pass" "$WORK/not-probeable.txt" 0 \
  "not_probeable: libbpf cannot probe helpers for program type tracing" \
  "bpf_get_current_cgroup_id                available (proxy)" \
  "the verifier accepting af_process.bpf.o at load time is the authoritative check" \
  "RESULT: every 1B requirement reported available"
run_case "proxy section lacks a helper: fail" "$WORK/proxy-missing.txt" 1 \
  "bpf_get_current_cgroup_id                not_reported (proxy)" \
  "RESULT: a 1B requirement was not reported available"
run_case "tracing helpers listed directly: used without proxy" "$WORK/tracing-listed.txt" 0 \
  "bpf_probe_read_kernel                    available" \
  "RESULT: every 1B requirement reported available"
run_case "tracing list lacks a helper: fail even when the proxy has it" \
  "$WORK/tracing-listed-missing.txt" 1 \
  "bpf_get_current_cgroup_id                not_reported" \
  "RESULT: a 1B requirement was not reported available"
run_case "ringbuf map NOT available: fail" "$WORK/ringbuf-missing.txt" 1 \
  "map_type ringbuf                         unavailable"
run_case "tracing program type absent: fail" "$WORK/no-tracing.txt" 1 \
  "program_type tracing (tp_btf)            not_reported"
run_case "context lines are reported" "$WORK/not-probeable.txt" 0 \
  "  bpf() syscall restricted to privileged users" "  CONFIG_DEBUG_INFO_BTF is set to y"

ledger_end helper-reports

ledger_begin usage-errors
out=$(bash "$SCRIPT" --from-file "$WORK/does-not-exist.txt" 2>&1)
rc=$?
if [ "$rc" -eq 2 ]; then pass "unreadable file: exit 2"; else fail "unreadable file: exit $rc ($out)"; fi

out=$(bash "$SCRIPT" --from-file "$WORK/not-probeable.txt" --confirm-host x 2>&1)
rc=$?
if [ "$rc" -eq 2 ]; then pass "--from-file with --confirm-host: exit 2"; else fail "both modes: exit $rc"; fi

out=$(bash "$SCRIPT" --bogus 2>&1)
rc=$?
if [ "$rc" -eq 2 ]; then pass "unknown option: exit 2"; else fail "unknown option: exit $rc"; fi

ledger_end usage-errors

printf '\n%d passed, %d failed\n' "$PASSED" "$FAILED"
[ "$FAILED" -eq 0 ]
