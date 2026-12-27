# Owner credentials checklist

Everything around credentials, accounts and settings that needs Daniel, in one place. It contains no values and never will.

**Nothing here blocks development.** The backend runs and is tested without any of it.

## What to do first

| Order | What | Why now |
|---|---|---|
| 1 | Finish trying [Google](oauth-google.md#3-try-it) and [GitHub](oauth-github.md#3-try-it) sign-in on your machine | The credentials are in place since 2026-12-23. [Some steps are still open](../evidence/phase-3b/README.md#trying-google-and-github-for-real) |
| 2 | Read [Staging configuration](staging-configuration.md), and decide on the address of the staff console | You chose Resend and a testing domain. The console's address is the one name still missing |
| 3 | Read the decisions in [section F](#f-configuration-required-before-production-deployment) that are marked "before Phase 3C goes into production" | Phase 3C is built with these left open on purpose |

Everything else can wait for the phase named with it.

## A. Automatically configured during development

`pnpm setup:dev` and `pnpm db:seed` do all of this. There is nothing for you to do.

- PostgreSQL with a separate database role for the API, the relay and the migrations
- NATS with a separate user for the API, the relay and the setup, and the event stream
- Keycloak with one realm for customers and one for staff, their clients, sign-in rules, second factors and sign-in pages
- Google and GitHub as prepared providers that stay switched off
- The local inbox for all emails
- Ten example customers, eleven example staff members and two example organizations

## B. Generated locally without owner involvement

`pnpm setup:dev` creates these with a cryptographically secure generator. Only your user account can read the files, and Git never sees them.

| What | Where |
|---|---|
| Passwords of the five database and three NATS users | `.env` |
| Keys that protect sessions, page cursors and queued emails, for customers and staff separately | `.env` |
| Private keys of the customer API, the administration API and the relay at Keycloak | `.env` and `~/.agentforge/identity/identity.env` |
| Private keys of two test services | `~/.agentforge/identity/identity.env` |
| Passwords of Keycloak's database and its setup account, and your administrator password | `~/.agentforge/identity/identity.env` |
| Passwords and authenticator keys of the example accounts | `~/.agentforge/identity/users.json` |

The container superuser password, `PG_BOOTSTRAP_PASSWORD`, is used by the start of the container and by the integration tests, never by a service. The key that hides session numbers in custody records is derived from `SESSION_SECRET`.

To read a password, use a command instead of opening a file: `pnpm identity:credentials admin --copy`.

## C. Credentials you must obtain

| Credential | Goes into | Needed for | Steps |
|---|---|---|---|
| Google client ID and secret | `~/.agentforge/identity/identity.env` | Trying Google sign-in | [Google sign-in](oauth-google.md) |
| GitHub client ID and secret | `~/.agentforge/identity/identity.env` | Trying GitHub sign-in | [GitHub sign-in](oauth-github.md) |
| Two Resend keys for staging, one for the relay and one for Keycloak | The secret manager of the staging server. Until it exists, `~/.agentforge/staging.env` | Sending real emails | [Staging configuration](staging-configuration.md#email-through-resend) |

Staging and production need their own Google, GitHub and SMTP credentials. Never reuse the local ones.

## D. Third-party accounts you must create

| Account | State | When |
|---|---|---|
| Google Cloud project for AgentForge | Done for local development | Staging needs a client of its own |
| GitHub OAuth app | Done for local development | Staging needs an app of its own, because an app has one callback address |
| Email provider | Resend for staging. Open for production | Before staging sends emails |
| Domain at a registrar | A temporary domain for testing. AgentForge's own domain is open (OD-03) | Google's brand check and email delivery in production depend on it |

## E. Configuration required before real external testing

In this order. Each guide says what has to happen at each step.

1. Run `pnpm env:check`. All four processes have to be ready.
2. Follow [Google sign-in](oauth-google.md), steps 1 to 3.
3. Follow [GitHub sign-in](oauth-github.md), steps 1 to 3.
4. Try Google and GitHub accounts with the same address, one after the other. The second one has to ask before it connects.
5. Write the date and the results into [Phase 3B evidence](../evidence/phase-3b/README.md).

Real emails need a staging server, which does not exist yet. They cannot be tried from a development machine: it accepts no outside mail server, by design.

## F. Configuration required before production deployment

Nothing is deployed, and nothing may be deployed without your approval.

### Decisions only you can make

| Decision | Reference |
|---|---|
| Where Keycloak runs in production and how large it is. The local memory limit is an experiment | Phases 9 and 13 |
| Whether Keycloak stays the identity provider | OD-10, ADR-0034 |
| Key management service, custody of signing keys and external anchoring | OD-07 |
| How long evidence is kept, the Object Lock mode, and who may place a legal hold | OD-08 |
| AWS account, region and budget | OD-09 |
| Domain and the date from which search engines may list the site | OD-03 |
| Legal review of the privacy notice and the terms | OD-04 |
| Email provider and sender domain for production | [Email](email-configuration.md#on-a-server) |
| A separate operating system user for the evidence vault, and how long its signed requests stay valid in production | Phase 2B |
| Whether Docker Desktop's current terms fit the company, or another container engine is used. Check the terms at that time | |

Before Phase 3C goes into production:

| Decision | Reference |
|---|---|
| Address of the staff console and how staff reach it: a private network or identity-aware access. A list of allowed IP addresses alone is not enough | OD-20, ADR-0016 |
| Which phishing-resistant second factors staff use, and whether to buy security keys | OD-17, ADR-0017 |
| How long a single operator has to wait before approving their own action. Decided for development only | OD-17 |
| Who keeps the recovery key, who hears of every recovery, and how long one waits. Decided for development: the wait | OD-18 |
| The longest emergency access, and when a customer may be told later. Decided for development: the longest time | OD-19 |
| From which amount a second person has to approve | OD-21 |
| The remaining risks R-14, R-18 and R-21, once more. They are acknowledged for development only, and each needs a new decision before production (the owner's written decision, 23 December 2026, DEC-1D-256, recorded in coordination records not yet published) | [Threat model](../security/threat-model.md) |

### Values each server needs

[`.env.staging.example`](../../.env.staging.example) and [`.env.production.example`](../../.env.production.example) list them, and [Environment variables](environment-variables.md) explains each one. In this order:

1. Choose a secret manager, together with OD-07 and OD-09.
2. Generate new secrets and keys for that environment. Never copy local ones.
3. Give each process only the values that the template marks with its name.
4. Run `pnpm env:check --environment` in that environment. A process with a missing or unsafe value refuses to start and names it.

## G. Configuration belonging to future phases

None of these exists in the code yet. Do not create accounts for them now.

| What | Phase | Notes |
|---|---|---|
| Keys with which the control plane signs requests to the evidence vault outside of a workstation, `EVIDENCE_KEY_FILE` and `EVIDENCE_RELAY_KEY_FILE` | With the first server that has a vault | In local development `pnpm evidence:keys` makes them, and nothing is needed from you. Production key custody is part of OD-07 |
| Evidence vault: its folders, key store and local certificates | 2B | Generated by its own setup command |
| Address of the API for the customer web application, `AF_WEB_API_ORIGIN` | 3D, integration | Read by its server only. Not a secret |
| GitHub App for repositories | 5B | Separate from GitHub sign-in |
| Anthropic and Google Gemini API keys | 6A | Kept on the server, never in a client |
| Signing of builds and the private package registry | 9A | OD-13 |
| AWS access through short-lived roles | 9B | OD-09. No long-lived keys |
| Paid environments for managed execution | 9C | OD-22. Each one needs its own approval |
| Test accounts or sandboxes for the 5D connector catalogue, one provider at a time | 5D, reused by 10B | Each needs its own authorization naming account, scope and any cost. None is needed until 5D starts. The existing Coolify production host is never a test target |
| Apple Developer ID and Windows code signing | 12C | OD-12 |
| Payment provider, prices, currencies and taxes | 14C | OD-11 |
| Hosting of the public documentation | 14B | OD-14 |

### Other decisions waiting for you

They are not about credentials and are listed so that nothing is forgotten:

- The formal acceptance of Phases 2A and 3
- The acceptance of ADR-0018, ADR-0035, ADR-0042 to ADR-0048, and of ADR-0040 for production
- The open points of version 1.1 of the evidence transport
