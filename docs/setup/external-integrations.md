# External integrations

What AgentForge uses or will use outside your own machine, how far each part is, and what switches it on. What only the owner can do is collected in the [owner credentials checklist](owner-credentials-checklist.md).

Local development uses none of these. A missing credential switches off its own feature and nothing else.

## Built

| Integration | What works today | What switches it on |
|---|---|---|
| Google sign-in | Everything, tested with a simulated provider and partly with Google itself | Credentials: [Google sign-in](oauth-google.md) |
| GitHub sign-in | Everything, tested with a simulated provider and partly with GitHub itself | Credentials: [GitHub sign-in](oauth-github.md) |
| Email delivery | All messages arrive in a local inbox | A staging server, because development accepts no other mail server. The owner chose Resend for it: [Staging configuration](staging-configuration.md#email-through-resend) |

To see their state:

```bash
pnpm env:check            # Google, GitHub and email, and whether the application offers them
pnpm identity:providers   # whether Keycloak has credentials for Google and GitHub
```

A client application asks `GET /api/v1/auth/providers`. It lists each way to sign in and whether it is available, so an unavailable one is never shown as a button.

An incomplete pair of credentials keeps the provider off, and both commands name the missing value. If `AUTH_PROVIDERS` offers a provider that Keycloak has no credentials for, `pnpm env:check` fails and says so.

## Planned for later phases

None of these is built. Nothing needs to be bought, registered or decided for the current phase.

| Integration | Phase | Open decision |
|---|---|---|
| Sign-in through a customer's own identity provider, and SCIM | 13 | |
| GitHub App for repositories, pull requests, checks, and repository and issue creation | 5B | |
| Anthropic and Google Gemini model access | 6A | |
| Key management service for signing and encryption keys | 9 | OD-07 |
| Build signing and private registry | 9A | OD-13 |
| AWS account, staging and protected evidence storage | 9B | OD-08, OD-09 |
| Hosted Keycloak | 9 and 13 | |
| Connector catalogue (every provider in [5D](../../prompts/05d-connectors-and-plugins.md)): GitLab, Bitbucket; GitHub Issues through the 5B GitHub App; ClickUp, Jira, Linear, Asana, Trello, monday.com, Notion; Gmail, Outlook Mail; Google Calendar, Outlook Calendar; Slack, Microsoft Teams, Discord, Telegram; Google Drive, Docs, Sheets and Slides, Confluence; Supabase, Neon, MongoDB, Redis, Firebase; AWS, Kubernetes, Google Cloud, Azure, DigitalOcean; Vercel, Netlify, Render, Coolify, Railway; Figma, Canva, Penpot; draw.io, Excalidraw, Miro, Lucidchart; Sentry, Datadog, Grafana; Stripe and Paystack in test mode. The local diagram tools Mermaid, PlantUML and Graphviz need no account | 5D, reused by 10B | Each live test account, sandbox or paid plan needs its own owner authorization |
| Code signing and notarization of the desktop application | 12C | OD-12 |
| Payment provider | 14C | OD-11 |

The decisions are listed in the [requirements](../srs/SRS-AF-001.md#14-open-owner-decisions).

## Signing in with Google or GitHub

Both work the same way. Keycloak talks to the provider, and AgentForge never sees a provider's password or token.

| Situation | What happens |
|---|---|
| Somebody signs in for the first time | AgentForge sends a message to the address and creates the account when its link is opened. This also happens when the provider calls the address verified |
| The address already belongs to an account | "You already have an account". The person confirms the connection through a message to that address or with the password of the account. Equal addresses alone never connect anything |
| The account has a second factor | It is asked for after Google or GitHub too |
| Somebody cancels at the provider | They are back on the sign-in page and can choose another way |
| The provider is down or refuses | A page explains it and leads back. Password sign-in is not affected |

A signed-in person connects a provider through `GET /api/v1/auth/login?action=link_google` or `link_github`. This is only for people who are signed in. The browser returns with `action_status` set to `completed`, `cancelled` or `failed`. They get a message about it, also when a connection is removed.

Limits:

- Disconnecting is only possible on Keycloak's own account page, under "Linked accounts". The API's tokens may not change an account.
- Somebody whose only way to sign in is one connected account cannot disconnect it. The page says: "This is your only way to sign in. Add a password or connect another account first." Everybody reads the same words, and they name no account.
- Removing AgentForge in the settings of Google or GitHub does not end AgentForge sessions. Signing out does.
- The page "You already have an account" tells whoever controls a provider account with an address that this address has an AgentForge account.
- Staff cannot sign in with Google or GitHub.

## What has been checked, and what has not

| Part | Checked | Not checked |
|---|---|---|
| Google | The whole journey with a simulated provider that behaves like Google's documentation says. With Google itself: registering, connecting it to an account, signing in again, signing out, and that the only way to sign in stays connected | With Google itself: cancelling, and disconnecting where there is another way to sign in. Keycloak's Google connector has fixed addresses, so its general OpenID Connect connector stood in for it in the simulation |
| GitHub | The whole journey with Keycloak's own GitHub connector and a simulated GitHub. With GitHub itself: registering, arriving in AgentForge, and that an account which is connected already cannot be connected to a second one | With GitHub itself: connecting it to an account, signing in again, cancelling, signing out and disconnecting |
| Email | Content, links and expiry in the local inbox, and delivery over SMTP to a test server | Delivery to a real mailbox, and how Gmail, Outlook and Apple Mail show a message |

The [evidence](../evidence/phase-3b/README.md#trying-google-and-github-for-real) has the date and the version of each result. The simulated providers exist only while a test runs, in a separate realm that the test creates and deletes. The realms people use never contain them.
