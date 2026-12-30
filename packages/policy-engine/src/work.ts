// How much one decision may cost. Every decision runs in the same thread as those of all other
// organizations, so none may take long, whatever its rules and its files look like. The work is counted and
// not timed: the same call and the same rules always end in the same way, on every computer.
//
// One unit is about a nanosecond on the computer on which the limits were set, and never much more. What
// the units stand for is measured in test/measure.ts.
export class TooMuch extends Error {}
export class Work {
  #left: number;
  readonly #made: Map<object, unknown>;
  // The second count of a decision shares what was made for the first one.
  constructor(most: number, first?: Work) {
    this.#left = most;
    this.#made = first ? first.#made : new Map();
  }
  get left() {
    return this.#left;
  }
  spend(units: number) {
    this.#left -= units;
    if (this.#left < 0) throw new TooMuch();
  }
  // Something that is made once for a decision. The call never keeps it: a second decision about the same call
  // would cost less then, and could end in another way.
  once<T>(of: object, make: () => T): T {
    if (!this.#made.has(of)) this.#made.set(of, make());
    return this.#made.get(of) as T;
  }
}
export const endless = () => new Work(Infinity);
// The rules of the platform and those of an organization are counted apart. So an organization never uses
// up what the platform's own rules need, and those are always read to their end.
export const most = { platform: 20e6, tenant: 5e6 } as const;
