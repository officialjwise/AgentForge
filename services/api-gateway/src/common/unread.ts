import type { IncomingMessage } from "node:http";
// An answer that also closes the connection can be lost while the client is still sending: whatever
// arrives after the close is met with a reset, and the reset can overtake the answer. So what is left
// of the body is read first. Every piece is counted and thrown away.
// Anybody can cause this without signing in, so there are three limits. Beyond them the connection
// closes at once, and the client can still lose the answer.
export interface Limits {
  // For one request, after the refusal. A client that announces more is not waited for.
  readonly bytes: number;
  // From the refusal to the answer, however often something arrives in between.
  readonly ms: number;
  // Connections that may be held for this at the same time.
  readonly together: number;
}
export class Unread {
  private readonly open = new Set<() => void>();
  private closing = false;
  constructor(private readonly most: Limits) {}
  async discard(req: IncomingMessage) {
    const { bytes, ms, together } = this.most;
    if (this.closing || this.open.size >= together) return;
    if (req.complete || req.readableEnded || req.destroyed) return;
    if (Number(req.headers["content-length"] ?? 0) > bytes) return;
    await new Promise<void>((resolve) => {
      let seen = 0;
      const stop = () => {
        clearTimeout(timer);
        this.open.delete(stop);
        req.off("data", count).off("end", stop).off("error", stop).off("close", stop);
        resolve();
      };
      const count = (piece: Buffer) => {
        seen += piece.length;
        if (seen > bytes) stop();
      };
      const timer = setTimeout(stop, ms);
      this.open.add(stop);
      req.on("data", count).on("end", stop).on("error", stop).on("close", stop).resume();
    });
  }
  // A process that stops waits for nobody here.
  close() {
    this.closing = true;
    for (const stop of [...this.open]) stop();
  }
}
