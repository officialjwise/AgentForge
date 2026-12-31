#!/usr/bin/env python3
"""Tests of event-file.py: compression, the named pipe, the watch over the free space, the copy's check
and the removal, with planted faults. Files of the test only. Run: event-file.test.py [CLASS ...]"""

import gzip
import hashlib
import json
import os
import pathlib
import shutil
import signal
import subprocess
import sys
import tempfile
import time
import unittest

HERE = pathlib.Path(__file__).resolve().parent
PROGRAM = HERE / "event-file.py"
NAME = "20260101T000000Z-file-net-capacity"
WRITER = """
import json, os, sys, time
rule, target, report, lines = sys.argv[1], sys.argv[2], sys.argv[3], int(sys.argv[4])
if rule == "never_opens":
    sys.exit(4)
if rule == "hangs":
    time.sleep(60)
text = "".join(json.dumps({"cgroup_id": "11", "sequence": str(n + 1)}) + chr(10) for n in range(lines))
if rule == "plain_file":
    os.unlink(target + ".tmp")
with open(target + ".tmp", "w") as out:
    if rule == "slow":
        for _ in range(600):
            out.write(text); out.flush(); time.sleep(0.1)
    out.write(text[:-5] if rule == "cut" else text)
    if rule == "dies":
        out.flush(); os._exit(7)
os.rename(target + ".tmp", target)
if rule != "no_report":
    json.dump({"records": {"events": lines + (rule == "wrong_count")}}, open(report, "w"))
"""

# Runs event-file.py and changes the compressed file after it was written and before it is read back.
DAMAGE = """
import gzip, importlib.util, sys
program, rule = sys.argv[1], sys.argv[2]
sys.argv = [program, *sys.argv[3:]]
spec = importlib.util.spec_from_file_location("event_file", program)
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)
real = module.content_figures
def damaged(path, limits=None):
    data = open(path, "rb").read()
    if rule == "start":  # the stream itself is no longer valid, which Python reports as zlib.error
        data = data[:10] + bytes([data[10] ^ 1]) + data[11:]
    elif rule == "byte":
        data = data[:100] + bytes([data[100] ^ 1]) + data[101:]
    elif rule == "end":
        data = data[:-8] + bytes([data[-8] ^ 1]) + data[-7:]
    elif rule == "short":
        data = data[:-30]
    else:
        data = gzip.compress(gzip.decompress(data).replace(b"11", b"12", 1))
    open(path, "wb").write(data)
    return real(path, limits)
module.content_figures = damaged
sys.exit(module.main())
"""


def digest(data):
    return hashlib.sha256(data).hexdigest()


def content(lines=2000):
    return "".join(json.dumps({"schema": "s", "operation": "open", "cgroup_id": "11", "sequence": str(n + 1)}) + "\n"
                   for n in range(lines)).encode()


class Case(unittest.TestCase):
    def setUp(self):
        self.root = pathlib.Path(os.path.realpath(tempfile.mkdtemp(prefix="event-file-test.")))
        self.addCleanup(shutil.rmtree, self.root)
        self.run_dir = self.root / NAME
        self.run_dir.mkdir()

    def call(self, *arguments, env=None):
        return subprocess.run([sys.executable, "-I", str(PROGRAM), *map(str, arguments)], capture_output=True,
                              text=True, check=False, timeout=60, env=env)

    def read(self, name):
        return json.loads((self.run_dir / name).read_text())

    def names(self):
        return sorted(path.name for path in self.run_dir.iterdir())

    def pack(self, data=None):
        (self.run_dir / "events.ndjson").write_bytes(content() if data is None else data)
        return self.call("pack", "--run-dir", self.run_dir)


