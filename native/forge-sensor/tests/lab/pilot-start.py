#!/usr/bin/env python3
"""The one command of a pilot day, on the Mac (pre-registration section 5; owner's request of
2026-12-29). It changes nothing on the Mac and installs nothing.

  pilot-start.py check                 every start condition, once; nothing is started
  pilot-start.py rehearsal             conditions, quiet time, a judged burst, the short series, a series
                                       without the Mac's answer, copy, final record
  pilot-start.py pilot                 conditions, quiet time, the pilot, copy, final record
  pilot-start.py finish <directory>    the steps after the series again, for a series that was cut off

  --config FILE   default ~/.agentforge/pilot-start.json: {"commit": full hash,
      "checkout": the checkout in the lab, "build_dir": its Release build, "digests": file with the
      build's sha256sum lines, "toolchain": the build's toolchain record, "out_root": directory for the
      results, "lab_checks": [further read-only scripts for the lab; each must exit 0], "burst_judge":
      Python program that judges a burst: <its records> <its class> <ring bytes> <commit>; exit 0 records
      were lost and counted, 10 nothing was lost, anything else a fault; needed for a rehearsal}

What it does: it checks every condition and names all that do not hold; waits until 10 minutes in a row
were quiet (no listed program, memory pressure 1, on the charger, no heat warning, other programs below
200 % CPU); says when to type the lab password; starts the series over `ssh -t`; samples the Mac every
10 s; answers the driver's clock requests; afterwards copies the records, checks their digests and
writes the final record. No condition can be switched off.

The password goes from the terminal straight to ssh: this program gives ssh its own standard input and
reads only ssh's output. It cannot see, store or log what is typed.

Exit status: 0 the series completed and its records are copied and checked; 1 the series stopped or a
step after it failed; 2 usage; 3 not started: a condition does not hold.
"""

import argparse
import datetime
import hashlib
import json
import os
import pathlib
import queue
import re
import shlex
import shutil
import subprocess
import sys
import threading
import time

HERE = pathlib.Path(__file__).resolve().parent
LAB = "agentforge-lab"
VM = "agentforge-lab"
LAB_PATH = "native/forge-sensor/tests/lab"
KERNEL = "6.8.0-155-generic"
GIB = 1 << 30
MAC_FREE_GIB, LAB_FREE_GIB = 17, 11
MAC_KEEP_GIB = 10  # what a copy leaves free on the Mac
CHARGER_MINUTES = 30
QUIET_S = 600
QUIET_LIMIT_S = 5400
CLOCK_TIMEOUT_S = 120
SUMMARY_WAIT_S = 60
SAMPLE_S = 10
SAMPLE_GAP_S = 20
SHORTEST_INTERVAL_S = 1
OTHER_CPU_LIMIT = 200.0
SSH = ["ssh", "-o", "BatchMode=yes", "-o", "ConnectTimeout=10", LAB]

# Pre-registration, "When a repetition is host_limited", limit 2: exact names, as `ps -axco comm` shows
# them. For node the file name of an argument decides, or a title that begins with "node (vitest".
LISTED = {"com.docker.backend", "Docker Desktop", "Google Chrome", "Safari", "firefox", "WhatsApp",
          "clang", "clang++", "clang-tidy", "cc1plus", "ld", "ninja", "cmake", "ctest"}
LISTED_NODE = {"vitest", "vitest.mjs", "tsc", "playwright", "next"}

REQUEST = re.compile(r"\[pilot-clock\] request number=(\d+) phase=(before|after) attempt=(\d) "
                     r"run_dir=(\S+) answer=(\S+)")
RUN_DIR = re.compile(r"\[harness\] run directory: (\S+)")
BURST = re.compile(r"\[pilot-burst\] request ring=(\d+) exit=(\d+) run_dir=(\S+) answer=(\S+)")
PILOT_DIR = re.compile(r"\[pilot\] pilot directory: (\S+)")
SERIES_EXIT = re.compile(r"\[pilot-start\] series exit (\d+)")
SUMMARIES = {"-capacity-pilot": "pilot.json", "-baseline-series": "baseline.json"}
LAB_RUN = re.compile(r"/[\w./-]+/agentforge-lab-runs/[\w-]+\Z")


def now():
    return datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%fZ")


def say(text):
    sys.stdout.write(f"\r[pilot-start] {datetime.datetime.now(datetime.timezone.utc):%H:%M:%S} UTC  {text}\r\n")
    sys.stdout.flush()


def output(*command, timeout=60):
    """The command's output, or "" when it fails: a value that is not there never meets a condition."""
    try:
        done = subprocess.run(command, capture_output=True, text=True, timeout=timeout, check=False,
                              stdin=subprocess.DEVNULL, errors="replace")
    except (OSError, subprocess.TimeoutExpired):
        return ""
    return done.stdout if done.returncode == 0 else ""


