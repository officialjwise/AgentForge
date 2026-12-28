#!/usr/bin/env python3
"""SIGKILL of the real forge-accessd at random points while it answers reads, on new vaults with
synthetic data.

    kill_reads.py --build-dir DIR --work-dir DIR --seed N [--vaults V] [--rounds R] [--readers N]
                  [--out FILE] [--stop-file FILE] [--keep-logs DIR] [--self-test custody|bytes]
    kill_reads.py --check-runs FILE

--build-dir is the native build directory (build/dev/native). --work-dir is an existing directory
outside every Git working tree; each vault is a new directory in it and is removed when it passed.
--keep-logs copies the output of both services into an existing directory before that.

A forge-ingestd runs beside it and takes batches all the time. In every round forge-accessd is
started on the vault of the round before and killed: in a quarter of the rounds while it verifies the
vault at its start, otherwise while readers ask for lists of evidence, each request signed by a
program of its own. Two of every three readers speak to the socket themselves and keep every byte that
arrives, one of them in small pieces with pauses, so that a kill can fall into the middle of a
document. The third sends its requests with "forge-accessd call", which passes on whole answers only.
In every third of those rounds a reader is killed first: the program with SIGKILL, and a direct reader
closes its socket at once and keeps what it had. What is checked:

  1. A reader that got a byte of a served answer has its attempt on record: "release_attempted" is in
     the custody ledger. The ledger is read as a file, without any program of the vault. A reply that
     did not arrive whole counts as served when it announced more than 4096 bytes: no refusal is as
     long and no list as short, which is checked with every whole answer.
  2. An attempt has one outcome at most, and one in the end, whoever recorded it.
  3. "release_completed" is on record only when a direct reader, if it lived, has every byte of the
     document. An answer with status 0 has "release_completed" on record. The status follows the
     document and the record. So it may be missing, but only to a request that met a kill: it was sent
     before the service was killed and its reply had not ended then. The same holds for exit status 1
     of "forge-accessd call", which then prints nothing. A caller that got nothing at all, or found
     nobody at the socket, either met a kill or came after it: the service drops nobody.
  4. No answer says that the vault could not be shown to be intact, although the other program
     writes to it all the time. After every start the service becomes ready.
  5. A request that is on record is never served again, also not by a new process.
  6. What was in the custody ledger stays there, at the same position with the same hash.
  7. After a kill no verification says "fail". At the end the vault verifies with "pass", with its
     objects and its custody.
  8. A batch for the other program is stored, or the collector is told to come back because the
     tenant's lock is held ("storage_unavailable", or "server_busy" for its HELLO). A start of
     forge-accessd holds that lock while it verifies. The same stream comes back with the same batch,
     as a collector does. Nothing of a batch that was turned away may be held, and it has to be
     taken within a minute. At the end the vault holds exactly the batches that were accepted, and at
     least one was stored beside the reads.
  9. forge-ingestd's own log gives the reason. Every "problem" in it is "lock_timeout", no tenant was
     blocked, no work failed, and it stopped as asked. The answer "storage_unavailable" alone would
     not say why.

This shows what survives the kill of a process. It shows nothing about a loss of power, where bytes
that were written and not flushed are gone.

--self-test checks the checks, and the expected exit status is 1. custody: after the first round with a
served answer the custody ledger is cut back to its state from before that round (check 1). bytes: the
status and the last byte of the document are cut from what a direct reader kept of a completed release
(check 3).

One JSON line for each round, each vault and the run, and one for each batch that was turned away, with
the client's report. The lines of a vault and of the run count the statuses, the served answers of
which a direct reader has a part only (answered_partly) and the completed releases whose status never
came to a direct reader (completed_without_status). Where one of the two is 0, that rule was not tried.

--check-runs reads the lines of --out and says whether they are the whole test: six runs with six
seeds, each of the full size and complete, all of one commit without uncommitted changes, no breach
and no stop among them, both of these counts above 0 over all six, and in each run at least one
request that was sent again. Exit 0 only then. The lines of a vault and of the run say how often each of the two answers came
and the longest time from the first try of a batch to its acceptance. Exit 1 at the first breach; that
vault stays for examination. Exit 2 when the stop file appeared; the run is then not complete. POSIX
only. It is not part of ctest: it takes minutes and kills processes it started.
"""
import argparse
import collections
import json
import pathlib
import random
import shutil
import socket
import subprocess
import sys
import tempfile
import threading
import time
import uuid

