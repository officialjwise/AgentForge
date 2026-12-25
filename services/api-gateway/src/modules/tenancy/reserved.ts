import reserved from "@agentforge/contracts/addresses/reserved.v1.json";
import { refuse } from "../../common/errors/problem";
// The web app has pages of its own under these addresses, and reads the same list. Whoever has one
// already keeps it, so a change that repeats it is not refused.
export function refuseReserved(kind: "organization" | "project", wanted?: string, own?: string) {
  if (wanted !== undefined && wanted !== own && reserved[kind].includes(wanted))
    throw refuse("resource.conflict", "address_reserved");
}
