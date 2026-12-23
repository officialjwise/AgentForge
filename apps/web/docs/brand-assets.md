# Third-party brand assets in the customer workspace

**Records cited.** The owner instruction of 2026-12-23 cited below is recorded in coordination
records not yet published.

**Rule (owner instruction of 2026-12-23).** A provider's own logo appears only where permission is
established: the owner's published rule allows this use, and it is recorded here with its link.
Every other provider gets a neutral placeholder. An open licence on a drawing (MIT, CC0) covers the
drawing, not the trademark, and grants no permission to use the mark. No logo is recoloured,
cropped, redrawn or given a dark variant of our own: the dark theme uses the owner's own dark file,
or a placeholder. Permission requests are drafted for the owner's review and never sent by this
project's sessions. Final visual and legal acceptance is Daniel's.

Every logo belongs to its owner and is used only to identify that provider, never as AgentForge
branding.

## Logos shown

| Provider | Where | File | Owner's rule |
|---|---|---|---|
| GitHub | Sign-in button, connect page, GitHub connector | `public/brand/github-invertocat-black.svg` (light theme) and `github-invertocat-white.svg` (dark theme), from GitHub's logo pack, unmodified | <https://brand.github.com/foundations/logo>: a permitted GitHub logo may "inform others that your project integrates with GitHub", unmodified, in black or white, less prominently than our own name or mark |
| Figma | Figma connector | `Figma Icon (Full-color).svg` from Figma's brand assets, unmodified, embedded in `src/components/plugins/brand-marks.ts` | <https://www.figma.com/using-the-figma-brand/>: the marks may identify Figma and show compatibility, truthfully and unmodified, with our own branding more prominent |

| File | Source | SHA-256 |
|---|---|---|
| `github-invertocat-black.svg` | `https://brand.github.com/GitHub_Logos.zip` (SHA-256 `05273b4e3255e68c82fabe1343c42fc4f8233c38f67a785422959f6d2c47bbcf` at download, 2026-12-21), `GitHub Logos/SVG/GitHub_Invertocat_Black.svg` | `693d7abe6f899646cc2e96856723b45e95f71885a54910b2749f6decdf7e1ee1` |
| `github-invertocat-white.svg` | Same archive, `GitHub Logos/SVG/GitHub_Invertocat_White.svg` | `ccd84c89b1056345608fc3489357f8acc7397e49a3cdc2d418b6c8016911d47b` |
| `Figma Icon (Full-color).svg` | "Download brand assets" on Figma's brand page, `https://cdn.sanity.io/files/599r6htc/regionalized/9200bce6d92988205ab756696d291c8adcf1ff5b.zip` (SHA-256 `20bf518e6901634e613d6bfbe53ab8534e795157c0f11b1f68c86dd984c291b2`, fetched 2026-12-23), `Figma Brand Assets/Figma Icon (Full-color)/` | `9798b710e015c7f3fa6101779e323568d6a5a022651d427021262ce850467b07` |

The archives are not kept in the repository. `brand-marks.ts` embeds the GitHub and Figma files byte
for byte as SVG data URIs; a unit test checks that each one is an SVG with nothing that could run.
Figma's file keeps the clear space Figma draws around the icon, so the icon looks smaller than a
tightly cropped mark. It is not cropped.

Use: decorative images (`alt=""`); the provider's name is always written beside its logo. The
connect page shows the provider's mark alone. AgentForge's mark is never paired with a third-party
logo (`docs/design/brand-guidelines.md`), so no lockup or arrow joins the two.

## Placeholders

These providers show a neutral grey monogram tile in the plugins directory (no brand colour) until
permission is established. The links are the owner rules the owner instruction names; where none is
recorded yet, the provider stays a placeholder.

