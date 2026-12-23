# forge-sensor TLS layer

Status: Phase 1D (ADR-0023 decisions 3 and 8). Library `agentforge_sensor_tls` (CMake alias `agentforge::sensor_tls`, namespace `agentforge::sensor::tls`) and the development tool `forge-dev-pki`. POSIX code for macOS and Linux, so `scripts/check-native-portability.sh` skips this directory. The tests run on macOS (arm64), on Linux x86-64 in CI and non-root in the ARM64 lab at `ca951cc`; live mutual handshakes ran in every Phase 1D delivery run and baseline run 5 (updated 2026-12-21).

This is the production implementation of the transport's `Connection`, `Connector` and `Listener` interfaces ([connection.hpp](../transport/include/agentforge/sensor/transport/connection.hpp)): TLS 1.3 with mutual authentication over TCP, through OpenSSL 3.5 (the vcpkg port pinned by ADR-0023 decision 2). The protocol layer never sees a socket, and its tests use the in-memory pair in `transport/testing/`.

## API

[tls.hpp](include/agentforge/sensor/tls/tls.hpp):

```cpp
namespace agentforge::sensor::tls {
Result<std::unique_ptr<transport::Connector>, transport::ConnectionError>
make_connector(const ClientOptions& options);  // collector side
Result<std::unique_ptr<transport::Listener>, transport::ConnectionError>
make_listener(const ServerOptions& options);   // receiver side
}
```

| `ClientOptions`                        | Meaning                                                                                                |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `host`, `port`                         | Receiver address: an IP literal, or a host name (resolved by the system resolver). Both required       |
| `server_name`                          | The name the receiver's certificate must match: a DNS name, or an IP literal. Required                 |
| `ca_file`                              | PEM CA certificates that may sign the receiver's certificate. Required                                 |
| `certificate_file`, `key_file`         | PEM certificate (with any intermediates) and unencrypted PEM private key of the collector              |
| `connect_timeout`, `handshake_timeout` | 5 s each by default; both positive. `connect(timeout)` is also bounded by its own `timeout` as a whole |

| `ServerOptions`                | Meaning                                                                              |
| ------------------------------ | ------------------------------------------------------------------------------------ |
| `bind_address`                 | A loopback IP literal (127.0.0.0/8 or `::1`); anything else is refused (decision 13) |
| `port`                         | 0 binds an ephemeral port; `Listener::port()` reports it                             |
| `ca_file`                      | PEM CA certificates that may sign client certificates. Required                      |
| `certificate_file`, `key_file` | PEM certificate and unencrypted PEM private key of the receiver                      |
| `handshake_timeout`, `backlog` | 5 s and 16 by default; both positive                                                 |

The factories load and check every file once. A connector then opens a new TCP connection and runs a new handshake on each `connect()`. Changing a certificate or key means making a new connector or listener.

`is_collector_id`, `collector_id_from_uri` and `check_key_file` are public so that configuration code can apply the same rules before it builds a connector.

## Settings that cannot be turned off

- TLS 1.3 only: the minimum and maximum protocol version are both `TLS1_3_VERSION`. A peer that offers at most TLS 1.2 fails the handshake.
- Peer verification always: `SSL_VERIFY_PEER` on both sides, and `SSL_VERIFY_FAIL_IF_NO_PEER_CERT` on the receiver. A CA file is required on both sides. No option skips verification, and the tests that expect success verify too.
- The collector checks the receiver's certificate against `server_name`: a DNS name through `SSL_set1_host` (also sent as SNI; partial wildcards refused), or an IP literal through `X509_VERIFY_PARAM_set1_ip_asc`.
- Strict RFC 5280 checks (`X509_V_FLAG_X509_STRICT`). OpenSSL's TLS purpose check also applies: a certificate made for the other side (extended key usage `clientAuth` presented by a receiver, or `serverAuth` presented by a collector) fails with `tls`.
- No session tickets (`SSL_OP_NO_TICKET` and zero TLS 1.3 tickets), no session cache, so no resumption; no compression.
- Key files are refused with `configuration`, before they are read, when they are not regular files, are owned by another user than the effective user, or grant any permission to group or others (`mode & 077`): the same rule as the spool's key check. Owner-only modes such as `0600` and `0400` are accepted. An encrypted key fails to load instead of prompting for a passphrase.
- Cipher suites and key-exchange groups are OpenSSL's TLS 1.3 defaults; they are not restricted further.

## Identity

The receiver maps a client certificate to a collector ID through exactly one URI subject alternative name, `urn:agentforge:collector:<collector_id>`, where the ID is 1 to 128 characters of `[A-Za-z0-9._-]` (the `HELLO.collector_id` pattern). No URI, a second URI of any kind, another URI scheme or an invalid ID fails the handshake with `identity`. The check runs inside chain verification, so the collector receives a TLS alert rather than a silent end of stream. The refused URI is never echoed: it is text the peer controls.

