# P-f first lab run, 2026-12-25 (run 20261225T143720Z)

The first lab run of prerequisite 3 of the [pilot pre-registration](../../pilot-preregistration.md):
`run-file-net.sh --mode file-net-capacity --delivery --rate 1000 --seconds 10 --ring-bytes 4194304
--format json` at commit `28f14892`, Release build, on the ARM64 lab guest (Ubuntu 24.04,
kernel 6.8.0-155-generic). The owner typed the sudo password; the Mac ran on a power bank.

| Count | Value |
| --- | --- |
| Records numbered by the kernel | 10,023 |
| Userspace received, parser accepted | 10,023 |
| Sequenced, accepted by the sink (the encrypted spool) | 10,039 |
| Receiver: events stored | 10,023 |
| Receiver: lifecycle records stored | 16 |
| Spool loss, transport loss, kernel reservation failures, queue drops | 0 |

Harness result PASS, loader exit 0, detach checked. The classifier of `28f14892` classed this
step as lossy ("sink accepted != records numbered by the kernel", "receiver stored != records the
spool accepted"), because the 16 lifecycle records are counted in `sink_accepted`. That is the
fault the scoring correction of revision 3 fixes; with the correction the step is loss-free.

`capacity-step.json` is the step record of the run as the harness wrote it, unchanged
(`SHA256SUMS`). The other files of the run directory stay in private evidence storage.
