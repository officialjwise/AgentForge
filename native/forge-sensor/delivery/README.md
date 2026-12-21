# forge-sensor delivery output (Phase 1D)

`agentforge::sensor_delivery` is the collector side between the pipeline and the durable spool: it batches the pipeline's events, stores the batches in the spool, keeps stream epochs from repeating across restarts and reports spool and transport state into health. It is portable (no sockets, TLS or OS headers). The sender that reads the spool and the receiver are separate components (ADR-0023, [protocol](../../../packages/contracts/transport/sensor-transport-v1.md)).

The output is opt-in. It exists only when a configuration 1.3 has both a `spool` and a `delivery` section ([keys and defaults](../README.md#delivery-output-configuration-13-phase-1d)). Without them the sensor behaves as before, with the JSON-lines output as the default. Delivery changes no ring buffer, queue, collection or loss setting: it only adds an output.

## Components

| Header | Responsibility |
| --- | --- |
| `spool_sink.hpp` | `SpoolSink`, an `EventSink`. Each event's `to_json_line()` text goes into a `transport::Batcher` (one per stream), and each closed batch is appended to the `spool::Spool`. |
| `stream_epoch_store.hpp` | `StreamEpochStore`, the S-8 record of the highest stream epoch reserved, in the state directory. |
| `delivery_health.hpp` | `DeliveryHealth`, the `DeliveryMetricsProvider` the pipeline reads for health 1.3 and heartbeats. |
| `transport_state.hpp` | `TransportStateSource` and `TransportStateBoard`, where the sender publishes its metrics, loss and degraded reasons. |
| `spool_signal.hpp` | `SpoolSignal`, which the sink notifies after every record it makes the spool write, so the sender waits instead of polling. |
| `delivery_config.hpp` | Maps the configuration sections to `spool::SpoolOptions`, `transport::BatcherOptions` and `transport::BackoffOptions`. |
| `delivery_output.hpp` | `DeliveryOutput`, which assembles all of the above from a `SensorConfig`. |

Wiring:

```cpp
auto output = DeliveryOutput::open(config, file_system, clock, ids);           // epoch store, spool, sink
auto options = output.value()->pipeline_options(PipelineOptions::from_config(config));
SensorPipeline::Parts parts{source, normalizer, output.value()->sink(), clock, reporter,
                            &output.value()->health()};
// The sender reads output->spool(), waits on output->signal(), publishes to output->transport_board().
// Shutdown: pipeline->stop() (final flush), stop the sender, then output->close().
```

## Every sequence number is accounted for

The pipeline numbers events before its bounded queue, so an event the queue drops leaves a gap. The sink accounts for every number of a stream exactly once in what it stores. Each number is one of:

- an event of a stored batch;
- a loss marker with stage `pipeline` and reason `pipeline_loss`: a gap before an event, or the numbers after the stream's last event. The pipeline reports the last number it issued through `EventSink::end_stream()` when it stops;
- a loss marker with stage `spool`: `event_too_large` for an event no batch can hold, or `spool_write_failed` for a batch the spool could not write after one retry. The sink then stores a replacement batch without events, which keeps the batch's pipeline markers;
- a loss-marker record the spool writes when it drops batches because its budget is full.

Stage `spool` loss is counted, never silent. It is reported in health `loss.spool` (dropped, failed and oversized events) and in the extended degraded reasons. A loss the sink could not record at all (the replacement write failed too, or a batch was lost inside the batcher) is counted in `losses_unrecorded` and reported as `spool_loss_unrecorded`. A spool loss marker that cannot be written for lack of space keeps its range in the spool's loss ledger (P-1, `spool/FORMAT.md`), reported as `spool_loss_ledger` until the marker is written; `spool_loss_unrecorded` also covers a ledger that was full, invalid at open or could not be written. A spool whose previous run ended without a clean close (its run marker, C2, `spool/FORMAT.md`) reports `spool_previous_run_unclean` and health `spool.previous_run_unclean` for the whole run: that run's tail is unknown, so a loss may have gone unrecorded. Neither says what was lost, and the receiver does not see it: heartbeats carry no degraded reasons (C5).

A stream change, from a restart or a new boot ID, closes the open batch, and the new stream starts at sequence 1. `poll()` closes a batch that has reached `batch_max_delay`; the pipeline's consumer calls it on every iteration. `flush()` closes the open batch and flushes the spool. The sink never calls `Spool::flush()` periodically, because a drop episode keeps its closing marker until it ends.

## Stream epoch persistence (S-8)

`StreamEpochStore` keeps the highest epoch reserved in `<state directory>/stream-epoch`. Its format is `agentforge.sensor.stream-epoch.v1`, the decimal epoch and a SHA-256 of those two lines. A write goes to a temporary file, is fsynced and renamed, and then the directory is fsynced: a crash leaves either the old record or the new one.

`pipeline_options()` starts the first run above every epoch reserved before, and no lower than `pipeline.initial_stream_epoch`. The pipeline reserves each epoch before it emits anything under it: at start, at a restart and at a boot change. A failed reservation blocks the start, and the retry uses the same epoch. At a boot change, a failed reservation ends the run with the error in health.

The store fails closed when the record is corrupt, unreadable, not private, or missing next to existing spool state, because an epoch could repeat. Recovery is an operator decision: raise `pipeline.initial_stream_epoch` above every epoch used before, then clear the state directory. Epoch 2^64-1 is the last one; there is no wrap.

## Health

`DeliveryHealth` reports:

- spool usage: bytes used, the budget, pending records and the age of the oldest record (null when that age is in the future or comes from another boot);
- the transport's metrics and loss from the board, which reads `transport_not_started` until the sender publishes;
- degraded reasons, in this order: `spool_full`, `spool_write_failed`, `spool_loss`, `spool_loss_unrecorded`, `spool_loss_ledger`, `spool_records_unauthenticated`, `spool_segments_quarantined`, `spool_records_torn`, `spool_record_index_gap`, `spool_commit_state_reset`, `spool_previous_run_unclean`, then the transport's reasons.

The pipeline subtracts the provider's cumulative counts at run start, so health counts loss since the stream started (health 1.3 `loss_by_stage`).

## Threads

`SpoolSink` serializes `submit`, `poll`, `end_stream` and `flush` with one lock. `counters()`, the health provider, the board and the signal can be used from any thread. A counter read during a submission can show a batch as stored before its events show as accepted. The counters agree once the call returns.

## Limitations

- In mock runs only, a mid-run boot change leaves the old stream's numbers dropped just before the switch uncovered. They are counted as pipeline loss.
- Nothing stops two collectors from sharing one state directory. A VM snapshot rollback can repeat a stream epoch (residual risk).
- Batches are formed before any session and never change afterwards. The receiver must not announce limits below the configured batch limits.
- In `interval` sync mode, data written after the last append stays volatile until the next append or stop. The production profile refuses that mode.
- Delivery degraded reasons last for the output's lifetime, not one run.
- The collector binary does not wire the output yet: `DeliveryOutput` is the integration point.

## Tests

`forge_sensor_delivery_tests` (label `portable`) covers:

- the sink: batching, gaps, stream changes, age closing, spool-full drops, write failures, oversized events, concurrent reads;
- the epoch store, with crash points on `MemoryFileSystem`;
- health values;
- the configuration mapping;
- end-to-end runs: the real `SensorPipeline` over the mock fixture writes into an encrypted spool, which is read back to check that every sequence number is covered exactly once.

```bash
cmake --build --preset dev --parallel 1 --target forge_sensor_delivery_tests
ctest --preset dev -R 'SpoolSink|StreamEpochStore|DeliveryHealth|DeliveryConfigMapping|DeliveryOutput|DeliveryPipeline|SpoolSignal|TransportStateBoard'
```