`Connection::peer_identity()` is fixed at the handshake. On the receiver it is the collector ID. On the collector it is the `server_name` that the receiver's certificate was verified against. Comparing the collector ID with `HELLO.collector_id` and the enrollment record is the receiver session's job, not this layer's.

TLS 1.3 completes the client's handshake before the server has checked the client certificate. A collector whose certificate the receiver rejects therefore returns successfully from `connect()` and learns of the rejection only when it next reads, as a `tls` error that carries the receiver's alert. A collector should treat only the receiver's first reply (`HELLO_ACK`) as proof that it was accepted.

## Errors

| Code            | When                                                                                                                                                                                         |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `configuration` | A missing or invalid option, a non-loopback bind address, an unreadable or invalid PEM file, a key that does not match its certificate, an encrypted key, a key file open to group or others |
| `network`       | Refused, reset or unreachable connections, socket and `poll` failures, a bind that fails                                                                                                     |
| `timed_out`     | `connect()`, a handshake or `write_all()` did not finish in time. A read that times out is not an error                                                                                      |
| `tls`           | A chain that does not verify (unknown CA, expired, not yet valid, wrong purpose), a protocol version or handshake failure, a failed record, the peer's alert                                 |
| `identity`      | The receiver's certificate does not match `server_name` (collector side); the client certificate does not name exactly one valid collector (receiver side)                                   |
| `closed`        | The peer sent `close_notify` and everything before it has been read; or the TCP stream ended without `close_notify`                                                                          |
| `shut_down`     | The connection or listener was closed locally                                                                                                                                                |
| `internal`      | OpenSSL could not create or set up an object                                                                                                                                                 |

Messages are diagnostics for logs, not a contract. They never contain payload bytes or key material.

## Timeouts, threads and close

- Sockets are non-blocking, and every wait is a `poll(2)` bounded by the call's deadline. One reader thread and one writer thread may use a connection at the same time: OpenSSL calls run under one mutex, waits run outside it, and a waiting call asks OpenSSL again at least every 50 ms because the other thread may have changed what it waits for.
- `read_some()` returns 0 when its timeout passes with nothing to read. Once the peer's `close_notify` has been read it keeps returning `closed`. A TCP end of stream without `close_notify` is also `closed`, and the connection becomes unusable. Only whole, authenticated records reach the reader, and the protocol's framing and acknowledgements detect a truncated exchange.
- `write_all()` writes every byte or fails. After any failure, `timed_out` included, the connection is unusable and later calls return the same error.
- `close()` is idempotent, may be called from any thread, and makes blocked `read_some()` and `write_all()` calls return `shut_down` at once. If the connection is healthy it sends `close_notify` (bounded by 250 ms). It then discards up to 256 KiB of unread input, so that the kernel ends the stream with FIN rather than RST and the peer can still read the alert or `close_notify`, and shuts the socket down. Destroying a connection closes it first; the descriptor is released then.
- `accept(timeout)` waits up to `timeout` for a pending connection; its handshake then gets `handshake_timeout` of its own, so one call can take up to the sum. A peer that fails or stalls the handshake is reported as an error and the listener stays usable. `Listener::close()` wakes a blocked `accept()`, including one in a handshake, with `shut_down`.
- `connect(timeout)`: the TCP connect gets the smaller of `timeout` and `connect_timeout`, and the handshake gets the smaller of the remaining time and `handshake_timeout`.
- SIGPIPE is never raised. Writes go through a socket BIO of this library that uses `send(2)` with `MSG_NOSIGNAL` on Linux; on macOS the socket has `SO_NOSIGPIPE`.

## Development PKI

[dev_pki.hpp](include/agentforge/sensor/tls/dev_pki.hpp) (`dev_pki::generate`) and the `forge-dev-pki` tool write a throwaway PKI for the loopback test receiver and for tests. It is never for production (decision 13).

| File                                 | Content                                                                        |
| ------------------------------------ | ------------------------------------------------------------------------------ |
| `ca.crt`                             | Trust anchor for both sides. Its key is never written                          |
| `receiver.crt`, `receiver.key`       | SAN `DNS:<server name>` (default `localhost`) and `IP:127.0.0.1`; `serverAuth` |
| `collector-<id>.crt`, `.key`         | SAN `URI:urn:agentforge:collector:<id>`; `clientAuth`; one pair per ID         |
| `negative/other-ca.crt`              | A second CA that nothing trusts                                                |
| `negative/collector-other-ca.*`      | A valid collector certificate signed by the other CA                           |
| `negative/collector-expired.*`       | Expired a day ago (first collector ID)                                         |
| `negative/collector-not-yet-valid.*` | Valid from tomorrow (first collector ID)                                       |
| `negative/receiver-not-yet-valid.*`  | Receiver certificate valid from tomorrow                                       |
| `negative/collector-no-uri.*`        | SAN `DNS:collector.invalid` only                                               |
| `negative/collector-two-uris.*`      | URIs for the first collector ID and for `other-collector`                      |
| `negative/collector-other-id.*`      | A valid certificate naming `other-collector`                                   |
| `negative/receiver-wrong-name.*`     | SAN `DNS:wrong-name.invalid` only                                              |

