import type { Config } from "../config/config";
import { canonical } from "../common/crypto";
import { cursor } from "../common/cursor";
import type { Call } from "./http";
type Signing = Pick<Config, "cursor" | "cursorTtl">;
// The place in one list. It is bound to the caller, the address, the filters and the page size, so
// a cursor from another list or another person is refused.
export function position(
  config: Signing,
  call: Pick<Call, "op" | "principal" | "ticket" | "params" | "query">,
) {
  const {
    limit,
    cursor: _,
    ...filters
  } = call.query as unknown as {
    limit: number;
    cursor?: string;
  };
  return cursor(
    config,
    canonical([call.principal?.id ?? call.ticket?.toString("hex") ?? null, call.params, filters]),
    limit,
    call.op.id,
  );
}
// One page of a list. `fetch` receives the last key of the previous page and one row more than the
// page holds, which tells whether another page follows.
export async function paginate<R, W>(
  config: Signing,
  call: Pick<Call, "op" | "principal" | "ticket" | "params" | "query" | "after">,
  fetch: (after: string | undefined, limit: number) => Promise<R[]>,
  key: (row: R) => string,
  wire: (row: R) => W | Promise<W>,
) {
  const { limit } = call.query as unknown as { limit: number };
  const rows = await fetch(call.after, limit + 1);
  const more = rows.length > limit;
  const shown = rows.slice(0, limit);
  const data: W[] = [];
  for (const row of shown) data.push(await wire(row));
  return {
    data,
    page: {
      has_more: more,
      next_cursor: more ? position(config, call).encode(key(shown[limit - 1]!)) : null,
    },
  };
}
// A search term inside a LIKE pattern: the wildcards are data.
export const contains = (term: string) => "%" + term.replace(/[\\%_]/g, "\\$&") + "%";
