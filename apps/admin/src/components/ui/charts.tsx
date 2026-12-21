"use client";

import Link from "next/link";
import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";

/**
 * Small, dependency-free charts for the console. Every chart has a text caption with the unit and
 * time window, a legend when it has more than one series, keyboard-reachable values with a tooltip,
 * and a table alternative. Colours come from the design tokens and are never the only cue.
 */

/**
 * Measures the chart box so the SVG is drawn at its rendered width: text and strokes keep their
 * design size at every viewport instead of scaling with the box.
 */
function useWidth(initial: number) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [width, setWidth] = useState(initial);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver((entries) => {
      const w = Math.round(entries[0]?.contentRect.width ?? 0);
      if (w > 0) setWidth(w);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, width] as const;
}

/** Round tick values (steps of 1, 2 or 5 × 10ⁿ) covering 0 to at least the largest value. */
export function niceTicks(maxValue: number, count = 4): number[] {
  const m = Math.max(maxValue, 1);
  const raw = m / count;
  const p = 10 ** Math.floor(Math.log10(raw));
  const n = raw / p;
  const step = (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * p;
  const top = Math.ceil(m / step) * step;
  const out: number[] = [];
  for (let i = 0; i * step <= top + step / 2; i++) out.push(Math.round(i * step * 1e6) / 1e6);
  return out;
}

/** Short axis labels: 15k, 2.5M. Exact values stay in tooltips and the table alternative. */
export function compactNumber(v: number): string {
  const a = Math.abs(v);
  if (a >= 1e6) return `${+(v / 1e6).toFixed(1)}M`;
  if (a >= 1e3) return `${+(v / 1e3).toFixed(1)}k`;
  return String(+v.toFixed(2));
}

/** Left padding that fits the longest tick label at the chart's tick font size. */
function axisPad(labels: string[]): number {
  return Math.max(28, Math.ceil(Math.max(...labels.map((l) => l.length)) * 6.4) + 12);
}

const SERIES_COLORS = [
  "var(--af-color-accent)",
  "var(--af-color-info)",
  "var(--af-color-text-subtle)",
  "var(--af-color-warning)",
];

function TableAlternative({
  caption,
  headers,
  rows,
}: {
  caption: string;
  headers: string[];
  rows: (string | number)[][];
}) {
  return (
    <details className="chart-table">
      <summary>Show as a table</summary>
      <div className="grid-wrap" role="region" aria-label={`${caption} (table)`} tabIndex={0}>
        <table className="grid-table">
          <caption className="af-sr-only">{caption}</caption>
          <thead>
            <tr>
              {headers.map((h) => (
                <th key={h} scope="col">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i}>
                {r.map((v, j) =>
                  j === 0 ? (
                    <th key={j} scope="row">
                      {v}
                    </th>
                  ) : (
                    <td key={j} className="tabular" data-align="end">
                      {v}
                    </td>
                  ),
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}

function Legend({ items }: { items: { label: string; color: string; dashed?: boolean }[] }) {
  if (items.length < 2) return null;
  return (
    <ul className="chart-legend" aria-label="Legend">
      {items.map((i) => (
        <li key={i.label}>
          <span
            className="chart-swatch"
            style={{ background: i.color }}
            data-dashed={i.dashed ? "true" : undefined}
            aria-hidden="true"
          />
          {i.label}
        </li>
      ))}
    </ul>
  );
}

export interface LineSeries {
  label: string;
  values: number[];
  dashed?: boolean;
}

/** A time series over shared x labels. Arrow keys move the highlighted point. */
export function LineChart({
  caption,
  xLabels,
  series,
  unit,
  yMax,
  height = 180,
  format = (v) => String(v),
  axisFormat,
}: {
  caption: string;
  xLabels: string[];
  series: LineSeries[];
  unit: string;
  yMax?: number;
  height?: number;
  format?: (v: number) => string;
  axisFormat?: (v: number) => string;
}) {
  const id = useId();
  const [active, setActive] = useState<number | null>(null);
  const [boxRef, w] = useWidth(640);
  const h = height;
  const ticks = yMax
    ? [0, 0.25, 0.5, 0.75, 1].map((t) => Math.round(yMax * t))
    : niceTicks(Math.max(0, ...series.flatMap((s) => s.values)));
  const max = ticks[ticks.length - 1]!;
  const tickLabel = axisFormat ?? format;
  const padL = axisPad(ticks.map(tickLabel));
  const padR = 12;
  const padT = 12;
  const padB = 24;
  const x = (i: number) => padL + (i * (w - padL - padR)) / Math.max(1, xLabels.length - 1);
  const y = (v: number) => h - padB - (v / max) * (h - padT - padB);
  const onKey = (e: KeyboardEvent<SVGSVGElement>) => {
    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
    e.preventDefault();
    setActive((a) => {
      const cur = a ?? (e.key === "ArrowRight" ? -1 : xLabels.length);
      return Math.min(xLabels.length - 1, Math.max(0, cur + (e.key === "ArrowRight" ? 1 : -1)));
    });
  };
  const step = Math.max(1, Math.ceil(xLabels.length / Math.max(2, Math.floor((w - padL) / 72))));
  return (
    <figure className="chart">
      <figcaption id={`${id}-cap`} className="chart-caption">
        {caption}
      </figcaption>
      <Legend
        items={series.map((s, i) => ({
          label: s.label,
          color: SERIES_COLORS[i % SERIES_COLORS.length]!,
          dashed: s.dashed,
        }))}
      />
      <div className="chart-box" ref={boxRef}>
        <svg
          viewBox={`0 0 ${w} ${h}`}
          width={w}
          height={h}
          role="img"
          aria-labelledby={`${id}-cap`}
          aria-describedby={`${id}-live`}
          tabIndex={0}
          onKeyDown={onKey}
          onBlur={() => setActive(null)}
          onMouseLeave={() => setActive(null)}
          onMouseMove={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            const px = ((e.clientX - r.left) / r.width) * w;
            const i = Math.round(((px - padL) / (w - padL - padR)) * (xLabels.length - 1));
            setActive(Math.min(xLabels.length - 1, Math.max(0, i)));
          }}
        >
          {ticks.map((t) => (
            <g key={t}>
              <line className="chart-grid" x1={padL} x2={w - padR} y1={y(t)} y2={y(t)} />
              <text className="chart-tick" x={padL - 6} y={y(t) + 3} textAnchor="end">
                {tickLabel(t)}
              </text>
            </g>
          ))}
          {xLabels.map((l, i) =>
            i % step === 0 || i === xLabels.length - 1 ? (
              <text key={l} className="chart-tick" x={x(i)} y={h - 6} textAnchor="middle">
                {l}
              </text>
            ) : null,
          )}
          {series.map((s, si) => {
            const d = s.values
              .map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`)
              .join(" ");
            return (
              <g key={s.label}>
                {si === 0 ? (
                  <path
                    className="chart-area"
                    d={`${d} L${x(s.values.length - 1)},${h - padB} L${x(0)},${h - padB} Z`}
                  />
                ) : null}
                <path
                  d={d}
                  fill="none"
                  stroke={SERIES_COLORS[si % SERIES_COLORS.length]}
                  strokeWidth={2}
                  strokeDasharray={s.dashed ? "5 4" : undefined}
                />
              </g>
            );
          })}
          {active !== null ? (
            <g>
              <line
                className="chart-cursor"
                x1={x(active)}
                x2={x(active)}
                y1={padT}
                y2={h - padB}
              />
              {series.map((s, si) => (
                <circle
                  key={s.label}
                  cx={x(active)}
                  cy={y(s.values[active] ?? 0)}
                  r={3.5}
                  fill={SERIES_COLORS[si % SERIES_COLORS.length]}
                  stroke="var(--af-color-surface-1)"
                  strokeWidth={1.5}
                />
              ))}
            </g>
          ) : null}
        </svg>
        {active !== null ? (
          <div
            className="chart-tooltip"
            style={{ left: `${(x(active) / w) * 100}%` }}
            aria-hidden="true"
          >
            <strong>{xLabels[active]}</strong>
            {series.map((s) => (
              <span key={s.label}>
                {s.label}: {format(s.values[active] ?? 0)} {unit}
              </span>
            ))}
          </div>
        ) : null}
        <span id={`${id}-live`} className="af-sr-only" aria-live="polite">
          {active !== null
            ? `${xLabels[active]}: ${series.map((s) => `${s.label} ${format(s.values[active] ?? 0)} ${unit}`).join(", ")}`
            : "Use the left and right arrow keys to read values."}
        </span>
      </div>
      <TableAlternative
        caption={caption}
        headers={["", ...series.map((s) => `${s.label} (${unit})`)]}
        rows={xLabels.map((l, i) => [l, ...series.map((s) => format(s.values[i] ?? 0))])}
      />
    </figure>
  );
}

/** Grouped vertical columns over categories (periods, weeks). */
export function ColumnChart({
  caption,
  categories,
  series,
  unit,
  height = 180,
  format = (v) => String(v),
  axisFormat = compactNumber,
}: {
  caption: string;
  categories: string[];
  series: { label: string; values: number[] }[];
  unit: string;
  height?: number;
  format?: (v: number) => string;
  axisFormat?: (v: number) => string;
}) {
  const id = useId();
  const [active, setActive] = useState<string | null>(null);
  const [boxRef, w] = useWidth(640);
  const h = height;
  const ticks = niceTicks(Math.max(0, ...series.flatMap((s) => s.values)), 3);
  const max = ticks[ticks.length - 1]!;
  const padL = axisPad(ticks.map(axisFormat));
  const padB = 24;
  const padT = 10;
  const band = (w - padL - 8) / categories.length;
  const barW = Math.min(28, (band * 0.7) / series.length);
  const y = (v: number) => h - padB - (v / max) * (h - padT - padB);
  return (
    <figure className="chart">
      <figcaption id={`${id}-cap`} className="chart-caption">
        {caption}
      </figcaption>
      <Legend
        items={series.map((s, i) => ({
          label: s.label,
          color: SERIES_COLORS[i % SERIES_COLORS.length]!,
        }))}
      />
      <div className="chart-box" ref={boxRef}>
        <svg
          viewBox={`0 0 ${w} ${h}`}
          width={w}
          height={h}
          role="img"
          aria-labelledby={`${id}-cap`}
        >
          {ticks.map((t) => (
            <g key={t}>
              <line className="chart-grid" x1={padL} x2={w - 8} y1={y(t)} y2={y(t)} />
              <text className="chart-tick" x={padL - 6} y={y(t) + 3} textAnchor="end">
                {axisFormat(t)}
              </text>
            </g>
          ))}
          {categories.map((c, ci) => {
            const gx = padL + ci * band + (band - barW * series.length) / 2;
            return (
              <g key={c}>
                {series.map((s, si) => {
                  const v = s.values[ci] ?? 0;
                  const key = `${c}-${s.label}`;
                  return (
                    <rect
                      key={key}
                      x={gx + si * barW}
                      y={y(v)}
                      width={barW - 3}
                      height={Math.max(0, h - padB - y(v))}
                      rx={2}
                      fill={SERIES_COLORS[si % SERIES_COLORS.length]}
                      opacity={active && active !== key ? 0.45 : 1}
                      tabIndex={0}
                      aria-label={`${c}, ${s.label}: ${format(v)} ${unit}`}
                      onMouseEnter={() => setActive(key)}
                      onMouseLeave={() => setActive(null)}
                      onFocus={() => setActive(key)}
                      onBlur={() => setActive(null)}
                    >
                      <title>{`${c} · ${s.label}: ${format(v)} ${unit}`}</title>
                    </rect>
                  );
                })}
                <text
                  className="chart-tick"
                  x={padL + ci * band + band / 2}
                  y={h - 6}
                  textAnchor="middle"
                >
                  {c}
                </text>
              </g>
            );
          })}
        </svg>
      </div>
      <TableAlternative
        caption={caption}
        headers={["", ...series.map((s) => `${s.label} (${unit})`)]}
        rows={categories.map((c, i) => [c, ...series.map((s) => format(s.values[i] ?? 0))])}
      />
    </figure>
  );
}

/** Horizontal bars for a breakdown. Items with an href are links. */
export function BarList({
  caption,
  items,
  unit,
  format = (v) => String(v),
}: {
  caption: string;
  items: {
    label: string;
    value: number;
    href?: string;
    tone?: "danger" | "warning" | "accent" | "neutral";
  }[];
  unit: string;
  format?: (v: number) => string;
}) {
  const max = Math.max(1, ...items.map((i) => i.value));
  return (
    <figure className="chart">
      <figcaption className="chart-caption">{caption}</figcaption>
      <ul className="bar-list">
        {items.map((i) => {
          const body = (
            <>
              <span className="bar-label">{i.label}</span>
              <span className="bar-track" aria-hidden="true">
                <span
                  className="bar-fill"
                  data-tone={i.tone ?? "accent"}
                  style={{ width: `${(i.value / max) * 100}%` }}
                />
              </span>
              <span className="bar-value tabular">
                {format(i.value)}{" "}
                <span className="subtle">
                  {i.value === 1 && unit.endsWith("s") ? unit.slice(0, -1) : unit}
                </span>
              </span>
            </>
          );
          return (
            <li key={i.label}>
              {i.href ? (
                <Link href={i.href} className="bar-row">
                  {body}
                </Link>
              ) : (
                <span className="bar-row">{body}</span>
              )}
            </li>
          );
        })}
      </ul>
    </figure>
  );
}
