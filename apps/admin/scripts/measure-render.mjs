#!/usr/bin/env node
/**
 * Measures how fast an already running console server answers document requests, for comparing
 * builds before and after the per-request CSP nonce (DEC-1D-161, recorded in coordination records not yet published), which makes every route dynamic.
 *
 * Usage: node scripts/measure-render.mjs <base URL> [requests per route, default 50]
 *
 * Requests are sequential (one at a time, as on the 8 GiB Mac), after five warm-up requests per route.
 * For each route it reports the status, the response size and, in milliseconds, the time to the
 * response headers and to the end of the body (p50, p95, max, mean). The server's memory is measured
 * separately, with `ps -o rss=` on the server process before and after this run.
 */
const [base, countArg] = process.argv.slice(2);
if (!base) {
  console.error("Usage: node scripts/measure-render.mjs <base URL> [requests per route]");
  process.exit(2);
}
const count = Number(countArg ?? 50);
const ROUTES = ["/", "/configuration", "/approvals", "/audit", "/auth/sign-in", "/no-such-route"];
const WARMUP = 5;

const pct = (sorted, p) =>
  sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)];
const round = (n) => Math.round(n * 100) / 100;

async function once(url) {
  const start = performance.now();
  const response = await fetch(url, { redirect: "manual", cache: "no-store" });
  const headers = performance.now() - start;
  const body = await response.arrayBuffer();
  return {
    status: response.status,
    bytes: body.byteLength,
    headers,
    total: performance.now() - start,
  };
}

const results = [];
for (const route of ROUTES) {
  const url = new URL(route, base).toString();
  for (let i = 0; i < WARMUP; i++) await once(url);
  const runs = [];
  for (let i = 0; i < count; i++) runs.push(await once(url));
  const summary = (key) => {
    const v = runs.map((r) => r[key]).sort((a, b) => a - b);
    return {
      p50: round(pct(v, 50)),
      p95: round(pct(v, 95)),
      max: round(v[v.length - 1]),
      mean: round(v.reduce((a, b) => a + b, 0) / v.length),
    };
  };
  results.push({
    route,
    status: [...new Set(runs.map((r) => r.status))],
    bytes: [...new Set(runs.map((r) => r.bytes))],
    headersMs: summary("headers"),
    totalMs: summary("total"),
  });
}

process.stdout.write(
  `${JSON.stringify(
    { base, requestsPerRoute: count, warmup: WARMUP, node: process.version, results },
    null,
    2,
  )}\n`,
);