def sha256(path):
    value = hashlib.sha256()
    with open(path, "rb") as file:
        for block in iter(lambda: file.read(1 << 20), b""):
            value.update(block)
    return value.hexdigest()


def write_json(path, value):
    temporary = path.with_name(path.name + ".tmp")
    temporary.write_text(json.dumps(value, indent=2) + "\n", encoding="utf-8")
    temporary.replace(path)


# --- the Mac -------------------------------------------------------------------------------------

def listed_programs(names, node_commands):
    """The listed programs among the exact process names and node's command lines, and a second VM."""
    found = {name for name in names if name in LISTED}
    if names.count("VBoxHeadless") > 1:
        found.add("a second VBoxHeadless")
    for command in node_commands:
        if command.startswith("node (vitest"):
            found.add("node: vitest")
        for argument in command.split()[1:]:
            if os.path.basename(argument) in LISTED_NODE:
                found.add("node: " + os.path.basename(argument))
    return sorted(found)


def cpu_seconds(text):
    """macOS ps: [[days-]hours:]minutes:seconds.hundredths."""
    days, _, clock = text.rpartition("-")
    seconds = 0.0
    for part in clock.split(":"):
        seconds = seconds * 60 + float(part)
    return seconds + 86400 * int(days or 0)


def process_times():
    """{pid: (seconds of CPU, name)} of every process."""
    result = {}
    for line in output("ps", "-axo", "pid=,time=,ucomm=").splitlines():
        parts = line.split(None, 2)
        if len(parts) == 3:
            try:
                result[int(parts[0])] = (cpu_seconds(parts[1]), parts[2].strip())
            except ValueError:
                continue
    return result


def used_between(first, last, elapsed):
    """CPU in percent of one core of (all but the VM, the VM), of the processes that still run."""
    others = machine = 0.0
    for pid, (seconds, name) in last.items():
        before = first.get(pid)
        used = seconds - before[0] if before is not None and before[1] == name else seconds
        if name.startswith("VBoxHeadless"):
            machine += used
        else:
            others += used
    return round(100 * others / elapsed, 1), round(100 * machine / elapsed, 1)


def number(text, pattern):
    match = re.search(pattern, text)
    return int(match.group(1)) if match else None


def mac_free_bytes():
    return shutil.disk_usage(os.path.expanduser("~")).free


def mac_state():
    """What a sample and the start conditions read of the Mac; a value that cannot be read is null."""
    battery, settings = output("pmset", "-g", "batt"), output("pmset", "-g")
    heat = output("pmset", "-g", "therm")
    kernel = output("sysctl", "kern.memorystatus_vm_pressure_level", "kern.sleeptime", "kern.waketime",
                    "vm.loadavg")
    names = [line.strip() for line in output("ps", "-axco", "comm=").splitlines()]
    node = [line.strip() for line in output("ps", "-axwwo", "command=").splitlines()
            if os.path.basename(line.split(" ", 1)[0]) == "node"] if "node" in names else []
    return {
        "power": "AC" if "'AC Power'" in battery else "battery" if "'Battery Power'" in battery else None,
        "battery": battery.splitlines()[1].split("\t")[-1].strip() if len(battery.splitlines()) > 1 else None,
        "low_power_mode": number(settings, r"lowpowermode\s+(\d+)"),
        "heat_warning": None if not heat else not ("No thermal warning level" in heat
                                                   and "No performance warning level" in heat),
        "pressure_level": number(kernel, r"pressure_level: (\d+)"),
        "sleep_time": number(kernel, r"sleeptime: \{ sec = (\d+)"),
        "wake_time": number(kernel, r"waketime: \{ sec = (\d+)"),
        "loadavg": (re.search(r"loadavg: \{ ([\d. ]+) \}", kernel) or [None, None])[1],
        "free_bytes": mac_free_bytes(),
        "listed_programs": listed_programs(names, node) if names else None}


