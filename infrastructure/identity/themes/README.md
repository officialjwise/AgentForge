# AgentForge sign-in and email themes

These themes give Keycloak's own pages and emails the AgentForge design. Keycloak still runs every form, check,
session and message: the themes change how a page looks and what it says, never what it does.

| Theme | Used by | Contains |
|---|---|---|
| `agentforge` | Not selected directly | Layout, form controls, icons, styles, fonts and the shared wording |
| `agentforge-customer` | Realm `agentforge-customer` | Customer brand panel and its wording; customer emails; the words of one refusal on the account page |
| `agentforge-staff` | Realm `agentforge-staff` | Staff brand panel, the "Staff environment" band and staff wording; staff emails |

The parent of `agentforge` is Keycloak's `keycloak.v2`, so any page we do not replace still works and
takes our styles through `theme.properties`. The administration console keeps Keycloak's design, and so does
the customers' account page: its parent is `keycloak.v3`, and `account/messages/messages_en.properties` only
changes what it says to somebody who tries to disconnect their only way to sign in.

## How they are installed

- **Local development:** `infrastructure/docker/compose.identity.yaml` mounts this directory read-only at
  `/opt/keycloak/themes`. The realm files select the themes (`loginTheme`, `accountTheme`, `emailTheme`), and
  `pnpm identity:start` applies them. Nothing is copied into a running container, so recreating or restarting it changes nothing.
  Development mode does not cache themes: save a file and reload the page.
- **Production (not provisioned):** copy the three theme directories into the image that is deployed, at
  `/opt/keycloak/themes`. Do not mount them from a host. Production mode caches templates in memory and
  resources in the browser for 30 days, so raise `afThemeVersion` in `agentforge/login/theme.properties`
  whenever a style or a script changes.

Optional environment variables, read by `theme.properties`:

| Variable | Effect | Empty |
|---|---|---|
| `AGENTFORGE_ENVIRONMENT_LABEL` | Label on every page, for example "Local development" | No label. Leave it empty in production |
| `AGENTFORGE_CUSTOMER_URL`, `AGENTFORGE_STAFF_URL` | Where a closing page leads, such as an expired link or "signed out", when Keycloak knows no application to return to | No button |
| `AGENTFORGE_PRIVACY_URL`, `AGENTFORGE_TERMS_URL`, `AGENTFORGE_HELP_URL` | Links in the page footer | The link is not shown |

## Shared design files

`tokens.css`, `workspace.css` and `favicon.svg` are copies of files in `packages/ui`. Never edit the copies.

```bash
node infrastructure/identity/themes/sync.mjs          # copy them again after a design change
node infrastructure/identity/themes/sync.mjs --check  # fails when a copy or a pinned asset differs
```

`pnpm identity:test` runs the same check. `pnpm identity:journeys` walks the sign-in, sign-up, recovery and
sign-out pages of the running stack with synthetic accounts, without a browser. `pnpm identity:verify-restart`
checks that both themes, with every file they load, are there again after a restart and in a new container.

## Emails

The two `email` directories are generated from the templates in `packages/email`, so a message of Keycloak and
a message of the API gateway look and read the same. Never edit them here:

```bash
pnpm mail:themes          # write them again after a change in packages/email
pnpm mail:themes --check  # fails when a file differs
```

A message we do not replace, such as Keycloak's own test message, keeps the text shipped with Keycloak.

## Rules for changes

- Keep field names, hidden fields, form actions and element IDs. Keycloak's flows and scripts use them.
- The messages for wrong credentials are identical, and so are those for a wrong code and for a link that
  was used or has expired. Different wording would tell a stranger that an account exists or is locked. A
  test compares them.
- A field is required unless its label says "(optional)". There are no asterisks.
- Never print a value with `?no_esc` unless Keycloak already sanitized it (`kcSanitize`). User input is
  escaped by FreeMarker.
- No resource from another origin: no font, image, script or tracker.
- A provider's mark stands only inside its own button, beside the words, and never next to AgentForge's mark.
  The colours, font and spacing of Google's button are Google's, not tokens of ours. A test keeps both rules;
  [NOTICE.md](NOTICE.md) says where the guidelines are.
- Wording lives in `messages/messages_en.properties`. To add a language, add `messages_<tag>.properties`
  with the same keys, list the tag under `locales` in `theme.properties`, and allow it in the realm file.

## Upgrading Keycloak

The templates we replace are adapted copies, so a new Keycloak release can change the originals.

1. Extract the themes of the new version:

   ```bash
   docker create --name kc-themes quay.io/keycloak/keycloak:<version>
   docker cp kc-themes:/opt/keycloak/lib/lib/main/org.keycloak.keycloak-themes-<version>.jar .
   docker rm kc-themes
   unzip -q org.keycloak.keycloak-themes-<version>.jar 'theme/*' -d upstream
   ```

2. List the originals that changed: `node infrastructure/identity/themes/sync.mjs --upstream upstream/theme`.
   The account page is in another file, `org.keycloak.keycloak-account-ui-<version>.jar`. Look there and in
   `base/account` whether the two messages that we replace still have the same names.
3. Carry each change over, record the new digests in `upstream.json`, then run `pnpm identity:test`,
   `pnpm identity:verify-restart` and the browser journeys.

The current files are written for and tested with Keycloak **26.8.4** only.

Licences and attributions are in [NOTICE.md](NOTICE.md).
