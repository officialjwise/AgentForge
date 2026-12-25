import { slugify, type ProjectDraft, type ProjectErrors } from "./project-form";
import { RESERVED_PROJECT_SLUGS } from "./reserved-addresses";
import { UNSAFE_TEXT } from "./text-rules";

/**
 * A project's address (its slug), name and description as the contract defines them
 * (`CreateProject`), for the live app. The preview's form keeps its own, stricter hints. The server
 * checks again and is the authority; these save a round trip.
 */

export type { ProjectDraft, ProjectErrors };

/**
 * Addresses no project can have, because a route of this app uses them: `/{org}/projects/new` is
 * the form for a new project. The list is the contract's, the same one the API checks.
 */
export { RESERVED_PROJECT_SLUGS };

const SLUG_PATTERN = /^[a-z0-9][a-z0-9-]+$/;
export const PROJECT_SLUG_MAX = 63;
export const PROJECT_NAME_MAX = 200;
export const PROJECT_DESCRIPTION_MAX = 2000;

export function isReservedProjectSlug(slug: string): boolean {
  return RESERVED_PROJECT_SLUGS.includes(slug);
}

/** Whether `slug` could be a project's address: the contract's pattern, and not reserved. */
export function isProjectSlug(slug: string): boolean {
  return (
    slug.length >= 2 &&
    slug.length <= PROJECT_SLUG_MAX &&
    SLUG_PATTERN.test(slug) &&
    !isReservedProjectSlug(slug)
  );
}

/** An address suggested from the name, until the person edits the address themselves. */
export function suggestProjectSlug(name: string): string {
  return slugify(name);
}

export function validateLiveProject(draft: ProjectDraft): ProjectErrors {
  const errors: ProjectErrors = {};
  const name = draft.name.trim();
  if (name === "") errors.name = "Enter a project name.";
  else if (UNSAFE_TEXT.test(name)) errors.name = "Remove line breaks and control characters.";
  else if (name.length > PROJECT_NAME_MAX)
    errors.name = `This can be at most ${PROJECT_NAME_MAX} characters.`;
  const slug = draft.slug;
  if (slug.length < 2 || slug.length > PROJECT_SLUG_MAX || !SLUG_PATTERN.test(slug))
    errors.slug = `Use 2 to ${PROJECT_SLUG_MAX} lowercase letters, numbers and hyphens, starting with a letter or number.`;
  else if (isReservedProjectSlug(slug)) errors.slug = "This address is reserved. Choose another.";
  const description = draft.description.trim();
  if (UNSAFE_TEXT.test(description.replace(/\n/g, "")))
    errors.description = "Remove control characters.";
  else if (description.length > PROJECT_DESCRIPTION_MAX)
    errors.description = `This can be at most ${PROJECT_DESCRIPTION_MAX} characters.`;
  return errors;
}

/** The body as sent: trimmed, and without an empty description. */
export function projectBody(draft: ProjectDraft) {
  const description = draft.description.trim();
  return {
    name: draft.name.trim(),
    slug: draft.slug,
    visibility: draft.visibility,
    ...(description ? { description } : {}),
  };
}
