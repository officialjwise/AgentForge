// Whatever can change something in the administration has one label: the class of its action in the
// matrix (FR-ADM-007). The process does not start with an operation that has none, so nobody can add
// one that no rule looks at.
import { unsafe, type Operation } from "../../api/operation";
import { rules } from "./engine";
const exempt: Readonly<Record<string, string>> = {
  receiveStaffLogout: "ends a session that the identity provider has ended",
  signOutStaff: "ends the caller's own session",
  endMyStaffSession: "ends one of the caller's own sessions",
  previewPlatformSetting: "changes nothing",
};
export function labelled(operations: readonly Operation[]) {
  const unused = new Set(Object.keys(exempt));
  for (const { id, method, duty } of operations) {
    const actions = [duty ?? []].flat();
    const classes = actions.map((action) => {
      if (!Object.hasOwn(rules, action)) throw Error(`Operation ${id}: unknown action ${action}`);
      return rules[action as keyof typeof rules].class;
    });
    if (unsafe(method) && !unused.delete(id) && !(classes.length && !classes.includes("read")))
      throw Error(`Operation ${id}: needs a label`);
  }
  if (unused.size) throw Error("Exempt from a label without a reason: " + [...unused].join());
  return operations;
}
