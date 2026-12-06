import type { ReactNode } from "react";
import { cn } from "@/lib/cn";

/**
 * "Stockroom", the fictional inventory app the design studio demo designs. One component renders
 * both the wireframe and the finished interface from the same structure, so the comparison
 * slider lines up exactly. All names and numbers are synthetic.
 */

interface StockroomProps {
  wire?: boolean;
  /** Drawing progress for the wireframe, 0..1. Ignored for the finished interface. */
  reveal?: number;
  /** Revision 2 moves the low-stock banner above the table. */
  revised?: boolean;
  className?: string;
}

const rows: Array<[string, string, string, string, string, "ok" | "low" | "held"]> = [
  ["SKU-1042", "Pallet wrap 500 mm", "ACC-1", "1,240", "120", "ok"],
  ["SKU-2210", "Carton 40 x 30", "ACC-2", "86", "40", "low"],
  ["SKU-3307", "Label roll, thermal", "ACC-1", "3,900", "610", "ok"],
  ["SKU-4471", "Strapping kit", "ACC-3", "210", "210", "held"],
  ["SKU-5120", "Tape, 48 mm clear", "ACC-2", "52", "0", "low"],
];

const statusStyle = {
  ok: "bg-success-soft text-success",
  low: "bg-warning-soft text-warning",
  held: "bg-info-soft text-info",
} as const;
const statusText = { ok: "In stock", low: "Low", held: "Reserved" } as const;

function Bar({ w, className }: { w: string; className?: string }) {
  return (
    <span
      className={cn("inline-block h-[0.62em] rounded-[2px] bg-current opacity-25", className)}
      style={{ width: w }}
    />
  );
}

/** Text in the finished interface; a grey bar in the wireframe. */
function T({ wire, w, children }: { wire: boolean; w: string; children: ReactNode }) {
  return wire ? <Bar w={w} /> : <>{children}</>;
}

export function Stockroom({
  wire = false,
  reveal = 1,
  revised = false,
  className,
}: StockroomProps) {
  /** Wireframe blocks draw in one after another; the finished interface is always complete. */
  const step = (at: number) =>
    wire
      ? cn(
          "origin-left transition-[opacity,transform] duration-500 ease-out-expo",
          reveal >= at ? "scale-x-100 opacity-100" : "scale-x-0 opacity-0",
        )
      : "";
  const box = wire
    ? "border border-dashed border-current/30 bg-transparent"
    : "border border-line bg-surface-1";

  const banner = (
    <div
      className={cn(
        "flex items-center gap-[0.6em] rounded-[0.5em] px-[0.8em] py-[0.55em]",
        wire ? box : "border border-warning/40 bg-warning-soft text-warning",
      )}
    >
      <span
        className={cn(
          "size-[0.7em] shrink-0 rounded-full",
          wire ? "bg-current opacity-30" : "bg-warning",
        )}
      />
      <T wire={wire} w="55%">
        <span>2 SKUs are below their reorder threshold in ACC-2</span>
      </T>
      <span className="ml-auto">
        <T wire={wire} w="3.5em">
          <span className="underline underline-offset-2">Review</span>
        </T>
      </span>
    </div>
  );

  return (
    <div
      className={cn(
        "flex size-full overflow-hidden text-[clamp(7px,1.45cqi,11px)] leading-[1.35]",
        wire ? "bg-bg-raised text-muted" : "bg-bg text-fg",
        className,
      )}
    >
      {/* Sidebar */}
      <aside
        className={cn(
          "flex w-[19%] shrink-0 flex-col gap-[0.5em] border-r p-[0.9em]",
          wire ? "border-dashed border-current/30" : "border-line bg-surface-1",
          step(0.12),
        )}
      >
        <div className="mb-[0.6em] flex items-center gap-[0.5em] font-semibold">
          <span
            className={cn(
              "size-[1.2em] rounded-[0.3em]",
              wire ? "bg-current opacity-30" : "bg-gradient-to-br from-accent to-accent-strong",
            )}
          />
          <T wire={wire} w="60%">
            Stockroom
          </T>
        </div>
        {["Overview", "Stock", "Reservations", "Alerts", "Settings"].map((n, i) => (
          <div
            key={n}
            className={cn(
              "rounded-[0.4em] px-[0.5em] py-[0.35em]",
              i === 1 && !wire ? "bg-accent-soft text-accent" : "",
              i === 1 && wire ? "bg-current/10" : "",
              !wire && i !== 1 ? "text-muted" : "",
            )}
          >
            <T wire={wire} w={`${50 + ((i * 13) % 30)}%`}>
              {n}
            </T>
          </div>
        ))}
      </aside>

      <div className="flex min-w-0 flex-1 flex-col gap-[0.8em] p-[1.1em]">
        {/* Header */}
        <div className={cn("flex items-center gap-[0.6em]", step(0.05))}>
          <div className="min-w-0 flex-1">
            <p className="text-[1.35em] font-semibold tracking-tight">
              <T wire={wire} w="40%">
                Stock overview
              </T>
            </p>
          </div>
          <span className={cn("rounded-[0.45em] px-[0.7em] py-[0.35em]", box)}>
            <T wire={wire} w="5em">
              <span className="text-muted">All warehouses</span>
            </T>
          </span>
          <span
            className={cn(
              "rounded-[0.45em] px-[0.8em] py-[0.35em] font-medium",
              wire ? box : "bg-inverse text-on-inverse",
            )}
          >
            <T wire={wire} w="6em">
              New reservation
            </T>
          </span>
        </div>

        {/* Banner, above the table after revision 2 */}
        <div
          className={cn(
            "grid transition-[grid-template-rows,opacity] duration-700 ease-out-expo",
            revised ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0",
          )}
        >
          <div className="overflow-hidden">{banner}</div>
        </div>

        {/* KPI tiles */}
        <div className={cn("grid grid-cols-3 gap-[0.7em]", step(0.22))}>
          {[
            ["On hand", "12,480", ""],
            ["Reserved", "1,135", ""],
            ["Below threshold", "7", "text-warning"],
          ].map(([k, v, tone]) => (
            <div key={k} className={cn("rounded-[0.6em] p-[0.8em]", box)}>
              <p className="text-muted">
                <T wire={wire} w="55%">
                  {k}
                </T>
              </p>
              <p
                className={cn(
                  "mt-[0.3em] text-[1.6em] font-semibold tracking-tight",
                  !wire && tone,
                )}
              >
                <T wire={wire} w="40%">
                  {v}
                </T>
              </p>
            </div>
          ))}
        </div>

        {/* Table */}
        <div className={cn("min-h-0 flex-1 overflow-hidden rounded-[0.6em]", box, step(0.32))}>
          <div
            className={cn(
              "grid grid-cols-[1.1fr_2fr_0.9fr_0.9fr_0.9fr_1fr] gap-[0.6em] border-b px-[0.9em] py-[0.55em] text-muted",
              wire ? "border-dashed border-current/30" : "border-line",
            )}
          >
            {["SKU", "Product", "Site", "On hand", "Reserved", "Status"].map((h) => (
              <span key={h} className="truncate">
                <T wire={wire} w="70%">
                  {h}
                </T>
              </span>
            ))}
          </div>
          {rows.map((r, i) => (
            <div
              key={r[0]}
              className={cn(
                "grid grid-cols-[1.1fr_2fr_0.9fr_0.9fr_0.9fr_1fr] items-center gap-[0.6em] px-[0.9em] py-[0.5em]",
                i < rows.length - 1 &&
                  (wire ? "border-b border-dashed border-current/20" : "border-b border-line"),
                step(0.38 + i * 0.05),
              )}
            >
              <span className="truncate font-mono">
                <T wire={wire} w="80%">
                  {r[0]}
                </T>
              </span>
              <span className="truncate">
                <T wire={wire} w={`${55 + ((i * 17) % 35)}%`}>
                  {r[1]}
                </T>
              </span>
              <span className="truncate text-muted">
                <T wire={wire} w="60%">
                  {r[2]}
                </T>
              </span>
              <span className="truncate tabular-nums">
                <T wire={wire} w="55%">
                  {r[3]}
                </T>
              </span>
              <span className="truncate text-muted tabular-nums">
                <T wire={wire} w="45%">
                  {r[4]}
                </T>
              </span>
              <span>
                {wire ? (
                  <Bar w="70%" />
                ) : (
                  <span
                    className={cn(
                      "rounded-full px-[0.6em] py-[0.15em] text-[0.9em]",
                      statusStyle[r[5]],
                    )}
                  >
                    {statusText[r[5]]}
                  </span>
                )}
              </span>
            </div>
          ))}
        </div>

        {/* Banner, below the table in revision 1 */}
        <div
          className={cn(
            "grid transition-[grid-template-rows,opacity] duration-700 ease-out-expo",
            revised ? "grid-rows-[0fr] opacity-0" : "grid-rows-[1fr] opacity-100",
            step(0.66),
          )}
        >
          <div className="overflow-hidden">{banner}</div>
        </div>
      </div>
    </div>
  );
}

