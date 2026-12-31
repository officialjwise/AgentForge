# Baseline, part 1: pre-registration

| Field | Value |
| --- | --- |
| Status | **Written 30 December 2026, before any run of the baseline, of its trials or of the cause test. Not run.** The rules below are fixed from the commit the baseline runs at. A change after a run of the baseline has been seen is a new pre-registration with its reason, never an edit of this one. The first evening (section 8) may still change this text, before the baseline and with its reason in the revision history |
| Basis | [Phase 1D-P plan](../../planning/phase-1d-p-plan.md), slice 1D-P.3; methodology revision 2, sections 2, 7 and 7.1; the pilot of 30 December 2026 at `b1c7958b` (30 of 30 repetitions valid), whose own [pre-registration](pilot-preregistration.md) stays unchanged |
| Decisions | DEC-1D-310 (pilot accepted; the limits of section 4; baseline part 1 approved with conditions), DEC-1D-311 (an event file may be removed from the lab after a checked copy), DEC-1D-312 (the same for the trials and the cause test) |
| Programs | The Release build measured by the pilot. It is not built again; the digests of its six programs are a start condition and are compared once more at the end |

## 1. What is measured

One workload (W-file: paced open and close pairs of one synthetic file in an allowlisted cgroup, one event for each open), a 4 MiB ring, a queue of 4,096 records with `drop_newest`, JSON lines, 60 s of load for each run. A control of 10 pairs per second runs outside the allowlist all the time. The lab is the ARM64 guest on the owner's Mac, with two processors that the generator, the collector and the test receiver share.

| Form | What the collector does with the events |
| --- | --- |
| I1 | writes them to a file |
| I1-null | formats them the same way and writes them to `/dev/null` |
| I2 | puts them into the encrypted spool and sends them over TLS to the development receiver |

**Every result is one of this setup:** W-file, this guest, everything on two shared processors. It is not a limit of the collector alone, nor of other workloads, hosts or architectures.

- **I1 and I1-null** are separate forms and never pooled. Without the file nothing shows that each number arrived once and in order, nor the content or the size of an event. What was captured is then known by the counters: the records of the workload's cgroup exceed the offered opens by a few of its own (18 in each of the 30 pilot runs), not by the number of the control's operations. The result reads "by the counters, without an event file". If I1 and I1-null differ in their highest loss-free rate, the text says that the file output limits the first: the copy into the kernel, its memory and the write-back, not the disk alone.
- **The test receiver** gets a limit of 8 GiB (8,589,934,592 bytes) for its log instead of 1 GiB, above the largest run. It has one thread for a session. When its busiest thread used 90 % or more of one core from the start to the end of the load, the result says "limited by the test receiver"; when that share is unknown, the receiver is named as a possible limit. How long each thread waited for a processor is recorded as well: the receiver can be the limit below 90 % because it had to wait.

Not in part 1: runs without the sensor, the other workloads, other ring sizes (part 2), and the one-hour run (1D-P.6).

## 2. The runs and their order

| Block | Runs |
| --- | --- |
| Grid | 1,000, 5,000, 10,000, 20,000, 50,000 and 100,000 per second for I1 and I2; 20,000, 50,000 and 100,000 for I1-null; 3 each: 45 |
| I1-null at lower rates | only when I1 or I1-null itself is lossy at or below 20,000/s: 1,000, 5,000 and 10,000, 3 each |
| Narrowing | up to 3 steps for each form, 3 runs at each new rate |
| Highest loss-free rate | to 5 valid runs, for each form |
| Bursts | 20,000 opens as fast as possible, I1 and I2, 3 each |

**Order.** The grid runs in three rounds. Each round starts at another rate, and in every second round the forms run in reverse. Further tries for a point come at the end of its block. The order is fixed by [baseline-rules.py](../../../native/forge-sensor/tests/lab/baseline-rules.py); `run-baseline.py --plan --purpose baseline` prints it.

**Narrowing** is a bisection between the highest loss-free and the lowest lossy measured rate of a form: the middle, rounded down to 500/s, then again with the new pair. The rule is fixed here, the rates are not known yet; the same holds for the step to 5 runs. There is no narrowing when the lowest rate already loses, when no rate loses (the text then says "at least"), or when the rate between them was not measured, is incomplete or has an unexplained loss. When a rate loses only in its 4th or 5th run, the steps its form has left are done with the new pair, and then the step to 5 runs again; a form never has more than 3 steps. The lower end is always a rate up to which nothing was lost.

**Length.** 84 runs were planned with every narrowing step used and no repeats. The longest possible series under the rules below is 203 runs, including the lower rates of I1-null. No new run starts later than 5 hours after the start of the first one, on the Mac's clock that also runs while it sleeps; a run in progress is finished and counts. Repeats are checked against this limit too. An unfinished series is not continued another day, and its runs are not pooled with a later one.

