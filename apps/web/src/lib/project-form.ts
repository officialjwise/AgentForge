export interface ProjectDraft {
  name: string;
  slug: string;
  description: string;
  visibility: "private" | "organization";
}
export type ProjectErrors = Partial<Record<keyof ProjectDraft, string>>;

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** A URL-safe identifier suggestion from a name. ASCII only; non-ASCII letters are dropped. */
export function slugify(name: string): string {
  return name
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/g, "");
}

/** Client-side hints only. The server validates again and is the authority (design section 1). */
export function validateProject(
  draft: ProjectDraft,
  existingSlugs: readonly string[],
): ProjectErrors {
  const errors: ProjectErrors = {};
  const name = draft.name.trim();
  if (name.length === 0) errors.name = "Enter a project name.";
  else if (name.length < 3) errors.name = "The name needs at least 3 characters.";
  else if (name.length > 60) errors.name = "The name can be at most 60 characters.";

  if (draft.slug.length === 0) errors.slug = "Enter an identifier.";
  else if (draft.slug.length < 3 || draft.slug.length > 40)
    errors.slug = "The identifier must be 3 to 40 characters.";
  else if (!SLUG.test(draft.slug))
    errors.slug =
      "Use lowercase letters, numbers and single hyphens, with no hyphen at either end.";
  else if (existingSlugs.includes(draft.slug))
    errors.slug = "This identifier is already used by another project.";

  if (draft.description.length > 200)
    errors.description = "The description can be at most 200 characters.";
  return errors;
}