/** Simplified tablet and phone wireframes for the responsive step. */
export function StockroomCompact({
  device,
  reveal,
}: {
  device: "tablet" | "phone";
  reveal: number;
}) {
  const step = (at: number) =>
    cn(
      "origin-left transition-[opacity,transform] duration-500 ease-out-expo",
      reveal >= at ? "scale-x-100 opacity-100" : "scale-x-0 opacity-0",
    );
  const box = "rounded-[0.4em] border border-dashed border-current/30";
  const phone = device === "phone";
  return (
    <div className="flex size-full flex-col gap-[0.6em] overflow-hidden bg-bg-raised p-[0.8em] text-[clamp(6px,4cqi,10px)] text-muted">
      <div className={cn("flex items-center gap-[0.5em]", step(0.1))}>
        <span className="size-[1.2em] rounded-[0.3em] bg-current opacity-30" />
        <Bar w="40%" />
        <span className="ml-auto">
          <Bar w="1.4em" />
        </span>
      </div>
      <div className={cn("grid gap-[0.5em]", phone ? "grid-cols-1" : "grid-cols-3", step(0.3))}>
        {(phone ? [0, 1] : [0, 1, 2]).map((k) => (
          <div key={k} className={cn("p-[0.6em]", box)}>
            <Bar w="50%" />
            <div className="mt-[0.4em] h-[1.1em] w-[35%] rounded-[2px] bg-current opacity-25" />
          </div>
        ))}
      </div>
      <div className={cn("p-[0.5em]", box, step(0.58))}>
        <Bar w="70%" />
      </div>
      <div className={cn("flex-1 space-y-[0.55em] p-[0.6em]", box, step(0.44))}>
        {[0, 1, 2, 3, 4, 5].map((k) => (
          <div key={k} className="flex items-center gap-[0.5em]">
            <Bar w="28%" />
            <Bar w={`${30 + ((k * 11) % 25)}%`} />
            {phone ? null : <Bar w="14%" />}
          </div>
        ))}
      </div>
    </div>
  );
}