class MacSampler(threading.Thread):
    """Every 10 s one line in host-mac.ndjson; after sample_now() one more, beside the regular ones."""

    def __init__(self, path):
        super().__init__(daemon=True)
        self.path, self.stopping, self.last, self.asked = path, threading.Event(), None, False
        self.previous, self.previous_at = process_times(), time.monotonic()

    def sample(self, regular=True):
        monotonic = time.clock_gettime_ns(time.CLOCK_MONOTONIC)
        utc = now()
        times, at = process_times(), time.monotonic()
        others, machine = (used_between(self.previous, times, at - self.previous_at)
                           if times and self.previous and at > self.previous_at else (None, None))
        if regular:  # the next regular sample still covers its whole interval
            self.previous, self.previous_at = times, at
        self.last = {"schema": "agentforge.lab.host_sample", "schema_version": "1.0", "host": "mac",
                     "utc": utc, "monotonic_ns": str(monotonic), **mac_state(),
                     "cpu_others_percent": others, "cpu_vm_percent": machine}
        with open(self.path, "a", encoding="utf-8") as file:
            file.write(json.dumps(self.last) + "\n")
        return self.last

    def run(self):
        due = time.monotonic()
        while True:
            due += SAMPLE_S
            while not (last := self.stopping.wait(min(0.2, max(0.0, due - time.monotonic())))):
                if time.monotonic() >= due:
                    break
                # The CPU of the other programs needs an interval; over a very short one it says nothing.
                if self.asked and time.monotonic() - self.previous_at >= SHORTEST_INTERVAL_S:
                    self.asked = False
                    self.try_sample(regular=False)
            self.try_sample()
            if last:
                return

    def try_sample(self, regular=True):
        try:
            self.sample(regular)
        except Exception as error:  # pylint: disable=broad-except # one lost sample, not all later ones
            say(f"no sample of the Mac: {error}")

    def sample_now(self):
        self.asked = True

    def stop(self):
        self.stopping.set()
        self.join()


def not_quiet(sample):
    """Why a sample breaks the quiet time."""
    reasons = []
    if sample["listed_programs"] is None or sample["listed_programs"]:
        reasons.append("running: " + ", ".join(sample["listed_programs"] or ["unknown"]))
    for name, good, text in (("pressure_level", 1, "memory pressure {}"), ("power", "AC", "power: {}"),
                             ("low_power_mode", 0, "Low Power Mode {}"), ("heat_warning", False, "heat warning")):
        if sample[name] != good:
            reasons.append(text.format(sample[name]))
    if sample["cpu_others_percent"] is None or sample["cpu_others_percent"] > OTHER_CPU_LIMIT:
        reasons.append(f"other programs use {sample['cpu_others_percent']} % CPU")
    return reasons


