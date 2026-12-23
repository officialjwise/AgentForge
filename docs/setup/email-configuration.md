# Email

**State:** every message AgentForge needs for Phase 3 customers is written, sent and tested in the local inbox. So is every message to staff. No message has ever been sent to a real mailbox. The owner chose Resend for staging, and [Staging configuration](staging-configuration.md#email-through-resend) has its settings. Nothing is chosen for production.

## Two senders

| Sender | Messages | Mail server is set in |
|---|---|---|
| Keycloak | Everything about signing in: confirming an address, a new password, second factors, a locked account, connected providers | The `smtpServer` settings of each realm |
| The relay of the control plane | Everything about AgentForge: welcome, a changed address, ended sessions, invitations, teams, projects and roles. For staff: approvals, roles, recoveries and access to a customer's organization | The variables in the table below |

Each message has exactly one sender, so no event produces two. The [email package](../../packages/email/README.md) lists all of them and explains how delivery, repeats and failures work.

## On a development machine

Both senders use the mail catcher that `pnpm setup:dev` starts. It keeps the messages, shows them at <http://localhost:58025>, and has no way to forward one. It refuses every address that does not end in `.test`, except those in `DEV_MAIL_ADDRESSES`.

```bash
pnpm mail:gallery            # sends one example of every message to the inbox
pnpm mail:preview <folder>   # writes the same examples as HTML and text files
```

The examples are marked as previews. They include four messages that nothing sends yet.

The relay refuses to start in development when `SMTP_HOST` is not this machine. This is why a real provider can only be tried on a staging server.

## On a server

Any provider with an SMTP server works without a change to the code. Staging uses Resend, and its values are in [Staging configuration](staging-configuration.md#email-through-resend). For production nothing is decided. For AWS, the planned cloud, Amazon SES is the obvious one to look at first.

### 1. Before the technical part

1. Choose the provider. Check where it stores messages and for how long, what its data processing agreement says, and how it reports addresses that do not exist.
2. Choose the domain that messages come from (OD-03), for example a subdomain used for nothing else.
3. Prove to the provider that the domain is yours, and add the DNS records it gives you for SPF and DKIM. Add a DMARC record as well. Without these, many mailboxes refuse the messages or put them into spam.
4. Create SMTP credentials for staging and production separately, and if the provider allows it, for Keycloak and the relay separately.

### 2. The relay

| Variable | Value |
|---|---|
| `SMTP_HOST` | The provider's SMTP server |
| `SMTP_PORT` | `587`, or `465` with `tls` |
| `SMTP_SECURITY` | `starttls`, or `tls`. A server never accepts `none` |
| `SMTP_USER`, `SMTP_PASSWORD` | The credentials, from the secret manager |
| `MAIL_FROM` | An address at your domain, for example `no-reply@` followed by the domain |
| `MAIL_REPLY_TO` | Optional. Where answers go, such as a support mailbox |

Check them on the server before the first start:

```bash
pnpm env:check --environment
```

It names every value that is missing or not allowed. The first message shows whether the connection works. If the provider refuses the credentials, no message is lost: the messages wait, and the relay logs `mail.retried` with the reason in `last_error_code`.

### 3. Keycloak

Each realm has its own sender under **Realm settings**, **Email**: address, display name, server, port, encryption and credentials. The reviewed values are in `smtpServer` of the two realm files in `infrastructure/identity/`.

Today these files describe the local mail catcher, which has no password. Giving a hosted Keycloak the provider's credentials from a secret manager is part of hosting it, in Phase 9. The password must never be written into a realm file.

### 4. Try it

Send each kind of message to test mailboxes you own at Gmail, Outlook and Apple. Check the look in light and dark mode, the links and their expiry, and that nothing lands in spam. Record it, because this has never been done.

## What a message may contain

- Links work once and expire. The message says when, and takes the time from the real setting.
- A password, an authenticator key or a recovery code is never sent.
- Addresses, names and links never appear in logs or audit entries.
- Messages load nothing from the internet and have no tracking.
