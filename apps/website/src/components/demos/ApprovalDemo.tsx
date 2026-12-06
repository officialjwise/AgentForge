"use client";

import {
  Ban,
  Check,
  CircleCheck,
  Clock3,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  X,
} from "lucide-react";
import { useId, useState } from "react";
import { PreviewLabel, previewRegionProps } from "@/components/ui/PreviewLabel";
import { cn } from "@/lib/cn";

type Decision = "pending" | "approved" | "denied";

const POLICY_LOG = [
  { action: "fs.read src/reservations/*", verdict: "allow", rule: "workspace scope" },
  { action: "test.run pnpm vitest", verdict: "allow", rule: "sandbox, no egress" },
  { action: "pkg.install date-fns@4", verdict: "approval", rule: "POL-DEP-002" },
  { action: "github.create_pull_request", verdict: "approval", rule: "POL-GIT-003" },
  { action: "deploy.promote production", verdict: "deny", rule: "no agent prod deploys" },
] as const;

const verdictStyle = {
  allow: "text-success",
  approval: "text-warning",
  deny: "text-danger",
} as const;

const verdictText = {
  allow: "allow",
  approval: "needs approval",
  deny: "deny",
} as const;

/**
 * Local-state demo of an approval bound to one exact action. Buttons change only this
 * component's state; nothing is sent anywhere.
 */
export function ApprovalDemo() {
  const labelId = useId();
  const [decision, setDecision] = useState<Decision>("pending");

  return (
    <div
      {...previewRegionProps("Approval request", labelId)}
      className="panel @container overflow-hidden"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-3">
        <PreviewLabel kind="illustrative-demo" id={labelId} />
        <span className="font-mono text-[11px] text-subtle">run_8d41 · step 9 of 12</span>
      </div>

      <div className="grid @4xl:grid-cols-[minmax(0,1fr)_minmax(0,0.9fr)]">
        {/* Approval request */}
        <div className="border-b border-line p-5 sm:p-7 @4xl:border-r @4xl:border-b-0">
          <div className="flex items-start gap-3">
            <span className="grid size-9 shrink-0 place-items-center rounded-lg border border-warning/40 bg-warning-soft text-warning">
              <ShieldAlert aria-hidden="true" className="size-4.5" strokeWidth={1.8} />
            </span>
            <div>
              <p className="text-[15px] font-medium text-fg">
                Open a pull request on acme/inventory-service
              </p>
              <p className="mt-1 text-sm text-muted">
                Software engineer agent requests a write to a protected repository.
              </p>
            </div>
          </div>

          <dl className="mt-6 divide-y divide-line overflow-hidden rounded-xl border border-line bg-surface-1 font-mono text-[12px]">
            {[
              ["tool", "github.create_pull_request@1.4.0"],
              ["arguments", "sha256:7c1e…a90b (normalized)"],
              ["base / head", "main ← feat/reservations @ 3f9d2c1"],
              ["tenant / env", "acme · development"],
              ["policy", "POL-GIT-003 requires 1 human approval"],
              ["expires", "15 minutes after request · single use"],
            ].map(([k, v]) => (
              <div key={k} className="grid grid-cols-[104px_1fr] gap-3 px-4 py-2.5">
                <dt className="text-subtle">{k}</dt>
                <dd className="min-w-0 truncate text-fg/90">{v}</dd>
              </div>
            ))}
          </dl>

          <div className="mt-5 min-h-[92px]" aria-live="polite">
            {decision === "pending" ? (
              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => setDecision("approved")}
                  className="inline-flex h-9 items-center gap-1.5 rounded-full bg-inverse px-4 text-[13px] font-medium text-on-inverse transition-opacity hover:opacity-90"
                >
                  <Check aria-hidden="true" className="size-3.5" strokeWidth={2.4} />
                  Approve this action
                </button>
                <button
                  type="button"
                  onClick={() => setDecision("denied")}
                  className="inline-flex h-9 items-center gap-1.5 rounded-full border border-line-strong px-4 text-[13px] text-fg transition-colors hover:bg-surface-2"
                >
                  <X aria-hidden="true" className="size-3.5" strokeWidth={2.2} />
                  Deny
                </button>
                <span className="inline-flex items-center gap-1.5 text-xs text-subtle">
                  <Clock3 aria-hidden="true" className="size-3.5" />
                  Agent is paused, not retrying
                </span>
              </div>
            ) : (
              <div
                className={cn(
                  "animate-fade-up rounded-xl border p-4 text-[13px] leading-relaxed",
                  decision === "approved"
                    ? "border-success/40 bg-success-soft"
                    : "border-danger/40 bg-danger-soft",
                )}
              >
                <p
                  className={cn(
                    "flex items-center gap-2 font-medium",
                    decision === "approved" ? "text-success" : "text-danger",
                  )}
                >
                  {decision === "approved" ? (
                    <CircleCheck aria-hidden="true" className="size-4" />
                  ) : (
                    <Ban aria-hidden="true" className="size-4" />
                  )}
                  {decision === "approved" ? "Approved in this demo" : "Denied in this demo"}
                </p>
                <p className="mt-1.5 text-fg/85">
                  {decision === "approved"
                    ? "In the planned product, policy is re-evaluated immediately before execution and the approval is consumed. The decision and its result become linked evidence."
                    : "In the planned product, the agent receives a typed denial, no side effect occurs, and the denial is recorded with the run."}
                </p>
                <button
                  type="button"
                  onClick={() => setDecision("pending")}
                  className="mt-3 inline-flex items-center gap-1.5 text-xs text-muted underline-offset-2 hover:text-fg hover:underline"
                >
                  <RotateCcw aria-hidden="true" className="size-3" />
                  Reset demo
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Policy decisions */}
        <div className="bg-bg-raised/60 p-5 sm:p-7">
          <p className="flex items-center gap-2 text-sm font-medium text-fg">
            <ShieldCheck aria-hidden="true" className="size-4 text-accent" strokeWidth={1.8} />
            Deterministic policy decisions
          </p>
          <p className="mt-1 text-[13px] text-muted">
            Every tool call is checked before it runs. A model cannot override the result.
          </p>
          <ul className="mt-5 grid gap-2 @xl:grid-cols-2 @4xl:grid-cols-1">
            {POLICY_LOG.map((row) => (
              <li
                key={row.action}
                className="flex items-center gap-3 rounded-lg border border-line bg-surface-1 px-3.5 py-2.5 @xl:last:col-span-2 @4xl:last:col-span-1"
              >
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-mono text-[12px] text-fg/90">
                    {row.action}
                  </span>
                  <span className="block font-mono text-[11px] text-subtle">{row.rule}</span>
                </span>
                <span
                  className={cn(
                    "shrink-0 font-mono text-[11px] uppercase",
                    verdictStyle[row.verdict],
                  )}
                >
                  {verdictText[row.verdict]}
                </span>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  );
}