def charger_minutes():
    """Minutes since the last report on battery in the power log, up to the first one on AC after it."""
    since = None
    for line in output("pmset", "-g", "log", timeout=120).splitlines():
        if re.search(r"Using ?Batt", line):
            since = None
        elif since is None and re.search(r"Using ?AC", line):
            since = line[:25]
    try:
        start = datetime.datetime.strptime(since or "", "%Y-%m-%d %H:%M:%S %z")
    except ValueError:
        return None
    return int((datetime.datetime.now(datetime.timezone.utc) - start).total_seconds() // 60)


def supply_holds(state):
    """Charged or charging; "not charging" only when the battery gives no current."""
    text = state["battery"] or ""
    if re.search(r"; (charged|charging|finishing charge);", text):
        return True
    match = re.search(r'"InstantAmperage" = (\d+)', output("ioreg", "-rn", "AppleSmartBattery"))
    return "not charging" in text and match is not None and int(match.group(1)) < 1 << 63


# --- conditions ----------------------------------------------------------------------------------

class Conditions:
    def __init__(self, path, purpose, commit):
        self.path = path
        self.record = {"schema": "agentforge.lab.pilot_conditions", "schema_version": "1.0",
                       "purpose": purpose, "commit": commit, "checks": [], "quiet": None}

    def check(self, name, value, limit, good):
        self.record["checks"].append({"name": name, "value": value, "limit": limit, "ok": bool(good),
                                      "utc": now()})
        say(f"{'ok      ' if good else 'NOT MET '} {name}: {value} (needed: {limit})")
        write_json(self.path, self.record)
        return bool(good)

    def failed(self):
        return [entry["name"] for entry in self.record["checks"] if not entry["ok"]]


LAB_FACTS = r"""
echo "hostname=$(hostname)"; echo "architecture=$(uname -m)"; echo "kernel=$(uname -r)"
echo "boot_id=$(cat /proc/sys/kernel/random/boot_id)"
echo "free_bytes=$(df -B1 --output=avail / | tail -n 1 | tr -d ' ')"
echo "swap_kib=$(awk '/^SwapTotal:/ {print $2}' /proc/meminfo)"
echo "updates=$(systemctl is-active apt-daily.timer apt-daily-upgrade.timer apt-daily.service apt-daily-upgrade.service | sort -u | tr '\n' ' ' | sed 's/ $//')"
# unattended-upgrade-shutdown waits for the shutdown all the time and updates nothing; its short name is
# the same as that of a real run.
running="$(pgrep -a -x 'apt|apt-get|dpkg|unattended-upgr')"; [ $? -le 1 ] || running="pgrep failed"
echo "package_programs=$(printf '%s' "$running" | grep -v -E '^[0-9]+ (/usr/bin/)?python3 /usr/share/unattended-upgrades/unattended-upgrade-shutdown --wait-for-signal$' | tr '\n' ';')"
cd "$checkout" && echo "commit=$(git rev-parse HEAD)" && echo "changed_files=$(git status --porcelain | wc -l | tr -d ' ')"
echo "plan=$(bash native/forge-sensor/tests/lab/run-pilot.sh --plan | sha256sum | cut -d ' ' -f 1)"
cd "$build/native/forge-sensor" && sha256sum linux/forge_sensor_smoke linux/af_lab_workload forge_sensor_lab_check receiver/forge-sensor-test-receiver receiver/forge-sensor-receiver-export tls/forge-dev-pki | sed 's/^/digest=/'
"""


def lab_path(text):
    """A path of the configuration for the lab's shell: only its leading ~ is expanded there."""
    return '"$HOME"/' + shlex.quote(text[2:]) if text.startswith("~/") else shlex.quote(text)


def lab_facts(config):
    script = f"checkout={lab_path(config['checkout'])}; build={lab_path(config['build_dir'])}\n{LAB_FACTS}"
    facts, digests = {}, {}
    for line in output(*SSH, f"bash -c {shlex.quote(script)}", timeout=120).splitlines():
        name, _, value = line.partition("=")
        if name == "digest" and len(value.split()) == 2:
            digests[os.path.basename(value.split()[1])] = value.split()[0]
        else:
            facts[name] = value
    return facts, digests


def as_int(text):
    return int(text) if text is not None and re.fullmatch(r"\d+", text) else None


def toolchain(config, target):
    """Writes the lab's toolchain record; True when it equals the build's own record and names the last change of a
    package, which the final record needs."""
    command = (f"python3 -I - record --out - --build-path {lab_path(config['build_dir'])} "
               f"--repo {lab_path(config['checkout'])}")
    with open(HERE / "toolchain-record.py", "rb") as program, open(target, "wb") as record:
        try:
            subprocess.run([*SSH, command], stdin=program, stdout=record, stderr=subprocess.DEVNULL,
                           timeout=180, check=False)
        except subprocess.TimeoutExpired:
            return False, ["the lab did not answer"]
    done = subprocess.run([sys.executable, "-I", str(HERE / "toolchain-record.py"), "compare",
                           config["toolchain"], str(target)], capture_output=True, text=True, check=False)
    if done.returncode == 0:
        history = json.loads(target.read_text(encoding="utf-8")).get("dpkg_history") or {}
        if history.get("last_entry") is None:
            return False, ["the last package change is not known: dpkg.log " + (
                "is empty and dpkg.log.1 gives none" if history.get("readable") else "cannot be read")]
    return done.returncode == 0, (done.stdout + done.stderr).strip().splitlines()[-1:] or ["no result"]


def check_conditions(config, out, conditions):
    check = conditions.check
    tools = output("git", "-C", str(HERE), "status", "--porcelain", "--", ".")
    head = output("git", "-C", str(HERE), "rev-parse", "HEAD").strip()
    check("tools_commit", head + (" with changes" if tools else ""), config["commit"],
          head == config["commit"] and not tools)
    state = mac_state()
    minutes = charger_minutes()
    check("charger_minutes", minutes, f"at least {CHARGER_MINUTES} without a break",
          state["power"] == "AC" and minutes is not None and minutes >= CHARGER_MINUTES)
    check("power_supply", state["battery"], "charged or charging", supply_holds(state))
    check("low_power_mode", state["low_power_mode"], 0, state["low_power_mode"] == 0)
    check("heat_warning", state["heat_warning"], False, state["heat_warning"] is False)
    check("mac_free_gib", round(state["free_bytes"] / GIB, 2), f"at least {MAC_FREE_GIB}",
          state["free_bytes"] >= MAC_FREE_GIB * GIB)
    check("listed_programs", state["listed_programs"], "none", state["listed_programs"] == [])
    machine = output("VBoxManage", "showvminfo", VM, "--machinereadable")
    running = 'VMState="running"' in machine
    if not check("lab_vm", "running" if running else "not running", "running", running):
        return
    facts, digests = lab_facts(config)
    for name, expected in (("hostname", LAB), ("architecture", "aarch64"), ("kernel", KERNEL)):
        check("lab_" + name, facts.get(name), expected, facts.get(name) == expected)
    check("lab_boot_id", facts.get("boot_id"), "known", bool(facts.get("boot_id")))
    free = as_int(facts.get("free_bytes"))
    check("lab_free_gib", None if free is None else round(free / GIB, 2), f"at least {LAB_FREE_GIB}",
          free is not None and free >= LAB_FREE_GIB * GIB)
    check("lab_swap_kib", facts.get("swap_kib"), "0", facts.get("swap_kib") == "0")
    check("lab_updates", facts.get("updates"), "inactive", facts.get("updates") == "inactive")
    packages = facts.get("package_programs")
    check("lab_package_programs", "none" if packages == "" else packages, "none", packages == "")
    check("lab_commit", facts.get("commit"), config["commit"], facts.get("commit") == config["commit"])
    check("lab_changed_files", facts.get("changed_files"), "0", facts.get("changed_files") == "0")
    plan = hashlib.sha256(output("bash", str(HERE / "run-pilot.sh"), "--plan").encode()).hexdigest()
    check("lab_plan", facts.get("plan"), plan, facts.get("plan") == plan)
    recorded = {os.path.basename(parts[1]): parts[0] for parts in
                (line.split() for line in pathlib.Path(config["digests"]).read_text(encoding="utf-8").splitlines())
                if len(parts) == 2 and re.fullmatch(r"[0-9a-f]{64}", parts[0])}
    check("lab_programs", f"{len(digests)} digests", "6, equal to the build record",
          len(digests) == 6 and all(recorded.get(name) == value for name, value in digests.items()))
    same, detail = toolchain(config, out / "toolchain-before.json")
    check("lab_toolchain", detail[0], "as at the build", same)
    for path in config.get("lab_checks", []):
        name = pathlib.Path(path).name
        with open(path, "rb") as script, open(out / f"lab-check-{name}.txt", "wb") as record:
            try:
                code = subprocess.run([*SSH, "bash -s"], stdin=script, stdout=record,
                                      stderr=subprocess.STDOUT, timeout=900, check=False).returncode
            except subprocess.TimeoutExpired:
                code = None
        check(f"lab_check_{name}", f"exit {code}, script {sha256(path)}", "exit 0", code == 0)
    if conditions.record["purpose"] == "rehearsal":
        check("burst_judge", f"script {sha256(config['burst_judge'])}", "recorded", True)
    code = clock_tool("snapshot", "--out", str(out / "clock-start.json"))
    check("clock_snapshot", f"exit {code}", "exit 0", code == 0)


def clock_tool(*arguments):
    try:
        return subprocess.run([sys.executable, "-I", str(HERE / "clock-guard.py"), *arguments],
                              capture_output=True, timeout=100, check=False,
                              stdin=subprocess.DEVNULL).returncode
    except subprocess.TimeoutExpired:
        return None


def wait_quiet(sampler, conditions):
    """Until QUIET_S in a row were quiet; False when that did not happen within QUIET_LIMIT_S."""
    say(f"waiting for {QUIET_S // 60} quiet minutes in a row. Nothing to do for you; please leave the Mac alone.")
    begin = since = seen_at = time.monotonic()
    started, restarts, seen = now(), [], None
    said = begin
    while True:
        time.sleep(0.2)
        sample = sampler.last
        at = time.monotonic()
        if sample is not None and sample is not seen:
            seen, seen_at = sample, at
            reasons = not_quiet(sample)
            if reasons:
                if since is not None:
                    say("not quiet: " + "; ".join(reasons))
                since = None
                restarts.append({"utc": sample["utc"], "reasons": reasons})
            elif since is None:
                since, started = at, sample["utc"]
                say("quiet again; the time starts anew")
        elif since is not None and at - seen_at > SAMPLE_GAP_S:
            say(f"not quiet: no sample for {SAMPLE_GAP_S} s")
            since = None
            restarts.append({"utc": now(), "reasons": ["no sample"]})
        done = since is not None and at - since >= QUIET_S and seen is not None
        if done or at - begin >= QUIET_LIMIT_S:
            conditions.record["quiet"] = {"from": started if done else None, "to": now(), "ok": done,
                                          "seconds_needed": QUIET_S, "not_quiet_samples": restarts}
            return conditions.check("quiet_minutes", round((at - since) / 60, 1) if since is not None else 0,
                                    f"{QUIET_S / 60:g} in a row, memory pressure 1 throughout", done)
        if at - said >= 60:
            said = at
            if since is not None:
                say(f"quiet for {int((at - since) // 60)} minutes")


# --- the series ----------------------------------------------------------------------------------

def put_in_lab(text, target):
    """Writes a file in the lab whole or not at all, with one connection."""
    quoted = shlex.quote(target)
    subprocess.run([*SSH, f"cat >{quoted}.tmp && mv -- {quoted}.tmp {quoted}"], input=text, text=True,
                   timeout=60, check=True)


def copy_from_lab(path, copies, leave=()):
    """One directory of the lab, without the files named in leave. Not when it would take the Mac below
    MAC_KEEP_GIB, or when its size is not known."""
    copies.mkdir(exist_ok=True)
    without = [f"--exclude={name}" for name in leave]
    size = as_int(output(*SSH, shlex.join(["du", "-sb", *without, "--", path])).split("\t")[0])
    if size is None or mac_free_bytes() - size < MAC_KEEP_GIB * GIB:
        say(f"{os.path.basename(path)} has {size} bytes, the Mac {mac_free_bytes()} free: not copied")
        return False
    return subprocess.run(["rsync", "-a", "-e", "ssh -o BatchMode=yes -o ConnectTimeout=10", *without,
                           f"{LAB}:{path}", str(copies)], check=False, stdin=subprocess.DEVNULL).returncode == 0


class Answers(threading.Thread):
    """Answers the lab's requests, one after the other.

    Of the driver: a clock snapshot before, a snapshot and a judgement after a repetition.

    A snapshot that could not be taken is no answer: the driver asks once more and then stops. A
    verdict stays as it is: a second request for it gets the same one."""

    def __init__(self, out, config):
        super().__init__(daemon=True)
        self.out, self.config, self.directory = out, config, out / "clock"
        self.requests, self.verdicts = queue.Queue(), {}

    def run(self):
        while (request := self.requests.get()) is not None:
            function, *arguments = request
            try:
                function(*arguments)
            except (OSError, ValueError, subprocess.SubprocessError) as error:
                say(f"no answer: {error}")

    def burst(self, ring, run_dir, target):
        """The burst's records lie in lab/<its directory>, its class and judgement beside the conditions."""
        say(f"judging the burst with a ring of {ring} bytes")
        if not copy_from_lab(run_dir, self.out / "lab"):
            raise ValueError("the burst's records could not be copied")
        records = self.out / "lab" / os.path.basename(run_dir)
        classified = self.out / f"burst-{ring}-class.json"
        classified.write_text(output("jq", "-c", "-f", str(HERE / "capacity-classify.jq"),
                                     str(records / "capacity-step.json")), encoding="utf-8")
        done = subprocess.run([sys.executable, "-I", self.config["burst_judge"], str(records), str(classified),
                               ring, self.config["commit"]], capture_output=True, text=True, timeout=120,
                              check=False, stdin=subprocess.DEVNULL)
        decision = {0: "go", 10: "next"}.get(done.returncode, "stop")
        text = f"{decision}\njudge script {sha256(self.config['burst_judge'])}\n{done.stdout}{done.stderr}"
        (self.out / f"burst-{ring}-judge.txt").write_text(text, encoding="utf-8")
        say(f"burst with a ring of {ring} bytes: {decision}")
        put_in_lab(text, target)

    def clock(self, number, phase, run_dir, target):
        snapshot = self.directory / f"{number}-{phase}.json"
        if (number, phase) not in self.verdicts:
            snapshot.unlink(missing_ok=True)
            if clock_tool("snapshot", "--out", str(snapshot)) != 0:
                raise ValueError(f"no snapshot {phase} repetition {number}")
            good = phase == "before" or clock_tool(
                "judge", "--before", str(self.directory / f"{number}-before.json"), "--after", str(snapshot),
                "--json-out", str(self.directory / f"{number}-judge.json")) == 0
            self.verdicts[number, phase] = good
        answer = {"number": int(number), "phase": phase, "run_dir": run_dir, "utc": now(),
                  "verdict": "pass" if self.verdicts[number, phase] else "fail",
                  "snapshot_sha256": sha256(snapshot)}
        put_in_lab(json.dumps(answer), target)


class Series:
    """The lab's command in this terminal; what its output says about directories and requests."""

    def __init__(self, out, state, config):
        self.out, self.state = out, state
        self.answers = Answers(out, config)
        self.pending = b""

    def line(self, text):
        if match := PILOT_DIR.search(text):
            if LAB_RUN.match(match[1]):
                # The first series is the one that counts; the one after it goes without an answer.
                if self.state["series"] is None:
                    self.state["series"] = match[1]
                else:
                    self.state["also"].append(match[1])
        elif match := RUN_DIR.search(text):
            # Before the series: the bursts. During it the step logs name the run directories.
            if self.state["series"] is None and LAB_RUN.match(match[1]):
                self.state["also"].append(match[1])
        elif match := SERIES_EXIT.search(text):
            self.state["series_exit"] = int(match[1])
        elif match := BURST.search(text):
            ring, _, run_dir, target = match.groups()
            if LAB_RUN.match(run_dir) and target == f"{run_dir}/burst-judge.txt":
                self.answers.requests.put((self.answers.burst, ring, run_dir, target))
            return
        elif match := REQUEST.search(text):
            number, phase, _, run_dir, target = match.groups()
            if self.state["series"] is None or target != f"{self.state['series']}/clock/{number}-{phase}.json":
                return
            self.answers.requests.put((self.answers.clock, number, phase, run_dir, target))
            return
        else:
            return
        write_json(self.out / "state.json", self.state)

    def run(self, command):
        self.answers.directory.mkdir()
        self.answers.start()
        # Standard input stays the terminal: ssh reads the password itself.
        process = subprocess.Popen(["ssh", "-t", LAB, command], stdout=subprocess.PIPE)
        with open(self.out / "terminal.log", "wb") as log:
            while data := os.read(process.stdout.fileno(), 65536):
                os.write(sys.stdout.fileno(), data)
                log.write(data)
                log.flush()
                if b"[sudo] password" in data:
                    os.write(sys.stdout.fileno(), b"\a")
                *lines, self.pending = (self.pending + data).split(b"\n")
                for raw in lines:
                    self.line(raw.decode("utf-8", "replace").rstrip("\r"))
        self.answers.requests.put(None)
        self.answers.join()
        return process.wait()


def series_command(config, purpose):
    build = lab_path(config["build_dir"])
    pilot = (f"bash {LAB_PATH}/run-pilot.sh --confirm-host {LAB} --build-dir {build} "
             f"--clock-timeout-s {CLOCK_TIMEOUT_S}")
    series = f"{pilot} --purpose pilot"
    burst = after = ""
    if purpose == "rehearsal":
        series = f"{pilot} --purpose rehearsal --rounds 2 --seconds 10"
        burst = f"bash {LAB_PATH}/pilot-burst.sh --confirm-host {LAB} --build-dir {build} || exit 1; "
        after = (f'[ "$s" -ne 0 ] || {{ echo "[pilot-start] now a series without an answer; it must stop by itself '
                 f'after {2 * CLOCK_TIMEOUT_S} seconds"; {pilot} --purpose rehearsal --rounds 1 --seconds 10; '
                 f'echo "[pilot-start] series without an answer: exit $?"; }}; ')
    return (f"cd {lab_path(config['checkout'])} || exit 1; {burst}{series}; s=$?; "
            f'echo "[pilot-start] series exit $s"; {after}exit "$s"')


# --- afterwards ----------------------------------------------------------------------------------

def finish(config, out, state, final="pilot-final"):
    """Copy, check and evaluate with the program named final; each step again from the start when it is
    repeated."""
    if state["series"] is None:
        say("no series was started; the records of a burst, if one ran, are in lab/")
        return False
    # After a lost connection the driver may still be writing its summary, its last file.
    summaries = " ".join(shlex.quote(f"{path}/{name}") for path in (state["series"], *state["also"])
                         for end, name in SUMMARIES.items() if path.endswith(end))
    if not output(*SSH, f"end=$((SECONDS + {SUMMARY_WAIT_S})); for f in {summaries}; do until [ -s \"$f\" ]; do "
                        '[ "$SECONDS" -lt "$end" ] || exit 1; sleep 0.5; done; done; echo there',
                  timeout=SUMMARY_WAIT_S + 60):
        say("a series left no summary; its other files are copied as they are")
    say("reading the lab's toolchain again")
    same, detail = toolchain(config, out / "toolchain-after.json")
    done = subprocess.run([sys.executable, "-I", str(HERE / "toolchain-record.py"), "compare",
                           str(out / "toolchain-before.json"), str(out / "toolchain-after.json")],
                          capture_output=True, text=True, check=False)
    write_json(out / "toolchain-verdict.json", {"as_at_the_build": same, "unchanged": done.returncode == 0,
                                                "detail": detail[0], "utc": now()})
    say("writing the manifest in the lab")
    also = "".join(f" --also {shlex.quote(path)}" for path in state["also"])
    text = output(*SSH, f"python3 -I {lab_path(config['checkout'])}/{LAB_PATH}/pilot-records.py manifest "
                        f"--series {shlex.quote(state['series'])}{also}", timeout=1800)
    try:
        manifest = json.loads(text)
    except ValueError:
        say("NOT DONE: the lab's manifest could not be written")
        return False
    copies = out / "lab"
    root = os.path.dirname(state["series"])
    for name in manifest["directories"]:
        say(f"copying {name}")
        leave = [path.split("/", 1)[1] for path in manifest["not_listed"] if path.split("/", 1)[0] == name]
        if not copy_from_lab(f"{root}/{name}", copies, leave):
            say(f"NOT DONE: {name} could not be copied")
            return False
    series = copies / os.path.basename(state["series"])
    done = subprocess.run([sys.executable, "-I", str(HERE / "pilot-records.py"), "check", "--root", str(copies),
                           "--manifest", str(series / "MANIFEST.sha256")], capture_output=True, text=True, check=False)
    checked = json.loads(done.stdout) if done.stdout else {"verified": False}
    checked["verified"] = checked["verified"] and checked["manifest_sha256"] == manifest["manifest_sha256"]
    write_json(out / "transfer.json", {"schema": "agentforge.lab.pilot_transfer", "schema_version": "1.0",
                                       "lab": manifest, "mac": checked, "utc": now()})
    say(f"copy checked: {checked['verified']}, {manifest['files']} files")
    done = subprocess.run([sys.executable, "-I", str(HERE / f"{final}.py"), "--series", str(series),
                           "--mac", str(out), "--out", str(out / f"{final}.json")], check=False,
                          stdin=subprocess.DEVNULL)
    if done.returncode != 0:
        say("NOT DONE: the final record could not be written")
    names = sorted(path for path in out.rglob("*") if path.is_file() and copies not in path.parents
                   and path.name != "MANIFEST-mac.sha256")
    (out / "MANIFEST-mac.sha256").write_text(
        "".join(f"{sha256(path)}  {path.relative_to(out)}\n" for path in names), encoding="utf-8")
    return checked["verified"] and done.returncode == 0


def read_config(path):
    config = json.loads(pathlib.Path(path).expanduser().read_text(encoding="utf-8"))
    for name in ("digests", "toolchain", "out_root"):
        config[name] = os.path.expanduser(config[name])
    config["burst_judge"] = os.path.expanduser(config.get("burst_judge", ""))
    config["lab_checks"] = [os.path.expanduser(path) for path in config.get("lab_checks", [])]
    return config


def until_quiet(config, out, action):
    """Conditions and quiet time: (the running sampler, None), or (None, exit status)."""
    awake = subprocess.Popen(["caffeinate", "-dims", "-w", str(os.getpid())], stdin=subprocess.DEVNULL)
    conditions = Conditions(out / "conditions.json", action, config["commit"])
    check_conditions(config, out, conditions)
    if failed := conditions.failed():
        say("NOT STARTED. These conditions do not hold: " + ", ".join(failed))
        return None, 3
    if action == "check":
        say("every condition that can be checked at once holds")
        return None, 0
    conditions.check("sleep_prevented", "caffeinate runs" if awake.poll() is None else "caffeinate ended",
                     "caffeinate runs", awake.poll() is None)
    sampler = MacSampler(out / "host-mac.ndjson")
    sampler.start()
    if not wait_quiet(sampler, conditions) or conditions.failed():
        sampler.stop()
        say("NOT STARTED: " + ", ".join(conditions.failed()))
        return None, 3
    return sampler, None


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("action", choices=("check", "rehearsal", "pilot", "finish"))
    parser.add_argument("directory", nargs="?")
    parser.add_argument("--config", default="~/.agentforge/pilot-start.json")
    arguments = parser.parse_args()
    if (arguments.action == "finish") != (arguments.directory is not None):
        parser.error("finish, and only finish, takes the directory of the results")
    config = read_config(arguments.config)
    if arguments.action == "finish":
        out = pathlib.Path(arguments.directory).resolve()
        state = json.loads((out / "state.json").read_text(encoding="utf-8"))
        return 0 if finish(config, out, state) and state["series_exit"] == 0 else 1
    if arguments.action != "check" and not sys.stdin.isatty():
        parser.error("needs a terminal: the lab password is typed here")

    stamp = datetime.datetime.now(datetime.timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    out = pathlib.Path(config["out_root"]) / f"{stamp}-{arguments.action}"
    out.mkdir(mode=0o700, parents=True)
    say(f"results: {out}")
    if arguments.action == "rehearsal" and not os.path.isfile(config["burst_judge"]):
        parser.error("a rehearsal needs burst_judge in the configuration")
    sampler, code = until_quiet(config, out, arguments.action)
    if sampler is None:
        return code
    state = {"purpose": arguments.action, "started_utc": now(), "series": None, "series_exit": None, "also": []}
    write_json(out / "state.json", state)
    say("\a>>> NOW: when the line \"[sudo] password\" appears, type the lab password and press Enter. <<<")
    code = None
    try:
        code = Series(out, state, config).run(series_command(config, arguments.action))
    finally:
        sampler.stop()
        write_json(out / "state.json", {**state, "ended_utc": now(), "ssh_exit": code})
    say(f"the series ended with exit {state['series_exit']}")
    good = finish(config, out, state)
    say(f"results: {out}")
    say("DONE. The series completed; its records are copied and checked." if good and state["series_exit"] == 0
        else "The series or a step after it is not complete. Nothing was deleted; please leave it as it is.")
    return 0 if good and state["series_exit"] == 0 else 1


if __name__ == "__main__":
    sys.exit(main())
