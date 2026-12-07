"use client";

import {
  Activity,
  Check,
  FileText,
  FlaskConical,
  GitPullRequest,
  LockKeyhole,
  Network,
  Rocket,
  ScanSearch,
  TriangleAlert,
  type LucideIcon,
} from "lucide-react";
import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { MotionToggle } from "@/components/ui/MotionToggle";
import { PreviewLabel, previewRegionProps } from "@/components/ui/PreviewLabel";
import { useInView } from "@/hooks/useInView";
import { useReducedMotion } from "@/hooks/useReducedMotion";
import { cn } from "@/lib/cn";

interface Stage {
  id: string;
  label: string;
  icon: LucideIcon;
  agent: string;
  summary: string;
  gate: string;
  approver: string;
  artifact: ReactNode;
}

const Row = ({ children, className }: { children: ReactNode; className?: string }) => (
  <div
    className={cn(
      "flex items-center gap-3 border-b border-line px-4 py-2.5 last:border-b-0",
      className,
    )}
  >
    {children}
  </div>
);

const Mono = ({ children, className }: { children: ReactNode; className?: string }) => (
  <span className={cn("font-mono text-[11.5px]", className)}>{children}</span>
);

const STAGES: Stage[] = [
  {
    id: "requirements",
    label: "Requirements",
    icon: FileText,
    agent: "Product analyst agent",
    summary:
      "Clarifies goals and constraints, then drafts a versioned SRS with requirement IDs and acceptance criteria. Nothing is built yet.",
    gate: "Requirements approval",
    approver: "Product owner",
    artifact: (
      <div>
        <Row className="justify-between bg-surface-2/60">
          <Mono className="text-fg">SRS-INV-001 · revision 3</Mono>
          <span className="rounded-md bg-success-soft px-1.5 py-0.5 font-mono text-[10.5px] text-success">
            approved
          </span>
        </Row>
        {[
          ["REQ-INV-012", "Track stock per SKU and location", "Must"],
          ["REQ-INV-014", "Reservations expire after a configurable TTL", "Must"],
          ["REQ-INV-015", "Oversell is impossible under concurrent checkout", "Must"],
          ["NFR-INV-003", "p95 reservation latency under 120 ms at 200 rps", "Should"],
        ].map(([id, text, prio]) => (
          <Row key={id}>
            <Mono className="w-24 shrink-0 text-accent">{id}</Mono>
            <span className="flex-1 text-[13px] text-fg/90">{text}</span>
            <Mono className="text-subtle">{prio}</Mono>
          </Row>
        ))}
      </div>
    ),
  },
  {
    id: "architecture",
    label: "Architecture",
    icon: Network,
    agent: "Architect agent",
    summary:
      "Produces container and sequence views, data model changes and ADRs with the tradeoffs written down. Assumptions are tracked separately from decisions.",
    gate: "Architecture approval",
    approver: "Tech lead",
    artifact: (
      <div className="p-4">
        <svg
          viewBox="0 0 420 170"
          className="w-full"
          role="img"
          aria-label="Diagram: API calls the reservation service, which writes to the database; an expiry worker releases expired reservations and publishes events."
        >
          <defs>
            <marker
              id="lc-arrow"
              viewBox="0 0 8 8"
              refX="7"
              refY="4"
              markerWidth="7"
              markerHeight="7"
              orient="auto"
            >
              <path d="M0 0 8 4 0 8z" className="fill-subtle" />
            </marker>
          </defs>
          {[
            { x: 10, y: 20, w: 100, label: "Checkout API" },
            { x: 160, y: 20, w: 120, label: "Reservation service", accent: true },
            { x: 330, y: 20, w: 80, label: "Database" },
            { x: 160, y: 112, w: 120, label: "Expiry worker" },
            { x: 330, y: 112, w: 80, label: "Event bus" },
          ].map((b) => (
            <g key={b.label}>
              <rect
                x={b.x}
                y={b.y}
                width={b.w}
                height={40}
                rx={7}
                className={
                  b.accent ? "fill-accent-soft stroke-accent" : "fill-surface-2 stroke-line-strong"
                }
                strokeWidth={1}
              />
              <text
                x={b.x + b.w / 2}
                y={b.y + 24.5}
                textAnchor="middle"
                className="fill-fg text-[11px]"
              >
                {b.label}
              </text>
            </g>
          ))}
          <path d="M110 40H158" className="stroke-subtle" markerEnd="url(#lc-arrow)" />
          <path d="M280 40H328" className="stroke-subtle" markerEnd="url(#lc-arrow)" />
          <path d="M280 132H328" className="stroke-subtle" markerEnd="url(#lc-arrow)" />
          <path
            d="M260 112 L350 62"
            className="stroke-subtle"
            strokeDasharray="4 4"
            markerEnd="url(#lc-arrow)"
          />
        </svg>
        <div className="mt-3 flex flex-wrap gap-2">
          <Mono className="rounded-md border border-line px-2 py-1 text-muted">
            ADR-0004 row-level locking
          </Mono>
          <Mono className="rounded-md border border-line px-2 py-1 text-muted">
            ERD v2: reservations.expires_at
          </Mono>
        </div>
      </div>
    ),
  },
  {
    id: "implementation",
    label: "Implementation",
    icon: GitPullRequest,
    agent: "Software engineer agent",
    summary:
      "Works on a task branch in an isolated workspace with deny-by-default egress. Every tool call passes a deterministic policy check before it runs.",
    gate: "Implementation scope approval",
    approver: "Tech lead",
    artifact: (
      <div>
        <Row className="justify-between bg-surface-2/60">
          <Mono className="text-fg">feat/reservations · 4 files</Mono>
          <Mono className="text-subtle">workspace ws-7f3a · docker</Mono>
        </Row>
        {[
          ["src/reservations/reserve.ts", 9, 1],
          ["src/reservations/expiry-worker.ts", 48, 0],
          ["migrations/0007_reservations_expiry.sql", 14, 0],
          ["src/reservations/reserve.test.ts", 63, 0],
        ].map(([file, add, del]) => (
          <Row key={file as string}>
            <Mono className="flex-1 truncate text-fg/90">{file}</Mono>
            <Mono className="text-success">+{add}</Mono>
            <Mono className="w-6 text-right text-danger">−{del}</Mono>
          </Row>
        ))}
        <Row>
          <LockKeyhole aria-hidden="true" className="size-3.5 text-subtle" />
          <span className="text-[12.5px] text-muted">
            Egress denied except the package registry mirror. No credentials in the workspace.
          </span>
        </Row>
      </div>
    ),
  },
  {
    id: "test",
    label: "Test",
    icon: FlaskConical,
    agent: "QA agent",
    summary:
      "Discovers and runs the real test suites, parses each framework's own reports and keeps failed, skipped and unavailable results distinct. A green exit code is not treated as full coverage.",
    gate: "Quality gate",
    approver: "Automated checks",
    artifact: (
      <div>
        {[
          ["Unit", "41 passed", "text-success"],
          ["Integration (database)", "6 passed", "text-success"],
          ["Concurrency (oversell)", "1 passed", "text-success"],
          ["Load (200 rps)", "not run: needs approved environment", "text-warning"],
        ].map(([suite, result, tone]) => (
          <Row key={suite}>
            <span className="flex-1 text-[13px] text-fg/90">{suite}</span>
            <Mono className={tone}>{result}</Mono>
          </Row>
        ))}
        <Row className="bg-surface-2/60">
          <Mono className="text-muted">
            REQ-INV-014 covered · REQ-INV-015 covered · NFR-INV-003 open
          </Mono>
        </Row>
      </div>
    ),
  },
  {
    id: "review",
    label: "Review",
    icon: ScanSearch,
    agent: "Code reviewer and security agents",
    summary:
      "Independent review agents report prioritized, evidence-backed findings. They cannot approve their own work, and a human review stays required for high-risk changes.",
    gate: "Required human review",
    approver: "Code owner",
    artifact: (
      <div>
        {[
          [
            "medium",
            "Missing index on reservations.expires_at; expiry scan is a full table scan",
            "migrations/0007",
          ],
          [
            "low",
            "Expiry worker logs the full payload; redact customer IDs",
            "expiry-worker.ts:31",
          ],
          ["info", "Dependency scan: no known vulnerabilities in changed packages", "lockfile"],
        ].map(([sev, text, loc]) => (
          <Row key={text} className="items-start">
            <Mono
              className={cn(
                "mt-0.5 w-14 shrink-0 uppercase",
                sev === "medium" ? "text-warning" : sev === "low" ? "text-info" : "text-subtle",
              )}
            >
              {sev}
            </Mono>
            <span className="flex-1 text-[13px] leading-snug text-fg/90">
              {text}
              <Mono className="mt-0.5 block text-subtle">{loc}</Mono>
            </span>
          </Row>
        ))}
      </div>
    ),
  },
  {
    id: "deploy",
    label: "Deploy",
    icon: Rocket,
    agent: "DevOps agent",
    summary:
      "Builds once, signs the artifact and promotes the same digest through environments with health checks, smoke tests and a tested rollback path.",
    gate: "Environment approval",
    approver: "Two release approvers",
    artifact: (
      <div className="p-4">
        <Mono className="text-muted">artifact sha256:4be1…c09a · signed · SBOM attached</Mono>
        <ol className="mt-4 grid grid-cols-3 gap-2">
          {[
            ["Staging", "healthy", "done"],
            ["Canary 10%", "awaiting approval", "gate"],
            ["Production", "not started", "pending"],
          ].map(([env, state, kind]) => (
            <li
              key={env}
              className={cn(
                "rounded-lg border p-3",
                kind === "done" && "border-success/40 bg-success-soft",
                kind === "gate" && "border-warning/40 bg-warning-soft",
                kind === "pending" && "border-line bg-surface-2/50",
              )}
            >
              <p className="text-[12.5px] font-medium text-fg">{env}</p>
              <Mono
                className={cn(
                  kind === "done"
                    ? "text-success"
                    : kind === "gate"
                      ? "text-warning"
                      : "text-subtle",
                )}
              >
                {state}
              </Mono>
            </li>
          ))}
        </ol>
        <p className="mt-3 text-[12.5px] text-muted">
          Rollback target: previous digest sha256:91ac…e2f0
        </p>
      </div>
    ),
  },
  {
    id: "monitor",
    label: "Monitor",
    icon: Activity,
    agent: "SRE and forensic agents",
    summary:
      "Correlates runtime signals with the deployment and the change that caused it. Alerts open cases with the evidence attached, and containment actions still need approval.",
    gate: "Incident policy",
    approver: "On-call engineer",
    artifact: (
      <div className="p-4">
        <div className="flex items-baseline justify-between">
          <span className="text-[12.5px] text-muted">Reservation latency, p95</span>
          <Mono className="text-fg">96 ms</Mono>
        </div>
        <svg
          viewBox="0 0 300 70"
          className="mt-2 h-20 w-full"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          <path
            d="M0 52 L20 50 L40 53 L60 47 L80 49 L100 45 L120 48 L140 44 L160 46 L180 30 L200 22 L220 34 L240 41 L260 43 L280 40 L300 42"
            fill="none"
            className="stroke-accent"
            strokeWidth={1.6}
            vectorEffect="non-scaling-stroke"
          />
          <path
            d="M0 20 H300"
            className="stroke-warning/60"
            strokeDasharray="3 4"
            vectorEffect="non-scaling-stroke"
          />
        </svg>
        <div className="mt-3 flex items-start gap-2 rounded-lg border border-warning/40 bg-warning-soft p-3">
          <TriangleAlert aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 text-warning" />
          <p className="text-[12.5px] leading-snug text-fg/90">
            Expiry worker lag above threshold after canary. Case opened with deployment, commit and
            runtime evidence linked.
          </p>
        </div>
      </div>
    ),
  },
];

