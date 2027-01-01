# The load of 8 December again (1D-P.1): pre-registration

| Field | Value |
| --- | --- |
| Status | **Written 30 December 2026, before any build or run of it. Not run.** The rules are fixed from the first build on. A later change is a new pre-registration with its reason, never an edit of this one |
| Basis | [Phase 1D-P plan](../../planning/phase-1d-p-plan.md), section 3 and slice 1D-P.1; methodology revision 2; the conditions of the [baseline pre-registration](baseline-preregistration.md) |
| Needs | The owner's decision on the two removals of section 6: given on 30 and 31 December 2026 (DEC-1D-329, DEC-1D-333). Nothing is built or run before the baseline |

## 1. The question

Does the sensor at the Phase 1D merge store less, the same or more than the code of 8 December 2026, under that day's load? The answer is not a capacity figure and does not replace the baseline.

The old run is `20261208T163903Z-file-net-capacity` ([evidence](../phase-1d/lab-runs/capacity-corrected-60fb75a)): one run, Debug build, 20,000 file opens per second for 30 s, a ring of 4 MiB, JSON lines into a file. 600,042 records were numbered in the kernel, 243,607 stored (40.6 %), 356,435 dropped at the queue and none lost in the kernel.

## 2. Code and builds

| | Commit | What it is |
| --- | --- | --- |
| A | `60fb75ad69f71c920d98cf41b1d8c6edaf8db72f` | the code of the old run |
| B | `ca951cc01a7fc75ded3668a8513d2840ec71c213` | the Phase 1D merge |

Each is built in Debug (preset `linux-integration`, as on 8 December) and in Release (the same preset with `CMAKE_BUILD_TYPE=Release`), all four new, in paths of the same length, with the same compiler and dependencies, and only the three programs that a run needs. Each commit runs with its own `run-file-net.sh`. Between A and B the load program, the eBPF code and the reader of the kernel's ring are the same files; the loader program, the pipeline, the normalizer and the written form of an event differ.

Compiler, linker and libraries of the lab have had updates since 8 December. A against B is not touched by that, because both use today's versions. Before any run the machine code (`.text`) of A's new Debug loader and load program is compared with the two programs of 8 December, which are kept in the lab. If it differs, nothing runs.

**Shared libraries on 8 December 2026 and today.** H-0's own record does not name them: "not recorded" stays true for it. The lab's package log (`dpkg.log`, read on 30 December 2026) shows: libc6 was 2.39-0ubuntu8.12 on 8 December and has been 2.39-0ubuntu8.13 since 9 December; libstdc++6 and libgcc-s1 were 14.2.0-4ubuntu2~24.04.1 and have been 14.2.0-4ubuntu2~24.04.2 since 19 December. libbpf1, which the loader links and which reads the kernel's ring, was replaced on 19 December at 08:59:17 UTC: 1:1.3.0-2ubuntu0.1 instead of 1:1.3.0-2build2 ([record](../phase-1d/lab-runs/checks-da0c3bd/toolchain-upgrade-2026-12-19.txt)). The package log, read again on 1 January 2027 from 8 September 2026 on, shows that 1:1.3.0-2build2 was the version on 8 December too. libelf1t64 (0.190-1.1ubuntu0.2) and zlib1g (1:1.3.dfsg-3.1ubuntu2.3), which libbpf uses, have not changed since 6 December. A and B both run with today's libraries, so the comparison of A with B is not touched. It is one more reason why H-0 stands on its own line and is not compared. The comparison of the machine code with the programs of 8 December covers `.text` of the programs, not the shared libraries that they load.

## 3. Runs and order

18 runs with the load of section 1: **Debug, 6 pairs** (AB BA BA AB AB BA), which give the answer, then **Release, 3 pairs** (AB BA AB), a reference without a verdict. Before every run the lab's disk is synced, followed by a pause of 20 s, the same for all runs.

A run does not count when the load missed its rate, the record is incomplete, the counts do not add up, the detach failed, or a condition of section 5 broke. The whole pair is then repeated at the end, two pairs at most, Debug first. Loss is never a reason to repeat. Every attempt is kept and named in the result.

Whether a run met its rate is worked out from the load program's own counts (`capacity-workload.json`), at the accepted tolerance of 1,000 ppm, for A and B alike. The field `met_requested_rate` of the old script is not used: at A it turned `false` into `null`.

## 4. Figures and answer

Main figure: stored records divided by the records that the kernel numbered. Also recorded: drops at the queue and in the kernel, processor time of the consumer thread for each stored record, bytes for each event.

For each Debug pair: stored records of B divided by stored records of A, minus 1.

| Answer | When |
| --- | --- |
| improves, worsens | all six have the same sign and their median is at least 5 % |
| maintains | all six are within 5 %; the text says "no difference of 5 % or more found" |
| no clear answer | anything else |
| no verdict word | the medians of A and of B are both 95 % stored or more; the text says that loss does not tell them apart, and gives the consumer's processor time for each stored record |

There is no answer when a start condition did not hold, the lab's toolchain, its packages or the programs changed during the series, or the copy on the owner's computer is not verified. All six values are shown in every case, and no runs are added to get an answer. 5 % is the limit accepted for the spread of repeated runs (DEC-1D-310), chosen before any run and not a measured property of these builds. "No clear answer" is likely even when A and B are equal: single runs that spread by 3 % would give it in about 81 of 100 such series.

## 5. Conditions, and the old figure

The conditions are those of the baseline: mains power for at least 30 minutes, Low Power Mode off, no other programs, 10 quiet minutes. The old run was made on battery, while the Mac was building other things. That state cannot be made again in a controlled way. A will therefore probably store more than 40.6 %, which shows the surroundings and not better code. The result gives A against B; the old run stands on its own line with its conditions and is not compared.

## 6. What is removed in the lab

1. The event file of each run and its compressed copy, one run at a time: only when its lines are the records that the sink accepted, and only after the copy on the owner's computer is complete and its checksums match. Otherwise nothing is removed and the series ends.
2. In the four build directories of this series: everything except the three programs, the digest list, `CMakeCache.txt`, `compile_commands.json` and the build log, after these have been copied and checked.

Nothing else is removed.
