"use client";

import { Alert, Badge, type BadgeTone } from "@agentforge/ui/react";
import { apiClient } from "@/api/client";
import { getEntitlements, type Entitlement } from "@/api/entitlements";
import { Row, SettingsGroup } from "@/components/settings/layout";
import {
  describeUsage,
  entitlementLabel,
  USAGE_STATE_LABELS,
  type UsageState,
} from "@/lib/live-usage";
import { useLiveOrganization } from "./organization";
import { OrganizationScopeLine } from "./people";
import { Loading, LiveProblem, useRead } from "./shared";

const STATE_TONES: Readonly<Record<UsageState, BadgeTone>> = {
  ok: "success",
  exceeded: "danger",
  not_included: "neutral",
  unknown: "neutral",
  unavailable: "warning",
  not_configured: "neutral",
};

/**
 * Settings → Usage in the live app: what the plan allows and what the organization uses, from
 * `GET /orgs/{org_id}/entitlements`, in the approved panel's groups. Only the server's items are
 * shown, and unknown or unavailable usage is never written as zero. The server enforces the limits;
 * this page only shows them.
 */
export function LiveUsagePanel() {
  const org = useLiveOrganization();
  const [loaded, reload] = useRead(() => getEntitlements(apiClient(), org.id));
  return (
    <>
      <OrganizationScopeLine />
      {loaded.state === "loading" ? (
        <Loading what="usage" />
      ) : loaded.state === "failed" ? (
        <LiveProblem problem={loaded.problem} retryAfter={loaded.retryAfter} onRetry={reload} />
      ) : (
        <Usage items={loaded.data.items} />
      )}
    </>
  );
}

function Usage({ items }: { items: readonly Entitlement[] }) {
  const metered = items.filter((e) => e.period !== null);
  const others = items.filter((e) => e.period === null);
  const over = items.filter((e) => describeUsage(e).state === "exceeded");
  return (
    <>
      {over.length ? (
        <Alert
          tone="warning"
          title={`${over.map(entitlementLabel).join(", ")} over the plan limit`}
        >
          Nothing more of this can be added until the count is within the limit. The server enforces
          the limits; this page only shows them.
        </Alert>
      ) : null}
      <SettingsGroup
        id="limits"
        title="This period"
        description="Measured usage against the plan’s limits. The server enforces them; this view only shows them."
      >
        {metered.length ? (
          <ul className="meter-list">
            {metered.map((e) => (
              <MeterRow key={e.key} e={e} />
            ))}
          </ul>
        ) : (
          <p className="sd-empty">No metered limits reported.</p>
        )}
      </SettingsGroup>
      <SettingsGroup
        id="entitlements"
        title="Included in your plan"
        description="Allowances and features, separate from metered usage."
      >
        {others.length ? (
          others.map((e) => {
            const v = describeUsage(e);
            const numeric = /^\d/.test(v.value);
            return (
              <Row key={e.key} label={entitlementLabel(e)} hint={v.note ?? undefined}>
                {e.kind === "feature" || v.state === "not_included" ? (
                  <Badge tone={STATE_TONES[v.state]}>
                    {v.state === "ok" ? "Included" : USAGE_STATE_LABELS[v.state]}
                  </Badge>
                ) : (
                  <span className={numeric ? "tabular text-sm" : "text-sm subtle"}>{v.value}</span>
                )}
              </Row>
            );
          })
        ) : (
          <p className="sd-empty">The plan reports no allowances.</p>
        )}
      </SettingsGroup>
      <SettingsGroup
        id="breakdown"
        title="Breakdown"
        description="Where the usage comes from, on request."
      >
        <Alert tone="info" title="Planned">
          Usage by project and by model arrives with metering of tasks and models.
        </Alert>
      </SettingsGroup>
    </>
  );
}

function MeterRow({ e }: { e: Entitlement }) {
  const v = describeUsage(e);
  const label = entitlementLabel(e);
  return (
    <li className="meter-row" data-state={v.state}>
      <span className="meter-label">{label}</span>
      <span className="meter-bar">
        {v.meter ? (
          <span
            className="meter-track"
            role="meter"
            aria-label={label}
            aria-valuemin={0}
            aria-valuemax={v.meter.max}
            aria-valuenow={v.meter.value}
            aria-valuetext={v.meter.text}
          >
            <span
              className="meter-fill"
              style={{
                width: `${v.meter.max ? Math.min(100, Math.round((v.meter.value / v.meter.max) * 100)) : 100}%`,
              }}
            />
          </span>
        ) : (
          // No measurement against a limit: no bar, so nothing reads as an empty (zero) meter.
          <span className="meter-track" data-empty aria-hidden="true" />
        )}
      </span>
      <span className="meter-value tabular">
        <span className={v.meter ? undefined : "subtle"}>
          {v.value}
          {v.note ? `. ${v.note}` : ""}
        </span>
      </span>
      <span className="meter-reset">{e.period === "month" ? "Each month" : null}</span>
      <span className="meter-state">
        <Badge tone={STATE_TONES[v.state]}>{USAGE_STATE_LABELS[v.state]}</Badge>
      </span>
    </li>
  );
}
