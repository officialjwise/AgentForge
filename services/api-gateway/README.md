# API gateway

The backend of AgentForge: one code base with an API for customers and another one for our own staff. It is written with NestJS on Fastify, PostgreSQL and NATS.

**State:** it works locally and is tested. It is not deployed anywhere. The API can ask an evidence vault. A developer's machine can have one with made-up data ([how](../../docs/setup/local-development.md#an-evidence-vault)). Without one, every question about evidence answers `evidence.store_unavailable`.

| API | Operations | For |
|---|---|---|
| `/api/v1` | 105 | Customers: sign-in, organizations, people, projects, settings, cases and the way to evidence |
| `/admin/v1` | 74 | Staff: appointments, approvals, customers, configuration, audit trail |
| `/support/v1` | 5 | A member of staff who may read something of one customer for a short time |

To run it, follow [Local development](../../docs/setup/local-development.md). What the customers' operations do is in the [API guide](../../docs/api/customer-api.md), how the administration decides is in the [administration record](../../docs/security/platform-administration.md), and the rules all of them share are in the [conventions](../../docs/api/conventions.md).

## Four processes

| Process | Starts with | Does |
|---|---|---|
| Customer API | `dist/main.js` | Answers customers, and support with a ticket |
| Administration API | `dist/admin/main.js` | Answers staff |
| Relay | `dist/outbox/relay.main.js` | Everything that can wait: events, emails, copies into the customers' audit trails, anchors, comparisons, work at the identity provider, telling the evidence vault what each case may look at, removing old records |
| Decisions | `dist/policy/main.js` | Tells programs of the platform whether a step may happen. Nothing asks it yet |

`pnpm backend:dev` runs the first three. Each of the four has its own database user and its own secrets, and none can do another's work. The commands for migrations, the first owner and a recovery run by hand, as the owner of the database. [Running the control plane](../../docs/operations/control-plane-operations.md) is about operating them.

## Where things are

```text
src/
  api/           the operation type, schemas, request pipeline, pages
  authz/         the permission matrix, the decision, the transaction around it
  modules/       one folder per subject: operations, controllers, services
  admin/         the administration: the same layers again, for staff
    authz/       the matrix, the decision, the transaction around it
    governance   requests that need a second person or a waiting time
    ports/       the only statements that touch the customers' tables
    ceremony/    the first owner, and a recovery
    worker/      what the relay does for the administration
  identity/      tokens, sessions, sign-in at the identity provider
  mail/          the queue and the delivery of emails
  outbox/        the queue and the delivery of events, clean-up
  policy/        whether a step may happen: programs, questions, permissions, the active rules
  settings/      the platform's settings and switches, for both APIs
  common/        errors, encryption, IDs, limits, logging
  config/        settings, checked before anything starts
  app.module.ts  puts everything together; the only file that may import modules
migrations/      SQL files that never change once they are on main
test/unit        without services
test/integration with PostgreSQL and NATS
test/administration the same, for the administration
test/live        with Keycloak and the mail catcher as well
test/joint       with the process of a real evidence vault that holds made-up data; only when named
```

## What happens to a request

1. The caller is identified, from the session cookie or the bearer token, and the limits are counted.
2. A browser's request that changes something needs its CSRF token.
3. Path, query, headers and body are checked against the operation's schemas.
4. The handler calls `Access.run`. It opens a transaction, reads the caller's roles, decides, does the work, and writes audit entry and events.
5. Only members that the response schema names leave the process.

If anything fails before the end, the transaction is rolled back. A denial is the exception: its audit entry is kept.

A body may have up to 1 MiB (`BODY_BYTES`), and a larger one is refused with 413 before any of these steps. The connection ends with this answer, so the API first reads what the client is still sending, and throws it away. Otherwise the client could see a closed connection instead of the answer. It reads at most 8 MiB, for at most half of `SHUTDOWN_MS` (5 s), and for 32 clients at once ([`common/unread.ts`](src/common/unread.ts)). Beyond that, the connection ends at once.

In the administration, `Desk.run` stands in the place of `Access.run`. It does the same with the staff's roles, and it writes an entry for every decision, also for reading.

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

An operation for staff is made in the same way in `src/admin/`, with `access: "user"` and a `duty` in the place of `action`: one or more actions of the [platform matrix](../../packages/contracts/authz/platform-matrix.v1.json). The matrix is an owner's decision, so do not add a row to it for an operation. A change that needs a second person or a waiting time is a handler of `governance.ts`: `prepare` says exactly what would happen, and `apply` does it once it is approved.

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
| Every staff operation that can change something names an action of the matrix, and only listed kinds of action may be routine | Start-up check |
| Every staff operation leaves an entry in the audit trail | The suite `audited`, after `administration` |
| The administration sees only the columns of the customers' tables that a test names | `boundary.test.ts` |
| Nothing for customers contains an address, a cookie or an operation of the staff | `separation.test.mjs` |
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
| `evidence.vault_call` | A call to the vault gave nothing: `ending` and `code` say how, `custody_id` names the vault's record of its refusal |
| `evidence.vault_unfit` | The vault does not answer, is another one, allows itself more time than the API gives it, or serves nobody. No evidence is read until that is over |
| `evidence.vault_refuses` | The vault refuses one or more organizations, for example because a log has changed. [What to do](../../docs/operations/control-plane-operations.md#an-organization-that-the-vault-refuses) |
| `evidence.state_not_noted` | The staff cannot see how the vault is, because that could not be written down. Reading evidence goes on |
| `evidence.statement`, `evidence.statement_open` | The vault was told that nobody knows how a release ended, or could not be told |
| `security.evidence_scope_differs` | The vault and the API disagree about the scope of a case. The case shows no evidence until a person has looked at it. [What to do](../../docs/operations/control-plane-operations.md#cases-on-which-the-evidence-vault-disagrees) |
| `evidence.organization_not_enrolled` | The vault does not know the organization of a case yet. The case waits and shows no evidence. [What to do](../../docs/operations/control-plane-operations.md#cases-on-which-the-evidence-vault-disagrees) |
| `evidence.store_off` | The relay knows no vault, so no scope is confirmed |
| `mail.failed`, `relay.dead_lettered` | A message or event was given up |
| `platform.finding` | The administration's audit trail, its anchors, a copy or an account does not fit. [What to do](../../docs/operations/control-plane-operations.md#findings) |
| `security.staff_denied`, `security.support_denied` | A member of staff was refused |
| `anchors.off` | The audit trail of the administration has no anchor outside the database |

## Decisions behind it

[HTTP](../../docs/adr/ADR-0027-control-plane-http.md) · [PostgreSQL](../../docs/adr/ADR-0028-control-plane-postgres.md) · [sessions](../../docs/adr/ADR-0035-sessions-sign-in-and-online-checks.md) · [roles](../../docs/adr/ADR-0042-organizations-roles-and-permission-matrix.md) · [operations](../../docs/adr/ADR-0043-one-registry-for-operations.md) · [service identities](../../docs/adr/ADR-0044-service-identities.md) · [evidence](../../docs/adr/ADR-0045-cases-and-access-to-evidence.md) · [the vault](../../docs/adr/ADR-0052-reading-evidence-through-the-vault.md) · [email and retention](../../docs/adr/ADR-0046-transactional-email-and-operational-retention.md) · [personal workspaces](../../docs/adr/ADR-0048-personal-workspaces.md) · [administration](../../docs/adr/ADR-0047-administration-entry-point.md)
