#!/usr/bin/env bash
# Prepares the Phase 1C owner demonstration (file and network metadata) and prints the commands
# for its three terminals. Runs on agentforge-lab only, as the non-root lab user.
#
# It needs no privilege and loads nothing into the kernel: it creates one synthetic directory
# under /run/user/<uid>/af-demo (files for the demonstration, a page for the loopback HTTP
# server, the redaction policy for that directory) and prints what to type. The owner types every
# command, including the one sudo loader command and the read-only bpftool checks.
#
#   --clean   remove the demonstration directory again and exit
#
# Exit codes: 0 prepared (or cleaned); 2 usage or environment refusal.
set -euo pipefail

here="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
repo="$(cd -- "$here/../../../.." && pwd)"

usage() {
  echo "usage: $0 --confirm-host <hostname> [--clean] [--build-dir <dir>]" >&2
}

confirm_host=""
clean=0
build_dir="$repo/build/linux-integration"
while [[ $# -gt 0 ]]; do
  case "$1" in
    --confirm-host | --build-dir)
      [[ $# -ge 2 ]] || { usage; exit 2; }
      if [[ "$1" == "--confirm-host" ]]; then confirm_host="$2"; else build_dir="$2"; fi
      shift 2
      ;;
    --clean) clean=1; shift ;;
    -h | --help) usage; exit 0 ;;
    *) usage; exit 2 ;;
  esac
done

refuse() {
  echo "prepare-file-net-demo: refusing: $*" >&2
  exit 2
}

[[ "$(uname -s)" == "Linux" ]] || refuse "not Linux; run it inside agentforge-lab"
[[ -n "$confirm_host" && "$confirm_host" == "$(hostname)" ]] ||
  refuse "--confirm-host must equal this machine's hostname"
[[ "$(id -u)" -ne 0 ]] || refuse "run as the non-root lab user"
runtime_dir="/run/user/$(id -u)"
[[ -d "$runtime_dir" && -O "$runtime_dir" ]] || refuse "$runtime_dir is not the caller's runtime directory"
demo="$runtime_dir/af-demo"

if [[ "$clean" -eq 1 ]]; then
  rm -rf -- "$demo"
  echo "removed $demo"
  exit 0
fi

smoke_bin="$build_dir/native/forge-sensor/linux/forge_sensor_smoke"
workload_bin="$build_dir/native/forge-sensor/linux/af_lab_workload"
for file in "$smoke_bin" "$workload_bin"; do
  [[ -x "$file" ]] || refuse "missing $file; build the linux-integration preset first"
done
for tool in systemd-run setpriv python3 curl ss; do
  command -v "$tool" >/dev/null || refuse "$tool not found"
done
bpftool_bin="$(command -v bpftool || true)"
[[ -n "$bpftool_bin" ]] || bpftool_bin=/usr/sbin/bpftool

# Loopback ports: one for the HTTP server, one that stays closed (the refused connection).
http_port=18080
closed_port=18081
listening="$(ss -Hltn 2>/dev/null | awk '{print $4}')"
for port in "$http_port" "$closed_port"; do
  if grep -qE "[:.]$port\$" <<<"$listening"; then
    refuse "TCP port $port is already in use on this machine"
  fi
done

[[ ! -e "$demo" ]] || refuse "$demo exists; run this script with --clean first"
mkdir -m 0700 -- "$demo"
mkdir -m 0700 -- "$demo/root" "$demo/root/private" "$demo/root/secret" "$demo/www" "$demo/out"
printf 'AgentForge lab demonstration page (synthetic content).\n' >"$demo/www/index.html"
"$workload_bin" --root "$demo/root" --print-policy >"$demo/policy.json"

commit="$(git -C "$repo" rev-parse HEAD 2>/dev/null || echo unknown)"
cat <<TEXT
Prepared $demo (commit $commit).

Redaction policy for this demonstration ($demo/policy.json):
  $demo/root/secret    events dropped (only counted)
  $demo/root/private   only the directory is written, the name becomes <redacted>
  $demo/root           paths written as requested
  everything else      the whole path becomes <redacted>
Use absolute paths below: a relative path cannot be matched to a rule and is redacted.

=== Terminal 2: the observed workload shell (start it first) ===
  ssh -t agentforge-lab
  systemd-run --user --scope --unit=af-demo bash
  D=$demo
  echo "/sys/fs/cgroup\$(cut -d: -f3 /proc/\$\$/cgroup)" | tee "\$D/cgroup-path"

=== Terminal 3: outside the observed cgroup (HTTP server and the negative test) ===
  ssh -t agentforge-lab
  D=$demo
  python3 -m http.server $http_port --bind 127.0.0.1 --directory "\$D/www" >"\$D/out/http.log" 2>&1 &