class Pack(Case):
    def test_good(self):
        done = self.pack()
        self.assertEqual(done.returncode, 0, done.stderr)
        record, data = self.read("event-file.json"), content()
        self.assertEqual((record["complete"], record["lines"], record["bytes"], record["sha256"]),
                         (True, 2000, len(data), digest(data)))
        packed = (self.run_dir / "events.ndjson.gz").read_bytes()
        self.assertEqual(digest(gzip.decompress(packed)), digest(data))
        self.assertEqual((record["gz_bytes"], record["gz_sha256"]), (len(packed), digest(packed)))
        self.assertEqual(digest((self.run_dir / "events.ndjson").read_bytes()), digest(data), "the original stays")
        self.assertEqual((self.run_dir / "events.ndjson.gz").stat().st_mode & 0o777, 0o600)

    def failed(self, done, code, text):
        self.assertEqual(done.returncode, code, done.stderr)
        self.assertIn(text, done.stderr)
        self.assertNotIn("events.ndjson.gz", self.names())
        self.assertNotIn("events.ndjson.gz.tmp", self.names())
        self.assertIs(self.read("event-file.json")["complete"], False)

    def test_cut_off_line(self):
        self.failed(self.pack(content()[:-5]), 1, "the last line is cut off")
        self.assertIn("events.ndjson", self.names())

    def test_missing_file(self):
        self.failed(self.call("pack", "--run-dir", self.run_dir), 1, "No such file")

    def test_link(self):
        (self.root / "elsewhere").write_bytes(content())
        (self.run_dir / "events.ndjson").symlink_to(self.root / "elsewhere")
        self.failed(self.call("pack", "--run-dir", self.run_dir), 1, "")

    def test_low_space(self):
        (self.run_dir / "space.low").write_text("{}\n")
        self.failed(self.pack(), 3, "the free space fell below the minimum")
        self.assertIn("events.ndjson", self.names())

    def test_damaged_before_the_readback(self):
        """The disk gives back something else than was written: the program is the real one, only its file changes."""
        for rule in ("start", "byte", "end", "short", "content"):
            with self.subTest(rule=rule):
                shutil.rmtree(self.run_dir)
                self.run_dir.mkdir()
                (self.run_dir / "events.ndjson").write_bytes(content())
                done = subprocess.run([sys.executable, "-I", "-c", DAMAGE, str(PROGRAM), rule, "pack", "--run-dir",
                                       str(self.run_dir)], capture_output=True, text=True, check=False, timeout=60)
                self.failed(done, 1, "does not give the content back" if rule == "content" else "event-file: pack: ")
                self.assertEqual((self.run_dir / "events.ndjson").read_bytes(), content(), "the original stays")

    def test_second_call_changes_nothing(self):
        self.pack()
        before = {name: digest((self.run_dir / name).read_bytes()) for name in self.names()}
        self.assertEqual(self.call("pack", "--run-dir", self.run_dir).returncode, 1)
        self.assertEqual({name: digest((self.run_dir / name).read_bytes()) for name in self.names()}, before)

    def test_need(self):
        self.assertEqual(self.call("need", "--opens", 6_000_000).stdout, "8009217728\n")


