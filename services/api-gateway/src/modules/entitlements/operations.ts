import type { Operation } from "../../api/operation";
import { id, integer, list, named, nullable, oneOf, record, text, time } from "../../api/schema";
const amount = integer(0, Number.MAX_SAFE_INTEGER);
export const getEntitlements = {
  id: "getEntitlements",
  method: "GET",
  path: "/api/v1/orgs/{org_id}/entitlements",
  tag: "Entitlements",
  summary: "Read what the plan includes and how much of it is used",
  description:
    "The counts are the ones that new members, projects, service identities and cases are checked against. used is null when there is no measurement; reading then says why, and null never means zero.",
  access: "principal",
  action: "entitlement.read",
  status: 200,
  params: { org_id: id("org") },
  response: named(
    "Entitlements",
    record({
      // All four are null when no plan is in force. Nothing is included then.
      plan_code: nullable(text(41)),
      source: nullable(oneOf("manual_dev", "billing_provider")),
      valid_from: nullable(time),
      valid_until: nullable(time),
      items: list(
        named(
          "Entitlement",
          record({
            key: text(60),
            // A feature is included or not. An allowance is counted as well.
            kind: oneOf("allowance", "feature"),
            reading: oneOf("measured", "unknown", "unavailable", "not_metered"),
            used: nullable(amount),
            limit_kind: oneOf("limited", "unlimited", "not_configured", "unknown", "not_included"),
            // Set exactly when limit_kind is limited.
            limit: nullable(amount),
            unit: text(40),
            // The time the count covers. Null for what exists now.
            period: nullable(oneOf("month")),
          }),
        ),
        100,
      ),
    }),
  ),
} as const satisfies Operation;
export const entitlementOperations = [getEntitlements] as const;