FULL = {"vaults": 4, "rounds": 25, "readers": 3}
RULES = ("answered_partly", "completed_without_status")


def check_runs(path):
    """What is missing in the lines of a file before they are the whole test."""
    rows = [json.loads(line) for line in pathlib.Path(path).read_text().splitlines()]
    runs = [row for row in rows if row["kind"] == "run"]
    missing = [f"a line says {row['kind']}: seed {row['seed']}" for row in rows
               if row["kind"] in ("breach", "stopped")]
    if len(runs) != 6 or len({run["seed"] for run in runs}) != 6:
        missing.append(f"six runs with six seeds, here are {[run['seed'] for run in runs]}")
    if len({run["commit"] for run in runs}) != 1 or not runs[0]["commit"]:
        missing.append("one commit for all runs")
    for run in runs:
        vaults = sum(row["kind"] == "vault" and row["seed"] == run["seed"] for row in rows)
        if any(run[name] < value for name, value in FULL.items()) or vaults != run["vaults"] or \
                run["kills"] != run["vaults"] * run["rounds"]:
            missing.append(f"seed {run['seed']} is not a complete run of the full size")
        if run["uncommitted_changes"]:
            missing.append(f"seed {run['seed']} ran with uncommitted changes")
        if not run["replayed"]:
            missing.append(f"seed {run['seed']} sent no request again")
    for rule in RULES:
        if not sum(run[rule] for run in runs):
            missing.append(f"{rule} is 0 over all runs, so that rule was not tried")
    counts = sorted({name for run in runs for name, value in run.items() if type(value) is int} -
                    {"seed", *FULL})
    print(json.dumps({"commit": runs[0]["commit"] if runs else None, "missing": missing,
                      "sums": {name: sum(run[name] for run in runs) for name in counts}}, indent=1))
    return missing


ap = argparse.ArgumentParser()
ap.add_argument("--build-dir")
ap.add_argument("--work-dir")
ap.add_argument("--seed", type=int)
ap.add_argument("--vaults", type=int, default=FULL["vaults"])
ap.add_argument("--rounds", type=int, default=FULL["rounds"])
ap.add_argument("--readers", type=int, default=FULL["readers"])
ap.add_argument("--batches", type=int, default=20, help="in the vault before the first round")
ap.add_argument("--records", type=int, default=20)
ap.add_argument("--out", default=None)
ap.add_argument("--stop-file", default=None)
ap.add_argument("--keep-logs", default=None)
ap.add_argument("--self-test", choices=("custody", "bytes"))
ap.add_argument("--check-runs", metavar="FILE")
a = ap.parse_args()
if a.check_runs:
    sys.exit(1 if check_runs(a.check_runs) else 0)
if None in (a.build_dir, a.work_dir, a.seed):
    ap.error("--build-dir, --work-dir and --seed are needed")

B = pathlib.Path(a.build_dir).resolve()
WORK = pathlib.Path(a.work_dir).resolve()
FE = B / "forge-forensics/cli/forge-evidence"
SV = B / "forge-forensics/server/forge-ingestd"
CL = B / "forge-forensics/server/forge-ingest-test-client"
AD = B / "forge-forensics/access-service/forge-accessd"
SIGN = B / "forge-forensics/access-service/forge-access-test-client"
PKI = B / "forge-sensor/tls/forge-dev-pki"
for program in (FE, SV, CL, AD, SIGN, PKI):
    if not program.is_file():
        sys.exit(f"not built: {program}")
for directory in (WORK, pathlib.Path(a.keep_logs or WORK)):
    if not directory.is_dir():
        sys.exit(f"no such directory: {directory}")
STOP = pathlib.Path(a.stop_file) if a.stop_file else None
REPO = pathlib.Path(__file__).resolve().parent
SERVICE = "svc_01j0000000e008000000000001"
# An attempt without an outcome is closed when it is older than this.
RELEASE_DEADLINE = 30
# A refusal is shorter than this and a list of evidence longer. Every whole answer is held against it.
SHORTEST_SERVED = 4096
KINDS = ("slow", "direct", "program")