| Provider (connector) | Owner's rule | Note |
|---|---|---|
| Outlook Mail, Outlook Calendar, Microsoft Teams, Azure | <https://www.microsoft.com/en-us/legal/intellectualproperty/trademarks> | |
| Stripe | <https://stripe.com/legal/marks> | |
| Canva | <https://www.canva.dev/docs/apps/rest-apis/brand-guidelines/> | |
| Paystack | <https://paystack.com/terms> | Written permission required, despite the MIT-licensed file in Paystack's repository |
| Gmail, Google Calendar, Google Drive, Google Docs, Google Sheets, Google Slides, Google Cloud, Firebase | <https://google.com/permissions/logos-trademarks> | |
| Google (sign-in button and connect page) | <https://developers.google.com/identity/branding-guidelines> | A neutral dashed ring, no letter: see below |
| AWS | <https://aws.amazon.com/trademark-guidelines/> | |
| Slack | <https://slack.com/terms-of-service/slack-brand> | |
| Jira, Confluence, Trello, Bitbucket | <https://www.atlassian.com/legal/trademark> | Until the connector works |
| GitLab, ClickUp, Asana, monday.com, Linear, Notion, Discord, Telegram, Supabase, Neon, MongoDB, Redis, Kubernetes, DigitalOcean, Vercel, Netlify, Render, Railway, Penpot, draw.io, Excalidraw, Miro, Lucidchart, Mermaid, PlantUML, Graphviz, Sentry, Datadog, Grafana | Not recorded yet | |

Skills are AgentForge's own and keep their tinted monogram.

### Google's "G"

Google's Sign in with Google branding guidelines (read 2026-12-23) allow a custom button only when it
follows Google's specification: the standard-colour "G" unaltered, on Google's light, dark or neutral
fill with Google's stroke, and the label in Google Sans Medium. They forbid the G on its own without
a button boundary and text. Any use they do not cover needs Google's written consent. Forge Web's
buttons use AgentForge's style, and the connect page showed the G by itself, so the G is not shown
in Forge Web. The button reads "Continue with Google" beside a neutral dashed ring.

Before live use (3D-4), the GitHub and Google buttons are checked again against each provider's
current sign-in branding rules. For Google this means its rendered button, its pre-approved assets,
or a custom button built to its specification.

## Removed on 2026-12-23

Removed from Forge Web by the owner instruction of 2026-12-23. The removed files never enter main
through the clean design pull request.

- Plugin directory: every logo except GitHub and Figma. These were the Iconify "logos" set 1.2.21
  and Simple Icons 16.41.0 drawings (CC0), and the files Microsoft (Fluent `outlook_48x1.svg`),
  Canva (`Canva Icon logo.svg`), Stripe (newsroom `favicon.svg`) and Paystack
  (`PaystackHQ/nigerialogos`, MIT) publish.
- The dark variants this project drew by turning black parts white (GitHub, Bitbucket, Linear, AWS,
  Vercel, Railway, Penpot, Miro, Render, Lucidchart). GitHub now uses GitHub's own white file.
- `public/brand/google-g.svg`, the G cropped from Google's sign-in assets
  (`https://developers.google.com/static/identity/images/signin-assets.zip`, SHA-256
  `ba884069e12093b06bcfd776915081254a7c95094b80d50be2c5dc6bac1c1da1` at download, 2026-12-21; the
  cropped file's SHA-256 was `29b8c0706e40a208ebd61cfbb7a17a1020845d6123999144e87cbb8c4b5f3b7b`). The
  identity sign-in theme in `infrastructure/identity/themes/` holds its own copy; that theme is
  maintained separately.

## Open points (owner and legal review)

- Each placeholder provider needs its owner's rule recorded and, where the rule requires it, written
  permission. Requests are drafted for the owner, not sent.
- GitHub's rules also say that no use of its trademarks is allowed without its written permission,
  alongside the uses they list as allowed. Whether listing a connector counts as "show integration"
  without further permission is part of the owner's review.
- Neither sign-in provider is configured. The buttons run a sample hand-off that contacts no
  provider.