class Export(Case):
    def export(self, rule="", limit=30, lines=2000):
        return self.call("export", "--run-dir", self.run_dir, "--report", self.root / "report.json", "--limit-s", limit,
                         "--", sys.executable, "-I", "-c", WRITER, rule, self.run_dir / "events.ndjson",
                         self.root / "report.json", lines)

    def test_good(self):
        for lines in (0, 2000, 60000):  # nothing, less than a pipe holds, more than a pipe holds
            with self.subTest(lines=lines):
                shutil.rmtree(self.run_dir)
                self.run_dir.mkdir()
                done = self.export(lines=lines)
                self.assertEqual(done.returncode, 0, done.stderr)
                record = self.read("event-file.json")
                self.assertEqual((record["complete"], record["command_exit"], record["lines"]), (True, 0, lines))
                self.assertEqual(digest(gzip.decompress((self.run_dir / "events.ndjson.gz").read_bytes())),
                                 record["sha256"])
                self.assertEqual(self.names(), ["event-file.json", "events.ndjson.gz"], "no pipe is left")

    def test_faults(self):
        for rule, code, text in (("never_opens", 1, "ended with 4"), ("dies", 1, "ended with 7"),
                                 ("cut", 1, "the last line is cut off"), ("wrong_count", 1, "says 2001"),
                                 ("no_report", 1, "says nothing"), ("hangs", 1, "not done within 1.0 s"),
                                 ("plain_file", 1, "did not write into the pipe")):
            with self.subTest(rule=rule):
                shutil.rmtree(self.run_dir)
                self.run_dir.mkdir()
                (self.root / "report.json").unlink(missing_ok=True)
                done = self.export(rule, limit=1 if rule == "hangs" else 30)
                self.assertEqual(done.returncode, code, done.stderr)
                self.assertIn(text, done.stderr)
                self.assertIs(self.read("event-file.json")["complete"], False)
                self.assertNotIn("events.ndjson.gz", self.names())
                self.assertFalse([path for path in self.run_dir.iterdir() if path.is_fifo()])

    def test_low_space_ends_the_program(self):
        child = subprocess.Popen(
            [sys.executable, "-I", str(PROGRAM), "export", "--run-dir", str(self.run_dir), "--report",
             str(self.root / "report.json"), "--", sys.executable, "-I", "-c", WRITER, "slow",
             str(self.run_dir / "events.ndjson"), str(self.root / "report.json"), "100"], stderr=subprocess.DEVNULL)
        time.sleep(1)
        (self.run_dir / "space.low").write_text("{}\n")
        self.assertEqual(child.wait(20), 3)
        self.assertEqual(self.names(), ["event-file.json", "space.low"])
        self.assertEqual(self.read("event-file.json")["command_exit"], -signal.SIGTERM)

    def test_a_stop_takes_the_pipe_away(self):
        child = subprocess.Popen(
            [sys.executable, "-I", str(PROGRAM), "export", "--run-dir", str(self.run_dir), "--report",
             str(self.root / "report.json"), "--", sys.executable, "-I", "-c", WRITER, "slow",
             str(self.run_dir / "events.ndjson"), str(self.root / "report.json"), "100"], stderr=subprocess.DEVNULL)
        time.sleep(1)
        child.send_signal(signal.SIGHUP)
        self.assertEqual(child.wait(20), 128 + signal.SIGHUP)
        self.assertEqual(self.names(), [])


    def test_a_killed_reader_ends_the_program(self):
        """Nothing of this program runs after SIGKILL: the writer ends at its next write, there is no record."""
        child = subprocess.Popen(
            [sys.executable, "-I", str(PROGRAM), "export", "--run-dir", str(self.run_dir), "--report",
             str(self.root / "report.json"), "--", sys.executable, "-I", "-c", WRITER, "slow",
             str(self.run_dir / "events.ndjson"), str(self.root / "report.json"), "100"],
            stderr=subprocess.PIPE)
        time.sleep(1)
        child.kill()
        # The writer holds the other end of this pipe until it has ended.
        self.assertIn(b"BrokenPipeError", child.communicate(timeout=20)[1])
        self.assertNotIn("event-file.json", self.names())
        self.assertNotIn("events.ndjson.gz", self.names())