def git(*words):
    done = subprocess.run(["git", "-C", str(REPO), *words], capture_output=True, text=True)
    return done.stdout.strip() if done.returncode == 0 else None


COMMIT, CHANGED = git("rev-parse", "HEAD"), git("status", "--porcelain")
rng = random.Random(a.seed)
out = open(a.out, "a") if a.out else sys.stdout


class Breach(Exception):
    pass


one_line_at_a_time = threading.Lock()


def note(**row):
    with one_line_at_a_time:
        out.write(json.dumps(row, sort_keys=True) + "\n")
        out.flush()


def run(*command, ok=(0,)):
    done = subprocess.run([str(c) for c in command], capture_output=True, text=True, timeout=300)
    if done.returncode not in ok:
        raise Breach(f"{command[0]} {command[1]} exit {done.returncode}: {done.stderr[:400]} "
                     f"{done.stdout[:1000]}")
    return done


def verdicts(work, what):
    done = run(FE, what, "verify", "--root", work / "vault", ok=(0, 3, 4))
    try:
        tenants = json.loads(done.stdout)["tenants"]
    except (ValueError, KeyError):
        raise Breach(f"{what} verify: no report, exit {done.returncode}: {done.stderr[:400]}")
    return [t.get("verdict") for t in tenants]


class Vault:
    """One vault with a case, the service that stores for it and a client that never stops."""

    def __init__(self):
        self.work = pathlib.Path(tempfile.mkdtemp(prefix="reads.", dir=WORK))
        work, root = self.work, ["--root", self.work / "vault"]
        (work / "run").mkdir(mode=0o700)
        run(PKI, "--out", work / "pki", "--collector", "col-1")
        run(FE, "vault", "init", *root, "--keystore", work / "keys", "--anchors", work / "anchors",
            "--accept-unsigned", "--allow-test-keys")
        self.tenant = json.loads(
            run(FE, "enroll", *root, "--tenant-new", "--collector", "col-1", "--certificate",
                work / "pki/collector-col-1.crt", "--reason", "a trial").stdout)["tenant_id"]
        key = run(SIGN, "public-key").stdout.strip()
        run(FE, "service", "enroll", *root, "--service", SERVICE, "--signing-key", key, "--test-keys",
            "--reason", "a trial")
        self.vault_id = json.loads((work / "vault/config/vault.json").read_text())["vault_id"]
        case = json.loads(run(FE, "case", "create", *root, "--tenant", self.tenant, "--purpose",
                              "incident_investigation", "--source", "col-1").stdout)
        (work / "scope.json").write_text(json.dumps(case["case_scope"]))
        port = work / "port"
        self.log = open(work / "ingestd.txt", "w")
        self.ingestd = subprocess.Popen(
            [str(SV), "--root", str(work / "vault"), "--tls-dir", str(work / "pki"), "--port-file",
             str(port)], stdout=self.log, stderr=self.log)
        started.append(self.ingestd)
        end = time.monotonic() + 60
        while not (port.exists() and port.stat().st_size):
            if self.ingestd.poll() is not None or time.monotonic() > end:
                raise Breach("the ingestion service did not start")
            time.sleep(0.01)
        self.address = f"127.0.0.1:{port.read_text().strip()}"
        self.epoch, self.stored = 0, 0
        self.batches_turned_away, self.hellos_turned_away, self.longest_wait = 0, 0, 0.0
        self.store(a.batches)
        self.storing = True
        self.trouble = None
        self.filler = threading.Thread(target=self.fill, daemon=True)
        self.filler.start()

    def store(self, batches):
        """Stores in a stream of its own. A single batch that is told to come back does so."""
        self.epoch += 1
        nonce, began = uuid.uuid4().hex, time.monotonic()
        while True:
            sent = run(CL, "--connect", self.address, "--tls-dir", self.work / "pki", "--collector",
                       "col-1", "--epoch", self.epoch, "--nonce", nonce, "--batches", batches,
                       "--records", a.records, "--window", 1, ok=(0, 5))
            report = json.loads(sent.stdout)
            if report["held_before"] not in (None, "0"):
                raise Breach(f"a batch that was turned away is held: {report}")
            if sent.returncode == 0 and int(report["accepted"]) == batches:
                self.stored += batches
                if batches == 1:
                    self.longest_wait = max(self.longest_wait, time.monotonic() - began)
                return
            nothing_taken = report["accepted"] == "0" and report["duplicate"] == "0"
            batch = report["rejected"] == {"storage_unavailable": "1"} and not report["failure"]
            hello = not report["rejected"] and "server_busy" in (report["failure"] or "")
            waited = time.monotonic() - began
            if batches != 1 or not nothing_taken or not (batch or hello) or waited > 60:
                raise Breach(f"after {waited:.1f} s the ingestion service answered {report}")
            self.batches_turned_away += batch
            self.hellos_turned_away += hello
            note(kind="turned_away", seed=a.seed, waited_s=round(waited, 3), report=report)
            time.sleep(0.2)

    def fill(self):
        while self.storing:
            try:
                self.store(1)
            except Exception as breach:  # Any other end of this thread would go unnoticed.
                self.trouble = repr(breach)
                return
            time.sleep(0.2)

    def stop_storing(self):
        self.storing = False
        self.filler.join()
        if self.ingestd.poll() is None:
            self.ingestd.terminate()
            if self.ingestd.wait(timeout=60) != 0:
                raise Breach(f"the ingestion service ended with {self.ingestd.returncode}")
        if self.trouble:
            raise Breach(self.trouble)

    def log_of_the_other_program(self):
        """Check 9. Gives how often each event is in the log."""
        usual = {"serving", "session_ended", "problem", "problem_over", "tenant_recovered", "stopped"}
        events = {}
        for line in (self.work / "ingestd.txt").read_text().splitlines():
            entry = json.loads(line)
            name, error = entry["event"], entry["details"].get("error")
            held = isinstance(error, dict) and error.get("code") == "lock_timeout"
            if name not in usual or name == "problem" and not held:
                raise Breach(f"the ingestion service says: {line[:600]}")
            events[name] = events.get(name, 0) + 1
        if events.get("serving") != 1 or events.get("stopped") != 1:
            raise Breach(f"the log of the ingestion service is not complete: {events}")
        return events

    def custody(self):
        """{position: (hash, body)} of the custody ledger as files. The kill, or a program that
        writes right now, may leave an unfinished line at the end of the last file."""
        found = {}
        segments = sorted((self.work / "vault/tenants" / self.tenant).glob("custody/segment-*.jsonl"))
        if not segments:
            raise Breach("no custody ledger where one is expected")
        for segment in segments:
            lines = segment.read_bytes().split(b"\n")
            for number, line in enumerate(lines):
                if not line:
                    continue
                try:
                    entry = json.loads(line)
                    found[int(entry["position"])] = (entry["entry_hash"], entry["body"])
                except (ValueError, KeyError, TypeError):
                    if segment is not segments[-1] or number != len(lines) - 1:
                        raise Breach(f"{segment.name} line {number + 1} cannot be read")
        return found


