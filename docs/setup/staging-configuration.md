# Staging configuration

**State:** prepared on paper. There is no staging server, no address answers, and no message goes to a real mailbox. The owner chose Resend as the email provider for staging and a temporary domain for testing (2026-12-23). Creating DNS records, hosting anything and sending real email each need a separate approval.

This page uses two placeholders. The real names stay out of this public repository.

| Placeholder | Meaning |
|---|---|
| `STAGING` | The host of the web application, such as `app.example.com` |
| `CONSOLE` | The host of the staff console, which is not decided yet |

## Addresses

| Address | What answers there |
|---|---|
| `https://STAGING` | The customers' web application. It forwards `/api` to the customer API, so a browser only ever talks to this one origin |
| `https://auth.STAGING` | Keycloak's pages for signing in. Its administration interface (`/admin` and the `master` realm) must not be reachable from the internet |
| `https://api.STAGING` | The same customer API for programs and the command line, which have no browser session |
| `mail.STAGING` | No website. The domain that email comes from, so only DNS records |
| `https://CONSOLE` | The staff console. **Open:** it needs a host of its own that is not public (OD-20) |

Other websites under the same parent domain cannot read or replace a session: the name of the cookie starts with `__Host-`, which ties it to one host.

## Callback addresses

Enter them exactly like this. `https`, the host, the realm name and the ending all count, and there is no slash at the end.

| Where | Field | Value |
|---|---|---|
| Google, OAuth client for staging | Authorized redirect URI | `https://auth.STAGING/realms/agentforge-customer/broker/google/endpoint` |
| GitHub, OAuth app for staging | Authorization callback URL | `https://auth.STAGING/realms/agentforge-customer/broker/github/endpoint` |
| Keycloak, customer realm, client `forge-web` | Valid redirect URI | `https://STAGING/api/v1/auth/callback` |
| | Valid post logout redirect URI | `https://STAGING/auth/signed-out` |
| | Backchannel logout URL | `https://api.STAGING/api/v1/auth/backchannel-logout` |
| Keycloak, staff realm, client `forge-admin-console` | Valid redirect URI | `https://CONSOLE/admin/v1/auth/callback` |
| | Valid post logout redirect URI | `https://CONSOLE/auth/signed-out` |
| | Backchannel logout URL | The administration API's own address inside the network, with `/admin/v1/auth/backchannel-logout` |

A GitHub OAuth app takes a single callback address, so staging needs an app of its own in any case. For Google, use a separate client as well: a leaked local secret is then worth nothing on staging.

## Settings of the processes

[`.env.staging.example`](../../.env.staging.example) lists everything a process needs. These follow from the addresses:

| Variable | Value |
|---|---|
| `AF_STAGE`, `NODE_ENV` | `staging`, `production` |
| `WEB_ORIGIN` | `https://STAGING` |
| `OIDC_ISSUER` | `https://auth.STAGING/realms/agentforge-customer` |
| `AUTH_PROVIDERS` | `password,google,github`, once Keycloak has both credentials |
| `ADMIN_ORIGIN` | `https://CONSOLE` |
| `STAFF_OIDC_ISSUER` | `https://auth.STAGING/realms/agentforge-staff` |
| `STAFF_FACTOR` | Leave it out. A server accepts nothing but a passkey for staff |

The staff realm asks for a passkey as well. `STAFF_MINIMUM_ACR` in its [file](../../infrastructure/identity/staff-realm.json) lowers that for a developer's machine, and no other environment may set it.

## Email through Resend

Resend has an SMTP server, so nothing in the code changes. The relay and Keycloak both send through it, each with a key of its own.

| Setting | The relay | Keycloak, **Realm settings**, **Email** |
|---|---|---|
| Server | `SMTP_HOST=smtp.resend.com` | Host `smtp.resend.com` |
| Port and encryption | `SMTP_PORT=465`, `SMTP_SECURITY=tls` | Port `465`, SSL on |
| User name | `SMTP_USER=resend` | `resend` |
| Password | `SMTP_PASSWORD`, an API key | Another API key |
| Sender | `MAIL_FROM`, an address at `mail.STAGING` | The same address |

Port 587 with `starttls` works too. The values are from [Resend's SMTP guide](https://resend.com/docs/send-with-smtp), which recommends 465 in its [announcement](https://resend.com/changelog/smtp-service).

1. Add `mail.STAGING` as a domain in Resend, not the domain above it. Whoever holds a key can then send as this one name only.
2. Create the DNS records that Resend shows for it, and **only add**: every record belongs below `mail.STAGING`. Records that exist already, for websites and mailboxes of the parent domain, stay as they are. For a new domain Resend may ask for `CNAME` records in place of `TXT` and `MX`, so its dashboard counts, not this page ([adding a domain](https://resend.com/docs/add-a-domain)).
3. Add a `TXT` record for `_dmarc.mail.STAGING` once the domain is verified.
4. Create two keys with **Sending access**, both restricted to this domain ([key permissions](https://resend.com/changelog/new-api-key-permissions)). A key with full access could also read contacts and create more keys.
5. Leave open and click tracking switched off, as it is [by default](https://resend.com/docs/dashboard/domains/tracking). Click tracking would send every sign-in link through somebody else's server.

**Whoever can open the Resend account can read the messages**, including links that still work. Resend [keeps the content for 30 days](https://resend.com/docs/knowledge-base/account-quotas-and-limits), and switching that off has [conditions](https://resend.com/docs/knowledge-base/how-do-i-ensure-sensitive-data-isnt-stored-on-resend) that a new account does not meet. So protect the account with a second factor, share it with nobody, and send only synthetic messages from staging.

Mailpit stays the inbox for development. The relay refuses to start there with any other mail server, and that includes Resend.

## Credentials

Staging has its own value for every one of these. None is copied from a development machine or later used in production.

| Credential | Who creates it | Who reads it |
|---|---|---|
| Google client ID and secret | The owner, in Google's console | Keycloak only |
| GitHub client ID and secret | The owner, in GitHub's settings | Keycloak only |
| Two Resend keys | The owner, in Resend | One the relay, one Keycloak |
| Passwords of the five database and three NATS users | Generated | One process each |
| Private keys of the clients at Keycloak | Generated | The process that the template names |
| Session, cursor and email secrets, for customers and staff separately | Generated | The process that the template names |
| Keycloak's administrator and its database password | Generated | The person who sets it up, and Keycloak |

They belong into the secret manager of the staging server. Until there is one, the owner may keep a key in `~/.agentforge/staging.env` on their own machine. The file is private to the user account, and no command reads it.

## What has to exist first

1. A place to run Keycloak. The configuration here is for development: it has no TLS, and its administration interface answers on the same port. Hosting it is planned for Phase 9.
2. PostgreSQL and NATS on the machine of the control plane, because the processes reach them nowhere else yet.
3. A certificate for every address, and a proxy that forwards `/api` and hides Keycloak's administration.
4. The host of the staff console and the way to it (OD-20).
5. Values for the three periods that production-class stages do not start their operations without (OD-17 to OD-19).

## What to check there

Nothing in this list has ever been done with a real address.

- Registration, sign-in and connecting an account with Google and with GitHub, and giving up halfway
- A second factor after either of them, and signing out everywhere
- That a session of the customer realm opens nothing for staff, and the other way round
- That a staff password, alone or with a code from an app, opens nothing and adds nothing
- That each message arrives at Gmail, Outlook and Apple, looks right in light and dark mode, and passes SPF, DKIM and DMARC
- That Keycloak's `/admin` does not answer from outside
