# Third-party brand assets in the customer workspace

The sign-in and create-account screens show the GitHub and Google marks on their provider buttons.
Daniel asked for this on 2026-12-21. Final approval of these files, and of how they are used, is
his. The marks belong to GitHub, Inc. and Google LLC. They are used only to identify the sign-in
providers, never as AgentForge branding.

| File in `public/brand/` | Source | Taken from | SHA-256 of the file used |
|---|---|---|---|
| `github-invertocat-white.svg` | GitHub brand toolkit, `https://brand.github.com/GitHub_Logos.zip` | `GitHub Logos/SVG/GitHub_Invertocat_White.svg`, unmodified | `ccd84c89b1056345608fc3489357f8acc7397e49a3cdc2d418b6c8016911d47b` |
| `github-invertocat-black.svg` | Same archive | `GitHub Logos/SVG/GitHub_Invertocat_Black.svg`, unmodified | `693d7abe6f899646cc2e96856723b45e95f71885a54910b2749f6decdf7e1ee1` |
| `google-g.svg` | Google Identity sign-in branding assets, `https://developers.google.com/static/identity/images/signin-assets.zip` | `Android + Web/SVG/Neutral/Theme=Neutral, Show text=No, Shape=Square, Platform=Android+Web.svg` (SHA-256 `99fab3fa571a27e7a5e01b781cade619f94bab0cd0aa179f56e093b1492880cd`), cropped | `29b8c0706e40a208ebd61cfbb7a17a1020845d6123999144e87cbb8c4b5f3b7b` |

Archive checksums at download (2026-12-21): `GitHub_Logos.zip`
`05273b4e3255e68c82fabe1343c42fc4f8233c38f67a785422959f6d2c47bbcf`; `signin-assets.zip`
`ba884069e12093b06bcfd776915081254a7c95094b80d50be2c5dc6bac1c1da1`. The archives are not kept in
the repository.

## The one modification

Google ships the G inside a 40 × 40 button tile. `google-g.svg` keeps the G's own paths, mask and
colours unchanged. It removes only the tile's background square and sets the view box to the G
(`viewBox="10 10 20 20"`). The source file draws its colours with an embedded `foreignObject`
gradient. The browser tests check that the image loads (`naturalWidth > 0`). Whether it renders with
correct colours in every browser is checked only by eye in the private gallery, and only in Chromium.

## Use

- GitHub: the white Invertocat on the dark theme, the black one on the light theme. Never recoloured,
  stretched or combined with other marks.
- Google: the full-colour G in both themes, never recoloured. The button text is "Continue with
  Google".
- Both are decorative images (`alt=""`). The button's visible text names the provider.
- Size: 20 px, inside AgentForge's own button style.

## Open points (owner and legal review)

- Conformance with GitHub's logo guidelines and Google's Sign in with Google branding guidelines
  has not been reviewed. Google's guidelines also cover the button's shape, colours and type; the
  buttons here use AgentForge's style. A review may require Google's standard button.
- Neither provider is configured. The buttons run a sample hand-off that contacts no provider. A
  live integration (3D-4 and identity, Phase 3B) needs registered OAuth clients and a fresh check of
  both guidelines.
- No Microsoft or Apple mark is included. Those providers were removed on 2026-12-21.

## Plugin directory logos

Daniel asked on 2026-12-23 for the providers' own logos in the plugins preview, drawn as the
providers publish them. They are in `src/components/plugins/brand-marks.ts`, generated from two
CC0-1.0 sets and embedded as SVG data URIs in preview code only (no file in `public/`). Each logo
belongs to its owner and identifies that provider's connector only.

| Set | Version | npm tarball SHA-256 | Used for |
|---|---|---|---|
| Iconify `@iconify-json/logos` (SVG Logos by Gil Barbara) | 1.2.21 | `d4ba118bf759f999e7c83daeddeef6feb8d25d9fcbe915151ad9491e637a0300` | 40 full-colour logos |
| Simple Icons | 16.41.0 | `1c3449241d3069e6cdb778f64477ac7e4ebc5fff3e315a46b06d5386eceb42c1` | Google Docs, Sheets and Slides, Render, Coolify, draw.io, Excalidraw, Lucidchart: the single-colour mark in its recorded brand colour |

- Unmodified except for one change: for a logo drawn in black only, a dark-theme copy draws the
  black parts white. Logos with colour or white parts of their own are never changed.
- The generator accepts only SVG drawing elements; any script, event handler, embedded image or
  external reference fails it. A unit test checks the generated file again.
- Decorative images (`alt=""`); the plugin's name is always written beside its logo. Never
  recoloured otherwise, stretched or combined with AgentForge's mark.
- Outlook Mail, Outlook Calendar, Canva, Graphviz and Paystack have no logo in either set (Simple
  Icons removed several at their owners' request) and keep a neutral monogram. Their own brand
  kits would be needed, as for GitHub and Google above.

Open points (owner and legal review): CC0 covers the drawings, not the trademarks. Each brand's
guidelines for showing its logo in a third-party integration directory have not been reviewed;
some (Atlassian, Google, Figma, Discord, Redis, Neon, Datadog, Lucid and others) publish them. A
public release needs that review, and the published logo of each provider, before it ships.