class Asked:
    """One request and what became of it. `kept` is what arrived: at a direct reader the bytes of the
    socket, otherwise what the program printed. settle() turns it into facts and drops it."""

    def __init__(self, document, kind="program"):
        self.document, self.kind = document, kind
        self.access_id = json.loads(document)["request"]["access_id"]
        self.kept, self.status, self.killed = b"", None, False
        self.sent_at, self.ended_at = None, None
        self.met_a_kill, self.after_a_kill, self.after_ready = False, False, False
        self.announced, self.length, self.whole, self.served, self.error = None, 0, False, False, None

    def direct(self):
        return self.kind != "program"

    def ended(self):
        """Has everything of the reply arrived, its status included? For a direct reader."""
        return len(self.kept) > 8 and len(self.kept) > 8 + int.from_bytes(self.kept[4:8], "big")

    def settle(self, killed_between=None):
        document = self.kept
        if self.direct():
            if self.kept[:4] != b"AFR1"[:len(self.kept)]:
                raise Breach(f"{self.access_id} got what is no reply: {self.kept[:40]!r}")
            document = b""
            if len(self.kept) >= 8:
                self.announced = int.from_bytes(self.kept[4:8], "big")
                document = self.kept[8:8 + self.announced]
                if self.ended():
                    self.status = self.kept[8 + self.announced]
        self.length = len(document)
        try:
            answer = json.loads(document) if document.endswith(b"\n") else None
        except ValueError:
            answer = None
        self.whole = answer is not None and self.announced in (None, self.length)
        if self.whole:
            self.served = answer["status"] == "served"
            self.error = (answer.get("error") or {}).get("code")
            if self.served != (self.length > SHORTEST_SERVED):
                raise Breach(f"the script cannot tell a refusal by its length: {self.facts()}")
        else:
            # One byte is enough. The header alone is none of the document. A program that was killed
            # may have printed a part, and nothing says how long the whole was.
            announced = self.length if self.announced is None else self.announced
            self.served = self.length > 0 and (announced > SHORTEST_SERVED or b'"evd_' in document)
        if killed_between is not None and self.sent_at is not None:
            before, after = killed_between
            self.after_a_kill = self.sent_at >= after
            self.met_a_kill = not self.after_a_kill and self.ended_at > before
        self.kept = b""

    def facts(self):
        return (f"{self.access_id}, reader {self.kind}, status {self.status}, {self.length} bytes of "
                f"{self.announced} announced, whole {self.whole}, error {self.error}, "
                f"reader killed {self.killed}, met a kill {self.met_a_kill}, "
                f"came after it {self.after_a_kill}")


