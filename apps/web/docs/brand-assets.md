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

Owner decision DEC-1D-232 (recorded in coordination records not yet published): GitHub's and
Figma's published brand rules count as permission established when the logo is the owner's own
file, unmodified, used only to identify the product, and never suggests a partnership or a working
connector that does not exist yet.

| Provider | Where | What sits beside it | File | Owner's rule |
|---|---|---|---|---|
| GitHub | Sign-in and create-account buttons (`src/components/screens/auth.tsx`, the social buttons) and the page for connecting GitHub as another sign-in method (`/auth/connect-provider`) | "Continue with GitHub"; "Connect GitHub". Sign-in with GitHub is an identity-provider method in the merged 3B realm; in the preview every button runs a sample hand-off and says so | `public/brand/github-invertocat-black.svg` (light theme) and `github-invertocat-white.svg` (dark theme), from GitHub's logo pack, unmodified | <https://brand.github.com/foundations/logo>: a permitted GitHub logo may "inform others that your project integrates with GitHub", unmodified, in black or white, less prominently than our own name or mark |

| File | Source | SHA-256 |
|---|---|---|
| `github-invertocat-black.svg` | `https://brand.github.com/GitHub_Logos.zip` (SHA-256 `05273b4e3255e68c82fabe1343c42fc4f8233c38f67a785422959f6d2c47bbcf` at download, 2026-12-21), `GitHub Logos/SVG/GitHub_Invertocat_Black.svg` | `693d7abe6f899646cc2e96856723b45e95f71885a54910b2749f6decdf7e1ee1` |
| `github-invertocat-white.svg` | Same archive, `GitHub Logos/SVG/GitHub_Invertocat_White.svg` | `ccd84c89b1056345608fc3489357f8acc7397e49a3cdc2d418b6c8016911d47b` |

Not shown, by the same decision:

- **The plugins directory, its details, connect, manage and actions pages show no provider logo,
  GitHub's and Figma's included.** Their sample states ("Connected", "Connect", "Disconnect")
  would suggest a working connector, and none exists yet (Phases 5 and 5A). Every connector has a
  neutral monogram there. A provider's own logo may return to its listing once that connector
  works and the owner's rule allows it.
- **The sample provider page** of the sign-in hand-off ("Not a real GitHub page") shows the
  provider's name only, so that it never looks like the provider's own page.
- Figma's file (`Figma Icon (Full-color).svg` from Figma's brand assets,
  `https://cdn.sanity.io/files/599r6htc/regionalized/9200bce6d92988205ab756696d291c8adcf1ff5b.zip`,
  file SHA-256 `9798b710e015c7f3fa6101779e323568d6a5a022651d427021262ce850467b07`; rule
  <https://www.figma.com/using-the-figma-brand/>) is therefore not in the repository.

Use: decorative images (`alt=""`); the button text names the provider. The connect page shows the
provider's mark alone. AgentForge's mark is never paired with a third-party logo
(`docs/design/brand-guidelines.md`), so no lockup or arrow joins the two.

## Placeholders

Every connector shows a neutral grey monogram tile in the plugins directory (no brand colour), GitHub
and Figma included (see above). The links are the owner rules the owner instruction names; where none is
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

Removed from Forge Web by the owner instruction of 2026-12-23. The disputed files never enter main:
the clean design pull request starts from main without them.

- Plugin directory: every logo, with GitHub's and Figma's removed later the same day under
  DEC-1D-232. These were the Iconify "logos" set 1.2.21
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
