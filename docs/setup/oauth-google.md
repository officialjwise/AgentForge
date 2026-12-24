# Google sign-in

**State:** built, and switched off until somebody enters credentials. Without them the Google button is not shown and every other way to sign in works. Everything is tested with a simulated provider. The owner has tried registering, connecting, signing in again and signing out with Google itself, and [some steps are still open](../evidence/phase-3b/README.md#trying-google-and-github-for-real).

Google's pages were read on 22 December 2026. Their wording may have changed since.

## What to enter where

| Google asks for | Value |
|---|---|
| Where to register | [Google Auth Platform](https://console.cloud.google.com/auth/overview) in the Google Cloud console |
| App name | `AgentForge (local development)` |
| Audience | **External** |
| Application type | **Web application** |
| Home page | Leave it empty for local development |
| Authorized JavaScript origins | None |
| Authorized redirect URI. This is the callback URL | `http://localhost:58080/realms/agentforge-customer/broker/google/endpoint` |
| Scopes | `openid`, `email` and `profile`. AgentForge asks for them, there is nothing to set up |

| Google gives you | It belongs in |
|---|---|
| Client ID | `KC_GOOGLE_CLIENT_ID` in `~/.agentforge/identity/identity.env` |
| Client secret | `KC_GOOGLE_CLIENT_SECRET` in the same file |

That file is outside the repository, and only your user account can read it. Never put either value into `.env`, a chat or Git.

## 1. Create the credentials

1. Open the [Google Cloud console](https://console.cloud.google.com/projectcreate) and create a project, for example `AgentForge`.
2. Open the [Google Auth Platform](https://console.cloud.google.com/auth/overview) in that project and register the app: its name, a support address and a contact address. Choose **External** as the audience. Do not choose Personal: it cannot be changed later, and only you could sign in.
3. Open [Clients](https://console.cloud.google.com/auth/clients), choose **Create client** and then **Web application**.
4. Add the redirect URI from the table above. Copy it exactly.
5. Create the client, and copy the client ID and the client secret straight away. Google shows the secret only once.

The app can stay in the status "Testing". Because AgentForge asks only for name, address and profile, anyone with a Google account can sign in, and Google shows no warning.

## 2. Switch it on

1. Open the credentials file:

   ```bash
   open -t ~/.agentforge/identity/identity.env
   ```

2. Fill in three lines. The third lets the local inbox accept your own Google address, which you need for the test below. Nothing is sent to your real mailbox.

   ```text
   KC_GOOGLE_CLIENT_ID=
   KC_GOOGLE_CLIENT_SECRET=
   DEV_MAIL_ADDRESSES=
   ```

3. Give the values to Keycloak. The output has to say `Sign-in with google: configured`.

   ```bash
   pnpm identity:start
   ```

4. Put this line into `.env`. If GitHub is ready too, it is `AUTH_PROVIDERS=password,google,github`.

   ```text
   AUTH_PROVIDERS=password,google
   ```

5. Run `pnpm env:check`. It has to say that Google sign-in is on.

You can see the result in the Keycloak console: realm `agentforge-customer`, **Identity providers**, **Google**. Change the credentials in the file and not there, because the next setup command puts the values from the file back.

## 3. Try it

Start the backend so that the browser returns to it, as the web application is not connected yet:

```bash
WEB_ORIGIN=http://localhost:3001 pnpm backend:dev
```

Use a new private window for every row that starts at Google. In a window where somebody is still signed in, AgentForge just goes on with that person and asks Google nothing.

| Do this | This has to happen |
|---|---|
| Open <http://localhost:3001/api/v1/auth/login?return=/livez&provider=google> and choose your Google account | "Check your inbox" appears. If the address already has an account, "You already have an account" appears instead |
| Open the message in the [local inbox](http://localhost:58025) and follow its link in the same browser window | A page says `{"status":"ok"}`, and <http://localhost:3001/api/v1/auth/session> shows your name and address |
| Open the first address again | You are signed in without another message. An account with an authenticator app is asked for its code |
| Remove AgentForge from the [connections of your Google account](https://myaccount.google.com/connections), open the address once more and cancel at Google. Without removing it first, Google offers no way to cancel | The sign-in page says that Google didn't confirm the sign-in |

Note the date and the result of each row in [Phase 3B evidence](../evidence/phase-3b/README.md). Only then may anything say that Google sign-in works with Google.

What happens when an address already has an account, and how to connect and disconnect Google, is described in [External integrations](external-integrations.md#signing-in-with-google-or-github).

## Staging and production

Create a separate client for each environment. A leaked local secret is then worth nothing elsewhere.

| Setting | Value |
|---|---|
| Authorized redirect URI | `https://<Keycloak host>/realms/agentforge-customer/broker/google/endpoint` |
| Client ID and secret | In the secret manager of that environment, for Keycloak only |
| `AUTH_PROVIDERS` for the customer API | `password,google,github` |

The host name does not exist yet. Hosting Keycloak belongs to Phase 9, and so does the step that hands these values to a hosted Keycloak: today's commands only read the local file.

For production, Google also wants to:

1. have the app published, on the [Audience](https://console.cloud.google.com/auth/audience) page
2. verify the brand before it shows the name and logo. For that you need a domain you own, a home page on it that explains AgentForge and links to the privacy policy, and the privacy policy on the same domain

So the domain (OD-03) and the reviewed legal texts (OD-04) come first.

## When something does not work

| What you see | Cause and remedy |
|---|---|
| Google says `redirect_uri_mismatch` | The address in Google's console differs from the one above. `http`, `localhost`, the port and the ending all count. A change takes five minutes to a few hours to work. |
| There is no Google button | Run `pnpm env:check`. It says whether credentials are missing or `AUTH_PROVIDERS` does not name Google. Restart `pnpm backend:dev` after a change. |
| "We couldn't finish signing you in with that account" | Usually a wrong client secret. Correct the file, run `pnpm identity:start` and try again. |
| "We couldn't send the email" | Your address is not in `DEV_MAIL_ADDRESSES`. Add it, run `pnpm identity:start` and try again. |
| `{"status":"ok"}` appears although Google asked nothing | The window was still signed in. Use a new private window. |
| `request.malformed` with status 400 after connecting Google or setting up a second factor | The result is in the address bar, as `action_status`. This test ends on a health check, which refuses the extra words in its address. The web application has a page for it. |
| `auth.unauthenticated` with status 401 on the session page | Nobody is signed in to AgentForge in this window. Start with the first row. |
| Keycloak knows the new account, and AgentForge does not | The sign-in began on Keycloak's own account page, so it ended there. AgentForge learns of an account when somebody signs in to AgentForge with it. Open the address of the first row. |
| A second message asks you to confirm the address again | You connected Google while you were not signed in, so an account was made and connected in one go. Follow the newer link. |
| It worked before, and now Google does not know the client | Google deletes a client that was not used for six months. Create a new one. |

Keycloak logs the reason for a failure:

```bash
docker compose -p agentforge-identity logs keycloak --since 10m
```

Google's own instructions: [clients](https://support.google.com/cloud/answer/15549257), [audience](https://support.google.com/cloud/answer/15549945), [branding](https://support.google.com/cloud/answer/15549049).