class Reader(threading.Thread):
    """Signs and sends one request after another until it is told to stop."""

    def __init__(self, vault, kind):
        super().__init__(daemon=True)
        self.vault, self.kind = vault, kind
        self.asked, self.calling, self.stopping = [], None, False
        self.trouble = None
        self.lock = threading.Lock()

    def run(self):
        try:
            while not self.stopping:
                asked = Asked(sign(self.vault), self.kind)
                self.asked.append(asked)
                (ask if self.kind == "program" else ask_directly)(self.vault, asked, self)
        except Exception as breach:  # As in Vault.fill().
            self.trouble = repr(breach)

    def kill(self):
        with self.lock:
            if self.calling is None:
                return False
            channel, asked = self.calling
            if self.kind == "program":
                if channel.poll() is not None:
                    return False
                asked.killed = True
                channel.kill()
                return True
            asked.killed = True
            try:
                channel.shutdown(socket.SHUT_RDWR)  # Its own thread closes it, which wakes up now.
            except OSError:
                pass  # It was not connected yet.
            return True


def sign(vault):
    query = json.dumps({"limit": 100, "cursor": None, "source_ids": None, "event_types": None,
                        "ingest_from_utc": None, "ingest_until_utc": None})
    done = subprocess.run([str(SIGN), "request", "--vault-id", vault.vault_id, "--service", SERVICE,
                           "--scope-file", str(vault.work / "scope.json"), "--operation",
                           "evidence.list", "--query", query], capture_output=True, text=True,
                          timeout=60)
    if done.returncode != 0:
        raise Breach(f"signing: {done.stderr[:300]}")
    return done.stdout