class Scan(Case):
    def scan(self, *arguments):
        done = self.call("scan", "--run-dir", self.run_dir, "--workload-cgroup", "11", "--control-cgroup", "22",
                         "--forbid", "marker-a", "--forbid", "marker-b", *arguments)
        self.assertEqual(done.returncode, 0, done.stderr)
        return self.read("event-scan.json")

    def changed(self, **values):
        lines = [json.loads(line) for line in content().splitlines()]
        for number, change in values.pop("at").items():
            lines[number].update(change)
        return "".join(json.dumps(line) + "\n" for line in lines).encode()

    def test_good(self):
        self.pack()
        scan = self.scan()
        self.assertIs(scan["as_recorded"], True)
        self.assertEqual((scan["source"], scan["lines"], scan["malformed_lines"], scan["lines_without_cgroup"],
                          scan["lines_with_forbidden_text"], scan["events_from_control_cgroup"],
                          scan["events_outside_workload_cgroup"], scan["events_by_kind"]),
                         ("events.ndjson.gz", 2000, 0, 0, 0, 0, 0, {"s open": 2000}))
        self.assertEqual(scan["sequence"], {"first": 1, "last": 2000, "missing": 0, "not_increasing": 0,
                                            "without_number": 0})

    def test_found(self):
        self.pack(self.changed(at={5: {"cgroup_id": "22"}, 6: {"cgroup_id": "33"}, 7: {"path": "x marker-b"},
                                   10: {"sequence": "9"}, 20: {"sequence": "25"}}))
        scan = self.scan()
        self.assertEqual((scan["events_from_control_cgroup"], scan["events_outside_workload_cgroup"],
                          scan["lines_with_forbidden_text"]), (1, 2, 1))
        self.assertEqual((scan["sequence"]["missing"], scan["sequence"]["not_increasing"]), (5, 5))

    def test_unknown_is_not_zero(self):
        self.pack(content() + b"not json\n")
        scan = self.scan()
        self.assertEqual((scan["malformed_lines"], scan["events_outside_workload_cgroup"]), (1, None))
        shutil.rmtree(self.run_dir)
        self.run_dir.mkdir()
        self.pack(self.changed(at={3: {"cgroup_id": None}}))
        self.assertIsNone(self.scan()["events_from_control_cgroup"])

    def test_other_content(self):
        self.pack()
        (self.run_dir / "events.ndjson.gz").write_bytes(gzip.compress(content(1999)))
        self.assertIs(self.scan()["as_recorded"], False)

    def test_broken_archive(self):
        self.pack()
        packed = self.run_dir / "events.ndjson.gz"
        data = packed.read_bytes()
        for broken in (data[:-20], data[:10] + bytes([data[10] ^ 1]) + data[11:]):
            packed.write_bytes(broken)
            done = self.call("scan", "--run-dir", self.run_dir, "--workload-cgroup", "11")
            self.assertEqual(done.returncode, 1)
            self.assertTrue(done.stderr.startswith("event-file: scan: "), done.stderr)
            self.assertNotIn("event-scan.json", self.names())


class Watch(Case):
    def watch(self, minimum, seconds):
        child = subprocess.Popen([sys.executable, "-I", str(PROGRAM), "watch", "--run-dir", str(self.run_dir),
                                  "--min-free", str(minimum), "--interval", "0.2"])
        time.sleep(seconds)
        child.terminate()
        self.assertEqual(child.wait(10), 0)
        return [json.loads(line) for line in (self.run_dir / "space.ndjson").read_text().splitlines()]

    def test_enough(self):
        samples = self.watch(1, 1.5)
        self.assertGreaterEqual(len(samples), 4)
        self.assertTrue(all(sample["free_bytes"] > 1 and sample["min_free_bytes"] == 1 for sample in samples))
        self.assertNotIn("space.low", self.names())

    def test_low(self):
        samples = self.watch(1 << 60, 1)
        self.assertEqual(self.read("space.low"), samples[0], "the first moment below the minimum stays")


