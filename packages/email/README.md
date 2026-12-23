# AgentForge transactional email

One catalogue, one set of templates and one renderer for every message AgentForge sends. The API gateway's
relay process sends its own messages with this package. Keycloak sends the messages that belong to signing
in, with themes this package generates.

```text
catalogue.v1.json   who sends which message, when, to whom, with which values
templates.ts        what each message says
render.ts           fills a template for one reader  →  Document
html.ts, text.ts    Document  →  HTML and plain text
mime.ts, smtp.ts    the finished message on its way to a mail server
keycloak.ts         the same templates as FreeMarker files for Keycloak
```

## Commands

From the repository root:

```bash
pnpm mail:gallery            # sends one example of all messages to the local mail catcher
pnpm mail:preview <folder>   # writes the same examples as HTML and text files
pnpm mail:themes             # writes Keycloak's email themes again; --check only compares
pnpm --filter @agentforge/email test
```

The gallery needs the mail catcher (`pnpm identity:start`) and shows up at <http://localhost:58025>. Every
example is addressed to a made-up person, has "[Preview EM-0xx]" in its subject and a strip above the
message that says it is an example. It connects to `127.0.0.1` only. Running it again sends a new set; the
catcher keeps the newest 500 messages in memory.

These examples show how a message looks. They do not show that AgentForge sends it at the right moment:
the gateway's integration tests and `pnpm identity:journeys` do that.

## The catalogue

Each entry has one `owner`, so no event can produce two messages. `status` says what is true today:

| Status | Meaning |
|---|---|
| `active` | The owner sends it. Only these can be queued |
| `prepared` | The template exists and is tested. Nothing sends it yet; `dependency` says what is missing |
| `design_only` | A design for a later phase. Run time ignores it |

`account.email_verified` (EM-003) and `account.created` (EM-008) are prepared on purpose: they would
arrive together with the welcome message and say the same.

To add a message:

1. Add the entry, with every value it needs and its type.
2. Add a template with the same key in `templates.ts` and an example in `samples.ts`.
3. Run the tests. They render every entry with and without its optional values, with hostile values and
   with missing ones.
4. When Keycloak is the owner, add it to `keycloak.ts` and run `pnpm mail:themes`.

## Rules the code enforces

- **Values are text.** Every value is escaped. Nothing a user types can add markup, a style or a link. An
  invisible character after a dot keeps mail programs from turning a name such as "example.com" into a
  link.
- **Links** use `https`, or `http` on this machine only, and never carry credentials.
- **No remote content.** The mark travels inside the message. There is no tracking pixel, web font or
  script.
- **An error never contains a value**, because a value can be a link that lets its holder in.
- **An unproven address is not greeted by name.** Anyone can type somebody else's address together with a
  name of their choice. Keycloak's messages greet with a first name only when it is plainly a name.
- **Expiry times are the real ones.** They come from the invitation or from Keycloak's own settings.
- HTML and plain text say the same. A test compares them.

## Delivery

Keycloak sends its own messages at once, without a queue. Everything else takes this way:

1. The API that makes a change queues the message about it in the same database transaction
   (`services/api-gateway/src/mail/queue.ts`). If the change is rolled back, there is no message.
   Recipient and values are stored encrypted. The customer API and the administration each use a key of
   their own.
2. The relay process (`pnpm --filter @agentforge/api-gateway relay`) holds both keys. It takes the message
   that has waited longest, renders it and hands it to the mail server (`src/mail/courier.ts`).
3. The content is erased as soon as the message is sent, given up or withdrawn. For 30 more days the row
   says when that was, which template it used and which error code it ended with.

| Question | Answer |
|---|---|
| The mail server is down | All mail waits, for one second at first and at most one minute. Nothing is lost |
| One message fails | It is tried again after a growing pause of up to 15 minutes, at most 100 times |
| The server refuses the recipient or the message for good | The message ends as `failed` |
| The link in a message has expired | The message is never sent and ends as `failed` |
| The same event is handled twice | One message per event and person |
| The process dies after the server took a message | The message goes out again with the same Message-ID, so a person can receive it twice |
| Somebody causes many messages | At most 20 of one kind to one address in an hour, and five invitations. Staff get at most 30 of one kind |
| Stopping the process | It finishes the message in hand, which takes at most 30 seconds. Give a container 35 |

Logs name a message by its ID and template, never by address, name or link. The numbers of sent, retried
and failed messages are in the `mail.metrics` log event.

The mail server is configured with `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURITY`, `SMTP_USER`, `SMTP_PASSWORD`,
`MAIL_FROM` and `MAIL_REPLY_TO`. Development and test accept only a server on this machine; staging and
production accept only an encrypted connection. With `MAIL_DELIVERY=off` messages stay in the queue.

`Smtp` opens one connection per message. With `starttls` or `tls`, nothing is sent before the connection is
encrypted and the certificate is checked. A password is never sent without encryption. Errors have a short
code and the server's number, never its text, because servers repeat addresses in their answers.

A failure is `permanent` only when the server refuses the recipient or the message for good. Everything
else, a wrong password included, is a fault that somebody can repair while the message waits.

Any provider with an SMTP server works without a code change. A provider with its own interface needs one
class that implements `Transport`.

## Languages

English is the only language so far. The English sentence is the key of its translation: a language is one
table in `render.ts`, plus `messages_<tag>.properties` for Keycloak. Dates name the month and the time zone.

## Checked and not checked

Automated tests cover rendering, escaping, long and missing values, the message format and the SMTP
conversation. The messages were **not** opened in Gmail, Outlook or Apple Mail; do that with real accounts
before a public launch.

The colours, sizes and block designs are described in `docs/design/notifications/README.md` once the
customer web branch that holds it is merged. `src/tokens.ts` comes from the same design.
