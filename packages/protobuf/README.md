# Protobuf contracts

`forge/runtime/v1` is the contract of ForgeRuntime ([ADR-0051](../../docs/adr/ADR-0051-runtime-rpc-and-module-layout.md)):

| File | Content |
|---|---|
| `broker.proto` | `CallerService`: what the agent harness, the MCP gateway and `runtimectl` call |
| `worker.proto` | `WorkerService`: the stream that a worker opens to the broker |
| `backend.proto`, `workspace.proto`, `run.proto`, `events.proto`, `files.proto`, `common.proto` | Shared messages |

Rules: a field number is never reused, a removed field is reserved, and an enum's 0 is `UNSPECIFIED`. A reader treats an unknown enum value as not verified, never as allowed.

The tools are pinned in `services/sandbox-manager/tools`. From `services/sandbox-manager`:

```bash
make lint-proto                      # style and format
make breaking AGAINST=origin/main    # compatibility with the published contract
make generate                        # Go code in internal/gen, committed
make generate-check                  # what CI runs: committed code equals generated code
```
