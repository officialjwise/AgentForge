// A fixed one-minute window per key. Memory is bounded: the oldest keys go first.
export class Limiter {
  private windows = new Map<string, { start: number; count: number }>();
  constructor(
    private readonly max: number,
    private readonly now: () => number = Date.now,
    private readonly keys = 10000,
  ) {}
  // Seconds to wait, or 0 when the request may proceed.
  hit(key: string, cost = 1) {
    const now = this.now();
    let w = this.windows.get(key);
    if (!w || now - w.start >= 60000 || now < w.start) {
      this.windows.delete(key);
      if (this.windows.size >= this.keys) this.windows.delete(this.windows.keys().next().value!);
      this.windows.set(key, (w = { start: now, count: 0 }));
    }
    w.count += cost;
    return w.count > this.max ? Math.max(1, Math.ceil((w.start + 60000 - now) / 1000)) : 0;
  }
}
