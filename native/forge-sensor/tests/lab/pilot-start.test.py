#!/usr/bin/env python3
"""Tests of pilot-start.py and pilot-records.py (1D-P): one class per scenario of pilot-start.test.sh.

The real start script, driver, records and toolchain tools run against stand-ins: ssh runs the lab's
command here in a second home directory, and pmset, sysctl, ps and the like answer from files. Only the
durations are shortened, by this test and not by an option. No lab, no privilege, no network.
"""

import datetime
import glob
import hashlib
import importlib.util
import json
import os
import pathlib
import pty
import shutil
import subprocess
import sys
import tempfile
import time
import unittest

HERE = pathlib.Path(__file__).resolve().parent
COMMIT = "0123456789abcdef0123456789abcdef01234567"  # what the stand-in for git answers
PASSWORD = "not-a-real-password-7319"
sys.dont_write_bytecode = True


def load(path):
    spec = importlib.util.spec_from_file_location(path.stem.replace("-", "_"), path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


start = load(HERE / "pilot-start.py")
toolchain = load(HERE / "toolchain-record.py")

BATTERY = "Now drawing from 'AC Power'\n -InternalBattery-0 (id=1)\t100%; charged; 0:00 remaining present: true\n"
HEAT = ("Note: No thermal warning level has been recorded\nNote: No performance warning level has been recorded\n")
KERNEL = ("kern.memorystatus_vm_pressure_level: 1\nkern.sleeptime: { sec = 0, usec = 0 } Thu Jan  1\n"
          "kern.waketime: { sec = 0, usec = 0 } Thu Jan  1\nvm.loadavg: { 1.00 1.10 1.20 }\n")


def log_line(minutes_ago, text):
    at = datetime.datetime.now(datetime.timezone.utc) - datetime.timedelta(minutes=minutes_ago)
    return f"{at:%Y-%m-%d %H:%M:%S} +0000 Assertions          \tSummary- {text}(Charge: 90)\n"


MAC_STUBS = {
    "pmset": '''case "$*" in "-g batt") cat "$SHIM_MAC/battery" ;; "-g therm") cat "$SHIM_MAC/heat" ;;
  "-g log") cat "$SHIM_MAC/log" ;; "-g") cat "$SHIM_MAC/settings" ;; esac''',
    "sysctl": 'cat "$SHIM_MAC/kernel"',
    "ioreg": 'cat "$SHIM_MAC/ioreg"',
    "VBoxManage": 'cat "$SHIM_MAC/vm"',
    "caffeinate": 'while [ $# -gt 1 ]; do shift; done; while kill -0 "$1" 2>/dev/null; do sleep 0.2; done',
    "ps": '''case "$*" in "-axco comm=") cat "$SHIM_MAC/names" ;; "-axwwo command=") cat "$SHIM_MAC/commands" ;;
  *) cat "$SHIM_MAC/times" ;; esac''',
    "ssh": '''echo "$*" >>"$SHIM_MAC/ssh-calls"
[ ! -e "$SHIM_MAC/ssh-down" ] || exit 255
terminal=0
while [ $# -gt 1 ]; do case "$1" in -o) shift 2 ;; -t) terminal=1; shift ;; *) break ;; esac; done
[ "$1" = agentforge-lab ] || exit 255
export HOME="$SHIM_LAB/home" PATH="$SHIM_LAB/bin:$PATH"
cd "$HOME" || exit 1
[ "$terminal" = 1 ] && exec bash -c "$2" 2>&1
exec bash -c "$2"''',
    "rsync": '''for last; do :; done
while [ "${1#agentforge-lab:}" = "$1" ]; do shift; done
cp -R "${1#agentforge-lab:}" "$last" || exit 1
[ ! -e "$SHIM_MAC/copy-fault" ] || . "$SHIM_MAC/copy-fault"''',
}
LAB_STUBS = {
    "hostname": 'cat "$SHIM_LAB/facts/hostname"',
    "systemctl": 'cat "$SHIM_LAB/facts/updates"',
    "pgrep": '''[ "$*" = "-a -x apt|apt-get|dpkg|unattended-upgr" ] || exit 2
grep . "$SHIM_LAB/facts/packages"''',
    "cat": '''[ "$1" = /proc/sys/kernel/random/boot_id ] && exec /bin/cat "$SHIM_LAB/facts/boot_id"
exec /bin/cat "$@"''',
    "awk": '''for last; do :; done
[ "$last" = /proc/meminfo ] && exec /bin/cat "$SHIM_LAB/facts/swap"
exec /usr/bin/awk "$@"''',
    "uname": 'case "$1" in -s) echo Linux ;; -m) cat "$SHIM_LAB/facts/architecture" ;; *) cat "$SHIM_LAB/facts/kernel" ;; esac',
    "df": 'echo Avail; cat "$SHIM_LAB/facts/free"',
    "du": 'for last; do :; done; printf "%s\\t%s\\n" "$(cat "$SHIM_LAB/facts/size")" "$last"',
}
# As pgrep -a shows them in the lab (2026-12-29): the first waits for the shutdown and updates nothing.
WAITING = ("668 /usr/bin/python3 /usr/share/unattended-upgrades/unattended-upgrade-shutdown "
           "--wait-for-signal")
UPGRADE = "701 /usr/bin/python3 /usr/bin/unattended-upgrade"
FACTS = {"hostname": "agentforge-lab", "updates": "inactive\ninactive", "packages": WAITING, "boot_id": "b-1",
         "swap": "0", "architecture": "aarch64", "kernel": "6.8.0-155-generic", "free": str(12 << 30), "size": "1000"}
CLOCK = '''import json, os, sys, time
arguments = sys.argv[1:]
faults = open(os.environ["SHIM_MAC"] + "/clock-faults").read().split()
name = arguments[arguments.index("--out" if arguments[0] == "snapshot" else "--json-out") + 1]
label = os.path.basename(name).removesuffix(".json")
if label in faults and arguments[0] == "snapshot":
    sys.exit(2)
with open(name, "x") as file:
    wall = time.time_ns()
    ahead = int(os.environ.get("SHIM_LAB_AHEAD_NS", 0))
    json.dump({"label": label, "verdict": "FAIL" if label in faults else "PASS", "mac_before": {"wall_ns": str(wall)},
               "mac_after": {"wall_ns": str(wall)}, "guest": {"realtime_ns": str(wall + ahead)}}, file)
sys.exit(1 if label in faults else 0)
'''
JUDGE = '''import json, os, sys
records, classified, ring, commit = sys.argv[1:]
assert json.load(open(classified))["class"] and os.path.exists(records + "/capacity-step.json")
print("judged", ring, commit)
sys.exit(int(dict(line.split() for line in open(os.environ["SHIM_MAC"] + "/burst-exits")).get(ring, 0)))
'''
LAUNCH = '''import importlib.util, sys
spec = importlib.util.spec_from_file_location("pilot_start", sys.argv[1])
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)
module.QUIET_S, module.SAMPLE_S, module.QUIET_LIMIT_S, module.CLOCK_TIMEOUT_S = 1, 0.3, 20, 5
free = sys.argv[2]
module.mac_free_bytes = lambda: int(open(free).read())
sys.argv = ["pilot-start.py", *sys.argv[3:]]
sys.exit(module.main())
'''


class Bench(unittest.TestCase):
    """A Mac and a lab in a temporary directory, both in order."""

    def setUp(self):
        self.root, self.screen = pathlib.Path(tempfile.mkdtemp(prefix="pilot-start-test.")), ""
        self.start_at_once = False
        self.addCleanup(shutil.rmtree, self.root)
        self.mac, self.lab = self.root / "mac", self.root / "lab"
        subprocess.run(["bash", str(HERE / "capacity-driver-fixtures.sh"), str(self.lab)], check=True)
        for directory in (self.mac / "bin", self.mac / "tools", self.lab / "facts", self.lab / "home"):
            directory.mkdir(parents=True)
        shared = {name: (self.lab / "bin" / name).read_text() for name in ("git", "sha256sum")
                  if (self.lab / "bin" / name).exists()}
        # The tools whose versions toolchain-record.py asks for: a real one may ask another stand-in, as
        # Ubuntu's bpftool, a script, asks uname for the kernel.
        tools = {name: f'echo "{name} stand-in 1.0"' for name in toolchain.TOOLS}
        for directory, stubs in ((self.mac / "bin", {**MAC_STUBS, **shared}), (self.lab / "bin", {**LAB_STUBS, **tools})):
            for name, text in stubs.items():
                path = directory / name
                path.write_text(text if text.startswith("#!") else f"#!/bin/sh\n{text}\n")
                path.chmod(0o755)
        for name, text in FACTS.items():
            (self.lab / "facts" / name).write_text(text + "\n")
        checkout = self.lab / "home" / "src"
        tools = checkout / start.LAB_PATH
        tools.parent.mkdir(parents=True)
        (self.lab / "lab").rename(tools)
        (self.lab / "build").rename(self.lab / "home" / "build")
        shutil.copy(HERE / "toolchain-record.py", tools)
        shutil.copy(HERE / "pilot-burst.sh", tools)
        (self.root / "judge.py").write_text(JUDGE)
        for name in ("pilot-start.py", "pilot-records.py", "toolchain-record.py", "run-pilot.sh",
                     "capacity-pilot-lib.sh", "capacity-classify.jq", "pilot-final.py"):
            shutil.copy(HERE / name, self.mac / "tools")
        (self.mac / "tools" / "clock-guard.py").write_text(CLOCK)
        # The Mac's copy of toolchain-record.py is the one that runs in the lab; the lab has a package log.
        self.package_log = self.lab / "facts" / "dpkg.log"
        self.package_log.write_text("2026-12-19 06:00:00 status installed libc6:arm64 2.39\n")
        record = self.mac / "tools" / "toolchain-record.py"
        text = record.read_text()
        self.assertEqual(text.count('"/var/log/dpkg.log"'), 1)
        record.write_text(text.replace('"/var/log/dpkg.log"', repr(str(self.package_log))))
        self.state = {"battery": BATTERY, "heat": HEAT, "kernel": KERNEL, "settings": " lowpowermode         0\n",
                      "log": log_line(90, "Using Batt") + log_line(45, "Using AC"), "ioreg": "",
                      "vm": 'VMState="running"\n', "names": "launchd\nnode\nVBoxHeadless\n",
                      "commands": "/sbin/launchd\nnode server.js\n", "times": "1 0:01.00 launchd\n",
                      "clock-faults": "", "burst-exits": "",
                      "free": str(40 << 30)}
        for name, text in self.state.items():
            (self.mac / name).write_text(text)
        self.environment = {**os.environ, "SHIM_MAC": str(self.mac), "SHIM_LAB": str(self.lab),
                            "PATH": f"{self.mac / 'bin'}:{os.environ['PATH']}",
                            "SHIM_WORK": str(self.lab), "SHIM_PASSWORD": PASSWORD,
                            "SHIM_RUNS": str(self.lab / "home" / "agentforge-lab-runs")}
        (self.lab / "rules").write_text("")
        digests = "".join(f"{hashlib.sha256(path.read_bytes()).hexdigest()}  {path}\n"
                          for path in sorted((self.lab / "home" / "build").rglob("*")) if path.is_file())
        (self.root / "digests.txt").write_text(digests)
        (self.root / "extra-check.sh").write_text('echo checked; exit "$(cat "$SHIM_LAB/facts/extra" 2>/dev/null || echo 0)"\n')
        with open(self.mac / "tools" / "toolchain-record.py", "rb") as program, \
                open(self.root / "toolchain.json", "wb") as record:
            subprocess.run([str(self.mac / "bin" / "ssh"), "agentforge-lab",
                            'python3 -I - record --out - --build-path "$HOME"/build --repo "$HOME"/src'],
                           stdin=program, stdout=record, stderr=subprocess.DEVNULL, env=self.environment, check=False)
        self.config = {"commit": COMMIT, "checkout": "~/src", "build_dir": "~/build",
                       "digests": str(self.root / "digests.txt"), "toolchain": str(self.root / "toolchain.json"),
                       "out_root": str(self.root / "results"), "lab_checks": [str(self.root / "extra-check.sh")],
                       "burst_judge": str(self.root / "judge.py")}

    def run_start(self, *arguments):
        """Runs the start script in a terminal and types the password when asked; (exit, screen)."""
        # The results directory is named by the second, and a second start in the same one is refused.
        used = {path.name[:16] for path in (self.root / "results").glob("*")}
        while not self.start_at_once and f"{datetime.datetime.now(datetime.timezone.utc):%Y%m%dT%H%M%SZ}" in used:
            time.sleep(0.05)
        config = self.root / "config.json"
        config.write_text(json.dumps(self.config))
        command = [sys.executable, "-I", "-c", LAUNCH, str(self.mac / "tools" / "pilot-start.py"),
                   str(self.mac / "free"), *arguments, "--config", str(config)]
        pid, terminal = pty.fork()
        if pid == 0:
            os.execve(sys.executable, command, self.environment)
        screen, typed = b"", False
        while True:
            try:
                data = os.read(terminal, 65536)
            except OSError:
                break
            if not data:
                break
            screen += data
            if not typed and b"[sudo] password for tester:" in screen:
                typed = True
                os.write(terminal, PASSWORD.encode() + b"\n")
        os.close(terminal)
        _, status = os.waitpid(pid, 0)
        self.screen = screen.decode("utf-8", "replace")
        return os.waitstatus_to_exitcode(status), self.screen

    def _formatMessage(self, msg, standardMsg):
        """Every failed check says what the last start showed."""
        return f"{super()._formatMessage(msg, standardMsg)}\n--- screen of the last start ---\n{self.screen[-4000:]}"

    def out(self):
        return pathlib.Path(sorted(glob.glob(str(self.root / "results" / "*")))[-1])

    def read(self, name):
        return json.loads((self.out() / name).read_text())


class Readings(unittest.TestCase):
    def test_listed_programs(self):
        listed = start.listed_programs
        self.assertEqual(listed(["launchd", "node", "VBoxHeadless", "Clang", "ldap"], ["node server.js"]), [])
        # The list of the pre-registration, written out: a name that is lost from the program must fail.
        names = ["com.docker.backend", "Docker Desktop", "Google Chrome", "Safari", "firefox", "WhatsApp", "clang",
                 "clang++", "clang-tidy", "cc1plus", "ld", "ninja", "cmake", "ctest"]
        self.assertEqual(start.LISTED, set(names))
        self.assertEqual(start.LISTED_NODE, {"vitest", "vitest.mjs", "tsc", "playwright", "next"})
        for name in names:
            self.assertEqual(listed([name], []), [name])
        self.assertEqual(listed(["VBoxHeadless", "VBoxHeadless"], []), ["a second VBoxHeadless"])
        for command, name in (("node /x/.bin/tsc -p .", "tsc"), ("node /x/vitest.mjs run", "vitest.mjs"),
                              ("node (vitest 3)", "vitest"), ("node /x/playwright test", "playwright"),
                              ("node /x/next dev", "next")):
            self.assertEqual(listed(["node"], [command]), [f"node: {name}"])
        self.assertEqual(listed(["node"], ["node /x/next.config.js", "node nextcloud"]), [])

    def test_cpu(self):
        self.assertEqual([start.cpu_seconds(text) for text in ("0:01.50", "61:02.00", "1:00:00.00", "2-01:00:00")],
                         [1.5, 3662.0, 3600.0, 176400.0])
        first = {1: (10.0, "a"), 2: (5.0, "VBoxHeadless"), 3: (9.0, "old")}
        last = {1: (12.0, "a"), 2: (15.0, "VBoxHeadless"), 3: (1.0, "new"), 4: (2.0, "b")}
        self.assertEqual(start.used_between(first, last, 10), (50.0, 100.0))

    def test_quiet(self):
        good = {"listed_programs": [], "pressure_level": 1, "power": "AC", "low_power_mode": 0,
                "heat_warning": False, "cpu_others_percent": 200.0}
        self.assertEqual(start.not_quiet(good), [])
        for name, value in (("listed_programs", ["ld"]), ("pressure_level", 2), ("power", "battery"),
                            ("low_power_mode", 1), ("heat_warning", True), ("cpu_others_percent", 200.1)):
            self.assertEqual(len(start.not_quiet({**good, name: value})), 1, name)
        for name in good:
            self.assertEqual(len(start.not_quiet({**good, name: None})), 1, f"{name} unknown")


class Conditions(Bench):
    def failed(self, *arguments):
        shutil.rmtree(self.root / "results", ignore_errors=True)  # its directories are named by the second
        code, _ = self.run_start(*(arguments or ("check",)))
        checks = self.read("conditions.json")["checks"]
        self.assertTrue(all(entry["utc"].endswith("Z") for entry in checks))
        return code, [entry["name"] for entry in checks if not entry["ok"]]

    def test_all_hold(self):
        self.assertEqual(self.failed(), (0, []))
        names = [entry["name"] for entry in self.read("conditions.json")["checks"]]
        self.assertEqual(names, [
            "tools_commit", "charger_minutes", "power_supply", "low_power_mode", "heat_warning", "mac_free_gib",
            "listed_programs", "lab_vm", "lab_hostname", "lab_architecture", "lab_kernel", "lab_boot_id",
            "lab_free_gib", "lab_swap_kib", "lab_updates", "lab_package_programs", "lab_commit",
            "lab_changed_files", "lab_plan", "lab_programs", "lab_toolchain", "lab_check_extra-check.sh",
            "clock_snapshot"])
        self.assertFalse((self.lab / "count").exists(), "check must not start anything")

    def test_each_fault_is_named(self):
        gib = 1 << 30
        faults = [
            ("mac", "log", log_line(90, "Using Batt") + log_line(29, "Using AC"), ["charger_minutes"]),
            ("mac", "log", log_line(90, "Using AC") + log_line(5, "Using Batt"), ["charger_minutes"]),
            ("mac", "log", "", ["charger_minutes"]),
            ("mac", "battery", BATTERY.replace("AC Power", "Battery Power"), ["charger_minutes"]),
            ("mac", "battery", BATTERY.replace("; charged;", "; AC attached; not charging"), ["power_supply"]),
            ("mac", "settings", " lowpowermode         1\n", ["low_power_mode"]),
            ("mac", "heat", "CPU_Speed_Limit = 50\n", ["heat_warning"]),
            ("mac", "heat", "", ["heat_warning"]),
            ("mac", "heat", HEAT.splitlines()[0] + "\nPerformance warning level 1\n", ["heat_warning"]),
            ("mac", "free", str(17 * gib - 1), ["mac_free_gib"]),
            ("mac", "names", "Google Chrome\n", ["listed_programs"]),
            ("mac", "names", "", ["listed_programs"]),
            ("mac", "vm", 'VMState="poweroff"\n', ["lab_vm"]),
            ("mac", "clock-faults", "clock-start", ["clock_snapshot"]),
            ("lab", "hostname", "another", ["lab_hostname"]),
            ("lab", "architecture", "x86_64", ["lab_architecture"]),
            ("lab", "kernel", "6.8.0-999-generic", ["lab_kernel"]),
            ("lab", "boot_id", "", ["lab_boot_id"]),
            ("lab", "free", str(11 * gib - 1), ["lab_free_gib"]),
            ("lab", "swap", "1024", ["lab_swap_kib"]),
            ("lab", "updates", "inactive\nactive", ["lab_updates"]),
            ("lab", "packages", UPGRADE, ["lab_package_programs"]),
            ("lab", "packages", f"{WAITING}\n{UPGRADE}", ["lab_package_programs"]),
            ("lab", "packages", "702 apt-get install x", ["lab_package_programs"]),
            ("lab", "packages", "703 /usr/bin/dpkg --configure -a", ["lab_package_programs"]),
            ("lab", "extra", "1", ["lab_check_extra-check.sh"]),
        ]
        for host, name, text, expected in faults:
            path = self.mac / name if host == "mac" else self.lab / "facts" / name
            before = path.read_text() if path.exists() else None
            path.write_text(text if host == "mac" else text + "\n")
            with self.subTest(fault=(host, name, text[:30])):
                self.assertEqual(self.failed(), (3, expected))
            path.unlink() if before is None else path.write_text(before)

    def test_build_faults(self):
        program = self.lab / "home" / "build" / "native/forge-sensor/linux/af_lab_workload"
        text = program.read_text()
        program.write_text("another program")
        self.assertEqual(self.failed(), (3, ["lab_programs"]))
        program.write_text(text)
        record = json.loads(pathlib.Path(self.config["toolchain"]).read_text())
        self.kernel_release, record["kernel_release"] = record["kernel_release"], "another"
        pathlib.Path(self.config["toolchain"]).write_text(json.dumps(record))
        self.assertEqual(self.failed(), (3, ["lab_toolchain"]))
        record["kernel_release"] = self.kernel_release
        pathlib.Path(self.config["toolchain"]).write_text(json.dumps(record))
        self.environment["SHIM_DIRTY"] = "1"
        self.assertEqual(self.failed(), (3, ["tools_commit", "lab_changed_files"]))
        del self.environment["SHIM_DIRTY"]
        driver = self.lab / "home" / "src" / start.LAB_PATH / "run-pilot.sh"
        text = driver.read_text()
        driver.write_text(text.replace("plan_only=0\n", "plan_only=0; echo another plan\n"))
        self.assertEqual(self.failed(), (3, ["lab_plan"]))
        driver.write_text(text)
        self.config["commit"] = "f" * 40
        self.assertEqual(self.failed(), (3, ["tools_commit", "lab_commit"]))

    def test_the_package_log_of_a_new_month(self):
        before, entry = self.package_log.with_name("dpkg.log.1"), self.package_log.read_text().strip()
        self.package_log.rename(before)
        self.package_log.write_text("")
        self.assertEqual(self.failed(), (0, []))
        self.assertEqual(self.read("toolchain-before.json")["dpkg_history"]["last_entry"], entry)
        for spoil, reason in ((before.unlink, "is empty and dpkg.log.1 gives none"),
                              (self.package_log.unlink, "cannot be read")):
            spoil()
            self.assertEqual(self.failed(), (3, ["lab_toolchain"]))
            self.assertIn(f"lab_toolchain: the last package change is not known: dpkg.log {reason}", self.screen)

    def test_not_started(self):
        (self.mac / "names").write_text("Safari\n")
        code, screen = self.run_start("pilot")
        self.assertEqual(code, 3)
        self.assertIn("NOT STARTED. These conditions do not hold: listed_programs", screen)
        self.assertNotIn("password", screen)
        self.assertFalse((self.lab / "count").exists())
        done = subprocess.run([sys.executable, str(HERE / "pilot-start.py"), "pilot", "--config",
                               str(self.root / "config.json")], stdin=subprocess.DEVNULL, capture_output=True, check=False)
        self.assertEqual(done.returncode, 2, "without a terminal")


class Quiet(Bench):
    def test_never_quiet(self):
        (self.mac / "kernel").write_text(KERNEL.replace("level: 1", "level: 2"))
        code, screen = self.run_start("rehearsal")
        self.assertEqual(code, 3)
        self.assertIn("not quiet: memory pressure 2", screen)
        quiet = self.read("conditions.json")["quiet"]
        self.assertFalse(quiet["ok"])
        self.assertGreater(len(quiet["not_quiet_samples"]), 5)
        self.assertNotIn("password", screen)
        self.assertFalse((self.lab / "count").exists())

    def test_no_package_program(self):
        # No unattended-upgrades at all: pgrep finds nothing and ends with 1.
        (self.lab / "facts" / "packages").write_text("")
        self.assertEqual(self.run_start("check")[0], 0)
        stub = self.lab / "bin" / "pgrep"
        stub.write_text("#!/bin/sh\nexit 3\n")
        self.assertEqual(self.run_start("check")[0], 3)
        self.assertEqual([entry["name"] for entry in self.read("conditions.json")["checks"] if not entry["ok"]],
                         ["lab_package_programs"])

    def test_same_second(self):
        # Two starts in one second: the second one ends before it does anything.
        at = datetime.datetime.now(datetime.timezone.utc)
        for later in range(30):
            taken = at + datetime.timedelta(seconds=later)
            (self.root / "results" / f"{taken:%Y%m%dT%H%M%SZ}-check").mkdir(parents=True)
        self.start_at_once = True
        connections = (self.mac / "ssh-calls").read_text()
        code, screen = self.run_start("check")
        self.assertEqual(code, 1)
        self.assertIn("FileExistsError", screen)
        self.assertEqual((self.mac / "ssh-calls").read_text(), connections, "it must not reach the lab")

    def test_old_sample(self):
        # The sampler gives samples for 100 s and then ends: the time starts anew and never fills.
        ticks = iter(range(0, 100_000))
        sample = {"listed_programs": [], "pressure_level": 1, "power": "AC", "low_power_mode": 0,
                  "heat_warning": False, "cpu_others_percent": 1.0}

        class Last:
            count = 0

            def __get__(self, instance, owner=None):
                Last.count = min(Last.count + 1, 100)
                return samples[Last.count]
        samples = [{**sample, "utc": str(number)} for number in range(101)]
        sampler = type("Sampler", (), {"last": Last()})()
        conditions = start.Conditions(self.root / "c.json", "pilot", COMMIT)
        real = start.time
        start.time = type("Time", (), {"sleep": staticmethod(lambda _: None), "monotonic": staticmethod(lambda: next(ticks))})
        try:
            self.assertFalse(start.wait_quiet(sampler, conditions))
        finally:
            start.time = real
        self.assertEqual([entry["reasons"] for entry in conditions.record["quiet"]["not_quiet_samples"]], [["no sample"]])

    def test_starts_anew(self):
        times = iter(range(0, 1000))
        sampler = type("Sampler", (), {"count": 0})()
        good = {"listed_programs": [], "pressure_level": 1, "power": "AC", "low_power_mode": 0,
                "heat_warning": False, "cpu_others_percent": 1.0}

        class Last:
            def __get__(self, instance, owner=None):
                instance.count += 1
                return {**good, "utc": f"{instance.count}", "pressure_level": 2 if instance.count == 300 else 1}
        type(sampler).last = Last()
        conditions = start.Conditions(self.root / "c.json", "pilot", COMMIT)
        real = start.time
        start.time = type("Time", (), {"sleep": staticmethod(lambda _: None), "monotonic": staticmethod(lambda: next(times)),
                                       "time": real.time})
        try:
            self.assertTrue(start.wait_quiet(sampler, conditions))
        finally:
            start.time = real
        self.assertEqual(conditions.record["quiet"]["from"], "301")
        self.assertGreaterEqual(sampler.count, 301 + 600)


class Rehearsal(Bench):
    def test_whole_way(self):
        self.environment["SHIM_STEP_S"] = "0.7"
        code, screen = self.run_start("rehearsal")
        self.assertEqual(code, 0, screen[-3000:])
        out = self.out()
        state = self.read("state.json")
        runs = self.lab / "home" / "agentforge-lab-runs"
        # The burst first, then 3 rates, 2 configurations, 2 rounds, then the series without an answer.
        calls = (self.lab / "calls").read_text().splitlines()
        self.assertEqual(calls[0], "0 I2")
        self.assertEqual(len(calls), 13)
        self.assertEqual((state["series_exit"], state["ssh_exit"], len(state["also"])), (0, 0, 2))
        self.assertEqual(state["also"][0], str(runs / "1"))
        judge = hashlib.sha256((self.root / "judge.py").read_bytes()).hexdigest()
        self.assertEqual((out / "burst-4194304-judge.txt").read_text(), f"go\njudge script {judge}\njudged 4194304 {COMMIT}\n")
        self.assertIn({"value": f"script {judge}", "name": "burst_judge"},
                      [{"value": entry["value"], "name": entry["name"]} for entry in self.read("conditions.json")["checks"]])
        self.assertTrue((out / "lab" / "1" / "burst-judge.txt").exists())
        series = json.loads((out / "lab" / os.path.basename(state["series"]) / "pilot.json").read_text())
        self.assertEqual((series["purpose"], series["status"], series["rounds"], series["seconds_per_repetition"]),
                         ("rehearsal", "complete", 2, 10))
        self.assertEqual({row["result"] for row in series["rows"]}, {"valid"})
        silent = json.loads((out / "lab" / os.path.basename(state["also"][1]) / "pilot.json").read_text())
        self.assertEqual((silent["status"], silent["rows"]), ("stopped_clock_guard", []))
        self.assertEqual({path.name for path in (out / "clock").iterdir()},
                         {f"{number}-{kind}.json" for number in range(1, 13) for kind in ("before", "after", "judge")})
        answer = json.loads((out / "lab" / os.path.basename(state["series"]) / "clock" / "3-after.json").read_text())
        self.assertEqual(answer["snapshot_sha256"], hashlib.sha256((out / "clock" / "3-after.json").read_bytes()).hexdigest())
        # The copy, its check, the final record and the Mac's own manifest.
        transfer = self.read("transfer.json")
        self.assertTrue(transfer["mac"]["verified"])
        self.assertEqual(transfer["lab"]["manifest_sha256"], transfer["mac"]["manifest_sha256"])
        self.assertEqual(len(transfer["lab"]["directories"]), 1 + 12 + 2)
        final = self.read("pilot-final.json")
        self.assertEqual((final["purpose"], final["status"], len(final["rows"]), final["usable"]),
                         ("rehearsal", "complete", 12, False))
        met = {rule["rule"]: rule["met"] for rule in final["acceptance"]}
        for text in ("the series is complete", "every start condition held", "every repetition passed the clock guard",
                     "every repetition's raw record", "every repetition passed the harness", "the programs did not"):
            self.assertEqual([value for rule, value in met.items() if rule.startswith(text)], [True], text)
        # What the Mac's sampler wrote is what the final record reads: nothing of it is unknown or missing.
        self.assertEqual([reason for row in final["rows"] for reason in row["host_limited_reasons"]
                          if reason.get("host") != "lab"], [])
        self.assertEqual(final["host_samples"]["guest_steal"] is not None, sys.platform == "linux")
        self.assertEqual(self.read("toolchain-verdict.json")["unchanged"], True)
        listed = {}
        for line in (out / "MANIFEST-mac.sha256").read_text().splitlines():
            digest, name = line.split("  ", 1)
            listed[name] = digest
            self.assertEqual(hashlib.sha256((out / name).read_bytes()).hexdigest(), digest, name)
        for name in ("conditions.json", "host-mac.ndjson", "state.json", "pilot-final.json", "transfer.json",
                     "clock/1-judge.json", "terminal.log"):
            self.assertIn(name, listed)
        # The Mac's samples cover the series; the quiet time is in the conditions.
        samples = [json.loads(line) for line in (out / "host-mac.ndjson").read_text().splitlines()]
        self.assertLess(samples[0]["utc"], state["started_utc"])
        self.assertGreater(samples[-1]["utc"][:19] + "Z", series["rows"][-1]["clock_guard"]["before"]["utc"][:19])
        self.assertTrue(self.read("conditions.json")["quiet"]["ok"])
        # The password was asked for and typed; no file of either side holds it.
        self.assertIn('type the lab password', screen)
        for path in self.root.rglob("*"):
            if path.is_file():
                self.assertNotIn(PASSWORD.encode(), path.read_bytes(), path)
        self.assertNotIn(PASSWORD, screen)
        # Nothing asks the lab during a repetition: one connection per answer and those before and after.
        connections = (self.mac / "ssh-calls").read_text().splitlines()
        self.assertEqual(sum("mv --" in line for line in connections), 1 + 24)


class AfterFaults(Bench):
    def test_guard_fails(self):
        (self.mac / "clock-faults").write_text("2-judge")
        code, _ = self.run_start("rehearsal")
        self.assertEqual(code, 1)
        self.assertEqual(self.read("pilot-final.json")["status"], "stopped_clock_guard")
        self.assertTrue(self.read("transfer.json")["mac"]["verified"])
        self.assertEqual((self.read("state.json")["series_exit"], len(self.read("state.json")["also"])), (1, 1))

    def test_bursts(self):
        # Nothing lost: the next smaller ring. A fault: no series. The records are on the Mac either way.
        (self.mac / "burst-exits").write_text("4194304 10\n1048576 1\n")
        code, screen = self.run_start("rehearsal")
        self.assertEqual(code, 1)
        self.assertEqual(len((self.lab / "calls").read_text().splitlines()), 2)
        self.assertEqual([(self.out() / f"burst-{ring}-judge.txt").read_text().split()[0]
                          for ring in (4194304, 1048576)], ["next", "stop"])
        self.assertTrue((self.out() / "lab" / "2" / "capacity-step.json").exists())
        self.assertEqual(self.read("state.json")["series"], None)
        (self.mac / "burst-exits").write_text("4194304 10\n1048576 10\n262144 10\n")
        self.assertEqual(self.run_start("rehearsal")[0], 1)
        self.assertIsNone(self.read("state.json")["series"])
        self.assertEqual(len((self.lab / "calls").read_text().splitlines()), 5)

    def test_no_snapshot_is_asked_twice(self):
        (self.mac / "clock-faults").write_text("2-after")
        code, screen = self.run_start("rehearsal")
        self.assertEqual(code, 1)
        self.assertEqual(screen.count("no answer: no snapshot after repetition 2"), 2)
        self.assertEqual(self.read("pilot-final.json")["status"], "stopped_clock_guard")

    def test_copy_faults_and_finish(self):
        self.config["lab_checks"] = []
        for fault in ('for f in "$last"/*/pilot.json; do [ ! -e "$f" ] || echo >>"$f"; done',
                      'rm -f "$last"/*/plan.txt',
                      # A file and its line are gone: the copy agrees with its manifest, not with the lab's.
                      'for m in "$last"/*/MANIFEST.sha256; do [ ! -e "$m" ] || { d=${m%/*}; rm -f "$d/plan.txt"; '
                      'grep -v " ${d##*/}/plan.txt$" "$m" >"$m.new"; mv "$m.new" "$m"; }; done', 'for d in "$last"/*-capacity-pilot; do [ ! -d "$d" ] || echo >"$d/new"; done'):
            (self.mac / "copy-fault").write_text(fault + "\n")
            if not (self.root / "results").exists():
                self.assertEqual(self.run_start("rehearsal")[0], 1)
            else:
                shutil.rmtree(self.out() / "lab")
                self.assertEqual(self.run_start("finish", str(self.out()))[0], 1)
            with self.subTest(fault=fault):
                copy = self.read("transfer.json")["mac"]
                self.assertFalse(copy["verified"])
                if "grep" in fault:
                    self.assertEqual((copy["missing"], copy["different"], copy["extra"]), ([], [], []))
        (self.mac / "copy-fault").unlink()
        shutil.rmtree(self.out() / "lab")
        self.assertEqual(self.run_start("finish", str(self.out()))[0], 0)
        self.assertTrue(self.read("transfer.json")["mac"]["verified"])

    def test_connection_lost(self):
        # The lab's side ends with the connection; the start script says so and copies what there is.
        (self.lab / "rules").write_text("4 hang\n")
        ssh = self.mac / "bin" / "ssh"
        ssh.write_text(ssh.read_text().replace(
            '[ "$terminal" = 1 ] && exec bash -c "$2" 2>&1',
            '''if [ "$terminal" = 1 ]; then
  python3 "$SHIM_TOOLS/capacity-driver-pty.py" --kill-at "hanging in 4" --relay --log "$SHIM_LAB/pty.log" -- bash -c "$2"; exit 255
fi'''))
        self.environment["SHIM_TOOLS"] = str(HERE)
        code, _ = self.run_start("rehearsal")
        self.assertEqual(code, 1)
        self.assertEqual((self.read("state.json")["series_exit"], self.read("state.json")["ssh_exit"]), (None, 255))
        final = self.read("pilot-final.json")
        self.assertEqual((final["status"], len(final["rows"]), final["unfinished"]["number"]), ("interrupted", 2, 3))
        self.assertTrue(self.read("transfer.json")["mac"]["verified"])


class Records(unittest.TestCase):
    def setUp(self):
        self.root = pathlib.Path(tempfile.mkdtemp(prefix="pilot-records-test."))
        self.addCleanup(shutil.rmtree, self.root)
        self.series = self.root / "s-capacity-pilot"
        (self.series / "clock").mkdir(parents=True)
        (self.root / "run-1").mkdir()
        (self.root / "run-1" / "step.json").write_text("{}")
        (self.root / "other").mkdir()
        (self.series / "step-1.log").write_text(f"[harness] run directory: {self.root / 'run-1'}\n")
        (self.series / "clock" / "1-before.json").write_text("{}")

    def tool(self, *arguments):
        done = subprocess.run([sys.executable, "-I", str(HERE / "pilot-records.py"), *map(str, arguments)],
                              capture_output=True, text=True, check=False)
        return done.returncode, json.loads(done.stdout) if done.stdout else done.stderr

    def check(self):
        code, result = self.tool("check", "--root", self.root, "--manifest", self.series / "MANIFEST.sha256")
        return code, result["missing"], result["different"], result["extra"]

    def test_manifest(self):
        code, result = self.tool("manifest", "--series", self.series)
        self.assertEqual((code, result["files"], result["directories"]), (0, 3, ["s-capacity-pilot", "run-1"]))
        self.assertEqual(self.check(), (0, [], [], []))
        (self.root / "run-1" / "step.json").write_text("{ }")
        self.assertEqual(self.check(), (1, [], ["run-1/step.json"], []))
        (self.root / "run-1" / "step.json").unlink()
        self.assertEqual(self.check(), (1, ["run-1/step.json"], [], []))
        (self.root / "run-1" / "step.json").write_text("{}")
        (self.root / "run-1" / "MANIFEST.sha256").write_text("")
        self.assertEqual(self.check(), (1, [], [], ["run-1/MANIFEST.sha256"]))
        (self.series / "MANIFEST.sha256").write_text("")
        self.assertEqual(self.check()[0], 1, "an empty manifest checks nothing")

    def test_refusals(self):
        self.assertEqual(self.tool("manifest", "--series", self.series, "--also", "/etc")[0], 2)
        (self.root / "run-1" / "link").symlink_to("step.json")
        self.assertNotEqual(self.tool("manifest", "--series", self.series)[0], 0)
        self.assertFalse((self.series / "MANIFEST.sha256").exists())


if __name__ == "__main__":
    unittest.main()
