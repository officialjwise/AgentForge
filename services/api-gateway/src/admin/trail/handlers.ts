import { invalidField } from "../../common/errors/problem";
import { internal } from "../../common/ids";
import type { Handler } from "../governance";
import { longest } from "./document";
interface Export {
  readonly export_id: string;
  readonly first_sequence: number;
  readonly last_sequence: number;
  readonly with_reasons: boolean;
}
const day = 86400000;
const range: Handler<Export> = {
  kind: "audit.export",
  title: "Export a part of the platform's audit trail",
  action: "audit.export",
  adds: ["export_id"],
  async prepare(w, p) {
    const { first_sequence: first, last_sequence: last } = p;
    if (last < first || last - first >= longest) throw invalidField("/last_sequence");
    const { rows } = await w.tx.query<{ entry_hash: Buffer }>(
      "SELECT entry_hash FROM platform.audit_events WHERE seq=$1",
      [last],
    );
    if (!rows[0]) throw invalidField("/last_sequence");
    return {
      target: { type: "audit_export", id: p.export_id, label: `Entries ${first} to ${last}` },
      state: [rows[0].entry_hash.toString("hex")],
      changes: [
        { field: "entries", from: null, to: `${first} to ${last}` },
        { field: "reasons", from: null, to: p.with_reasons ? "included" : "left out" },
      ],
    };
  },
  async apply(w, p) {
    await w.tx.query(
      `INSERT INTO platform.audit_exports (id,approval_id,first_seq,last_seq,with_reasons,requested_by,
 approved_at,expires_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [
        internal("aex", p.export_id),
        w.approval,
        p.first_sequence,
        p.last_sequence,
        p.with_reasons,
        w.requester,
        w.now,
        new Date(w.now.getTime() + day),
      ],
    );
    return {};
  },
};
export const trailHandlers = [range] as Handler<never>[];
