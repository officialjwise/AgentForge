// Somebody is suspended: by a colleague, or because a recovery replaced an account that was lost. What
// they had asked for and what customers let them read ends with it.
import type { PoolClient } from "pg";
import { standing } from "../../common/support";
import type { Messages } from "../mail";
import { openOf } from "../ports/support";
import { close } from "../support/handlers";
import type { TrailRecord } from "../trails";
import { ask } from "../work";
// What the customers read about it. Why somebody was suspended is no business of theirs.
const reason = "This member of staff no longer has access to the platform";
// Without messages the customers find it in their audit trail only.
export async function leave(
  tx: PoolClient,
  person: string,
  now: Date,
  correlation: string,
  messages?: Messages,
) {
  await tx.query(
    "UPDATE platform.users SET status='disabled',revision=revision+1,updated_at=$2 WHERE id=$1",
    [person, now],
  );
  const { rowCount } = await tx.query(
    `UPDATE platform.approvals SET state='cancelled',closed_at=$2,close_reason='requester_left'
 WHERE requested_by=$1 AND closed_at IS NULL AND state=ANY('{proposed,cooling_off}')`,
    [person, now],
  );
  const records: TrailRecord[] = [];
  for (const g of await openOf(tx, person))
    // Time has ended the others already.
    if (standing(g, now) === g.state)
      records.push(await close(tx, g, "platform", reason, now, messages));
  await ask(tx, { realm: "staff", kind: "disable", subject: person, correlation }, now);
  return {
    details: { requests_withdrawn: rowCount ?? 0, accesses_ended: records.length },
    records,
  };
}
