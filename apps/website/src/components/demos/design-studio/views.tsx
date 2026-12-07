import { CircleAlert, FileText, MessageSquareText, Sparkles } from "lucide-react";
import type { ReactNode } from "react";
import { progress } from "@/hooks/useStoryClock";
import { cn } from "@/lib/cn";
import { Stockroom, StockroomCompact } from "./Stockroom";

/* Shared helpers ------------------------------------------------------------------------------ */

function Appear({
  show,
  children,
  className,
}: {
  show: boolean;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "transition-[opacity,transform] duration-500 ease-out-expo",
        show ? "translate-y-0 opacity-100" : "translate-y-2 opacity-0",
        className,
      )}
    >
      {children}
    </div>
  );
}

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** A smooth connector between two boxes, leaving from the sides that face each other. */
function connector(a: Box, b: Box, ay?: number, by?: number) {
  const acx = a.x + a.w / 2;
  const bcx = b.x + b.w / 2;
  if (b.x >= a.x + a.w || a.x >= b.x + b.w) {
    const right = b.x >= a.x + a.w;
    const x1 = right ? a.x + a.w : a.x;
    const x2 = right ? b.x : b.x + b.w;
    const y1 = ay ?? a.y + a.h / 2;
    const y2 = by ?? b.y + b.h / 2;
    const mx = (x1 + x2) / 2;
    return `M${x1} ${y1} C${mx} ${y1} ${mx} ${y2} ${x2} ${y2}`;
  }
  const down = b.y >= a.y;
  const y1 = down ? a.y + a.h : a.y;
  const y2 = down ? b.y : b.y + b.h;
  const x1 = Math.min(Math.max(acx, b.x + 12), b.x + b.w - 12);
  const x2 = Math.min(Math.max(bcx, a.x + 12), a.x + a.w - 12);
  const my = (y1 + y2) / 2;
  return `M${x1} ${y1} C${x1} ${my} ${x2} ${my} ${x2} ${y2}`;
}

function DrawPath({ d, p, dashed = false }: { d: string; p: number; dashed?: boolean }) {
  return (
    <g>
      <path
        d={d}
        fill="none"
        stroke="var(--af-color-border-strong)"
        strokeWidth="1.2"
        pathLength={1}
        strokeDasharray="1"
        strokeDashoffset={1 - p}
        className="transition-[stroke-dashoffset] duration-300 ease-linear"
      />
      {dashed && p >= 1 ? (
        <path
          d={d}
          fill="none"
          stroke="var(--af-color-accent)"
          strokeWidth="1.2"
          strokeDasharray="3 7"
          className="animate-[dash-flow_1.4s_linear_infinite]"
        />
      ) : null}
    </g>
  );
}

/* 1. Specify ---------------------------------------------------------------------------------- */

const BRIEF =
  "Build an inventory system for our three warehouses. Staff reserve stock for orders, and managers need to see low stock early.";

const REQUIREMENTS: Array<{ id: string; text: string; at: number; kind: "FR" | "NFR" }> = [
  { id: "FR-INV-001", text: "Track on-hand stock per warehouse and SKU", at: 0.48, kind: "FR" },
  {
    id: "FR-INV-002",
    text: "Reserve stock for an order; unconfirmed reservations expire after 30 minutes",
    at: 0.57,
    kind: "FR",
  },
  {
    id: "FR-INV-003",
    text: "Alert managers when stock falls below a per-SKU threshold",
    at: 0.66,
    kind: "FR",
  },
  {
    id: "NFR-INV-001",
    text: "Concurrent reservations never oversell stock",
    at: 0.74,
    kind: "NFR",
  },
];