Rules:

- Keys are ECDSA P-256, stored as unencrypted PKCS#8 PEM. Certificates are X.509 v3, signed with SHA-256, with random 128-bit serial numbers. The regular certificates are valid for 30 days by default (at most 90), starting 5 minutes before generation; the CA's validity starts two days before generation and ends two days after theirs.
- The CA keys exist only in memory while the PKI is generated, so no further certificate can be issued from a generated CA.
- Files are created exclusively (`O_EXCL`, never through an existing link): keys with mode `0600`, certificates with mode `0644`. The output directory and `negative/` have mode `0700`; an existing directory must be owned by the caller and grant nothing to group or others.
- Nothing is replaced without `--force` (`Options::force`). Without it, nothing is written if any target file exists.
- Inside a Git work tree, only a directory below that work tree's `build/` directory (ignored by Git) is accepted; symbolic links are resolved first. A directory outside any work tree is accepted.
- Nothing but the paths written is printed. Key material never leaves the key files.

```sh
# From the root of the work tree, after building the dev preset:
build/dev/native/forge-sensor/tls/forge-dev-pki --out build/dev-pki --collector lab-collector-1
```

Command line: `forge-dev-pki --out <directory> --collector <id> [--collector <id> ...] [--server-name <dns-name>] [--days <1-90>] [--no-negative] [--force]`, or `--help`. Exit status: 0 written (the paths, one per line, on standard output); 1 refused or failed (the reason on standard error); 2 usage error.

## Tests

`forge_sensor_tls_tests` (GoogleTest, label `portable`, part of `ctest --preset dev`) runs over loopback TCP only. The connection tests share one PKI generated per run in a temporary directory outside the repository; the PKI tests generate their own there, and the tool tests run the built `forge-dev-pki`. It covers:

- mutual handshakes, both peer identities, a second collector identity and an IP-literal server name;
- 1 MiB in both directions at once, message order, read timeouts, `close_notify` and end of stream without it;
- `close()` from another thread waking a blocked reader, writer and `accept()`; idempotent close; a write timeout leaving the connection unusable;
- handshake and connect timeouts against silent peers, a listener that stays usable after a silent client, and a port nobody listens on;
- rejection of an untrusted CA, expired and not-yet-valid certificates and a certificate made for the other side, on both sides; a missing client certificate; no URI, two URIs and another collector's ID; a server name or IP address mismatch; a TLS 1.2-only client;
- key files open to group or others on both sides, missing, mismatched, garbage and encrypted keys, non-loopback binds, incomplete options, and the absence of any way to skip verification (no server name, no CA file or an empty one);
- the PKI's layout, modes, names, key usages, key type and validity, chain verification under strict checks, the overwrite and location rules, and the tool's output and exit codes.

```sh
build/dev/native/forge-sensor/tls/forge_sensor_tls_tests
```

## Limitations

- Linux: compiled and tested in hosted CI on x86-64 (GCC 13 and Clang 18, ASan and UBSan, TSan), which exercises the `MSG_NOSIGNAL` path; the macOS runs exercise `SO_NOSIGPIPE`. In the lab, the full suite ran non-root at `ca951cc` (873 tests, Phase 1 gate evidence (docs/evidence/phase-1, recorded in coordination records not yet published); updated 2026-12-21). The sanitizer presets do not run on the owner's Mac (DEVELOPMENT.md section 11.3).
- The receiver's name is a DNS name or an IP address. ADR-0023 decision 3 also allows a URI name for the receiver; that is not implemented.
- No revocation checking (no CRL or OCSP). Development certificates are short-lived instead; production issuance and key custody are outside Phase 1D (decision 13, OD-07 family).
- The listener runs each handshake inside `accept()`, one at a time. A slow or silent client holds the accept loop for up to `handshake_timeout`. This is acceptable for the loopback test receiver and not for a receiver that serves many collectors.
- A host name in `ClientOptions::host` is resolved by the system resolver, which the connect timeout does not bound. An IP literal involves no lookup.
- The key-file check uses `stat(2)` before OpenSSL opens the file. It catches a careless mode or owner; it is no defence against someone who can write to the key's directory, who can swap the file between the check and the open.
