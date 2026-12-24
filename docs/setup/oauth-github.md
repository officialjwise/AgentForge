# GitHub sign-in

**State:** built, and switched off until somebody enters credentials. Without them the GitHub button is not shown and every other way to sign in works. Everything is tested with a simulated provider. The owner has registered with GitHub itself, and [some steps are still open](../evidence/phase-3b/README.md#trying-google-and-github-for-real).

This is only about signing in. Access to repositories comes in Phase 5B with a separate GitHub App that has its own credentials. Do not reuse this one for it.

GitHub's page was read on 22 December 2026. Its wording may have changed since.

## What to enter where

| GitHub asks for | Value |
|---|---|
| Where to register | [Developer settings, OAuth apps](https://github.com/settings/developers), under your own account or an organization you administer |
| Application type | **OAuth app**, not GitHub App |
| Application name | `AgentForge (local development)` |
| Homepage URL | `http://localhost:3200` |
| Application description | Optional. People see it when they sign in |
| Authorization callback URL. This is the redirect URI | `http://localhost:58080/realms/agentforge-customer/broker/github/endpoint` |
| Enable Device Flow | Off |
| Expire user access tokens | On. AgentForge reads the profile once at sign-in and keeps no GitHub token |
| Scopes | `read:user` and `user:email`. AgentForge asks for them, there is nothing to set up |

| GitHub gives you | It belongs in |
|---|---|
| Client ID | `KC_GITHUB_CLIENT_ID` in `~/.agentforge/identity/identity.env` |
| Client secret | `KC_GITHUB_CLIENT_SECRET` in the same file |

That file is outside the repository, and only your user account can read it. Never put either value into `.env`, a chat or Git.

## 1. Create the credentials

1. Open [OAuth apps](https://github.com/settings/developers) in GitHub's developer settings and choose **New OAuth App**. If you have none yet, the button says **Register a new application**.
2. Fill in the form with the values above. Copy the callback URL exactly.
3. Choose **Register application**. The next page shows the client ID.
4. Generate a client secret on that page and copy it straight away. GitHub shows it only once.

## 2. Switch it on

1. Open the credentials file:

   ```bash
   open -t ~/.agentforge/identity/identity.env
   ```

2. Fill in three lines. The third lets the local inbox accept the primary address of your GitHub account, which you need for the test below. Nothing is sent to your real mailbox.

   ```text
   KC_GITHUB_CLIENT_ID=
   KC_GITHUB_CLIENT_SECRET=
   DEV_MAIL_ADDRESSES=
   ```

3. Give the values to Keycloak. The output has to say `Sign-in with github: configured`.

   ```bash
   pnpm identity:start
   ```

4. Put this line into `.env`. If Google is ready too, it is `AUTH_PROVIDERS=password,google,github`.

   ```text
   AUTH_PROVIDERS=password,github
   ```

5. Run `pnpm env:check`. It has to say that GitHub sign-in is on.

You can see the result in the Keycloak console: realm `agentforge-customer`, **Identity providers**, **GitHub**. Change the credentials in the file and not there, because the next setup command puts the values from the file back.

## 3. Try it

Start the backend so that the browser returns to it, as the web application is not connected yet:

```bash
WEB_ORIGIN=http://localhost:3001 pnpm backend:dev
```

Use a new private window for every row that starts at GitHub. In a window where somebody is still signed in, AgentForge just goes on with that person and asks GitHub nothing.

| Do this | This has to happen |
|---|---|
| Open <http://localhost:3001/api/v1/auth/login?return=/livez&provider=github> and approve at GitHub | "Check your inbox" appears. If your GitHub profile has no last name, "Check your details" comes first |
| Open the message in the [local inbox](http://localhost:58025) and follow its link in the same browser window | A page says `{"status":"ok"}`, and <http://localhost:3001/api/v1/auth/session> shows your name and address |
| Open the first address again | You are signed in without another message. An account with an authenticator app is asked for its code |
| Revoke AgentForge in GitHub under **Settings**, **Applications**, sign in again and cancel at GitHub | The sign-in page says that GitHub didn't confirm the sign-in |

If you tried Google first with the same address, the first row shows "You already have an account" instead. That is right: AgentForge asks before it connects two ways to sign in.

Note the date and the result of each row in [Phase 3B evidence](../evidence/phase-3b/README.md). Only then may anything say that GitHub sign-in works with GitHub.

What happens when an address already has an account, and how to connect and disconnect GitHub, is described in [External integrations](external-integrations.md#signing-in-with-google-or-github).

## Staging and production

Register a separate OAuth app for each environment. A leaked local secret is then worth nothing elsewhere.

| Setting | Value |
|---|---|
| Homepage URL | The address of the web application in that environment |
| Authorization callback URL | `https://<Keycloak host>/realms/agentforge-customer/broker/github/endpoint` |
| Client ID and secret | In the secret manager of that environment, for Keycloak only |
| `AUTH_PROVIDERS` for the customer API | `password,google,github` |

The host name does not exist yet. Hosting Keycloak belongs to Phase 9, and so does the step that hands these values to a hosted Keycloak: today's commands only read the local file.

GitHub shows an app's name and addresses to everyone who signs in, so enter nothing that is not public.

## When something does not work

| What you see | Cause and remedy |
|---|---|
| GitHub says that the `redirect_uri` is not associated with this application | The callback URL in GitHub differs from the one above. `http`, `localhost`, the port and the ending all count. |
| There is no GitHub button | Run `pnpm env:check`. It says whether credentials are missing or `AUTH_PROVIDERS` does not name GitHub. Restart `pnpm backend:dev` after a change. |
| "We couldn't finish signing you in with that account" | Usually a wrong client secret. Correct the file, run `pnpm identity:start` and try again. |
| "We couldn't send the email" | The primary address of your GitHub account is not in `DEV_MAIL_ADDRESSES`. Add it, run `pnpm identity:start` and try again. |
| `{"status":"ok"}` appears although GitHub asked nothing | The window was still signed in. Use a new private window. |
| `request.malformed` with status 400 after connecting GitHub or setting up a second factor | The result is in the address bar, as `action_status`. This test ends on a health check, which refuses the extra words in its address. The web application has a page for it. |
| `auth.unauthenticated` with status 401 on the session page | Nobody is signed in to AgentForge in this window. Start with the first row. |
| Keycloak knows the new account, and AgentForge does not | The sign-in began on Keycloak's own account page, so it ended there. AgentForge learns of an account when somebody signs in to AgentForge with it. Open the address of the first row. |
| A second message asks you to confirm the address again | You connected GitHub while you were not signed in, so an account was made and connected in one go. Follow the newer link. |

Keycloak logs the reason for a failure:

```bash
docker compose -p agentforge-identity logs keycloak --since 10m
```

GitHub's own instructions: [Creating an OAuth app](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/creating-an-oauth-app).
