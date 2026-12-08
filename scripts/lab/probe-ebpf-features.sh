#!/usr/bin/env bash
# Lab-only privileged eBPF feature probe (Phase 1B, prompts/01b §6.2 step 1).
#
# Wraps `sudo bpftool feature probe kernel` and prints only the program, map and helper lines that
# the Phase 1B process sensor depends on. Runs on agentforge-lab only: --confirm-host must equal
# this machine's hostname, and the script refuses macOS and root. The exact sudo command is printed
# before sudo asks for the password; the owner types the password in an interactive terminal. The
# probe loads short-lived test programs and unloads them; it changes no configuration and writes
# nothing outside its own output.
#
# --from-file <path> classifies a saved plain-text `bpftool feature probe kernel` output instead of
# running the probe: no sudo, no host guard, usable on any machine (tests use it with fixtures).
#
# Helpers for program type tracing (tp_btf) cannot be probed: libbpf's libbpf_probe_bpf_helper()
# returns -EOPNOTSUPP for BPF_PROG_TYPE_TRACING, EXT, LSM and STRUCT_OPS, and bpftool then prints
# "Could not determine which helpers are available" (libbpf v1.4.0 src/libbpf_probes.c; bpftool
# v7.4.0 src/feature.c). The script then reports the helpers under program type raw_tracepoint,
# which libbpf can probe and whose helper set has the same tracing base, and labels that line a
# proxy. The authoritative check is the verifier accepting af_process.bpf.o at load time.
#
# Exit codes: 0 every 1B requirement reported available; 1 something required is missing or the
# probe failed; 2 usage, host guard or environment refusal.
set -euo pipefail

usage() {
  echo "usage: $0 --confirm-host <hostname> | --from-file <saved bpftool feature probe output>" >&2
}

