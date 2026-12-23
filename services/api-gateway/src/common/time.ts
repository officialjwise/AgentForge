import { invalidField } from "./errors/problem";
// A moment a caller wrote. The schema checked its form; the calendar has the last word. A time zone can
// also move one into a year that has no four digits, and then no answer could repeat it.
export function instant(value: string, pointer: string) {
  const at = new Date(value),
    year = at.getUTCFullYear();
  if (!(year >= 0 && year <= 9999)) throw invalidField(pointer);
  return at;
}
