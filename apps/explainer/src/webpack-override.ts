import path from "node:path";
import type { WebpackOverrideFn } from "@remotion/bundler";

/**
 * The video renders the website's own components and content (apps/website/src) so the film
 * stays visually identical to the site. Website files import each other through the `@/` alias,
 * which is resolved here exactly as the website's tsconfig resolves it.
 */
export const websiteSrc = path.resolve(process.cwd(), "../website/src");

export const webpackOverride: WebpackOverrideFn = (config) => ({
  ...config,
  resolve: {
    ...config.resolve,
    alias: {
      ...(config.resolve?.alias as Record<string, string> | undefined),
      "@": websiteSrc,
    },
  },
});