=== Terminal 1: ForgeSensor (the only privileged command; you type the sudo password) ===
  ssh -t agentforge-lab
  cd $repo
  D=$demo
  sudo -- setpriv --reuid="\$(id -u)" --regid="\$(id -g)" --init-groups \\
    --inh-caps=-all,+bpf,+perfmon --ambient-caps=-all,+bpf,+perfmon --bounding-set=-all,+bpf,+perfmon \\
    -- $smoke_bin \\
    --confirm-host $(hostname) --cgroup-path "\$(cat "\$D/cgroup-path")" \\
    --workload-id owner-demo-1c --format pretty --duration-s 900 \\
    --file-hooks required --network-hooks required --file-open-mode all \\
    --redaction-policy "\$D/policy.json" --summary-out "\$D/out/summary.json" \\
    2>&1 | tee -i "\$D/out/sensor.txt"
  (--file-open-mode write_intent_only gives a quieter view: opens for reading, such as the
   libraries every command loads, are then not reported at all.)

=== Terminal 2: file operations and loopback connections (each line is one thing to watch) ===
  echo hello > "\$D/root/notes.txt"          # OPEN by the shell itself, path in clear, flags O_WRONLY|O_CREAT|O_TRUNC
  cat "\$D/root/notes.txt"                   # EXEC cat, OPEN O_RDONLY result=ok, EXIT; library opens show path="<redacted>"
  cat "\$D/root/missing.txt"                 # failed operation: OPEN result=ENOENT
  mv "\$D/root/notes.txt" "\$D/root/renamed.txt"   # RENAME with both paths
  unlink "\$D/root/renamed.txt"              # UNLINK result=ok
  unlink "\$D/root/renamed.txt"              # failed operation: UNLINK result=ENOENT
  touch "\$D/root/private/payroll.txt"       # prefix only: path ends in private/<redacted>
  touch "\$D/root/secret/token.txt"          # dropped by policy: no file line; counted as dropped_by_policy
  cat /etc/hostname                         # outside the synthetic root: path="<redacted>"
  curl -s -o /dev/null http://127.0.0.1:$http_port/   # TCP_CONNECT, TCP_ESTABLISHED, TCP_CLOSE with curl's pid
  curl -s -o /dev/null -H 'Authorization: Bearer af-demo-token-12345' http://127.0.0.1:$http_port/
                                            # same three lines; the header, URL and response never appear
  curl -s -o /dev/null http://127.0.0.1:$closed_port/   # failed connection: TCP_CONNECT then TCP_CLOSE, no TCP_ESTABLISHED

  Each file and network line carries the pid, the process start time and the cgroup of the
  process that made the call; the EXEC line with the same pid and start time just above it is
  that process (process-to-file and process-to-network correlation).

=== Terminal 2: load and loss accounting ===
  $workload_bin --root "\$D/root" --time-opens 20000
  This makes 20000 open and close calls of one synthetic file and prints the time taken; terminal 1
  prints an OPEN line for each one it received. If the ring buffer fills while the terminal is
  printing, the kernel counts every lost record (file rb_reserve_failed), the sequence shows the
  gaps, and the final reconciliation still holds. Zero loss is an equally valid outcome.

=== Terminal 3: out-of-scope negative test (nothing of this may appear in terminal 1) ===
  echo outside > "\$D/root/outside.txt"
  cat "\$D/root/outside.txt"
  curl -s -o /dev/null http://127.0.0.1:$http_port/
  unlink "\$D/root/outside.txt"

=== Terminal 1: stop and verify ===
  Press Ctrl-C. The sensor detaches and prints the final health, the kernel counters per hook
  group (filtered > 0 is terminal 3 and the rest of the machine), dropped_by_policy, the
  reconciliation lines and the BPF descriptors left in the process (0). Then:
  grep -c 'af-demo-token-12345' "\$D/out/sensor.txt"      # expect 0: no argument or payload captured
  grep -c 'token.txt\|payroll.txt\|outside.txt' "\$D/out/sensor.txt"   # expect 0
  sudo $bpftool_bin prog show | grep -c ' name af_'       # expect 0
  sudo $bpftool_bin map show | grep -c ' name af_'        # expect 0

=== Clean up ===
  Terminal 3:  kill %1        (stops the HTTP server)
  Terminal 2:  exit           (ends the af-demo scope)
  Copy what you want to keep from $demo/out, then:
  $here/prepare-file-net-demo.sh --confirm-host $(hostname) --clean
TEXT
