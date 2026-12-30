# ADR-0046: Transactional email and how long operational records stay

| Field | Value |
|---|---|
| Status | Accepted (2026-12-29) for development only. It comes back to the owner with the decision on how long audit records are kept (OD-08) |
| Approval basis | The owner's written decision, 2026-12-29 (DEC-1D-308, recorded in coordination records not yet published), after the review of the [Phase 3 gate report](../planning/handoffs/2026-12-29-phase-3-gate.md#132-the-adrs-of-section-9). It covers this record as it was on that day, and closes no open owner decision. The domain that messages come from stays open (OD-03). |
| Date | 2026-12-22 |
| Deciders | Daniel Amoako Kodua (product owner, J-Wise Tech Solutions); proposed by the Phase 3B Claude Code session |
| Finalize in | Phase 3B gate review. The retention periods are revisited with OD-08 |
| Related | [ADR-0028](ADR-0028-control-plane-postgres.md) (outbox, at-least-once delivery); [ADR-0034](ADR-0034-identity-provider-and-token-strategy.md); [ADR-0035](ADR-0035-sessions-sign-in-and-online-checks.md); [prompt 03b](../../prompts/03b-identity-authorization-evidence-api.md); FR-IDN-005 |

## Context

Invitations, changed roles, new second factors and address changes have to reach people by email. Two programs know about these events: Keycloak for everything about signing in, and the API for everything about organizations. Without a rule, both would write to the same person about the same thing, in two designs.

The queues that deliver mail and events also fill the database with rows that nobody needs a month later. Some of them describe people.

## Decision

### Email

1. **One catalogue, one owner per message.** [`catalogue.v1.json`](../../packages/email/src/catalogue.v1.json) lists each message with its trigger, recipient, values, sensitivity and the one program that sends it. A message that no program sends yet is listed as `prepared`, with what it waits for, and cannot be queued.

2. **One package renders everything.** `@agentforge/email` produces HTML and plain text for the API, and the FreeMarker themes for Keycloak from the same templates. CI fails when the generated themes differ. Later services use the same package.

3. **A message is part of the change it tells about.** It is queued in the same transaction, encrypted, with a key made of template, event and person. No change means no message, and one event means one message.

4. **The relay process delivers.** It is the process that already sends events (ADR-0028). It claims one message at a time and hands it to an SMTP server. Delivery is at least once: if the process dies after the server took a message, the person gets it twice, with the same Message-ID. While the server is down, all mail waits. A message whose link has expired is never sent.

5. **What a message may contain.** Values are always escaped text. No password, authenticator key or recovery code. Nothing loaded from the internet, no tracking. Expiry times come from the real setting. An address that nobody has confirmed gets only the message that confirms it, or an invitation, and is not greeted by name.

6. **Nobody can flood a mailbox.** One address gets at most 20 messages of one kind and five invitations per hour, counted across all organizations.

7. **Development cannot reach a real mailbox.** Development and test accept only a mail server on the same machine. The local one keeps messages and cannot forward them. Staging and production accept only an encrypted connection.

### How long operational records stay

8. **A policy in the database decides, not the program.** The relay removes old rows once an hour. PostgreSQL refuses to let it remove a younger one.

   | Record | Removed |
   |---|---|
   | Content of a message: address, name, links | At once when it is sent, withdrawn or given up |
   | The rest of its row: template, times, error code | 30 days later |
   | Delivered events | 30 days after the stream took them |
   | Events that could not be delivered | Never automatically. Somebody has to look at them |
   | Answers kept for repeated requests | 24 hours |
   | Browser sessions | 7 days after they expired |
   | Sessions at the provider | 30 days after they were last used |
   | Events in the stream (NATS) | 14 days, at most 30 (`STREAM_AGE_S`) |
   | Audit entries, access records, cases, scopes | Never automatically. That is OD-08 |

9. **The stream's age limits the delivery promise.** An event is delivered at least once to a consumer that is not away for longer than that. The first consumer with a table of processed events has to keep it at least as long.

## Alternatives considered

| Alternative | Why not chosen |
|---|---|
| Keycloak sends everything | It knows nothing about organizations, invitations or roles |
| The API sends everything, Keycloak's messages included | Confirmation and password links are Keycloak's own. Taking them over would copy its token handling |
| Send while handling the request | A slow mail server would slow every request, and a crash would lose the message |
| A mail provider's own templates and interface | Texts would live outside the repository, and changing the provider would mean a rewrite. Any provider can still be used through SMTP |
| A third-party template library | One more dependency with its own releases, for a dozen simple blocks |
| A separate mail service | Another deployment without a reason yet. The package and the queue can move later |

## Consequences

### Positive

- Invitations and security notices work, are tested against a real queue and look the same whoever sends them.
- A copy of the database contains no address or link of a message, sent or waiting, that can be read without the key.
- Adding a message takes one catalogue entry, one template and one example.

### Negative and risks

- A person can receive a message twice after a crash.
- Messages were never opened in Gmail, Outlook or Apple Mail, and never left this machine. Whether mailboxes accept them depends on the domain and the provider, which are not chosen.
- English is the only language.
- Keycloak has one subject per kind of event and sends at once, without a queue. If the mail server is down at that moment, the person has to ask again.
- The list of retention periods describes development. It is not a privacy policy.

## Follow-ups

| Item | Where |
|---|---|
| Messages for staff events | Done in Phase 3C |
| Preferences for optional messages, notifications inside the product | With the features that need them |
| Provider, sending domain, SPF, DKIM and DMARC | [Email configuration](../setup/email-configuration.md) |
| Retention of audit entries and access records | OD-08 |

## Owner decisions pending

- OD-08: retention, including audit entries and access records.
- OD-03: the domain that messages come from. For staging the owner chose Resend and a temporary domain on 2026-12-23. The provider for production is open.

## References

- [Email package](../../packages/email/README.md), [migration 0008](../../services/api-gateway/migrations/0008_mail_queue.sql) and [0013](../../services/api-gateway/migrations/0013_retention.sql)
- RFC 5321 and RFC 5322 (mail), RFC 3834 (automatic messages)
