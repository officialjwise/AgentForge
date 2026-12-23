import type { Call } from "../../api/http";
import type { Access } from "../../authz/access";
import { features, seats, used, type EntitlementProvider } from "../../entitlements/provider";
import type { getEntitlements } from "./operations";
// Everything counted so far is something that exists now, so each count is a measurement.
const counted = (key: string, count: number) => ({
  key,
  kind: "allowance" as const,
  reading: "measured" as const,
  used: count,
  unit: key.replace("_", " "),
  period: null,
});
const included = (limit: number | undefined) =>
  limit === undefined
    ? { limit_kind: "not_configured" as const, limit: null }
    : { limit_kind: "limited" as const, limit };
const nothing = { limit_kind: "not_included", limit: null } as const;
export class Entitlements {
  constructor(
    private readonly access: Access,
    private readonly provider: EntitlementProvider,
  ) {}
  get(call: Call<typeof getEntitlements>) {
    return this.access.run(call, async (s) => {
      const plan = await this.provider.get(s.tx, s.tenant);
      const { members, invited } = await seats(s.tx, s.organization.id);
      const counts = await used(s.tx, s.organization.id);
      return {
        plan_code: plan?.plan_code ?? null,
        source: plan?.source ?? null,
        valid_from: plan?.valid_from.toISOString() ?? null,
        valid_until: plan?.valid_until?.toISOString() ?? null,
        items: [
          {
            // An open invitation holds a seat.
            ...counted("seats", members + invited),
            ...(!plan
              ? nothing
              : plan.seat_limit === null
                ? { limit_kind: "unlimited" as const, limit: null }
                : included(plan.seat_limit)),
          },
          ...features.map((f) => ({
            ...counted(f, counts[f]),
            ...(plan?.features.includes(f) ? included(plan.quotas[f]) : nothing),
          })),
        ],
      };
    });
  }
}
