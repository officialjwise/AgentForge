import type { Operation } from "../../api/operation";
import {
  body,
  flag,
  id,
  integer,
  list,
  named,
  nullable,
  oneOf,
  page,
  record,
  text,
  time,
} from "../../api/schema";
import { periods } from "../decisions";
import { action, colleague, reason, role, settled } from "../schemas";
import { outcomes } from "./handlers";
const tag = "Bootstrap and recovery";
const recovery_id = id("rcv");
const count = integer(0, 2147483647);
const reads = { method: "GET", tag, access: "user", duty: "recovery.read", status: 200 } as const;
export const getReadiness = {
  ...reads,
  id: "getGovernanceReadiness",
  path: "/admin/v1/governance/readiness",
  summary: "See whether the platform can be governed",
  description:
    "Whether enough people can ask and decide, and what the platform would do if one of them were missing. A recovery is a command for somebody with access to the deployment, never a request to this API: nothing here can start one.",
  response: named(
    "GovernanceReadiness",
    record({
      checked_at: time,
      owners: record({
        // Those who have signed in and are not suspended. The last of them stays.
        active: count,
        // As far as the identity provider has told: the others have not been asked about yet, or have
        // none.
        with_passkey: count,
        with_two_passkeys: count,
      }),
      // When the first owner was appointed.
      bootstrapped_at: nullable(time),
      last_recovered_at: nullable(time),
      recovery_open: flag,
      // Periods that only the owner of the platform can set. As long as one is open, everything that
      // needs it is refused.
      // recovery_wait: known here once a command of a recovery was used.
      owner_decisions: list(record({ key: oneOf(...periods), decided: flag }), 8),
      // Every action that needs a second person.
      actions: list(
        record({
          action,
          class: oneOf("B", "C"),
          // People who could ask for it at this moment. When nobody can, nobody can be appointed for it
          // either: then an operations recovery brings back one super administrator.
          proposers: count,
          // People who could decide at this moment. Whoever asks is not among those who decide.
          deciders: count,
          // Whether one person may still do it alone, after a cooling-off period. ended: there were
          // two of them once. never: this class always takes two people.
          alone: oneOf("possible", "undecided", "ended", "never"),
        }),
        100,
      ),
    }),
  ),
} as const satisfies Operation;
export const listRecoveries = {
  ...reads,
  id: "listRecoveries",
  path: "/admin/v1/recoveries",
  summary: "List the recoveries",
  description:
    "Each recovery has one outcome for one person. It begins with a command and a signature from outside of the platform, never here, and it takes effect after a waiting period. The newest first.",
  paged: true,
  response: page(
    "RecoveryPage",
    named(
      "Recovery",
      record({
        id: recovery_id,
        // owner: the person becomes an owner. operations: an owner exists, but nobody can propose an
        // appointment, so the person becomes a super administrator for a limited time.
        // single_operator: this owner may decide alone again.
        outcome: oneOf(...outcomes),
        role: nullable(role),
        // Who would get the role, or could decide alone.
        person: colleague,
        // An owner whose account is lost. It is suspended when the recovery is completed.
        replaces: nullable(colleague),
        reason: text(500),
        // The fingerprint of the key that signed the request.
        anchor: text(80),
        // due: the waiting period is over, and the person can finish it until lapses_at.
        state: oneOf("waiting", "due", "completed", "cancelled", "lapsed"),
        requested_at: time,
        effective_at: time,
        lapses_at: time,
        closed_at: nullable(time),
        // The owner who stopped it. Null for a cancelled one: a command did.
        cancelled_by: nullable(colleague),
        can_cancel: flag,
      }),
    ),
  ),
} as const satisfies Operation;
export const cancelRecovery = {
  id: "cancelRecovery",
  method: "POST",
  path: "/admin/v1/recoveries/{recovery_id}/cancel",
  tag,
  summary: "Stop a recovery",
  description:
    "Any owner can do it, at once and until the recovery is completed. Somebody with access to the deployment can do the same with a command, so whoever would gain by a recovery never decides alone whether it goes on. It cannot be taken up again: another one needs another signature.",
  access: "user",
  duty: "recovery.cancel",
  status: 200,
  idempotent: true,
  params: { recovery_id },
  body: body({ reason }),
  response: settled,
} as const satisfies Operation;
export const recoveryOperations = [getReadiness, listRecoveries, cancelRecovery] as const;
