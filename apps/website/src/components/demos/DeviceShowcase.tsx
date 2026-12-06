"use client";

import { useId } from "react";

import { Check, CircleDashed, GitBranch, LoaderCircle, ShieldCheck } from "lucide-react";
import { MotionToggle } from "@/components/ui/MotionToggle";
import { PreviewLabel, previewRegionProps } from "@/components/ui/PreviewLabel";
import { progress, useStoryClock } from "@/hooks/useStoryClock";
import { cn } from "@/lib/cn";

const STEP_MS = 3800;
const STEPS = [
  { device: "Forge IDE", text: "The agent finishes the change and the tests pass." },
  { device: "Forge Web", text: "The run waits for a release approval." },
  { device: "Phone", text: "A release manager approves the exact deploy plan." },
  { device: "Everywhere", text: "Staging updates and the evidence links back to the run." },
] as const;
const END = STEP_MS * STEPS.length;

/* Screens ------------------------------------------------------------------------------------- */

const code = [
  ["c", "// FR-INV-002: reservations expire after a TTL", "p", "", "p", ""],
  ["kw", "export async function ", "fn", "reserve", "p", "(sku, qty, ttl) {"],
  ["p", "  const row = await ", "fn", "lockStock", "p", "(sku);"],
  ["kw", "  if ", "p", "(row.available < qty) ", "kw", "throw new OutOfStock();"],
  ["p", "  const expiresAt = ", "fn", "addMinutes", "p", "(now(), ttl);"],
  ["p", "  return ", "fn", "insertReservation", "p", "(row, qty, expiresAt);"],
  ["p", "}", "p", "", "p", ""],
  ["p", "", "p", "", "p", ""],
  ["kw", "export function ", "fn", "isExpired", "p", "(r, at) {"],
  ["kw", "  return ", "p", "r.expiresAt <= at;", "p", ""],
  ["p", "}", "p", "", "p", ""],
];
/** Lines the agent added in this change (shown with a diff marker). */
const added = new Set([4, 5, 8, 9, 10]);
const tone: Record<string, string> = {
  kw: "text-accent",
  fn: "text-info",
  p: "text-fg/85",
  c: "text-subtle",
};

function IdeScreen({ step, p }: { step: number; p: number }) {
  const plan = ["Read SRS-INV-001", "Add reservation TTL", "Run tests", "Request review"];
  const doneCount = step === 0 ? Math.min(4, 1 + Math.floor(p * 3.2)) : 4;
  return (
    <div className="flex size-full flex-col text-[clamp(5px,1.32cqi,11px)] leading-[1.5]">
      <div className="flex items-center gap-[0.5em] border-b border-line px-[0.8em] py-[0.45em] text-muted">
        <span className="flex gap-[0.35em]">
          {[0, 1, 2].map((i) => (
            <span key={i} className="size-[0.6em] rounded-full bg-surface-3" />
          ))}
        </span>
        <span className="mx-auto font-mono">reserve.ts · acme/inventory</span>
      </div>
      <div className="grid min-h-0 flex-1 grid-cols-[17%_minmax(0,1fr)_27%]">
        <div className="space-y-[0.3em] border-r border-line p-[0.7em] font-mono text-muted">
          <p className="text-subtle">EXPLORER</p>
          {["src/", "  reserve.ts", "  stock.ts", "  expiry.ts", "tests/", "  reserve.spec.ts"].map(
            (f) => (
              <p
                key={f}
                className={cn("truncate whitespace-pre", f.includes("reserve.ts") && "text-fg")}
              >
                {f}
              </p>
            ),
          )}
        </div>
        <div className="flex min-w-0 flex-col">
          <div className="flex-1 p-[0.8em] font-mono">
            {code.map((l, i) => (
              <p
                key={i}
                className={cn(
                  "truncate border-l-2 pl-[0.4em] whitespace-pre",
                  added.has(i) ? "border-success bg-success-soft/40" : "border-transparent",
                )}
              >
                <span className="mr-[1em] text-subtle">{i + 10}</span>
                <span className={tone[l[0]!]}>{l[1]}</span>
                <span className={tone[l[2]!]}>{l[3]}</span>
                <span className={tone[l[4]!]}>{l[5]}</span>
              </p>
            ))}
          </div>
          <div className="border-t border-line bg-bg p-[0.7em] font-mono">
            <p className="text-muted">$ pnpm test</p>
            {step === 0 && p < 0.55 ? (
              <p className="text-shimmer">running 6 tests…</p>
            ) : (
              <p className="text-success">✓ 6 passed · exit 0</p>
            )}
          </div>
        </div>
        <div className="space-y-[0.45em] border-l border-line p-[0.7em]">
          <p className="font-mono text-subtle">PLAN</p>
          {plan.map((s, i) => (
            <p key={s} className="flex items-center gap-[0.45em]">
              {i < doneCount ? (
                <Check aria-hidden="true" className="size-[1.1em] text-success" strokeWidth={3} />
              ) : i === doneCount ? (
                <LoaderCircle
                  aria-hidden="true"
                  className="size-[1.1em] animate-spin text-accent"
                />
              ) : (
                <CircleDashed aria-hidden="true" className="size-[1.1em] text-subtle" />
              )}
              <span className={i < doneCount ? "text-fg" : "text-muted"}>{s}</span>
            </p>
          ))}
          <p
            className={cn(
              "mt-[0.8em] rounded-[0.4em] border px-[0.6em] py-[0.4em] transition-colors duration-500",
              step >= 3
                ? "border-success/40 bg-success-soft text-success"
                : step >= 1
                  ? "border-warning/40 bg-warning-soft text-warning"
                  : "border-line text-subtle",
            )}
          >
            {step >= 3
              ? "Deployed to staging"
              : step >= 1
                ? "Awaiting release approval"
                : "Working"}
          </p>
        </div>
      </div>
    </div>
  );
}