## 3. What a try is

| Word | When | What follows |
| --- | --- | --- |
| valid | no reason against it. Loss is a result, never a reason | counts |
| miss | the only reason is that the generator did not reach the rate within 1,000 ppm | repeated; 3 misses end the point |
| invalid | any other reason, also together with a miss | repeated at the end of its block, at most 2 per point. The third ends the point; the ninth of the series ends the series |
| failed | a check of the harness failed, the record cannot be read, or the receiver did not run with its limit | the series ends |
| disk | the free space fell below 2 GiB | the series ends |

Reasons for "invalid": the host was disturbed (`host_limited`, by the pilot's rules and limits), a pause or a clock that moved (`clock_guard`), the receiver refused a batch at its limit, the control did less than 95 % of its planned operations, a measure or a latency is incomplete, the record is not of the run asked for, or the collector could not account for its own loss.

- **Both hosts are judged after every run,** when each has a sample later than the end of the window. The Mac copies nothing before that, and finishes copying before the next run. After the series every run is judged again from the complete files. If the two answers differ, the stricter one counts, both are shown, and each point it touches is worked out again.
- **The lab and the Mac have two clocks.** The Mac's times are converted to the lab's before they are compared with the window, with the difference measured before the run and again with the one after it. What must hold has to hold with both; an unknown difference makes the run invalid.
- **No answer from the Mac** ends the series. So does a lost connection to the lab, and the run it falls into is not valid, also when its step still ends well: nobody judged the clocks and the host.
- **A run that was set aside is always shown** with its reason. When it shows loss, or could not account for it, for any reason but the host, a pause or the receiver's limit, neither its rate nor any higher one is called loss-free until that is explained. An explanation found after the series is written beside its result; it does not change the result of this series. For those three, the loss is named beside the rate's result, with the number and the reason of each run.

## 4. What a point is

A point is a form at a rate. It needs 3 valid runs. It needs 5 when the first 3 valid runs disagree about loss or vary by more than a limit, or when it is to be the highest loss-free rate.

| Figure | Measure of variation | Limit |
| --- | --- | --- |
| Throughput, processor time of the loader, processor time of the receiver | standard deviation (n - 1) / mean | 5 % |
| Time from sending to the acknowledgement, p50 and p95 each alone (I2) | (largest - smallest) / median | 31.1 % |
| Time from the append to the acknowledgement, p50 and p95 each alone (I2) | the same | 13.8 % |

Above a limit after 5 runs, the point is marked "high variability", and all its runs are shown. A latency that varies marks that latency only. The p99 values and the standard deviation in points of one core are for information and change no verdict. The pilot's two marked groups (I2 at 1,000 and 2,500/s) stay "high variability" until the cause is known, even if the baseline shows less.

| State | Meaning |
| --- | --- |
| loss-free | every valid run is |
| lossy | at least one valid run lost something; the split is shown |
| not measured | 3 misses before 3 valid runs. All tries and the rates reached are shown. Neither passed nor lossy; the reason given is "the test program or the shared processors", because the collector was running too |
| incomplete | fewer valid runs than it needs, for any other reason than 3 misses. Not judged; its runs are shown |
| short of 5 | 3 or 4 valid runs where 5 are needed, and 3 misses. Shown with what it has, loss-free or lossy; it is never the highest loss-free rate, but it does not block a higher or a lower one |
| not started | in the plan, but never run |

A point that needs 5 valid runs gets at most 2 further tries for misses.

**Highest loss-free rate of a form.** At least 5 valid runs at that rate, all without loss, the 3 of the search among them, and every lower measured rate loss-free too. A lower rate that was not measured is named; one that is incomplete blocks. When one of the 5 loses, the next lower measured rate is brought to 5, and so on. The words are "no loss in 5 of 5 runs of 60 s at X events per second"; if no rate holds, "no loss-free rate established". When throughput or processor time still varies above its limit at that rate, the words are "no loss in 5 of 5 runs of 60 s at X events per second; high variability": X is then not called the highest loss-free rate or a capacity, and no lower rate takes its place.

## 5. Bursts

A burst has no rate, so pacing, variation and latency are not judged. The rules on the host, pauses, the receiver's limit, the control's separation and leaked markers stay in force. The control must have run from before the burst until after it; its share of planned operations is shown and does not decide, because so few are planned in that time. A burst lasts only a few seconds, so each host takes one sample more, inside it.

Each burst is shown with its real duration. The words are "no loss in 3 of 3 bursts of 20,000 opens", never a rate or a capacity. Three that disagree are lossy, with the split; there is no fourth.

## 6. Space

- A series starts only if the lab has the room its first block needs, with every event file that stays there. The baseline, the trials and the cause test remove theirs run by run; the space test and the short pass keep theirs.
- A run starts only with room for its largest size (1,250 bytes for each event, its compressed copy, and 128 MiB for the collector's spool and the small files) plus 2 GiB. The free space is read once a second through load, drain, export and compression.
- Events are kept compressed. In I2 the export is compressed while it is written; in I1 the file is compressed after the run. Lines, bytes and SHA-256 of the content and of the compressed file are recorded in the lab.
- After its row is written, a finished run is copied to the Mac, which must keep 10 GiB free. The Mac forces the copied files and their directories to its disk, past the disk's own memory, because after the removal it holds the only copy. Then it checks the compressed file and the content unpacked from it against the lab's record. Only then is that run's event file removed from the lab, and nothing else (DEC-1D-311, DEC-1D-312). When a copy fails or differs, nothing is deleted and the series ends.

## 7. Cause test

**Question.** In the pilot the loader needed more processor time at 1,000/s than at 2,500/s in I1 (8.88 s against 7.09 s for each run), for the same events and the same code. Two explanations fit: a nearly idle virtual machine runs on slower cores or at a lower clock, or each wake-up after idling costs extra time. The test is never part of the curves.

**Runs.** Four points (I1 and I2 at 1,000 and 2,500/s), each 5 times as usual and 5 times with one loop on each guest processor that keeps the machine awake and is meant to run only when nothing else wants the processor (`SCHED_IDLE`). The two kinds alternate: 40 runs. Under the limits of section 3 a run that is not valid is repeated. A test with fewer than 5 valid runs in any of the 8 groups is "incomplete" and not judged.

**The place of the programs.** The kernel's scheduler divides the processor between control groups first, and the idle class gives way only inside one of them. In the pilot's place the loader and the load generator are in different branches of the control groups, so no loop could give way to both. Therefore, in all 40 runs, with and without the loop:

- The step (loader, receiver, scripts) runs in a scope of the user's service manager, beside the load generator's scope and below the same parent. Both scopes name the usual weight, `CPUWeight=100`: the service manager keeps the `cpu` controller switched on for them only while one of them names a weight.
- The loop has a third scope beside them with `CPUWeight=idle`.
- Each run records, as the kernel says it, the control group of each program, the controllers switched on above it, and `cpu.idle` and `cpu.weight` of every group on the way. A run is valid only if the loader, the load generator and the loop each have a group of their own below the same parent, the loop's reads 1 and 0, the others' read 0 and 100, and the receiver is in the loader's group. Not known counts as not met.

This is another place than the pilot's. The 40 runs are compared only with each other. The trials and the baseline keep the pilot's place; each of those series starts only when the `cpu` controller is switched off again for the programs' slice, and records what it read. The loop gives way to its neighbours, not to what is outside the user's service manager: the series' own driver and samplers, system services and kernel threads can wait longer in the runs with the loop.

**The loop must take nothing.** Once, before the first run (`cause-test.py check`, about 30 s, in the same kind of scope). A stand-in is started at the loader's place and one at the load generator's place, on every processor for 1 s, always busy and waking about 1,000 times a second, three times without the loop and three times with it. The figure is the longest waiting for a processor, as a share of the time. The load generator counts as well: a load that a loop delays comes in bunches, spares the loader wake-ups, and would imitate prediction 3.

- The machine is quiet: without the loop no figure is above 2 %. Only when this fails is the whole check made a second time, once. Both are kept, and the second one counts.
- The loop takes nothing: no figure with the loop is more than 2 percentage points above the largest one without it.
- The check can see competition: beside the same loop as an ordinary program in a scope of the usual weight, measured once, the always busy stand-in waits at least 10 percentage points more than the largest figure without a loop.
- The groups are as described above.

If the check fails, no run of the cause test is made. The answer is "not measured", the cause stays unknown, the pilot's two groups keep the mark "high variability", and the baseline may go on. The check is never repeated because the loop did not pass. It may be started again only when a program of it failed and there is no figure with the loop; never because of a figure or of the groups. What failed is repaired in a new, reviewed commit. Every attempt, a failed one too, keeps its files and is named in the result with its reason.

**In all 40 runs:**

- The same small calculation runs once a second during the load. Its amount of work is one fixed number (1,500 and then 9 times as many rounds, about 1 ms), set before the test, given to the programs as an argument and recorded with every run. The first part, about 0.1 ms, is timed apart from the rest: it pays for the wake-up itself. Processor time decides; elapsed time is recorded beside it. The value of a run is the median of its calculations.
- For each loader thread, how often it went to sleep and how long it waited for a processor, from the kernel's own counters. Both are shown for each group, for information; they decide no prediction.

**Numbers.** "Equal": the spread (largest - smallest) / median is at most 5 %. "Slower": at least 10 % longer, comparing the medians of the values of the 5 runs.

| | Prediction | If not |
| --- | --- | --- |
| 1 | With the loop, the later part takes equal time at all four points: the spread over all 20 values is at most 5 % | not as predicted |
| 2 | Without the loop, the later part is slower at I1 1,000 than at I1 2,500, and slower than at I1 1,000 with the loop | Neither part slower in either comparison: slower cores are **refuted**, whatever the other predictions show; only when the pilot's difference is not there without the loop (see 3), there is nothing to refute and this prediction says nothing. Only the first part slower, in both comparisons: **not separated**, a slow start of the core and cold caches both fit. Everything else: **not as predicted, not refuted**. All four ratios are shown |
| 3 | With the loop, I1 1,000 needs less loader processor time than I1 2,500 (means of the 5 runs) | idling as the cause is refuted. When I1 1,000 does not need more than I1 2,500 without the loop either, the pilot's difference is not there in this place and this prediction says nothing |
| 4 | With the loop, the variation (standard deviation / mean) of the loader's processor time at I2 1,000 is below 5 % | not as predicted. When it is below 5 % without the loop too, this prediction says nothing. The variation of the receiver's processor time stands beside it, for information |

Each is reported alone. All four as predicted: "supported, not proven". Anything else: "cause not known". "Supported, not proven" does not take the mark "high variability" from the pilot's two groups. The 5 % rule of section 4 does not change either way.

## 8. First evening, before the baseline

1. A stop for lack of space: one short run with a minimum just below what is free, while a file of the script's own takes the space.
2. One run of each form at 100,000/s, 60 s. Reported, never part of the curves.
3. A short pass of each new step at 2,000/s and 10 s, one burst of each form, and one run with the idle loop. It also shows how long the calculation of section 7 takes in the lab. Only the run with the idle loop is looked at for this. If the later part is not between 0.5 and 2 ms there, the number of rounds is changed before the cause test starts: once, both parts by the same factor, as the argument `--rounds`; no program changes.
4. The cause test, which begins with the check of its loop.

**Before the baseline,** any reason for "invalid" that the load itself causes at 100,000/s gets its rule in this text. Two repeats for a point and eight for the series are meant for chance; six points at 50,000 and 100,000/s could use them up. One rate is enough: three planned runs of each of the three forms at 100,000/s are already 9 tries. If the load itself made them invalid, the series would end inside the grid with every low rate still incomplete.

## 9. What the record holds

[baseline-final.py](../../../native/forge-sensor/tests/lab/baseline-final.py) writes one record: every try with its reasons and both judgements, every point of the plan with its state and figures, the words for each form with the number of narrowing steps done, what is unfinished, and the checks for the series as a whole (complete, start conditions held, toolchain and programs unchanged, fresh processes in every valid run, records preserved with digests). The series is "complete" only when no point is incomplete or not started. Nothing is adjusted, and no runs are pooled across days, with the pilot or with the trials.

## Revision history

| Revision | Date | Change |
| --- | --- | --- |
| 1 | 2026-12-30 | First text |
| 2 | 2026-12-30, before any run | Section 6: a copy is forced to the Mac's disk before it is checked |
| 3 | 2026-12-30, before any run | Section 7: the loop must be shown to take nothing from the other programs; if not, the cause test is not made |
| 4 | 2026-12-30, before any run | Section 7: the programs of the cause test stand side by side in scopes of their own and the loop's scope gives way, because in the pilot's place no loop can; the groups are a condition of every run; prediction 3 says nothing when the pilot's difference is not there without the loop |
| 5 | 2026-12-30, before any run | Section 3: what a lost connection means for the run, said in words. The rule itself is not new |
| 6 | 2026-12-30, before any run | Section 7: prediction 2 refutes nothing when the pilot's difference is not there without the loop; when the check of the loop may be started again |
| 7 | 2026-12-30, before any run | Section 6: the event files of the trials and of the cause test leave the lab too, under the same rules as in the baseline (DEC-1D-312) |
| 8 | 2026-12-31, after the space test, the trials and a first short pass, before the cause test and the baseline | Section 3: the Mac's times are converted to the lab's clock. They were compared as they were; with the lab 0.18 s ahead, the one extra sample of a burst counted as outside its window. No limit and no count changes. Judged again, no result of the pilot, the space test, the trials or that short pass changes; two of its runs get another reason |
| 9 | 2026-12-31, after the incomplete short pass of that day, before the cause test and any run of the baseline | No rule changes: the last package change must be known, and the same before and after a series. It is read from `dpkg.log`, and from `dpkg.log.1` while `dpkg.log` is empty, because the lab begins a new log each month. A log that cannot be read is not replaced by the other. A series does not start when the last change is not known; before, only the final record found that |