export function SpecifyView({ p }: { p: number }) {
  const typed = BRIEF.slice(0, Math.round(BRIEF.length * progress(p, 0.02, 0.3)));
  const typing = p > 0.02 && p < 0.3;
  return (
    <div className="grid h-full gap-4 @2xl:grid-cols-[minmax(0,0.85fr)_minmax(0,1.15fr)] @2xl:gap-6">
      <div className="flex min-h-0 flex-col gap-3">
        <div className="rounded-xl border border-line bg-surface-1 p-3.5 @2xl:p-4">
          <p className="flex items-center gap-2 font-mono text-[11px] tracking-wide text-subtle uppercase">
            <MessageSquareText aria-hidden="true" className="size-3.5" /> Idea
          </p>
          <p className="mt-2 min-h-[4.2em] text-[13px] leading-relaxed text-fg @2xl:text-[14px]">
            {typed}
            {typing ? (
              <span className="ml-px inline-block h-[1em] w-[2px] translate-y-[2px] animate-pulse bg-accent" />
            ) : null}
          </p>
        </div>
        <Appear show={p > 0.34} className="hidden @md:block">
          <div className="rounded-xl border border-line bg-surface-1/60 p-4 text-[13px]">
            <p className="flex items-center gap-2 text-muted">
              <Sparkles aria-hidden="true" className="size-3.5 text-accent" /> Clarifying question
            </p>
            <p className="mt-1.5 text-fg">Do reservations expire if an order is not confirmed?</p>
            <Appear show={p > 0.41}>
              <p className="mt-2 border-l-2 border-accent-line pl-3 text-muted">
                Yes, after 30 minutes.
              </p>
            </Appear>
          </div>
        </Appear>
      </div>
      <div className="flex min-h-0 flex-col gap-2">
        {REQUIREMENTS.map((r) => (
          <Appear key={r.id} show={p > r.at}>
            <div className="flex items-start gap-3 rounded-lg border border-line bg-bg-raised px-3 py-2 @2xl:px-3.5 @2xl:py-2.5">
              <span
                className={cn(
                  "mt-0.5 shrink-0 rounded px-1.5 py-px font-mono text-[10px]",
                  r.kind === "FR" ? "bg-accent-soft text-accent" : "bg-info-soft text-info",
                )}
              >
                {r.id}
              </span>
              <span className="text-[13px] leading-snug text-fg">{r.text}</span>
            </div>
          </Appear>
        ))}
        <Appear show={p > 0.82}>
          <div className="flex items-start gap-3 rounded-lg border border-warning/40 bg-warning-soft px-3 py-2 @2xl:px-3.5 @2xl:py-2.5">
            <CircleAlert aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 text-warning" />
            <span className="text-[13px] leading-snug text-fg">
              <span className="text-warning">Unconfirmed assumption: </span>all three warehouses
              share one region.
            </span>
          </div>
        </Appear>
        <Appear show={p > 0.9} className="mt-auto hidden @2xl:block">
          <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] text-muted">
            <FileText aria-hidden="true" className="size-3.5" />
            SRS-INV v0.1
            <span className="rounded bg-info-soft px-1.5 py-px text-info">in_review</span>
            <span className="text-subtle">4 requirements · 1 open assumption</span>
          </div>
        </Appear>
      </div>
    </div>
  );
}

/* 2. Architect -------------------------------------------------------------------------------- */

type NodeId = "web" | "api" | "inv" | "res" | "db" | "events" | "worker";
const NODE_W = 150;
const NODE_H = 52;
const nodes: Record<NodeId, { label: string; sub: string; at: number }> = {
  web: { label: "Web app", sub: "browser UI", at: 0.04 },
  api: { label: "API", sub: "REST · OpenAPI", at: 0.13 },
  inv: { label: "Inventory", sub: "module", at: 0.22 },
  res: { label: "Reservations", sub: "module", at: 0.3 },
  db: { label: "Database", sub: "stock · reservations", at: 0.39 },
  events: { label: "Events", sub: "outbox → queue", at: 0.47 },
  worker: { label: "Expiry worker", sub: "scheduled job", at: 0.55 },
};
const edges: Array<[NodeId, NodeId]> = [
  ["web", "api"],
  ["api", "inv"],
  ["api", "res"],
  ["inv", "db"],
  ["res", "db"],
  ["res", "events"],
  ["events", "worker"],
];
const archLayouts = {
  wide: {
    vb: "0 0 600 330",
    pos: {
      web: [20, 22],
      api: [225, 22],
      events: [430, 22],
      inv: [110, 138],
      res: [340, 138],
      db: [225, 256],
      worker: [430, 256],
    } as Record<NodeId, [number, number]>,
  },
  narrow: {
    vb: "0 0 340 432",
    pos: {
      web: [10, 10],
      api: [180, 10],
      inv: [10, 130],
      res: [180, 130],
      db: [10, 250],
      events: [180, 250],
      worker: [180, 370],
    } as Record<NodeId, [number, number]>,
  },
};

function box(pos: [number, number]): Box {
  return { x: pos[0], y: pos[1], w: NODE_W, h: NODE_H };
}