class Remove(Case):
    def setUp(self):
        super().setUp()
        for name in ("summary.json", "health.ndjson", "loader.log"):
            (self.run_dir / name).write_text("{}\n")
        self.series = self.root / "20260101T000000Z-capacity-baseline"
        (self.series / "copy").mkdir(parents=True)
        self.header("baseline")
        self.rows({"number": 6, "run_dir": "/elsewhere"}, {"number": 7, "run_dir": str(self.run_dir)})
        self.neighbour = self.root / "20260101T000100Z-file-net-capacity"
        self.neighbour.mkdir()
        (self.neighbour / "events.ndjson").write_bytes(content(5))
        self.pack()
        self.copy = self.root / "mac"
        shutil.copytree(self.run_dir, self.copy, ignore=shutil.ignore_patterns("events.ndjson"))
        self.before = self.tree()

    def header(self, purpose):
        (self.series / "series.json").write_text(json.dumps({"purpose": purpose}))

    def rows(self, *rows):
        (self.series / "rows.ndjson").write_text("".join(json.dumps(row) + "\n" for row in rows))

    def tree(self):
        return {str(path.relative_to(self.root)): digest(path.read_bytes()) for path in sorted(self.root.rglob("*"))
                if path.is_file() and self.copy not in path.parents and self.series not in path.parents}

    def answer(self, **changes):
        """What the Mac says about its copy, and the planted change."""
        done = self.call("verify", "--run-dir", self.copy)
        found = json.loads(done.stdout)
        value = {"number": 7, "run_dir": str(self.run_dir), "verdict": "pass" if found["verified"] else "fail",
                 "mac_free_bytes": 40 << 30, **found, **changes}
        return {name: entry for name, entry in value.items() if entry != "absent"}

    def remove(self, answer, series=None):
        (self.series / "copy/7.json").write_text(answer if isinstance(answer, str) else json.dumps(answer))
        return self.call("remove", "--series", self.series if series is None else series, "--number", 7)

    def refused(self, done, text):
        self.assertEqual(done.returncode, 1, done.stdout)
        self.assertIn(text, done.stderr)
        self.assertEqual(self.tree(), self.before, "nothing was removed or changed")

    def good(self, purpose):
        self.header(purpose)
        done = self.remove(self.answer())
        self.assertEqual(done.returncode, 0, done.stderr)
        after = self.tree()
        self.assertEqual(set(self.before) - set(after), {f"{NAME}/events.ndjson", f"{NAME}/events.ndjson.gz"})
        self.assertEqual({name: after[name] for name in self.before if name in after},
                         {name: data for name, data in self.before.items() if name in after})
        note = self.read("events-removed.json")
        self.assertIs(note["removed"], True)
        self.assertEqual(note["gz_sha256"], self.read("event-file.json")["gz_sha256"])
        self.assertEqual(note["files"]["events.ndjson"], len(content()))
        self.assertEqual(self.remove(self.answer()).returncode, 1, "a second time there is nothing to remove")

    def test_good(self):
        self.good("baseline")

    def test_good_in_the_trials(self):
        self.good("trial")

    def test_good_in_the_cause_test(self):
        self.good("cause-test")

    def test_good_in_the_repeated_measurement(self):
        self.good("h0-repeat")

    def test_export_has_no_original(self):
        record = self.read("event-file.json")
        (self.run_dir / "events.ndjson").unlink()
        (self.run_dir / "event-file.json").write_text(json.dumps({**record, "source": "export"}))
        self.assertEqual(self.remove(self.answer()).returncode, 0)
        self.assertNotIn("events.ndjson.gz", self.names())

    def test_broken_copy(self):
        packed = self.copy / "events.ndjson.gz"
        data = packed.read_bytes()
        for broken in (data[:-30], data[:100] + bytes([data[100] ^ 1]) + data[101:], b""):
            packed.write_bytes(broken)
            self.refused(self.remove(self.answer()), "the Mac says: not as recorded")
            # Even an answer that says "pass" has the digests of what the Mac holds.
            self.refused(self.remove(self.answer(verdict="pass")), "is not the one recorded in the lab")
        packed.unlink()
        self.refused(self.remove(self.answer()), "events.ndjson.gz is missing")
        self.refused(self.remove(self.answer(verdict="pass")), "is not the one recorded in the lab")

    def test_recorded_but_unreadable(self):
        """A record that names a broken file: the Mac's check still answers, and says no."""
        packed = self.copy / "events.ndjson.gz"
        data, record = packed.read_bytes(), json.loads((self.copy / "event-file.json").read_text())
        for broken in (data[:-30], data[:10] + bytes([data[10] ^ 1]) + data[11:]):
            packed.write_bytes(broken)
            (self.copy / "event-file.json").write_text(json.dumps(
                {**record, "gz_sha256": digest(broken), "gz_bytes": len(broken)}))
            self.refused(self.remove(self.answer()), "the Mac says: not readable")

    def test_wrong_values(self):
        for name in ("gz_sha256", "sha256", "gz_bytes", "bytes", "lines"):
            for value in ("0" * 64, 1, True, None, "absent"):
                with self.subTest(name=name, value=value):
                    self.refused(self.remove(self.answer(**{name: value})), "is not the one recorded in the lab")

    def test_other_answers(self):
        for change, text in (({"number": 8}, "another run"), ({"number": True}, "another run"),
                             ({"run_dir": str(self.neighbour)}, "another run"),
                             ({"verdict": "fail", "reason": "x"}, "the Mac says: x"), ({"verdict": "absent"}, "the Mac"),
                             ({"mac_free_bytes": (10 << 30) - 1}, "bytes free"), ({"mac_free_bytes": "absent"}, "free"),
                             ({"mac_free_bytes": None}, "free")):
            with self.subTest(change=change):
                self.refused(self.remove(self.answer(**change)), text)
        for text in ("", "[]", "{", "null"):
            self.refused(self.remove(text), "no readable answer")
        (self.series / "copy/7.json").unlink()
        self.refused(self.call("remove", "--series", self.series, "--number", 7), "no readable answer")

    def test_other_series(self):
        """Only a finished run of a baseline, the trials, the cause test or the repeated measurement."""
        for purpose in ("pilot", "rehearsal", "space", "short", None, ["baseline"], ""):
            self.header(purpose)
            self.refused(self.remove(self.answer()), "nothing is removed for a series of this purpose")
        (self.series / "series.json").unlink()
        self.refused(self.remove(self.answer()), "nothing is removed for a series of this purpose")
        self.header("baseline")
        self.rows({"number": 6, "run_dir": str(self.run_dir)})
        self.refused(self.remove(self.answer()), "0 finished rows")
        self.rows(*[{"number": 7, "run_dir": str(self.run_dir)}] * 2)
        self.refused(self.remove(self.answer()), "2 finished rows")
        self.rows({"number": 7, "run_dir": None})
        self.refused(self.remove(self.answer()), "finished rows")
        (self.series / "rows.ndjson").write_text('{"number": 7, "run_')
        self.refused(self.remove(self.answer()), "nothing more is removed")
        (self.series / "rows.ndjson").unlink()
        self.refused(self.remove(self.answer()), "No such file")
        link = self.root / "linked-series"
        link.symlink_to(self.series)
        for series in (link, "", f"{self.series}/", self.root / "missing"):
            self.refused(self.remove(self.answer(), series=series), "not a plain absolute path")

    def test_other_places(self):
        """Whatever the answer says, only a run directory beside the series is touched."""
        link = self.root / "20260101T000200Z-file-net-capacity"
        link.symlink_to(self.run_dir)
        linked_root = self.root / "linked-root"
        linked_root.symlink_to(self.root)
        outside = pathlib.Path(os.path.realpath(tempfile.mkdtemp(prefix="event-file-outside.")))
        self.addCleanup(shutil.rmtree, outside)
        shutil.copytree(self.run_dir, outside / NAME, copy_function=shutil.copy2)
        deeper = self.neighbour / NAME
        shutil.copytree(self.run_dir, deeper, copy_function=shutil.copy2)
        renamed = self.root / "20260101T000300Z-capacity-pilot"
        shutil.copytree(self.run_dir, renamed, copy_function=shutil.copy2)
        self.before = self.tree()
        for place in (link, linked_root / NAME, f"{linked_root}/../{self.root.name}/{NAME}", outside / NAME, deeper,
                      renamed, self.root, f"{self.run_dir}/", f"{self.run_dir}/../{NAME}", f"{self.root}//{NAME}",
                      f"{self.root}/./{NAME}", f"{self.neighbour}/../{NAME}", NAME, "/", ""):
            with self.subTest(place=str(place)):
                self.rows({"number": 7, "run_dir": str(place)})
                done = self.remove(self.answer(run_dir=str(place)))
                self.assertEqual(done.returncode, 1)
                self.assertIn("the run directory is not", done.stderr)
                self.assertEqual(self.tree(), self.before)
        self.assertTrue((outside / NAME / "events.ndjson.gz").is_file())

    def test_changed_in_the_lab(self):
        raw, packed = self.run_dir / "events.ndjson", self.run_dir / "events.ndjson.gz"
        answer = self.answer()
        kept, times = packed.read_bytes(), raw.stat()
        packed.write_bytes(kept[:-1] + b"x")
        self.before = self.tree()
        self.refused(self.remove(answer), "in the lab is not as recorded")
        packed.write_bytes(kept)
        raw.write_bytes(content(1999))
        self.before = self.tree()
        self.refused(self.remove(answer), "is not the file that was compressed")
        raw.write_bytes(content())
        os.utime(raw, ns=(times.st_atime_ns, times.st_mtime_ns))
        os.link(raw, self.root / "second-name")
        self.before = self.tree()
        self.refused(self.remove(answer), "is not a plain file")
        (self.root / "second-name").unlink()
        raw.unlink()
        self.before = self.tree()
        self.refused(self.remove(answer), "events.ndjson is missing in the lab")
        raw.symlink_to(self.neighbour / "events.ndjson")
        self.assertEqual(self.remove(answer).returncode, 1)
        self.assertTrue(packed.is_file() and (self.neighbour / "events.ndjson").is_file())

    def test_incomplete_record(self):
        record, answer = self.read("event-file.json"), self.answer()
        for change in ({"complete": False}, {"sha256": None}, {"gz_sha256": "x"}, {"lines": None}):
            (self.run_dir / "event-file.json").write_text(json.dumps({**record, **change}))
            self.before = self.tree()
            self.refused(self.remove(answer), "event-file.json")
        (self.run_dir / "event-file.json").unlink()
        self.before = self.tree()
        self.refused(self.remove(answer), "event-file.json")