export function WebScreen({ step }: { step: number }) {
  const status =
    step >= 3
      ? ["Deployed · staging", "text-success bg-success-soft"]
      : step >= 2
        ? ["Approved · deploying", "text-info bg-info-soft"]
        : step >= 1
          ? ["Awaiting approval", "text-warning bg-warning-soft"]
          : ["Running", "text-accent bg-accent-soft"];
  const runs: Array<[string, string, string, string]> = [
    ["run_9c17", "Add stock reservations with a TTL", status[0]!, status[1]!],
    ["run_9b02", "Fix low-stock threshold rounding", "Merged", "text-muted bg-surface-3"],
    ["run_9a88", "Review: export endpoint", "Changes requested", "text-muted bg-surface-3"],
  ];
  return (
    <div className="flex size-full text-[clamp(5px,1.7cqi,11px)] leading-[1.45]">
      <div className="w-[20%] space-y-[0.5em] border-r border-line bg-surface-1 p-[0.8em] text-muted">
        <p className="mb-[0.8em] font-semibold text-fg">acme</p>
        {["Runs", "Approvals", "Repositories", "Environments", "Evidence"].map((n, i) => (
          <p
            key={n}
            className={cn(
              "flex items-center justify-between rounded-[0.35em] px-[0.4em] py-[0.15em]",
              i === 0 && "bg-surface-3 text-fg",
            )}
          >
            {n}
            {n === "Approvals" && step >= 1 && step < 2 ? (
              <span className="rounded-full bg-warning px-[0.45em] text-[0.85em] text-bg">1</span>
            ) : null}
          </p>
        ))}
      </div>
      <div className="min-w-0 flex-1 p-[1em]">
        <p className="text-[1.25em] font-semibold text-fg">Runs</p>
        <div className="mt-[0.7em] overflow-hidden rounded-[0.5em] border border-line">
          {runs.map((r, i) => (
            <div
              key={r[0]}
              className={cn(
                "flex items-center gap-[0.8em] px-[0.8em] py-[0.55em]",
                i > 0 && "border-t border-line",
                i === 0 && step >= 1 && step < 3 && "bg-surface-2/70",
              )}
            >
              <span className="font-mono text-subtle">{r[0]}</span>
              <span className="min-w-0 flex-1 truncate text-fg">{r[1]}</span>
              <span
                className={cn(
                  "shrink-0 rounded-full px-[0.6em] py-[0.1em] transition-colors duration-500",
                  r[3],
                )}
              >
                {r[2]}
              </span>
            </div>
          ))}
        </div>
        <div className="mt-[0.9em] grid grid-cols-3 gap-[0.6em]">
          {[
            ["Environment", step >= 3 ? "staging · v42" : "staging · v41"],
            ["Evidence", step >= 3 ? "6 of 6 sources" : "5 of 6 sources"],
            ["Budget used", "$1.84 of $4.00"],
          ].map(([k, v]) => (
            <div key={k} className="rounded-[0.5em] border border-line p-[0.6em]">
              <p className="text-subtle">{k}</p>
              <p className="mt-[0.2em] font-mono text-fg">{v}</p>
            </div>
          ))}
        </div>
        <p className="mt-[1.1em] text-subtle">Activity · run_9c17</p>
        <ol className="mt-[0.45em] space-y-[0.4em]">
          {ACTIVITY.map(([at, time, text]) => (
            <li
              key={time}
              className={cn(
                "flex items-center gap-[0.7em] transition-opacity duration-500",
                step >= at ? "opacity-100" : "opacity-0",
              )}
            >
              <span aria-hidden="true" className="size-[0.45em] shrink-0 rounded-full bg-accent" />
              <span className="font-mono text-subtle">{time}</span>
              <span className="min-w-0 truncate text-muted">{text}</span>
            </li>
          ))}
        </ol>
      </div>
    </div>
  );
}