function ArchGraph({ p, layout }: { p: number; layout: keyof typeof archLayouts }) {
  const L = archLayouts[layout];
  const latest = (Object.keys(nodes) as NodeId[]).filter((n) => p > nodes[n].at).pop();
  return (
    <svg viewBox={L.vb} className="size-full" role="presentation">
      {edges.map(([a, b]) => {
        const start = Math.max(nodes[a].at, nodes[b].at) + 0.04;
        return (
          <DrawPath
            key={`${a}-${b}`}
            d={connector(box(L.pos[a]), box(L.pos[b]))}
            p={progress(p, start, start + 0.12)}
            dashed={a === "res" && b === "events"}
          />
        );
      })}
      {(Object.keys(nodes) as NodeId[]).map((id) => {
        const n = nodes[id];
        const [x, y] = L.pos[id];
        const shown = p > n.at;
        return (
          <g
            key={id}
            className="transition-[opacity,transform] duration-500 ease-out-expo"
            style={{
              opacity: shown ? 1 : 0,
              transform: shown ? "none" : "translateY(6px)",
              transformBox: "fill-box",
            }}
          >
            <rect
              x={x}
              y={y}
              width={NODE_W}
              height={NODE_H}
              rx="11"
              fill="var(--af-color-surface-2)"
              stroke={
                latest === id && p < 0.7
                  ? "var(--af-color-accent)"
                  : "var(--af-color-border-strong)"
              }
              strokeWidth="1.2"
            />
            <text x={x + 14} y={y + 22} fontSize="14" fontWeight="550" fill="var(--af-color-text)">
              {n.label}
            </text>
            <text
              x={x + 14}
              y={y + 39}
              fontSize="11"
              fontFamily="var(--font-mono)"
              fill="var(--af-color-text-muted)"
            >
              {n.sub}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

export function ArchitectView({ p }: { p: number }) {
  return (
    <div className="relative h-full">
      <div className="hidden h-full @2xl:block">
        <ArchGraph p={p} layout="wide" />
      </div>
      <div className="h-full @2xl:hidden">
        <ArchGraph p={p} layout="narrow" />
      </div>
      <Appear show={p > 0.72} className="absolute bottom-0 left-0 hidden max-w-[310px] @2xl:block">
        <div className="rounded-lg border border-line bg-bg-raised/95 px-3.5 py-2.5 text-[12px] shadow-[var(--af-shadow-md)]">
          <p className="flex items-center gap-2 font-mono text-[11px] text-muted">
            ADR-003 <span className="rounded bg-info-soft px-1.5 py-px text-info">proposed</span>
          </p>
          <p className="mt-1 leading-snug text-fg">
            Use database row locks for reservations, so concurrent orders cannot oversell
            (NFR-INV-001).
          </p>
        </div>
      </Appear>
    </div>
  );
}

/* 3. Model data ------------------------------------------------------------------------------- */

type Col = [name: string, type: string, key?: "pk" | "fk" | "uq"];
type TableId = "warehouses" | "products" | "stock_levels" | "reservations";
const TABLE_W = 172;
const HEAD = 28;
const ROW = 22;
const tables: Record<TableId, { cols: Col[]; at: number }> = {
  warehouses: {
    cols: [
      ["id", "uuid", "pk"],
      ["code", "text", "uq"],
      ["region", "text"],
    ],
    at: 0.04,
  },
  products: {
    cols: [
      ["id", "uuid", "pk"],
      ["sku", "text", "uq"],
      ["name", "text"],
    ],
    at: 0.14,
  },
  stock_levels: {
    cols: [
      ["warehouse_id", "uuid", "fk"],
      ["product_id", "uuid", "fk"],
      ["on_hand", "int"],
      ["threshold", "int"],
    ],
    at: 0.27,
  },
  reservations: {
    cols: [
      ["id", "uuid", "pk"],
      ["warehouse_id", "uuid", "fk"],
      ["product_id", "uuid", "fk"],
      ["quantity", "int"],
      ["expires_at", "timestamptz"],
    ],
    at: 0.4,
  },
};
const relations: Array<{ from: TableId; fromRow: number; to: TableId; toRow: number; at: number }> =
  [
    { from: "warehouses", fromRow: 0, to: "stock_levels", toRow: 0, at: 0.6 },
    { from: "products", fromRow: 0, to: "stock_levels", toRow: 1, at: 0.67 },
    { from: "stock_levels", fromRow: 0, to: "reservations", toRow: 1, at: 0.74 },
  ];
const erdLayouts = {
  wide: {
    vb: "0 0 620 300",
    pos: {
      warehouses: [8, 16],
      products: [8, 168],
      stock_levels: [222, 72],
      reservations: [440, 42],
    } as Record<TableId, [number, number]>,
  },
  narrow: {
    vb: "0 0 362 350",
    pos: {
      warehouses: [4, 4],
      products: [186, 4],
      stock_levels: [4, 150],
      reservations: [186, 196],
    } as Record<TableId, [number, number]>,
  },
};

function tableBox(id: TableId, pos: [number, number]): Box {
  return { x: pos[0], y: pos[1], w: TABLE_W, h: HEAD + tables[id].cols.length * ROW };
}

function Erd({ p, layout }: { p: number; layout: keyof typeof erdLayouts }) {
  const L = erdLayouts[layout];
  return (
    <svg viewBox={L.vb} className="size-full" role="presentation">
      {relations.map((r) => {
        const a = tableBox(r.from, L.pos[r.from]);
        const b = tableBox(r.to, L.pos[r.to]);
        const ay = a.y + HEAD + r.fromRow * ROW + ROW / 2;
        const by = b.y + HEAD + r.toRow * ROW + ROW / 2;
        return (
          <DrawPath
            key={`${r.from}-${r.to}`}
            d={connector(a, b, ay, by)}
            p={progress(p, r.at, r.at + 0.08)}
          />
        );
      })}
      {(Object.keys(tables) as TableId[]).map((id) => {
        const t = tables[id];
        const b = tableBox(id, L.pos[id]);
        const shown = p > t.at;
        return (
          <g
            key={id}
            className="transition-opacity duration-500"
            style={{ opacity: shown ? 1 : 0 }}
          >
            <rect
              x={b.x}
              y={b.y}
              width={b.w}
              height={b.h}
              rx="9"
              fill="var(--af-color-surface-1)"
              stroke="var(--af-color-border-strong)"
            />
            <path d={`M${b.x} ${b.y + HEAD} H${b.x + b.w}`} stroke="var(--af-color-border)" />
            <text
              x={b.x + 12}
              y={b.y + 18}
              fontSize="12.5"
              fontWeight="600"
              fontFamily="var(--font-mono)"
              fill="var(--af-color-text)"
            >
              {id}
            </text>
            {t.cols.map(([name, type, key], i) => {
              const rowShown = p > t.at + 0.03 + i * 0.025;
              const y = b.y + HEAD + i * ROW + 15;
              return (
                <g
                  key={name}
                  className="transition-opacity duration-300"
                  style={{ opacity: rowShown ? 1 : 0 }}
                >
                  <text
                    x={b.x + 12}
                    y={y}
                    fontSize="11"
                    fontFamily="var(--font-mono)"
                    fill={key === "pk" ? "var(--af-color-accent)" : "var(--af-color-text)"}
                  >
                    {name}
                  </text>
                  <text
                    x={b.x + b.w - 12}
                    y={y}
                    fontSize="10"
                    textAnchor="end"
                    fontFamily="var(--font-mono)"
                    fill="var(--af-color-text-subtle)"
                  >
                    {key ? `${key} · ` : ""}
                    {type}
                  </text>
                </g>
              );
            })}
          </g>
        );
      })}
    </svg>
  );
}

export function ModelView({ p }: { p: number }) {
  return (
    <div className="relative h-full">
      <div className="hidden h-[calc(100%-2.5rem)] @2xl:block">
        <Erd p={p} layout="wide" />
      </div>
      <div className="h-[calc(100%-5.5rem)] @2xl:hidden">
        <Erd p={p} layout="narrow" />
      </div>
      <Appear show={p > 0.84} className="absolute right-0 bottom-0 left-0">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 font-mono text-[11px] text-muted">
          <span className="rounded border border-line bg-bg-raised px-2 py-1">
            0001_inventory.sql · generated, not applied
          </span>
          <span className="rounded border border-line bg-bg-raised px-2 py-1">
            check (on_hand &gt;= 0)
          </span>
          <span className="text-subtle">traces FR-INV-001, FR-INV-002</span>
        </div>
      </Appear>
    </div>
  );
}

/* 4. Wireframe -------------------------------------------------------------------------------- */

const tree: Array<{ name: string; depth: number; at: number }> = [
  { name: "AppShell", depth: 0, at: 0.04 },
  { name: "Sidebar", depth: 1, at: 0.12 },
  { name: "PageHeader", depth: 1, at: 0.05 },
  { name: "KpiRow", depth: 1, at: 0.22 },
  { name: "StockTable", depth: 1, at: 0.32 },
  { name: "StatusChip", depth: 2, at: 0.4 },
  { name: "LowStockBanner", depth: 1, at: 0.66 },
];

function Frame({
  children,
  className,
  label,
}: {
  children: ReactNode;
  className?: string;
  label: string;
}) {
  return (
    <div className={cn("flex min-w-0 flex-col", className)}>
      <div className="@container relative overflow-hidden rounded-lg border border-line-strong bg-bg-raised shadow-[var(--af-shadow-md)]">
        {children}
      </div>
      <p className="mt-1.5 text-center font-mono text-[10px] text-subtle">{label}</p>
    </div>
  );
}

export function WireframeView({ p }: { p: number }) {
  const latest = tree.filter((n) => p > n.at).sort((a, b) => b.at - a.at)[0];
  return (
    <div className="grid h-full gap-4 @3xl:grid-cols-[minmax(0,1fr)_180px]">
      <div className="flex min-h-0 flex-col justify-center gap-3 @xl:flex-row @xl:items-end">
        <Frame className="@xl:flex-[3.3]" label="Desktop · 1440">
          <div className="aspect-[16/10]">
            <Stockroom wire reveal={progress(p, 0, 0.9)} />
          </div>
        </Frame>
        <div className="flex items-end justify-center gap-3 @xl:contents">
          <Frame className="w-[36%] @xl:w-auto @xl:flex-[1.15]" label="Tablet · 768">
            <div className="aspect-[3/4]">
              <StockroomCompact device="tablet" reveal={progress(p, 0.12, 1)} />
            </div>
          </Frame>
          <Frame className="w-[22%] @xl:w-auto @xl:flex-[0.7]" label="Mobile · 390">
            <div className="aspect-[9/18]">
              <StockroomCompact device="phone" reveal={progress(p, 0.2, 1)} />
            </div>
          </Frame>
        </div>
      </div>
      <div className="hidden min-h-0 flex-col rounded-xl border border-line bg-surface-1/60 p-3 @3xl:flex">
        <p className="font-mono text-[10px] tracking-wide text-subtle uppercase">Components</p>
        <ul className="mt-2 space-y-0.5 font-mono text-[12px]">
          {tree.map((n) => {
            const shown = p > n.at;
            const active = latest?.name === n.name && p < 0.9;
            return (
              <li
                key={n.name}
                className={cn(
                  "flex items-center gap-1.5 rounded px-1.5 py-1 transition-colors duration-300",
                  active ? "bg-accent-soft text-accent" : shown ? "text-fg" : "text-subtle/50",
                )}
                style={{ paddingLeft: `${0.375 + n.depth * 0.8}rem` }}
              >
                <span
                  className={cn(
                    "size-1.5 rounded-sm",
                    active ? "bg-accent" : shown ? "bg-muted" : "bg-line-strong",
                  )}
                />
                {n.name}
              </li>
            );
          })}
        </ul>
        <p className="mt-auto text-[11px] leading-snug text-subtle">
          Tokens and components come from the shared design system.
        </p>
      </div>
    </div>
  );
}

/* 5. Refine ----------------------------------------------------------------------------------- */

export function RefineView({ p, split }: { p: number; split: number }) {
  const revised = p > 0.58;
  return (
    <div className="flex h-full flex-col gap-3">
      <div className="@container relative mx-auto h-full max-h-[250px] min-h-0 w-full max-w-[760px] flex-1 overflow-hidden rounded-lg border border-line-strong shadow-[var(--af-shadow-lg)] @lg:max-h-[300px] @2xl:max-h-none">
        <div className="absolute inset-0">
          <Stockroom revised={revised} />
        </div>
        <div className="absolute inset-0" style={{ clipPath: `inset(0 ${100 - split}% 0 0)` }}>
          <Stockroom wire revised={revised} />
        </div>
        <div
          className="pointer-events-none absolute inset-y-0 w-px bg-accent shadow-[0_0_12px_var(--af-color-accent)]"
          style={{ left: `${split}%` }}
        >
          <span className="absolute top-1/2 left-1/2 grid size-6 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full border border-accent bg-bg text-[10px] text-accent">
            ⇆
          </span>
        </div>
        <span className="absolute bottom-2 left-2 rounded bg-bg/85 px-1.5 py-0.5 font-mono text-[10px] text-muted">
          Wireframe
        </span>
        <span className="absolute right-2 bottom-2 rounded bg-bg/85 px-1.5 py-0.5 font-mono text-[10px] text-muted">
          Interface
        </span>
      </div>
      <div className="flex flex-wrap items-center gap-2 font-mono text-[11px]">
        <Appear show={revised}>
          <span className="inline-flex rounded border border-line bg-bg-raised px-2 py-1 text-muted">
            Rev 2 · banner moved above the table (review comment DR-4)
          </span>
        </Appear>
        <Appear show={p > 0.74}>
          <span className="inline-flex rounded border border-success/40 bg-success-soft px-2 py-1 text-success">
            3 visual checks attached
          </span>
        </Appear>
        <Appear show={p > 0.84}>
          <span className="inline-flex rounded border border-warning/40 bg-warning-soft px-2 py-1 text-warning">
            Design approval requested · owner
          </span>
        </Appear>
      </div>
    </div>
  );
}
