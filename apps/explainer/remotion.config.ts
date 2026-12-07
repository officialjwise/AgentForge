/**
 * Remotion configuration for the AgentForge explainer (Studio and CLI).
 * scripts/render.mjs and scripts/stills.mjs use the Node APIs instead and repeat the webpack
 * override from src/webpack-override.ts, so all entry points bundle identically.
 */
import { Config } from "@remotion/cli/config";
import { webpackOverride } from "./src/webpack-override";

Config.overrideWebpackConfig(webpackOverride);
Config.setVideoImageFormat("jpeg");
Config.setJpegQuality(95);
Config.setChromiumOpenGlRenderer("angle");
Config.setConcurrency(2);
Config.setCodec("h264");
Config.setCrf(14);
Config.setPixelFormat("yuv420p");
if (process.env.REMOTION_BROWSER_EXECUTABLE) {
  Config.setBrowserExecutable(process.env.REMOTION_BROWSER_EXECUTABLE);
}
