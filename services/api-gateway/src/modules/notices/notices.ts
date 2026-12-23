import type { Call } from "../../api/http";
import type { Access } from "../../authz/access";
import { external } from "../../common/ids";
import { paused } from "../../settings/features";
import type { listNotices } from "./operations";
interface Row {
  id: string;
  kind: "announcement" | "maintenance" | "incident";
  title: string;
  message: string;
  starts_at: Date;
  ends_at: Date | null;
}
export class Notices {
  constructor(private readonly access: Access) {}
  list(call: Call<typeof listNotices>) {
    return this.access.own(call, async (s) => {
      const { rows } = await s.tx.query<Row>(
        `SELECT id,kind,title,message,starts_at,ends_at FROM control.notices
 WHERE withdrawn_at IS NULL AND starts_at<=now() AND (ends_at IS NULL OR ends_at>now())
 ORDER BY starts_at DESC,id DESC LIMIT 20`,
      );
      return {
        changes_paused: await paused(s.tx),
        notices: rows.map((r) => ({
          ...r,
          id: external("ntc", r.id),
          starts_at: r.starts_at.toISOString(),
          ends_at: r.ends_at?.toISOString() ?? null,
        })),
      };
    });
  }
}
