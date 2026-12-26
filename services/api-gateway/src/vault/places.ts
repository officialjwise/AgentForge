// How many calls may run at the same time. The store answers one after the other, so a call that cannot
// begin soon would only become late inside of it. One organization can never take every place.
interface Waiting {
  readonly tenant: string;
  readonly begin: (leave: (() => void) | undefined) => void;
}
export class Places {
  private readonly busy = new Map<string, number>();
  private readonly waiting = new Set<Waiting>();
  private taken = 0;
  constructor(
    private readonly all: number,
    private readonly each: number,
  ) {}
  // Undefined when none became free in time.
  take(tenant: string, patience: number): Promise<(() => void) | undefined> {
    if (this.free(tenant)) return Promise.resolve(this.enter(tenant));
    return new Promise((resolve) => {
      const waiting: Waiting = {
        tenant,
        begin: (leave) => {
          clearTimeout(timer);
          this.waiting.delete(waiting);
          resolve(leave);
        },
      };
      const timer = setTimeout(() => waiting.begin(undefined), patience);
      this.waiting.add(waiting);
    });
  }
  private free(tenant: string) {
    return this.taken < this.all && (this.busy.get(tenant) ?? 0) < this.each;
  }
  private enter(tenant: string) {
    this.taken++;
    this.busy.set(tenant, (this.busy.get(tenant) ?? 0) + 1);
    let left = false;
    return () => {
      if (left) return;
      left = true;
      this.taken--;
      const others = this.busy.get(tenant)! - 1;
      if (others) this.busy.set(tenant, others);
      else this.busy.delete(tenant);
      // The one that has waited longest and may begin.
      for (const next of this.waiting)
        if (this.free(next.tenant)) return next.begin(this.enter(next.tenant));
    };
  }
}
