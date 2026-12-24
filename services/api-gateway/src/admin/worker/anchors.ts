// Writes the head of the platform's trail to a file outside of the database, once a minute. Whoever can
// change the database cannot change that file, so a trail that was rewritten or cut no longer agrees with
// it. Nothing here repairs or shortens the file: that takes a person who has looked at it.
import { open } from "node:fs/promises";
import type { Pool, PoolClient } from "pg";
import type { Logger } from "pino";
import { transaction } from "../../db/transaction";
import { line, readLine, type Anchor } from "../trail/document";
import { found, settled, type Finding } from "../findings";
const minute = 60000;
// More than the longest line.
const reach = 4096;
const text = (hash: Buffer) => "sha256:" + hash.toString("hex");
// The last line of the file, or undefined when there is none yet.
async function ending(file: string) {
  const handle = await open(file, "r").catch((e: NodeJS.ErrnoException) => {
    if (e.code !== "ENOENT") throw e;
    return undefined;
  });
  if (!handle) return;
  try {
    const { size } = await handle.stat();
    const length = Math.min(size, reach);
    if (!length) return;
    const { buffer } = await handle.read(Buffer.alloc(length), 0, length, size - length);
    const [last = "", rest] = buffer.toString("utf8").split("\n").slice(-2);
    const anchor = rest === "" ? readLine(last) : undefined;
    if (!anchor) throw Error("unreadable");
    return { ...anchor, text: last };
  } finally {
    await handle.close();
  }
}
async function add(file: string, entry: string) {
  const handle = await open(file, "a", 0o600);
  try {
    await handle.appendFile(entry + "\n");
    await handle.sync();
  } finally {
    await handle.close();
  }
}
const keep = (tx: PoolClient, a: Anchor) =>
  tx.query(
    `INSERT INTO platform.audit_anchors (seq,entry_hash,anchored_at) VALUES ($1,$2,$3)
 ON CONFLICT DO NOTHING`,
    [a.sequence, Buffer.from(a.entry_hash.slice(7), "hex"), a.anchored_at],
  );
export class Anchors {
  readonly metrics = { anchored: 0 };
  private next = 0;
  constructor(
    private readonly db: Pool,
    private readonly file: string,
    private readonly log: Logger,
  ) {}
  async step() {
    if (Date.now() < this.next) return false;
    this.next = Date.now() + minute;
    return this.anchor();
  }
  // Says whether something was written.
  async anchor() {
    const written = await transaction(this.db, async (tx) => {
      // One writer at a time, however many of these processes run.
      const { rows } = await tx.query<{ mine: boolean }>(
        "SELECT pg_try_advisory_xact_lock(hashtext('agentforge.platform.anchors')) AS mine",
      );
      if (!rows[0]!.mine) return false;
      try {
        const done = await this.extend(tx, await ending(this.file));
        await settled(tx, "anchor_overdue", ["anchors"]);
        return done;
      } catch (e) {
        const { code } = e as NodeJS.ErrnoException;
        // What the database says is not about the file.
        if (code !== undefined && !/^E[A-Z]+$/.test(code)) throw e;
        await this.report(tx, "anchor_overdue", "anchors", { problem: code ?? "unreadable" });
        return false;
      }
    });
    if (written) this.metrics.anchored++;
    return written;
  }
  private report(
    tx: PoolClient,
    kind: Finding["kind"],
    target: string,
    details: Finding["details"],
  ) {
    return found(tx, this.log, { kind, target, details });
  }
  private async extend(tx: PoolClient, last: (Anchor & { readonly text: string }) | undefined) {
    if (last) {
      const { rows } = await tx.query<{ entry_hash: Buffer }>(
        "SELECT entry_hash FROM platform.audit_events WHERE seq=$1",
        [last.sequence],
      );
      const inside = rows[0] ? text(rows[0].entry_hash) : null;
      if (inside !== last.entry_hash) {
        // Another anchor now would confirm a trail that is not the one from before.
        await this.report(tx, "anchor_differs", String(last.sequence), {
          problem: inside ? "other_digest" : "entry_gone",
          outside: last.entry_hash,
          inside,
        });
        return false;
      }
      // The process may have ended between the file and the database.
      await keep(tx, last);
    }
    const { rows: known } = await tx.query<{ seq: string }>(
      "SELECT seq FROM platform.audit_anchors ORDER BY seq DESC LIMIT 1",
    );
    const reached = last?.sequence ?? 0;
    if (known[0] && Number(known[0].seq) > reached)
      await this.report(tx, "anchor_differs", known[0].seq, {
        problem: "lines_lost",
        outside: last?.entry_hash ?? null,
        inside: null,
      });
    const { rows: head } = await tx.query<{ seq: string; entry_hash: Buffer }>(
      "SELECT seq,entry_hash FROM platform.audit_events ORDER BY seq DESC LIMIT 1",
    );
    if (!head[0] || Number(head[0].seq) <= reached) return false;
    const anchor = {
      sequence: Number(head[0].seq),
      entry_hash: text(head[0].entry_hash),
      anchored_at: new Date().toISOString(),
    };
    await add(this.file, line(anchor, last?.text ?? null));
    await keep(tx, anchor);
    return true;
  }
}