class Manifest(Case):
    def test_removed_and_kept(self):
        """The manifest names a removed file with the lab's digest, and not an original beside its copy."""
        series = self.root / "20260101T000000Z-capacity-baseline"
        (series / "copy").mkdir(parents=True)
        (series / "series.json").write_text('{"purpose": "baseline"}\n')
        (series / "rows.ndjson").write_text(json.dumps({"number": 1, "run_dir": str(self.run_dir)}) + "\n")
        (series / "step-1.log").write_text(f"[harness] run directory: {self.run_dir}\n")
        self.pack()

        def manifest():
            done = subprocess.run([sys.executable, "-I", str(HERE / "pilot-records.py"), "manifest", "--series",
                                   str(series)], capture_output=True, text=True, check=True)
            lines = (series / "MANIFEST.sha256").read_text().splitlines()
            return json.loads(done.stdout), {line.split("  ", 1)[1]: line.split("  ", 1)[0] for line in lines}

        kept, lines = manifest()
        self.assertEqual(kept["not_listed"], [f"{NAME}/events.ndjson"])
        self.assertNotIn(f"{NAME}/events.ndjson", lines)
        value = lines[f"{NAME}/events.ndjson.gz"]
        mac = self.root / "mac"
        shutil.copytree(self.run_dir, mac / NAME, ignore=shutil.ignore_patterns("events.ndjson"))
        found = json.loads(self.call("verify", "--run-dir", mac / NAME).stdout)
        (series / "copy/1.json").write_text(json.dumps({"number": 1, "run_dir": str(self.run_dir), "verdict": "pass",
                                                        "mac_free_bytes": 40 << 30, **found}))
        done = self.call("remove", "--series", series, "--number", 1)
        self.assertEqual(done.returncode, 0, done.stderr)
        gone, lines = manifest()
        self.assertEqual((gone["not_listed"], lines[f"{NAME}/events.ndjson.gz"]), ([], value))
        shutil.copy2(self.run_dir / "events-removed.json", mac / NAME)
        shutil.copytree(series, mac / series.name)

        def check():
            return subprocess.run([sys.executable, "-I", str(HERE / "pilot-records.py"), "check", "--root", str(mac),
                                   "--manifest", str(mac / series.name / "MANIFEST.sha256")], capture_output=True,
                                  text=True, check=False).returncode

        self.assertEqual(check(), 0)
        (mac / NAME / "events.ndjson.gz").unlink()
        self.assertEqual(check(), 1, "the last copy is missed")


if __name__ == "__main__":
    unittest.main()