def ask(vault, asked, reader=None):
    asked.sent_at = time.monotonic()
    process = subprocess.Popen([str(AD), "call", "--socket", str(vault.work / "run/a.sock")],
                               stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    if reader is not None:
        with reader.lock:
            reader.calling = (process, asked)
    try:
        asked.kept, _ = process.communicate(asked.document.encode(), timeout=60)
    except BrokenPipeError:
        asked.kept = process.stdout.read()
    asked.status = process.wait()
    asked.ended_at = time.monotonic()
    return asked


def ask_directly(vault, asked, reader):
    """The frame of forge-accessd (access_frame.hpp), without its client: "AFA1", the kind 1, the
    length in four bytes, the document. The reply: "AFR1", the length, the document, the status."""
    document = asked.document.encode()
    line = socket.socket(socket.AF_UNIX)
    line.settimeout(60)
    with reader.lock:
        reader.calling = (line, asked)
    asked.sent_at = time.monotonic()
    try:
        line.connect(str(vault.work / "run/a.sock"))
        line.sendall(b"AFA1\x01" + len(document).to_bytes(4, "big") + document)
        while not asked.killed and not asked.ended():
            piece = line.recv(4096 if asked.kind == "slow" else 65536)
            if not piece:
                break
            asked.kept += piece
            if asked.kind == "slow":
                time.sleep(0.001)
    except (ConnectionError, FileNotFoundError):
        pass  # The service is gone. What arrived before is kept.
    except OSError:
        if not asked.killed:
            raise
    finally:
        with reader.lock:
            reader.calling = None
            line.close()
        asked.ended_at = time.monotonic()


def start(vault):
    log = open(vault.work / "accessd.txt", "a")
    began = time.monotonic()
    service = subprocess.Popen([str(AD), "serve", "--root", str(vault.work / "vault"), "--socket",
                                str(vault.work / "run/a.sock")], stdout=log, stderr=log)
    started.append(service)
    return service, began


def wait_until_ready(vault, service):
    end = time.monotonic() + 60
    while time.monotonic() < end:
        if service.poll() is not None:
            raise Breach(f"the access service ended by itself with {service.returncode}")
        state = subprocess.run([str(AD), "status", "--socket", str(vault.work / "run/a.sock")],
                               capture_output=True, text=True, timeout=60)
        if state.returncode == 0:
            tenants = {t["tenant_id"]: t["state"] for t in json.loads(state.stdout)["tenants"]}
            if tenants.get(vault.tenant) == "ready":
                return
            if tenants.get(vault.tenant) == "refusing":
                raise Breach(f"the tenant is refused: {state.stdout.strip()[:400]}")
        time.sleep(0.01)
    raise Breach("the access service did not become ready")


def phases_of(custody):
    found = {}
    for position in sorted(custody):
        body = custody[position][1]
        if body.get("action") == "access":
            found.setdefault(body["access"]["access_id"], []).append(body["phase"])
    return found


def check(vault, asked, known, last=False):
    """Checks 1 to 3 and 6 for every request of this vault so far."""
    custody = vault.custody()
    for position, digest in known.items():
        if custody.get(position, (None,))[0] != digest:
            raise Breach(f"the custody record at {position} was {digest}, now "
                         f"{custody.get(position, (None,))[0]}")
    known.update({position: record[0] for position, record in custody.items()})
    phases = phases_of(custody)
    for one in asked:
        found = phases.get(one.access_id, [])
        outcomes = [phase for phase in found if phase != "release_attempted"]
        if one.served and "release_attempted" not in found:
            raise Breach(f"evidence left and no attempt is on record: {one.facts()}")
        if found.count("release_attempted") > 1 or len(outcomes) > 1:
            raise Breach(f"{one.access_id} has {found}")
        if outcomes and found[0] != "release_attempted" and found != ["release_refused"]:
            raise Breach(f"{one.access_id} has an outcome before its attempt: {found}")
        completed, lived = "release_completed" in outcomes, not one.killed
        if completed and lived and one.direct() and not one.whole:
            absent = "all" if one.announced is None else one.announced - one.length
            raise Breach(f"completed, and {absent} bytes of the document are missing at a direct "
                         f"reader that lived: {one.facts()}")
        if completed and lived and not one.whole and not (one.status == 1 and one.met_a_kill):
            raise Breach(f"completed, and the program passed no document on: {one.facts()}")
        if not one.direct() and one.status in (1, 2) and one.length:
            raise Breach(f"the program printed something and ended with {one.status}: {one.facts()}")
        no_status = one.status is None if one.direct() else one.status in (1, 2)
        nothing = not one.length and one.status != 1  # A connection was not made, or gave nothing.
        if no_status and lived and not one.met_a_kill and not (nothing and one.after_a_kill):
            raise Breach(f"no status, and the service was not killed meanwhile: {one.facts()}")
        if one.status == 0 and outcomes != ["release_completed"]:
            raise Breach(f"answered with 0, on record is {found}: {one.facts()}")
        if last and found and not outcomes:
            raise Breach(f"{one.access_id} has no outcome in the end")
        if one.error == "vault_unverified" and one.after_ready:
            raise Breach(f"told that the vault could not be shown intact: {one.facts()}")
    return phases


def end_of(service):
    if service is not None and service.poll() is None:
        service.kill()
        service.wait()


total = {"kills": 0, "while_verifying": 0, "while_reading": 0, "readers_killed": 0, "asked": 0,
         "answered_whole": 0, "answered_partly": 0, "without_an_answer": 0, "replayed": 0,
         "asked_directly": 0, "completed_without_status": 0, "completed_and_nothing_printed": 0,
         "attempts": 0, "completed": 0, "closed_as_not_known": 0, "failed": 0, "refused": 0,
         "stored_meanwhile": 0, "batches_turned_away": 0, "hellos_turned_away": 0}
longest_wait = 0.0
statuses = {}
began_all = time.time()
for index in range(a.vaults):
    vault, started = None, []  # started: every service of this vault, also when Vault() fails.
    try:
        vault = Vault()
        asked, known, start_time, cut = [], {}, 0.3, not a.self_test
        for number in range(a.rounds):
            if STOP is not None and STOP.exists():
                vault.stop_storing()
                total.update(kind="stopped", seed=a.seed, vault=index, round=number, commit=COMMIT,
                             uncommitted_changes=bool(CHANGED), seconds=round(time.time() - began_all))
                note(**total)
                shutil.rmtree(vault.work)
                sys.exit(2)
            if vault.trouble:
                raise Breach(vault.trouble)
            row = dict(kind="round", seed=a.seed, vault=index, round=number)
            custody_before = {p: p.stat().st_size for p in
                              (vault.work / "vault/tenants" / vault.tenant / "custody").iterdir()}
            service, began = start(vault)
            fresh = []
            if rng.random() < 0.25:
                wait = rng.uniform(0, start_time * 1.1)
                time.sleep(wait)
                service.kill()
                service.wait()
                row.update(phase="verifying", wait_ms=round(wait * 1000, 1))
                total["while_verifying"] += 1
            else:
                wait_until_ready(vault, service)
                start_time = time.monotonic() - began
                # A request that a process before this one has on record is not served again.
                old = [one for one in asked[-20:] if one.served]
                if old:
                    again = ask(vault, Asked(rng.choice(old).document))
                    again.settle()
                    if again.served or again.error not in ("request_replayed", "request_expired"):
                        raise Breach(f"it was sent again: {again.facts()}")
                    total["replayed"] += again.error == "request_replayed"
                readers = [Reader(vault, KINDS[number % len(KINDS)]) for number in range(a.readers)]
                for reader in readers:
                    reader.start()
                wait = rng.uniform(0, 1.0)
                if rng.random() < 1 / 3:
                    time.sleep(wait / 2)
                    total["readers_killed"] += rng.choice(readers).kill()
                    time.sleep(wait / 2)
                else:
                    time.sleep(wait)
                kill_began = time.monotonic()
                service.kill()
                service.wait()
                killed_between = (kill_began, time.monotonic())
                for reader in readers:
                    reader.stopping = True
                for reader in readers:
                    reader.join()
                    if reader.trouble:
                        raise Breach(f"a reader: {reader.trouble}")
                    fresh += reader.asked
                if a.self_test == "bytes" and not cut:
                    # The self-test: a direct reader that lived loses the end of a completed release.
                    ledger = phases_of(vault.custody())
                    for one in fresh:
                        if one.direct() and one.ended() and one.kept[-1] == 0 and not one.killed and \
                                "release_completed" in ledger.get(one.access_id, []):
                            one.kept, cut = one.kept[:-2], True
                            row.update(self_test=f"two bytes cut from {one.access_id}")
                            break
                for one in fresh:
                    one.settle(killed_between)
                    one.after_ready = True
                row.update(phase="reading", wait_ms=round(wait * 1000, 1), asked=len(fresh),
                           whole=sum(one.whole for one in fresh),
                           partly=sum(one.served and not one.whole for one in fresh))
                total["while_reading"] += 1
            asked += fresh
            total["kills"] += 1
            if a.self_test == "custody" and not cut and any(one.served for one in fresh):
                # The self-test: the records of this round disappear.
                for path, size in custody_before.items():
                    with open(path, "r+b") as file:
                        file.truncate(size)
                cut = True
                row.update(self_test="the custody ledger was cut back to before this round")
            check(vault, asked, known)
            found = verdicts(vault.work, "custody") if rng.random() < 0.3 else []
            row["verdicts"] = found
            if any(v not in ("pass", "incomplete") for v in found):
                raise Breach(f"verification after the kill: {found}")
            note(**row)
        # The last service is not killed. It closes what the killed ones left, once.
        service, _ = start(vault)
        wait_until_ready(vault, service)
        one = ask(vault, Asked(sign(vault)))
        one.settle()
        one.after_ready = True
        asked.append(one)
        if one.status != 0:
            raise Breach(f"the last service did not serve: {one.facts()}")
        time.sleep(RELEASE_DEADLINE + 5)
        service.terminate()
        if service.wait(timeout=60) != 0:
            raise Breach(f"the access service ended with {service.returncode}")
        before = a.batches
        vault.stop_storing()
        events = vault.log_of_the_other_program()
        if vault.stored == before:
            raise Breach("no batch was stored beside the reads")
        phases = check(vault, asked, known, last=True)
        ledger, custody = verdicts(vault.work, "ledger"), verdicts(vault.work, "custody")
        if set(ledger) != {"pass"} or set(custody) != {"pass"}:
            raise Breach(f"at the end: {ledger} {custody}")
        evidence = json.loads(run(FE, "vault", "status", "--root", vault.work / "vault").stdout)[
            "tenants"][0]["evidence"]
        if evidence["batches"] != str(vault.stored):
            raise Breach(f"the vault holds {evidence}, stored were {vault.stored}")
        every = [phase for one in asked for phase in phases.get(one.access_id, [])]
        ended = [one for one in asked if "release_completed" in phases.get(one.access_id, [])]
        counts = dict(asked=len(asked), asked_directly=sum(one.direct() for one in asked),
                      answered_whole=sum(one.whole for one in asked),
                      answered_partly=sum(one.served and not one.whole for one in asked),
                      without_an_answer=sum(not one.length for one in asked),
                      completed_without_status=sum(one.direct() and one.status is None and
                                                   not one.killed for one in ended),
                      completed_and_nothing_printed=sum(not one.direct() and one.status == 1
                                                        for one in ended),
                      attempts=every.count("release_attempted"),
                      completed=every.count("release_completed"),
                      closed_as_not_known=every.count("outcome_indeterminate"),
                      failed=every.count("release_failed"), refused=every.count("release_refused"),
                      stored_meanwhile=vault.stored - before,
                      batches_turned_away=vault.batches_turned_away,
                      hellos_turned_away=vault.hellos_turned_away)
        for name, value in counts.items():
            total[name] += value
        seen = collections.Counter(f"{one.kind} {one.status}" for one in asked)
        for name, value in seen.items():
            statuses[name] = statuses.get(name, 0) + value
        longest_wait = max(longest_wait, vault.longest_wait)
        note(kind="vault", seed=a.seed, vault=index, longest_wait_s=round(vault.longest_wait, 3),
             ingestd_log=events, statuses=seen, **counts)
    except Exception as breach:
        # The reason goes out first. A mistake in what follows can then not hide it, and the threads
        # are daemons, so none of them can keep this program alive.
        note(kind="breach", seed=a.seed, vault=index, what=repr(breach),
             kept=str(vault.work) if vault else None, commit=COMMIT)
        print("BREACH", repr(breach), "kept", vault.work if vault else None, file=sys.stderr,
              flush=True)
        if vault is not None:
            vault.storing = False
        for service in started:
            end_of(service)
        sys.exit(1)
    if a.keep_logs:
        for name in ("ingestd.txt", "accessd.txt"):
            shutil.copy(vault.work / name, pathlib.Path(a.keep_logs) / f"{a.seed}-{index}-{name}")
    shutil.rmtree(vault.work)
total.update(kind="run", seed=a.seed, vaults=a.vaults, rounds=a.rounds, readers=a.readers,
             longest_wait_s=round(longest_wait, 3), statuses=statuses,
             commit=COMMIT, uncommitted_changes=bool(CHANGED), seconds=round(time.time() - began_all))
note(**total)
