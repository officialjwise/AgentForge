#!/usr/bin/env python3
"""Checks a CTest JUnit report for the approved private-evidence skips only (DEC-1D-78).

    python3 -I scripts/testing/check-ctest-skips.py [--private-evidence] JUNIT_XML

Two tests read Phase 1D evidence that is private (DEC-1D-78, option A: the raw records of the
live runs are not in the public repository). Without AGENTFORGE_PRIVATE_EVIDENCE they exit 77
before any scenario and CTest reports them as Skipped. Each has a public counterpart that runs
the same checking code on synthetic data generated at test time:

    forge_sensor_lab_revalidate_preserved_runs_test -> forge_sensor_lab_revalidate_fixture_runs_test
    forge_sensor_lab_delivery_health_run5_test      -> forge_sensor_lab_delivery_health_test

Default (public clean checkouts and CI): passes only when
  - the report holds at least one test, and no test failed;
  - the tests that did not run are exactly the two private-evidence tests, identified by name,
    each with CTest's SKIP_RETURN_CODE=77 and its reason line ("SKIPPED: private evidence not
    available (...)") in its output: any other skipped, disabled or not-run test fails, and so does
    a private-evidence test that is missing from the report;
  - both public counterparts are in the report and passed.
--private-evidence (the Mac and the lab, with the evidence configured): passes only when no test
was skipped and both private-evidence tests and both counterparts passed.

It prints the public and the private coverage separately. Exit codes: 0 pass, 1 a check failed,
2 usage or unreadable report.
"""

import sys
import xml.etree.ElementTree as ElementTree

PAIRS = {
    "forge_sensor_lab_revalidate_preserved_runs_test": "forge_sensor_lab_revalidate_fixture_runs_test",
    "forge_sensor_lab_delivery_health_run5_test": "forge_sensor_lab_delivery_health_test",
}
REASON = "SKIPPED: private evidence not available ("


def main(argv):
    args = argv[1:]
    private = False
    if args[:1] == ["--private-evidence"]:
        private = True
        args = args[1:]
    if len(args) != 1:
        sys.stderr.write("usage: check-ctest-skips.py [--private-evidence] JUNIT_XML\n")
        return 2
    try:
        root = ElementTree.parse(args[0]).getroot()
    except (OSError, ElementTree.ParseError) as error:
        sys.stderr.write("check-ctest-skips: cannot read %s: %s\n" % (args[0], error))
        return 2

    tests = {}
    for case in root.iter("testcase"):
        name = case.get("name", "")
        if name in tests:
            print("FAIL test %s appears twice in the report" % name)
            return 1
        output = "".join(element.text or "" for element in case.iter("system-out"))
        skipped = case.find("skipped")
        tests[name] = {
            "status": case.get("status", ""),
            "failed": case.find("failure") is not None or case.find("error") is not None,
            "skip_message": None if skipped is None else skipped.get("message", ""),
            "output": output,
        }

    problems = []
    if not tests:
        problems.append("the report holds no test")
    passed = sorted(n for n, t in tests.items() if t["status"] == "run" and not t["failed"])
    failed = sorted(n for n, t in tests.items() if t["failed"] or t["status"] == "fail")
    not_run = sorted(n for n, t in tests.items() if n not in passed and n not in failed)
    for name in failed:
        problems.append("test %s failed" % name)

    for name in not_run:
        test = tests[name]
        if private:
            problems.append("test %s did not run (status %s), but the private evidence is required"
                            % (name, test["status"]))
        elif name not in PAIRS:
            problems.append("test %s did not run (status %s, %s): only the private-evidence tests "
                            "may be skipped" % (name, test["status"], test["skip_message"]))
        elif test["skip_message"] != "SKIP_RETURN_CODE=77" or REASON not in test["output"]:
            problems.append("test %s did not run, but not as an approved skip (message %r, no "
                            "reason line)" % (name, test["skip_message"]))
    for private_test, public_test in sorted(PAIRS.items()):
        if private_test not in tests:
            problems.append("the private-evidence test %s is missing from the report" % private_test)
        elif private and private_test not in passed:
            problems.append("the private-evidence test %s did not pass" % private_test)
        if public_test not in tests:
            problems.append("the public counterpart %s is missing from the report" % public_test)
        elif public_test not in passed:
            problems.append("the public counterpart %s did not pass" % public_test)

    public_passed = [n for n in passed if n not in PAIRS]
    print("check-ctest-skips: %d tests in the report" % len(tests))
    print("  public coverage: %d tests passed, the counterparts %s among them"
          % (len(public_passed), " and ".join(sorted(PAIRS.values()))))
    for private_test in sorted(PAIRS):
        state = "missing"
        if private_test in passed:
            state = "passed (private evidence verified)"
        elif private_test in not_run:
            reason = [line for line in tests[private_test]["output"].splitlines()
                      if line.startswith(REASON)]
            state = "skipped: " + (reason[0] if reason else "no reason line")
        elif private_test in failed:
            state = "failed"
        print("  private-evidence coverage: %s %s" % (private_test, state))
    if not private and not problems:
        print("  the private-evidence tests did not run here; they are mandatory on the Mac and "
              "in the lab with AGENTFORGE_REQUIRE_LOCAL_EVIDENCE=1 before Phase 1D acceptance")
    for problem in problems:
        print("FAIL " + problem)
    if problems:
        return 1
    print("check-ctest-skips: PASS (%s)" % ("private evidence" if private else "public"))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