const STEP_MS = 6000;

export function LifecycleDemo() {
  const labelId = useId();
  const [active, setActive] = useState(0);
  const [stopped, setStopped] = useState(false);
  const [userTookOver, setUserTookOver] = useState(false);
  const reduced = useReducedMotion();
  const { ref, inView } = useInView<HTMLDivElement>();
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const baseId = useId();
  const autoplayOn = !userTookOver && !stopped;
  const autoplay = !reduced && inView && autoplayOn;

  useEffect(() => {
    if (!autoplay) return;
    const id = window.setTimeout(() => setActive((a) => (a + 1) % STAGES.length), STEP_MS);
    return () => window.clearTimeout(id);
  }, [autoplay, active]);

  const select = useCallback((i: number, focus = false) => {
    setActive(i);
    setUserTookOver(true);
    if (focus) tabRefs.current[i]?.focus();
  }, []);

  const onKeyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
    const last = STAGES.length - 1;
    const map: Record<string, number> = {
      ArrowRight: active === last ? 0 : active + 1,
      ArrowDown: active === last ? 0 : active + 1,
      ArrowLeft: active === 0 ? last : active - 1,
      ArrowUp: active === 0 ? last : active - 1,
      Home: 0,
      End: last,
    };
    if (e.key in map) {
      e.preventDefault();
      select(map[e.key]!, true);
    }
  };

  const stage = STAGES[active]!;

  return (
    <div ref={ref} {...previewRegionProps("Lifecycle", labelId)} className="panel overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-3">
        <PreviewLabel kind="illustrative-demo" id={labelId} />
        <div className="flex items-center gap-3">
          <p className="text-xs text-subtle">
            {autoplayOn && !reduced
              ? "Advances every 6 seconds"
              : "Use arrow keys to move between stages"}
          </p>
          {reduced ? null : (
            <MotionToggle
              state={autoplayOn ? "playing" : "paused"}
              subject="lifecycle demo"
              onToggle={() => {
                if (autoplayOn) {
                  setStopped(true);
                } else {
                  setStopped(false);
                  setUserTookOver(false);
                }
              }}
            />
          )}
        </div>
      </div>

      <div
        role="tablist"
        aria-label="Lifecycle stages"
        aria-orientation="horizontal"
        className="no-scrollbar flex overflow-x-auto border-b border-line"
      >
        {STAGES.map((s, i) => {
          const selected = i === active;
          const Icon = s.icon;
          return (
            <button
              key={s.id}
              ref={(el) => {
                tabRefs.current[i] = el;
              }}
              id={`${baseId}-tab-${s.id}`}
              role="tab"
              type="button"
              aria-selected={selected}
              aria-controls={`${baseId}-panel`}
              tabIndex={selected ? 0 : -1}
              onClick={() => select(i)}
              onKeyDown={onKeyDown}
              className={cn(
                "relative flex min-w-max flex-1 items-center justify-center gap-2 px-4 py-3.5 text-[13px] transition-colors focus-visible:-outline-offset-2",
                selected ? "text-fg" : "text-muted hover:text-fg",
              )}
            >
              <span
                className={cn(
                  "grid size-5 place-items-center rounded-md font-mono text-[10px]",
                  i < active
                    ? "bg-success-soft text-success"
                    : selected
                      ? "bg-accent-soft text-accent"
                      : "bg-surface-2 text-subtle",
                )}
              >
                {i < active ? (
                  <Check aria-hidden="true" className="size-3" strokeWidth={3} />
                ) : (
                  i + 1
                )}
              </span>
              <Icon aria-hidden="true" className="hidden size-3.5 sm:block" strokeWidth={1.8} />
              {s.label}
              {selected ? (
                <span
                  aria-hidden="true"
                  className="absolute inset-x-3 bottom-0 h-px overflow-hidden bg-line-strong"
                >
                  <span
                    key={`${active}-${autoplay}`}
                    className="block h-full origin-left bg-accent"
                    style={
                      autoplay
                        ? { animation: `progress ${STEP_MS}ms linear both` }
                        : { transform: "scaleX(1)" }
                    }
                  />
                </span>
              ) : null}
            </button>
          );
        })}
      </div>

      <div
        id={`${baseId}-panel`}
        role="tabpanel"
        aria-labelledby={`${baseId}-tab-${stage.id}`}
        className="grid gap-0 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]"
      >
        <div
          key={`meta-${stage.id}`}
          className="animate-fade-up border-b border-line p-6 sm:p-8 lg:border-r lg:border-b-0"
        >
          <p className="text-eyebrow">
            Stage {active + 1} of {STAGES.length}
          </p>
          <h3 className="mt-3 text-2xl text-fg">{stage.label}</h3>
          <p className="mt-3 leading-relaxed text-muted">{stage.summary}</p>
          <dl className="mt-6 grid grid-cols-2 gap-4 text-sm">
            <div>
              <dt className="text-subtle">Owner</dt>
              <dd className="mt-1 text-fg">{stage.agent}</dd>
            </div>
            <div>
              <dt className="text-subtle">Approver</dt>
              <dd className="mt-1 text-fg">{stage.approver}</dd>
            </div>
          </dl>
          <p className="mt-6 inline-flex items-center gap-2 rounded-full border border-warning/40 bg-warning-soft px-3 py-1 text-xs text-warning">
            <LockKeyhole aria-hidden="true" className="size-3" strokeWidth={2.2} />
            Gate: {stage.gate}
          </p>
        </div>
        <div className="bg-bg-raised/60 p-4 sm:p-6">
          <div
            key={`artifact-${stage.id}`}
            className="animate-fade-up overflow-hidden rounded-xl border border-line bg-surface-1 shadow-md"
          >
            {stage.artifact}
          </div>
        </div>
      </div>
    </div>
  );
}