/** Synthetic activity for the web screen: [step it appears at, time, text]. */
const ACTIVITY: Array<[number, string, string]> = [
  [0, "14:02", "Plan approved by u_dana"],
  [0, "14:09", "Tests passed · 6 of 6 · exit 0"],
  [1, "14:11", "Release approval requested by agent:devops"],
  [2, "14:12", "Approved by release manager · bound to plan"],
  [3, "14:14", "Health checks passed · evidence linked"],
];

export function PhoneScreen({ step, p }: { step: number; p: number }) {
  const pressed = step === 2 && p > 0.25;
  const approved = step >= 3 || (step === 2 && p > 0.5);
  return (
    <div className="flex size-full flex-col gap-[0.8em] p-[1em] text-[clamp(6px,6.2cqi,12px)] leading-[1.4]">
      <div className="flex items-center justify-between pt-[0.6em] text-muted">
        <span className="font-semibold text-fg">Approvals</span>
        <ShieldCheck aria-hidden="true" className="size-[1.2em] text-accent" />
      </div>
      <div
        className={cn(
          "rounded-[0.8em] border p-[0.8em] transition-colors duration-500",
          step >= 1 ? "border-warning/40 bg-surface-1" : "border-line bg-surface-1 opacity-60",
        )}
      >
        <p className="text-subtle">agent:devops requests</p>
        <p className="mt-[0.2em] font-medium text-fg">Deploy run_9c17 to staging</p>
        <p className="mt-[0.5em] flex items-center gap-[0.4em] font-mono text-[0.85em] text-muted">
          <GitBranch aria-hidden="true" className="size-[1em]" /> sha256:7be1…40d2
        </p>
        <p className="mt-[0.2em] text-[0.85em] text-muted">2 services · rollback ready</p>
        {approved ? (
          <p className="mt-[0.8em] rounded-[0.5em] bg-success-soft px-[0.6em] py-[0.45em] text-center text-success">
            {step >= 3 ? "Deployed · evidence linked" : "Approved · deploying"}
          </p>
        ) : (
          <div className="mt-[0.8em] grid grid-cols-2 gap-[0.5em]">
            <span className="rounded-[0.5em] border border-line py-[0.4em] text-center text-muted">
              Deny
            </span>
            <span
              className={cn(
                "rounded-[0.5em] py-[0.4em] text-center transition-all duration-300",
                pressed
                  ? "scale-95 bg-accent text-on-accent shadow-[var(--af-glow-accent)]"
                  : "bg-inverse text-on-inverse",
              )}
            >
              Approve
            </span>
          </div>
        )}
      </div>
      <p className="mt-auto text-center text-[0.8em] text-subtle">
        Bound to this exact plan · expires in 30 min
      </p>
    </div>
  );
}

/* Showcase ------------------------------------------------------------------------------------ */

