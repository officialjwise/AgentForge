/**
 * Build mode, inlined at build time by next.config.ts. "fixture-preview" is the isolated fixture
 * preview; "integrated" is every other build and contains no fixture code.
 */
export const ADMIN_MODE: "fixture-preview" | "integrated" =
  process.env.NEXT_PUBLIC_AF_ADMIN_MODE === "fixture-preview" ? "fixture-preview" : "integrated";
