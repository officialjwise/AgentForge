# Phase 3B evidence

What was checked for identity, organizations, authorization, cases, evidence access and email, with which result, and what was not checked. How to run the backend and its tests is in [Local development](../../setup/local-development.md).

## Not checked

| What | State | What is missing |
|---|---|---|
| Google sign-in with Google | NOT RUN | Credentials, see [Google sign-in](../../setup/oauth-google.md) |
| GitHub sign-in with GitHub | NOT RUN | Credentials, see [GitHub sign-in](../../setup/oauth-github.md) |
| Email to a real mailbox | NOT RUN | A mail provider and a staging server, see [Email](../../setup/email-configuration.md) |
| Reading evidence from the real vault | BLOCKED | Phase 2B is not merged. The gateway side is tested with a synthetic store |
| Timelines, verification reports, raw evidence and export bundles | BLOCKED | Phase 2C |

## Trying Google and GitHub for real

Fill in a row after each attempt. Enter no address, name or credential.

| Date | Provider | First sign-in | Sign-in again | Cancelled | Same address, second provider |
|---|---|---|---|---|---|
| | Google | | | | |
| | GitHub | | | | |

## Event subjects

[ADR-0027](../../adr/ADR-0027-control-plane-http.md) put the tenant into the subject of every event and asked for a measurement before a second kind of event is added. This is it, from 2026-12-22 on an Apple M2 with NATS 2.12.15 in a container with 256 MiB. Each subject got one message of about 700 bytes.

| Subjects | Messages | Publish p95 | New consumer for one tenant, p95 | Memory after a restart | Restart |
|---|---|---|---|---|---|
| 10,000 (500 tenants, 20 kinds) | 10,400 | 0.44 ms | 4.4 ms | 20 MiB | 0.5 s |
| 50,000 (2,500 tenants) | 50,400 | 1.07 ms | 2.4 ms | 35 MiB | 0.6 s |
| 200,000 (10,000 tenants) | 200,400 | 0.42 ms | 2.9 ms | 98 MiB | 2.2 s |
| 20, without the tenant | 200,400 | 0.36 ms | not applicable | 45 MiB | 0.7 s |

A subject costs about 280 bytes of memory in the server. Publishing does not get slower. In return, a consumer can ask for one tenant's events. The proposal is therefore to keep the layout. With 14 days in the stream, a million different subjects would need roughly 300 MB, which is the point to look at it again.