export function DeviceShowcase() {
  const labelId = useId();
  const { ref, inView, t, setT, mode, playing, motionState, toggle } = useStoryClock({
    end: END,
    tick: 100,
    loop: true,
    staticAt: END - 1,
  });
  const step = Math.min(Math.floor(t / STEP_MS), STEPS.length - 1);
  const p = progress(t, step * STEP_MS, (step + 1) * STEP_MS);
  const focus = (i: number) =>
    step === 3 || step === i
      ? "opacity-100"
      : "opacity-70 saturate-[0.7] transition-[opacity,filter] duration-700";

  const seek = (i: number) => {
    if (mode === "motion" && playing) setT(i * STEP_MS);
    else setT((i + 1) * STEP_MS - 1);
  };

  const monitor = (
    <div className={cn("transition-[opacity,filter] duration-700", focus(0))}>
      <div className="device-monitor">
        <div className="device-screen aspect-[16/10] rounded-[10px]">
          <IdeScreen step={step} p={p} />
        </div>
      </div>
      <div className="mx-auto h-[7%] min-h-4 w-[12%] bg-gradient-to-b from-[#1b1c21] to-[#101114]" />
      <div className="mx-auto h-2 w-[34%] rounded-t-md rounded-b-sm bg-gradient-to-b from-[#2a2b31] to-[#111215] shadow-[0_18px_30px_-12px_rgb(0_0_0/0.8)]" />
    </div>
  );
  const laptop = (
    <div className={cn("transition-[opacity,filter] duration-700", focus(1))}>
      <div className="device-laptop-screen">
        <div className="device-screen aspect-[16/10] rounded-[6px]">
          <WebScreen step={step} />
        </div>
      </div>
      <div className="relative -mx-[6%] h-2.5 rounded-b-xl bg-gradient-to-b from-[#3a3b42] to-[#15161a] shadow-[0_24px_40px_-14px_rgb(0_0_0/0.85)]">
        <span className="absolute top-0 left-1/2 h-1 w-[16%] -translate-x-1/2 rounded-b-md bg-[#0d0e11]" />
      </div>
    </div>
  );
  const phone = (
    <div className={cn("transition-[opacity,filter] duration-700", focus(2))}>
      <div className="device-phone">
        <div className="device-screen aspect-[9/19] rounded-[14%/6.5%]">
          <PhoneScreen step={step} p={p} />
        </div>
      </div>
    </div>
  );

  return (
    <div
      ref={ref}
      {...previewRegionProps("Forge across monitor, laptop and phone", labelId)}
      data-offscreen={inView ? undefined : ""}
    >
      <div aria-hidden="true" className="relative">
        {/* Wide composition */}
        <div
          className="relative hidden overflow-hidden rounded-[28px] border border-line px-[4%] pt-[4.5%] pb-[2%] md:block"
          style={{
            backgroundImage:
              "radial-gradient(ellipse 70% 55% at 50% 0%, color-mix(in oklab, var(--af-color-accent) 16%, transparent), transparent 70%), linear-gradient(180deg, var(--af-color-surface-1), var(--af-color-bg))",
          }}
        >
          <div className="pointer-events-none absolute inset-x-[8%] bottom-[6%] h-[18%] rounded-[50%] bg-black/35 blur-2xl" />
          <div className="relative aspect-[1200/600]">
            <div className="absolute top-0 left-0 w-[64%]">{monitor}</div>
            <div className="absolute top-[38%] right-[11.5%] w-[42%]">{laptop}</div>
            <div className="absolute top-[33%] right-0 w-[12.5%]">{phone}</div>
          </div>
        </div>
        {/* Narrow stack */}
        <div className="space-y-6 md:hidden">
          {monitor}
          <div className="flex items-end gap-4">
            <div className="flex-1">{laptop}</div>
            <div className="w-[27%]">{phone}</div>
          </div>
        </div>
      </div>

      <div className="mt-8 flex flex-wrap items-center gap-x-4 gap-y-3">
        <PreviewLabel kind="concept-preview" id={labelId} />
        {mode === "motion" ? (
          <MotionToggle state={motionState} subject="multi-device story" onToggle={toggle} />
        ) : null}
      </div>
      <ol aria-label="Multi-device story" className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {STEPS.map((s, i) => {
          const fill = i < step ? 1 : i === step ? p : 0;
          return (
            <li key={s.device}>
              <button
                type="button"
                onClick={() => seek(i)}
                aria-current={i === step ? "step" : undefined}
                className="group block w-full text-left"
              >
                <span className="block h-[2px] overflow-hidden rounded-full bg-surface-3">
                  <span
                    className="block h-full origin-left bg-accent"
                    style={{ transform: `scaleX(${fill.toFixed(3)})` }}
                  />
                </span>
                <span
                  className={cn(
                    "mt-3 block font-mono text-[11px] tracking-wide uppercase transition-colors",
                    i === step ? "text-accent" : "text-subtle",
                  )}
                >
                  {i + 1} · {s.device}
                </span>
                <span
                  className={cn(
                    "mt-1 block text-[14px] leading-snug transition-colors",
                    i === step ? "text-fg" : "text-muted group-hover:text-fg",
                  )}
                >
                  {s.text}
                </span>
              </button>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

/** Static tablet and phone view of the Forge Web dashboard, for the cloud page. */
export function DashboardDevices() {
  const labelId = useId();
  return (
    <div {...previewRegionProps("Forge Web dashboard on tablet and phone", labelId)}>
      <div
        aria-hidden="true"
        className="relative flex items-end justify-center gap-[4%] overflow-hidden rounded-[28px] border border-line px-[5%] pt-[6%] pb-[5%]"
        style={{
          backgroundImage:
            "radial-gradient(ellipse 70% 60% at 50% 0%, color-mix(in oklab, var(--af-color-accent) 14%, transparent), transparent 70%), linear-gradient(180deg, var(--af-color-surface-1), var(--af-color-bg))",
        }}
      >
        <div className="w-[66%] max-w-[680px]">
          <div className="device-tablet">
            <div className="device-screen aspect-[4/3] rounded-[2.5%/3.4%]">
              <WebScreen step={1} />
            </div>
          </div>
        </div>
        <div className="w-[22%] max-w-[210px]">
          <div className="device-phone">
            <div className="device-screen aspect-[9/19] rounded-[14%/6.5%]">
              <PhoneScreen step={1} p={0} />
            </div>
          </div>
        </div>
      </div>
      <div className="mt-5">
        <PreviewLabel kind="concept-preview" withDisclaimer id={labelId} />
      </div>
    </div>
  );
}
