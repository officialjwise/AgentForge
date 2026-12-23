# Notices for the AgentForge identity themes

The themes contain work from the projects below. Everything else in this directory is proprietary to
J-Wise Tech Solutions.

## Keycloak

The 22 FreeMarker templates listed in `upstream.json` were adapted from the `keycloak.v2` and `base`
themes of Keycloak 26.8.4, copyright Red Hat, Inc. and the Keycloak contributors, and **modified by
AgentForge**. Each file says so in its first lines. They are used under the Apache License 2.0; the full
text is in [LICENSE-keycloak-apache-2.0.txt](LICENSE-keycloak-apache-2.0.txt), copied unchanged from the
pinned Keycloak image.

## Fonts

- Inter, from `@fontsource-variable/inter` 5.3.1, unmodified. SIL Open Font License 1.1:
  [inter-LICENSE.txt](agentforge/login/resources/fonts/inter-LICENSE.txt).
- JetBrains Mono, from `@fontsource-variable/jetbrains-mono` 5.3.1, unmodified. SIL Open Font License 1.1:
  [jetbrains-mono-LICENSE.txt](agentforge/login/resources/fonts/jetbrains-mono-LICENSE.txt).
- Google Sans, weight 500, the Latin part as Google Fonts delivers it (version 77, downloaded on 2026-12-23),
  unmodified. SIL Open Font License 1.1:
  [google-sans-LICENSE.txt](agentforge/login/resources/fonts/google-sans-LICENSE.txt). It is used only for the
  label of Google's button, because Google's guidelines name this font.

## Provider marks

`github-invertocat-black.svg`, `github-invertocat-white.svg` and `google-g.svg` are trademarks of GitHub, Inc.
and Google LLC. They are not licensed components. They are used unmodified, only inside the buttons that sign
in with or connect those providers, always beside the words, and never together with AgentForge's own mark.

- **Google:** the colours, the font, the spacing and the "G" of its button follow the
  [Sign in with Google branding guidelines](https://developers.google.com/identity/branding-guidelines), read on
  2026-12-23. The "G" is cut out of a button file that Google offers there; its shapes and colours are
  unchanged.
- **GitHub:** the black mark stands on light surfaces and the white one on dark surfaces, as the
  [logo guidelines](https://brand.github.com/foundations/logo) ask, read on 2026-12-23.

Read both again before the buttons are used in production. Whether they need a permission beyond these
guidelines is part of the owner's legal review.

## Lucide icons

The shapes in `icons.ftl` and `resources/css/icons.css` come from Lucide 1.88.0:

```text
ISC License

Copyright (c) 2026 Lucide Icons and Contributors

Permission to use, copy, modify, and/or distribute this software for any
purpose with or without fee is hereby granted, provided that the above
copyright notice and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES
WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF
MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR
ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES
WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN
ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF
OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.

---

The following Lucide icons are derived from the Feather project:

airplay, alert-circle, alert-octagon, alert-triangle, aperture, arrow-down-circle, arrow-down-left, arrow-down-right, arrow-down, arrow-left-circle, arrow-left, arrow-right-circle, arrow-right, arrow-up-circle, arrow-up-left, arrow-up-right, arrow-up, at-sign, calendar, cast, check, chevron-down, chevron-left, chevron-right, chevron-up, chevrons-down, chevrons-left, chevrons-right, chevrons-up, circle, clipboard, clock, code, columns, command, compass, corner-down-left, corner-down-right, corner-left-down, corner-left-up, corner-right-down, corner-right-up, corner-up-left, corner-up-right, crosshair, database, divide-circle, divide-square, dollar-sign, download, external-link, feather, frown, hash, headphones, help-circle, info, italic, key, layout, life-buoy, link-2, link, loader, lock, log-in, log-out, maximize, meh, minimize, minimize-2, minus-circle, minus-square, minus, monitor, moon, more-horizontal, more-vertical, move, music, navigation-2, navigation, octagon, pause-circle, percent, plus-circle, plus-square, plus, power, radio, rss, search, server, share, shopping-bag, sidebar, smartphone, smile, square, table-2, tablet, target, terminal, trash-2, trash, triangle, tv, type, upload, x-circle, x-octagon, x-square, x, zoom-in, zoom-out

The MIT License (MIT) (for the icons listed above)

Copyright (c) 2013-present Cole Bemis

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
