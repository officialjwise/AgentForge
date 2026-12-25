# event-processing

Shared C++20 code for events on their way from a sensor to the evidence store. Its first part is the ForgeSensor transport codec, moved out of [forge-sensor](../forge-sensor/README.md) in Phase 2B ([prompt 02b](../../prompts/02b-ingestion-vault-custody.md)) so that the ingestion side can read the protocol without linking the sensor.

**Status:** the codec only. Duplicates, late batches and the state of a stream are decided together with the commit, so they are in the vault, [forge-forensics](../forge-forensics/README.md).

| Part | What it is |
|---|---|
| `include/agentforge/transport/frame.hpp` | Framing: length, type byte, payload, and the incremental reader |
| `include/agentforge/transport/protocol_v1.hpp`, `protocol_error.hpp` | The strict messages of protocol v1 and their error codes ([specification](../../packages/contracts/transport/sensor-transport-v1.md), [ADR-0023](../../docs/adr/ADR-0023-sensor-transport-protocol-and-spool.md)) |
| `include/agentforge/transport/ids.hpp`, `result.hpp` | `BootId`, `to_decimal` and the `Result` template, which the sensor also uses |
| `include/agentforge/transport/detail/` | Internal: the strict JSON reader and the deterministic JSON writer. Not a public interface |
| `agentforge::event_processing` | The library. It depends on nlohmann-json and OpenSSL (libcrypto, for random identifiers), both private |
| `event_processing_tests` | Framing and protocol tests, and the shared fixtures in `packages/contracts/fixtures/transport` |

The library opens no socket, reads no clock and stores nothing. The batcher, reconnect backoff, stream tracker and connection interfaces stay in `forge-sensor/transport`.

**Forwarding headers.** The sensor's own headers under the old names (`agentforge/sensor/transport/frame.hpp`, `protocol_v1.hpp`, `protocol_error.hpp`, and the internal `json_text.hpp` and `strict_reader.hpp`) forward to this library, so the sensor's code did not have to change. New code includes `agentforge/transport/` directly. The two fuzz harnesses of the codec stay in `forge-sensor/fuzz`, beside the generator of their seed corpora.
