import reserved from "@agentforge/contracts/addresses/reserved.v1.json" with { type: "json" };

/**
 * The addresses this app uses for its own routes, so no organization or project can have them. The
 * list is the contract's (`packages/contracts/addresses/reserved.v1.json`), the same one the API
 * checks: it refuses a new or changed address in it with `address_reserved`. Shared by the preview
 * and the live app.
 */
export const RESERVED_ORG_SLUGS: readonly string[] = reserved.organization;
export const RESERVED_PROJECT_SLUGS: readonly string[] = reserved.project;
