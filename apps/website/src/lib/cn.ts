/** Joins class names, skipping falsy values. Small on purpose: no dependency needed. */
export function cn(...values: Array<string | false | null | undefined>): string {
  return values.filter(Boolean).join(" ");
}
