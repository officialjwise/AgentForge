// Shapes that several parts of the administration API share.
import { id, list, named, nullable, oneOf, record, text, time } from "../api/schema";
import { actions, roles } from "./authz/engine";
export const role = oneOf(...(roles as [string, ...string[]]));
export const action = oneOf(...(actions as [string, ...string[]]));
export const actionClass = oneOf("read", "routine", "A", "B", "C", "D", "consent", "request");
export const verb = oneOf(
  "read",
  "change",
  "execute",
  "propose",
  "approve",
  "consent",
  "rotate",
  "own",
);
// A stored address is shown as it is, even where a request would not accept it.
export const address = { type: "string", maxLength: 254 } as const;
// Why somebody does it. Everybody who looks at the trail reads it, so a word is not enough.
export const reason = {
  ...text(500, 12),
  description: "Why. It is kept in the audit trail and shown to whoever decides.",
} as const;
export const abilities = list(record({ action, class: actionClass, can: list(verb, 8) }), 200);
// A member of staff who did something or whom something concerns.
export const colleague = record({ staff_id: id("stf"), name: nullable(text(200)) });
export const grant = record({
  id: id("sga"),
  role,
  // bootstrap and recovery: from a ceremony, without another member of staff.
  origin: oneOf("api", "bootstrap", "recovery"),
  granted_at: time,
  expires_at: nullable(time),
});
// The answer to every request for a change.
export const settled = named(
  "Settled",
  record({
    // executed: done. proposed: it waits for somebody else, see the request in approval_id. held: it is
    // carried out at held_until unless somebody stops it before.
    outcome: oneOf("executed", "proposed", "held"),
    target: record({ type: text(40), id: text(200) }),
    approval_id: nullable(id("apr")),
    audit_id: id("pae"),
    // Somebody else looks at it afterwards.
    review_id: nullable(id("rvw")),
    held_until: nullable(time),
  }),
);
