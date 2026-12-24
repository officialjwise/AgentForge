import { slugify } from "./project-form";
import { UNSAFE_TEXT } from "./text-rules";

/**
 * An organization's address (its slug) and name, as the contract defines them
 * (`CreateOrganization`): shared by the preview and the live app. The server checks again and is
 * the authority; these are hints that save a round trip.
 */

/**
 * Addresses no organization can have here, because a top-level route of this app uses them. The API
 * does not refuse them yet, so this app does until it does.
 */
export const RESERVED_ORG_SLUGS = ["auth", "account", "api"] as const;

const SLUG_PATTERN = /^[a-z0-9][a-z0-9-]+$/;
export const ORG_SLUG_MAX = 63;
export const ORG_NAME_MAX = 200;

export function isReservedOrgSlug(slug: string): boolean {
  return (RESERVED_ORG_SLUGS as readonly string[]).includes(slug);
}

/** Whether `slug` could be an organization's address: the contract's pattern, and not reserved. */
export function isOrgSlug(slug: string): boolean {
  return (
    slug.length >= 2 &&
    slug.length <= ORG_SLUG_MAX &&
    SLUG_PATTERN.test(slug) &&
    !isReservedOrgSlug(slug)
  );
}

/** Where to go after choosing an organization: the saved destination when it belongs to that organization. */
export function destinationFor(slug: string, ret: string | null): string {
  if (ret && (ret === `/${slug}` || ret.startsWith(`/${slug}/`) || ret.startsWith(`/${slug}?`)))
    return ret;
  return `/${slug}`;
}

/** An address suggested from the name, until the person edits the address themselves. */
export function suggestOrgSlug(name: string): string {
  return slugify(name);
}

export interface OrganizationDraft {
  name: string;
  slug: string;
}

export type OrganizationErrors = Partial<Record<keyof OrganizationDraft, string>>;

export function validateOrganization(draft: OrganizationDraft): OrganizationErrors {
  const errors: OrganizationErrors = {};
  const name = draft.name.trim();
  if (name === "") errors.name = "Enter a name.";
  else if (UNSAFE_TEXT.test(name)) errors.name = "Remove line breaks and control characters.";
  else if (name.length > ORG_NAME_MAX)
    errors.name = `This can be at most ${ORG_NAME_MAX} characters.`;
  const slug = draft.slug;
  if (slug.length < 2 || slug.length > ORG_SLUG_MAX || !SLUG_PATTERN.test(slug))
    errors.slug = `Use 2 to ${ORG_SLUG_MAX} lowercase letters, numbers and hyphens, starting with a letter or number.`;
  else if (isReservedOrgSlug(slug)) errors.slug = "This address is reserved. Choose another.";
  return errors;
}