confirm_host=""
from_file=""
while [[ $# -gt 0 ]]; do
  case "$1" in
    --confirm-host)
      [[ $# -ge 2 ]] || { usage; exit 2; }
      confirm_host="$2"
      shift 2
      ;;
    --from-file)
      [[ $# -ge 2 ]] || { usage; exit 2; }
      from_file="$2"
      shift 2
      ;;
    -h | --help)
      usage
      exit 0
      ;;
    *)
      usage
      exit 2
      ;;
  esac
done

if [[ -n "$confirm_host" && -n "$from_file" ]]; then
  usage
  exit 2
fi
if [[ "$(id -u)" -eq 0 ]]; then
  echo "probe-ebpf-features: refusing: run as the non-root lab user; only bpftool is elevated" >&2
  exit 2
fi

if [[ -n "$from_file" ]]; then
  if [[ ! -f "$from_file" || ! -r "$from_file" ]]; then
    echo "probe-ebpf-features: cannot read $from_file" >&2
    exit 2
  fi
  echo "Source: saved probe output $from_file (not a new probe of this machine)"
  output="$(cat -- "$from_file")"
else
  if [[ "$(uname -s)" != "Linux" ]]; then
    echo "probe-ebpf-features: refusing: not Linux ($(uname -s)); run it inside agentforge-lab" >&2
    exit 2
  fi
  if [[ -z "$confirm_host" || "$confirm_host" != "$(hostname)" ]]; then
    echo "probe-ebpf-features: refusing: --confirm-host must equal this machine's hostname" >&2
    exit 2
  fi
  bpftool_bin="$(command -v bpftool || true)"
  [[ -n "$bpftool_bin" ]] || bpftool_bin=/usr/sbin/bpftool
  if [[ ! -x "$bpftool_bin" ]]; then
    echo "probe-ebpf-features: bpftool not found" >&2
    exit 2
  fi

  echo "Host: $(hostname)  arch: $(uname -m)  kernel: $(uname -r)"
  echo "bpftool: $("$bpftool_bin" version | head -n 1)"
  echo "Privileged command (sudo asks for your password next):"
  echo "  sudo -- $bpftool_bin feature probe kernel"

  output="$(sudo -- "$bpftool_bin" feature probe kernel 2>&1)" || {
    echo "probe-ebpf-features: bpftool feature probe failed" >&2
    exit 1
  }
fi

# What 1B uses: tp_btf programs are BPF_PROG_TYPE_TRACING; maps ringbuf, hash, percpu_array; the
# helpers called by af_process.bpf.c (BPF_CORE_READ uses bpf_probe_read_kernel).
helpers="bpf_map_lookup_elem bpf_ringbuf_reserve bpf_ringbuf_submit bpf_get_current_pid_tgid \
bpf_get_current_uid_gid bpf_get_current_cgroup_id bpf_get_current_comm bpf_ktime_get_ns \
bpf_get_smp_processor_id bpf_probe_read_kernel"
proxy_type="raw_tracepoint"

status=0
check_line() {
  local pattern="$1" label="$2"
  local line
  line="$(grep -E -- "$pattern" <<<"$output" | head -n 1 || true)"
  if [[ -z "$line" ]]; then
    printf '  %-40s not_reported\n' "$label"
    status=1
  elif grep -q "is NOT available" <<<"$line"; then
    printf '  %-40s unavailable\n' "$label"
    status=1
  else
    printf '  %-40s available\n' "$label"
  fi
}

# Prints the body lines of the "eBPF helpers supported for program type <type>:" section.
helper_section() {
  awk -v header="eBPF helpers supported for program type $1:" '
    $0 == header { in_section = 1; next }
    /^eBPF helpers supported for program type / { in_section = 0 }
    /^[^\t]/ { in_section = 0 }
    in_section { print }
  ' <<<"$output"
}

# Prints the helper names listed in a section ("\t- name" lines).
helper_names() {
  awk '/^\t- / { sub(/^\t- /, ""); print }' <<<"$1"
}

echo "Program types:"
check_line '^eBPF program_type tracing ' "program_type tracing (tp_btf)"
check_line "^eBPF program_type $proxy_type " "program_type $proxy_type (helper proxy)"
echo "Map types:"
check_line '^eBPF map_type ringbuf ' "map_type ringbuf"
check_line '^eBPF map_type hash ' "map_type hash"
check_line '^eBPF map_type percpu_array ' "map_type percpu_array"

tracing_section="$(helper_section tracing)"
tracing_helpers="$(helper_names "$tracing_section")"
if [[ -n "$tracing_helpers" ]]; then
  echo "Helpers for program type tracing:"
  for helper in $helpers; do
    if grep -qx -- "$helper" <<<"$tracing_helpers"; then
      printf '  %-40s available\n' "$helper"
    else
      printf '  %-40s not_reported\n' "$helper"
      status=1
    fi
  done
else
  echo "Helpers for program type tracing:"
  if grep -q "Could not determine which helpers are available" <<<"$tracing_section"; then
    echo "  not_probeable: libbpf cannot probe helpers for program type tracing (EOPNOTSUPP);"
  else
    echo "  not_reported: bpftool printed no helper list for program type tracing;"
  fi
  echo "  the verifier accepting af_process.bpf.o at load time is the authoritative check."
  echo "Helpers for program type $proxy_type (proxy for tracing, same tracing helper base):"
  proxy_helpers="$(helper_names "$(helper_section "$proxy_type")")"
  for helper in $helpers; do
    if grep -qx -- "$helper" <<<"$proxy_helpers"; then
      printf '  %-40s available (proxy)\n' "$helper"
    else
      printf '  %-40s not_reported (proxy)\n' "$helper"
      status=1
    fi
  done
fi
echo "Context lines:"
grep -E -- '^(bpf\(\) syscall|JIT compiler|CONFIG_DEBUG_INFO_BTF|CONFIG_BPF_JIT|CONFIG_BPF_SYSCALL|unprivileged)' \
  <<<"$output" | sed 's/^/  /' || true

if [[ "$status" -eq 0 ]]; then
  echo "RESULT: every 1B requirement reported available (an observation of this host, not a guarantee)"
else
  echo "RESULT: a 1B requirement was not reported available"
fi
exit "$status"
