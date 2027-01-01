import { invalidField } from "./errors/problem";
// A moment a caller wrote. The schema checked its form; the calendar has the last word. A time zone can
// also move one into a year that has no four digits, and then no answer could repeat it.
export function instant(value: string, pointer: string) {
  const at = new Date(value),
    year = at.getUTCFullYear();
  if (!(year >= 0 && year <= 9999)) throw invalidField(pointer);
  return at;
}
// UTC as the contracts write it, without zeros at the end of a fraction.
export const utc = (at: Date) => at.toISOString().replace(/\.?0+Z$/, "Z");
// How many seconds a test's clock is ahead of the real one. Zero in every program.
export const ahead = (now: () => number) => (now === Date.now ? 0 : (now() - Date.now()) / 1000);
