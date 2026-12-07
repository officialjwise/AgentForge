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
# Exit codes: 0 every 1B requirement reported available; 1 something required is missing or the
# probe failed; 2 usage, host guard or environment refusal.
set -euo pipefail

usage() {
  echo "usage: $0 --confirm-host <hostname>" >&2
}

confirm_host=""
while [[ $# -gt 0 ]]; do
  case "$1" in
    --confirm-host)
      [[ $# -ge 2 ]] || { usage; exit 2; }
      confirm_host="$2"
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

if [[ "$(uname -s)" != "Linux" ]]; then
  echo "probe-ebpf-features: refusing: not Linux ($(uname -s)); run it inside agentforge-lab" >&2
  exit 2
fi
if [[ -z "$confirm_host" || "$confirm_host" != "$(hostname)" ]]; then
  echo "probe-ebpf-features: refusing: --confirm-host must equal this machine's hostname" >&2
  exit 2
fi
if [[ "$(id -u)" -eq 0 ]]; then
  echo "probe-ebpf-features: refusing: run as the non-root lab user; only bpftool is elevated" >&2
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

# What 1B uses: tp_btf programs are BPF_PROG_TYPE_TRACING; maps ringbuf, hash, percpu_array; the
# helpers called by af_process.bpf.c (BPF_CORE_READ uses bpf_probe_read_kernel).
helpers="bpf_map_lookup_elem bpf_ringbuf_reserve bpf_ringbuf_submit bpf_get_current_pid_tgid \
bpf_get_current_uid_gid bpf_get_current_cgroup_id bpf_get_current_comm bpf_ktime_get_ns \
bpf_get_smp_processor_id bpf_probe_read_kernel"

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

echo "Program types:"
check_line '^eBPF program_type tracing ' "program_type tracing (tp_btf)"
echo "Map types:"
check_line '^eBPF map_type ringbuf ' "map_type ringbuf"
check_line '^eBPF map_type hash ' "map_type hash"
check_line '^eBPF map_type percpu_array ' "map_type percpu_array"
echo "Helpers for program type tracing:"
tracing_helpers="$(awk '
  /^eBPF helpers supported for program type tracing:/ { in_section = 1; next }
  /^eBPF helpers supported for program type / { in_section = 0 }
  in_section && /^\t- / { sub(/^\t- /, ""); print }
' <<<"$output")"
for helper in $helpers; do
  if grep -qx -- "$helper" <<<"$tracing_helpers"; then
    printf '  %-40s available\n' "$helper"
  else
    printf '  %-40s not_reported\n' "$helper"
    status=1
  fi
done
echo "Context lines:"
grep -E -- '^(bpf\(\) syscall|JIT compiler|CONFIG_DEBUG_INFO_BTF|CONFIG_BPF_JIT|CONFIG_BPF_SYSCALL|unprivileged)' \
  <<<"$output" | sed 's/^/  /' || true

if [[ "$status" -eq 0 ]]; then
  echo "RESULT: every 1B requirement reported available (an observation of this host, not a guarantee)"
else
  echo "RESULT: a 1B requirement was not reported available"
fi
exit "$status"
