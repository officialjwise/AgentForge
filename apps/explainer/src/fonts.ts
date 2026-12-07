import interUrl from "@fontsource-variable/inter/files/inter-latin-opsz-normal.woff2";
import monoUrl from "@fontsource-variable/jetbrains-mono/files/jetbrains-mono-latin-wght-normal.woff2";
import { cancelRender, continueRender, delayRender } from "remotion";

/**
 * The film uses the website's self-hosted typefaces (SIL OFL 1.1, see THIRD_PARTY_NOTICES.md).
 * Rendering waits until both are loaded, so no frame is ever captured with a fallback font.
 */
const handle = delayRender("Loading Inter and JetBrains Mono");

Promise.all([
  new FontFace("Inter Variable", `url(${interUrl}) format("woff2")`, { weight: "100 900" }).load(),
  new FontFace("JetBrains Mono Variable", `url(${monoUrl}) format("woff2")`, {
    weight: "100 800",
  }).load(),
])
  .then((faces) => {
    for (const face of faces) document.fonts.add(face);
    continueRender(handle);
  })
  .catch((err: unknown) => cancelRender(err));
