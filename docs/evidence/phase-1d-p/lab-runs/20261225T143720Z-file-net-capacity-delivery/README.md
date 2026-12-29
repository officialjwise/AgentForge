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

Harness result PASS, loader exit 0, detach checked. The collector's own stop record (the last
line of `health.ndjson`, state `stopped`) reports 10,023 records normalized, 10,039 sequenced, 0
sequence numbers exhausted and 16 lifecycle records generated.

The classifier of `28f14892` classed this step as lossy ("sink accepted != records numbered by
the kernel", "receiver stored != records the spool accepted"), because the 16 lifecycle records
are counted in `sink_accepted`. That is the fault the scoring correction of revisions 3 and 4 of
the pilot pre-registration fixes. With the correction:

- the original record, `capacity-step.json` (step schema 1.4), is **invalid**: it does not carry
  the collector's lifecycle count at stop, which a delivery step now needs;
- the record derived from it, with the health figures that this commit's `capacity-health.jq`
  computes from `health.ndjson` (step schema 1.5), is **loss-free**: 10,023 data events numbered,
  accepted and stored, and 16 lifecycle records generated and stored. `capacity-lib.test.sh`
  section 11 builds that derived record and checks it, with the variants that must be caught.

Planted mistakes in the correction, each run against the tests and taken out again: 12 in
`capacity-classify.jq` (stop-record state, boot and epoch, the summary's `sequenced`, schema 1.4
accepted, the receiver compared with the derived lifecycle count, exhausted sequence numbers, the
two identities, `at_stop` validity and its decimal check, the sink total used for data), 4 in
`delivery-check.jq`, 2 in the expectation choice and 2 in `capacity-health.jq`: all caught. One
fault is not visible to the portable tests: the harness passing the wrong expectation to the
delivery check. The overloaded I2 harness check in the lab, before the series, covers it.

`capacity-step.json` and `health.ndjson` are files of the run as the harness wrote them,
unchanged (`SHA256SUMS`). The other files of the run directory stay in private evidence storage.
