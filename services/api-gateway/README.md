# API gateway

The backend of AgentForge for customers: sign-in, organizations, people, projects, settings, cases and the way to evidence. It is a NestJS application on Fastify with PostgreSQL and NATS.

**State:** 100 operations under `/api/v1` work locally and are tested. It is not deployed anywhere. No evidence store is connected yet, so every question about evidence answers `evidence.store_unavailable`. The administration API is planned for Phase 3C.

To run it, follow [Local development](../../docs/setup/local-development.md). What the operations do is in the [API guide](../../docs/api/customer-api.md), and the rules they share are in the [conventions](../../docs/api/conventions.md).

## Two processes

| Process | Starts with | Does |
|---|---|---|
| API | `dist/main.js` | Answers requests |
| Relay | `dist/outbox/relay.main.js` | Sends events to NATS and emails to the mail server, and removes old records |

`pnpm backend:dev` runs both. They have different database users, and neither can do the other's work.

## Where things are

```text
src/
  api/           the operation type, schemas, request pipeline, pages
  authz/         the permission matrix, the decision, the transaction around it
  modules/       one folder per subject: operations, controllers, services
  identity/      tokens, sessions, sign-in at the identity provider
  mail/          the queue and the delivery of emails
  outbox/        the queue and the delivery of events, clean-up
  common/        errors, encryption, IDs, limits, logging
  config/        settings, checked before anything starts
  app.module.ts  puts everything together; the only file that may import modules
migrations/      SQL files that never change once they are on main
test/unit        without services
test/integration with PostgreSQL and NATS
test/live        with Keycloak and the mail catcher as well
```

## What happens to a request

1. The caller is identified, from the session cookie or the bearer token, and the limits are counted.
2. A browser's request that changes something needs its CSRF token.
3. Path, query, headers and body are checked against the operation's schemas.
4. The handler calls `Access.run`. It opens a transaction, reads the caller's roles, decides, does the work, and writes audit entry and events.
5. Only members that the response schema names leave the process.

If anything fails before the end, the transaction is rolled back. A denial is the exception: its audit entry is kept.

## Adding an operation

Reading one team is a real example. It needs three pieces.

**1. Describe it** in `src/modules/tenancy/operations.ts`:

```ts
export const getTeam = {
  id: "getTeam",
  method: "GET",
  path: "/api/v1/orgs/{org_id}/teams/{team_id}",
  tag: people,
  summary: "Read one team",
  access: "principal",
  action: "team.read",
  status: 200,
  params: team,
  response: teamView,
} as const satisfies Operation;
```

Add it to the list at the end of that file. If it needs a new `action`, add that to the [permission matrix](../../packages/contracts/authz/permission-matrix.v1.json) and by hand to `test/authority.ts`. The two have to agree, so a mistake has to be made twice to go unnoticed.

**2. Do the work** in the service. `s.tx` is the transaction, and row-level security already limits it to the caller's organization:

```ts
get(call: Call<typeof getTeam>) {
  return this.access.run(call, (s) => one(s, internal("team", call.params.team_id)));
}
```

**3. Bind it** in the controller:

```ts
@Op(operations.getTeam)
get(@Input() call: Call<typeof operations.getTeam>) {
  return this.teams.get(call);
}
```

The compiler checks input and answer against the schemas. Then:

- Write an integration test for what is special about it. Permissions and foreign organizations are tested for every operation by themselves; `isolation.test.ts` says so if it needs help, for example with a new kind of ID.
- Run `pnpm --filter @agentforge/api-gateway contracts:export` and commit the new OpenAPI document and client.
- `pnpm backend:test unit integration isolation` runs the tests on a database of their own.

### Flags

| Flag | Use it when |
|---|---|
| `idempotent` | The request creates something. A repeated one gets the first answer |
| `revision` | It changes something that others may change too. It needs `If-Match` |
| `exclusive` | It changes who belongs to an organization or what they may do. Such requests run one after another |
| `recent` | The person must have signed in within 15 minutes, whatever their role |
| `fresh` | An answer from a moment ago about the session is not good enough |
| `provisional` | Nothing can fill the answer yet, so its shape may still change |

`src/api/operation.ts` explains all of them, and refuses to start with a combination that makes no sense.

## Rules that a check enforces

| Rule | Enforced by |
|---|---|
| Controllers do not touch the database, modules do not import each other, SQL is never put together from values | `pnpm --filter @agentforge/api-gateway lint` |
| Published operations stay compatible, and a migration on `main` never changes | `contracts:check` |
| An older database can be upgraded, a failed migration changes nothing, a backup brings everything back | `migrations.test.ts` and the suite `restore` ([guide](../../docs/operations/control-plane-restore.md)) |
| Every operation in an organization has a rule and a test from outside it | Start-up check and `test:isolation` |
| Every statement finds its rows through an index | The integration tests. Their plans are in `coverage/plans/` |
| Every table names the class of its data, and secrets are encrypted or hashed | `data-classes.test.ts` |
| Every setting is described | `pnpm env:templates --check` |

## Logs

One JSON object per line, without tokens, addresses, names or request bodies. Events that somebody should look at:

| Event | Meaning |
|---|---|
| `http.internal_error` | A defect. The `request_id` is also in the answer the caller got |
| `security.outside_organization` | Somebody asked for an organization they do not belong to |
| `security.audit_chain_broken` | An audit trail was changed outside the application |
| `security.tenant_mismatch` | A consumer received an event of another tenant and refused it |
| `identity.provider_failed` | The identity provider did not answer or refused us |
| `evidence.not_released` | A question about evidence got no answer; `reason` says why |
| `mail.failed`, `relay.dead_lettered` | A message or event was given up |

## Decisions behind it

[HTTP](../../docs/adr/ADR-0027-control-plane-http.md) · [PostgreSQL](../../docs/adr/ADR-0028-control-plane-postgres.md) · [sessions](../../docs/adr/ADR-0035-sessions-sign-in-and-online-checks.md) · [roles](../../docs/adr/ADR-0042-organizations-roles-and-permission-matrix.md) · [operations](../../docs/adr/ADR-0043-one-registry-for-operations.md) · [service identities](../../docs/adr/ADR-0044-service-identities.md) · [evidence](../../docs/adr/ADR-0045-cases-and-access-to-evidence.md) · [email and retention](../../docs/adr/ADR-0046-transactional-email-and-operational-retention.md)
