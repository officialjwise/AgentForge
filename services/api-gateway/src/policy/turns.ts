// All organizations share one thread and a few connections. So each has a share of both, and so has each
// person, who can belong to many organizations. Whoever has used up a share is told to come back later, and
// nobody else waits for them.
import { Limiter } from "../common/limiter";
export interface Shares {
  // Questions that are answered at the same moment.
  readonly places: number;
  // Of one organization, in the line for a place.
  readonly waiting: number;
  // Milliseconds that a question stands in the line.
  readonly patience: number;
  // Milliseconds of the thread in one minute.
  readonly organization: number;
  readonly person: number;
  readonly everybody: number;
}
export const shares = (connections: number, patience: number): Shares => ({
  // One connection stays free for signing in and for the health check.
  places: Math.max(1, connections - 1),
  waiting: 100,
  patience,
  organization: 3000,
  person: 1500,
  everybody: 45000,
});
export class Full extends Error {}
interface Waiting {
  readonly go: () => void;
}
export class Turns {
  private readonly busy = new Map<string, number>();
  // In the order in which their turn comes. An organization that got a place goes to the end.
  private readonly lines = new Map<string, Set<Waiting>>();
  private taken = 0;
  private readonly organizations: Limiter;
  private readonly persons: Limiter;
  private readonly together: Limiter;
  // An organization alone never has every place, unless there is only one.
  private readonly most: number;
  constructor(
    private readonly of: Shares,
    now: () => number,
  ) {
    this.most = Math.max(1, Math.floor(of.places / 2));
    this.organizations = new Limiter(of.organization, now);
    this.persons = new Limiter(of.person, now);
    this.together = new Limiter(of.everybody, now);
  }
  // A place, and what gives it back.
  async take(organization: string): Promise<() => void> {
    this.check(organization);
    const line = this.lines.get(organization) ?? new Set<Waiting>();
    if (line.size >= this.of.waiting) throw new Full();
    await new Promise<void>((resolve, reject) => {
      const one: Waiting = {
        go: () => {
          clearTimeout(timer);
          resolve();
        },
      };
      const timer = setTimeout(() => {
        line.delete(one);
        if (!line.size) this.lines.delete(organization);
        reject(new Full());
      }, this.of.patience);
      line.add(one);
      this.lines.set(organization, line);
      this.next();
    });
    let given = false;
    return () => {
      if (given) return;
      given = true;
      this.taken--;
      const left = this.busy.get(organization)! - 1;
      if (left) this.busy.set(organization, left);
      else this.busy.delete(organization);
      this.next();
    };
  }
  private next() {
    while (this.taken < this.of.places) {
      const found = [...this.lines].find(([name]) => (this.busy.get(name) ?? 0) < this.most);
      if (!found) return;
      const [name, line] = found,
        [one] = line;
      line.delete(one!);
      this.lines.delete(name);
      if (line.size) this.lines.set(name, line);
      this.taken++;
      this.busy.set(name, (this.busy.get(name) ?? 0) + 1);
      one!.go();
    }
  }
  // Throws if a share is used up already.
  check(organization: string, person?: string) {
    if (
      this.together.hit("", 0) ||
      this.organizations.hit(organization, 0) ||
      (person !== undefined && this.persons.hit(person, 0))
    )
      throw new Full();
  }
  // Without an organization: a text that is no question.
  charge(milliseconds: number, organization?: string, person?: string) {
    this.together.hit("", milliseconds);
    if (organization !== undefined) this.organizations.hit(organization, milliseconds);
    if (person !== undefined) this.persons.hit(person, milliseconds);
  }
}
// How often the same thing can be asked about. If there are too many, it forgets the one from longest ago.
export class Pace {
  private readonly last = new Map<string, number>();
  constructor(
    private readonly milliseconds: number,
    private readonly now: () => number,
    private readonly most = 10000,
  ) {}
  early(key: string) {
    const now = this.now(),
      before = this.last.get(key);
    if (before !== undefined && now >= before && now - before < this.milliseconds) return true;
    this.last.delete(key);
    this.last.set(key, now);
    if (this.last.size > this.most) this.last.delete(this.last.keys().next().value!);
    return false;
  }
}
// What one question has cost so far.
export class Bill {
  milliseconds = 0;
  time<T>(work: () => T): T {
    const from = performance.now();
    try {
      return work();
    } finally {
      this.milliseconds += performance.now() - from;
    }
  }
}
