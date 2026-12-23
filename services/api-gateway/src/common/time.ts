import { invalidField } from "./errors/problem";
// A moment a caller wrote. The schema checked its form; the calendar has the last word.
export function instant(value: string, pointer: string) {
  const at = new Date(value);
  if (Number.isNaN(at.getTime())) throw invalidField(pointer);
  return at;
}
