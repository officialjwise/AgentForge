# Phase 3A isolated validation at fffa330 (2026-12-22)

| Field | Value |
|---|---|
| Tested implementation revision | `fffa330556e95a08a57f3412fbae853db42caeda`, clean tree. The commits after it on this branch change documentation only |
| Result | Every step exited 0. V1 to V7 pass, V7 under the revised criterion below |
| Owner acceptance | Daniel accepted these results on 2026-12-22 within their demonstrated scope, together with the revised V7 criterion |
| Time | 2026-12-22, 11:33:31Z to 11:34:45Z, plus teardown |
| Environment | MacBook Pro Mac14,7 (Apple M2, 8 GiB), macOS 26.5.1, Docker 29.3.1 (Docker Desktop), Node 22.23.5, pnpm 10.28.0, PostgreSQL 17.12 and NATS 2.12.15 from the images pinned by digest |
| Plan | [isolated-validation-plan.md](isolated-validation-plan.md) |
| Raw log | Kept outside the repository. SHA-256 `7af5b39fb63d87931c297609cdef345eb208bc5f4dbd123b2fb5869d2b234350`. Scanned for the generated credentials, bearer tokens and gitleaks findings: none |

## Isolation

The run used its own Compose project, `agentforge-3a-verify`, with fresh volumes and freshly generated credentials. Its ports were on loopback only: PostgreSQL `127.0.0.1:56432` (512 MiB limit) and NATS `127.0.0.1:55222` (256 MiB limit). No image was pulled. No container of the project existed before the run.

## Results

Gateway commands ran from `services/api-gateway`. `<compose>` stands for `docker compose --env-file .env -f infrastructure/docker/compose.dev.yaml`, with `COMPOSE_PROJECT_NAME=agentforge-3a-verify`.

| ID | Command | Exit | Result | Observed |
|---|---|---|---|---|
| Start | `<compose> up -d --pull never --wait --wait-timeout 90` | 0 | PASS | A new network and two new volumes; both services healthy |
| Build | `pnpm build` | 0 | PASS | Not in the plan. Added so that the scripts that run from `dist` use the tested revision |
| V1 | `pnpm db:migrate`, `pnpm db:status` | 0, 0 | PASS | "Migration history clean 3" from both, starting from an empty database |
| V2 | `pnpm test:integration` | 0 | PASS | 9 tests passed, 0 failed, 0 skipped |
| V3 | `pnpm test:relay-crash` | 0 | PASS | The relay was killed once with SIGKILL, after 32 of 1,000 events were recorded as published, and restarted. 1,000 unique events, 0 missing, 0 duplicate stream IDs, 1,000 effects, 0 duplicate effects |
| V4 | `pnpm test:outages`, NATS part | 0 | PASS | "nats degraded and recovered" |
| V5 | `pnpm test:outages`, PostgreSQL part | 0 | PASS | `db.idle_connection_lost` logged, then "postgres degraded and recovered" |
| V6 | `pnpm stream:setup` | 0 | PASS | The script does not print the subject pattern. Readiness, which checks the stream, passed in V4 and V5 |
| V7 | `<compose> down -v`, `<compose> ps -a` | 0, 0 | PASS, revised criterion | The project's containers, network and both volumes were removed |

The outage script asserts the behavior in the plan's V4 and V5 rows: readiness closes, `/healthz` stays 200, one relay step records one retry, the queued event is published after recovery, and a tenant list during the database outage returns `dependency.unavailable`. It prints only the recovery lines.

## Revised V7 criterion

The plan expected the existing `agentforge-3a` stack to be running, and required unchanged uptime. That stack was already stopped before this run, so uptime could not be compared. The criterion was therefore restated before the run, and Daniel approved the new wording on 2026-12-22 after it: **the existing containers and volumes remain unchanged**. The stack's three containers were still exited, and its three volumes were still present, when the run ended.

## Host memory

Free memory, sampled every 15 to 18 seconds, was between 34% and 37%. PostgreSQL peaked at 72.7 MiB and NATS at 22.2 MiB in those samples. macOS swapped out 45,856 pages in the first interval, during start-up and the build. That exceeded the threshold set for one interval, but it did not continue: the later intervals were 3,556, 7,080 and 0 pages.

## Limitations

- One run, on one ARM64 development machine, with synthetic data and the synthetic test authenticator. It says nothing about OIDC, membership or token authorization, which are Phase 3B.
- One relay kill in the bulk test. The separate acknowledgement-window test in V2 covers a kill between the broker's acknowledgement and the database commit. Delivery is at least once, with idempotent processing; exactly-once delivery is not claimed.
- Outages lasted seconds and carried one queued event. Load, long outages, outbox growth, a database failure during a request and network partitions were not tested.
- No hosted or production environment was used. Hosted CI does not run the outage test.
