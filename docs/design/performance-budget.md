# Performance budget: AgentForge public website

Status: Phase 0A, provisional, pending owner design review. Last updated 2026-12-06.

This document sets the performance budgets for [`apps/website`](../../apps/website/), records what was actually measured on 2026-12-06, and explains why the site uses no animation library. It is the budget document named in NFR-WEB-005 of [SRS-AF-001](../srs/SRS-AF-001.md) and also covers NFR-WEB-006 (static rendering), FR-WEB-029 (no third-party requests) and FR-WEB-030 (no cookies). Every number below comes from a command run in this review; anything not run is marked "not run". No Lighthouse score is reported because Lighthouse was not run (Section 7).

## 1. Method

| Item | Value |
| --- | --- |
| Date | 2026-12-06 |
| Machine | Cloud container, x86_64, 4 vCPU, 15 GiB RAM. Not the owner's 8 GiB Mac |
| Runtime | Node 22.23.5, pnpm 10.28.0, Next.js 16.5.0 |
| Build | The existing production build in `apps/website/.next`, build ID `QYIpBNWJ2RrJokU_hqntG`, built 2026-12-06 20:14 UTC. Not rebuilt for this review. Later source edits (hero button labels, CSP `form-action`, indexing condition) are not in this build; they change a few bytes of text and headers, not page weight |
| Server | `cd apps/website && NEXT_TELEMETRY_DISABLED=1 pnpm exec next start --port 3200 --hostname 127.0.0.1`, started for this review and stopped afterwards |
| Browser | Playwright 1.63.0, Chromium 158.0.8127.88, headless |
| Profile | Desktop viewport 1440 by 900, no CPU or network throttling, loopback network, cold browser context per page, one run per configuration |
| Routes | `/`, `/pricing`, `/product/forensics`, `/docs` |
| Motion | Each route measured twice: `reducedMotion: "no-preference"` and `"reduce"` |

Steps per route (script in the [appendix](#appendix-measurement-script)):

1. Open the page and wait for `networkidle`, then 500 ms. Read First Contentful Paint, Largest Contentful Paint (and its element), long tasks, time to first byte and load event from the browser's performance APIs.
2. Scroll to the bottom in 300 px steps every 120 ms, wait 800 ms, wait for `networkidle`, wait 300 ms, then read Cumulative Layout Shift for the whole visit.
3. Sizes are the compressed response bodies reported by Playwright (`request.sizes().responseBodySize`), headers excluded, in KiB (1,024 bytes).
4. Scripts are split into "route JS" (referenced by the page's HTML) and "prefetched JS" (fetched later by Next.js link prefetching). `text/x-component` responses are React Server Component payloads prefetched for links in view.

Total Blocking Time is approximated as the sum of (long task duration minus 50 ms) for long tasks after First Contentful Paint. Interaction to Next Paint was not measured.

Lab numbers on a fast unthrottled desktop are a floor, not a prediction for a mid-range phone on a mobile network. They are useful for comparing builds and for catching regressions, which is how the budgets below use them.

## 2. Results: transfer

### 2.1 Initial load (before scrolling)

Compressed KiB, requests in brackets.

| Route | Total | HTML | CSS | Fonts | Route JS | Prefetched JS | RSC prefetch |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `/` | 452.6 (40) | 54.5 | 17.5 | 110.7 (2) | 196.4 (13) | 17.3 (4) | 56.3 (19) |
| `/pricing` | 401.5 (35) | 20.2 | 17.5 | 110.7 (2) | 144.5 (8) | 62.3 (8) | 46.4 (15) |
| `/product/forensics` | 405.1 (36) | 20.8 | 17.5 | 110.7 (2) | 157.7 (10) | 52.1 (7) | 46.4 (15) |
| `/docs` | 420.4 (51) | 13.0 | 17.5 | 110.7 (2) | 146.4 (10) | 60.3 (6) | 72.5 (31) |

Critical path (HTML, CSS, fonts and route JS): `/` 379.1 KiB, `/pricing` 292.9 KiB, `/product/forensics` 306.7 KiB, `/docs` 287.6 KiB.

### 2.2 After scrolling to the bottom

| Route | Total | Requests | Prefetched JS | RSC prefetch |
| --- | --- | --- | --- | --- |
| `/` | 573.8 | 98 | 43.9 (10) | 150.8 (71) |
| `/pricing` | 539.5 | 98 | 95.8 (15) | 150.8 (71) |
| `/product/forensics` | 540.0 | 98 | 82.6 (13) | 150.8 (71) |
| `/docs` | 532.2 | 98 | 93.9 (13) | 150.8 (71) |

Every route ends with 98 requests because scrolling the footer into view makes Next.js prefetch every footer link: 71 RSC payloads (150.8 KiB) plus the JavaScript for those routes. The site loads no images: all illustrations are inline SVG, CSS or HTML.

Third-party requests: 0 on every route, in both motion settings. Cookies set: 0.

### 2.3 HTML and DOM size

HTML bytes were read with `curl -s -H 'accept-encoding: identity' <url> | wc -c` (raw) and `curl -s -H 'accept-encoding: gzip' <url> | wc -c` (bytes on the wire; the server answered with `Content-Encoding: gzip`). DOM element count is `document.getElementsByTagName('*').length` and page height is the document scroll height, both in a 1440 by 900 Playwright page under reduced motion, which also read `context.cookies()` (0 on every route).

| Route | HTML raw | HTML gzip | DOM elements | Page height at 1440 px |
| --- | --- | --- | --- | --- |
| `/` | 397,483 B | 55,748 B | 3,265 | 16,017 px |
| `/pricing` | 160,623 B | 20,667 B | 817 | 4,495 px |
| `/product/forensics` | 132,599 B | 21,241 B | 881 | 4,968 px |
| `/docs` | 90,711 B | 13,260 B | 535 | 2,233 px |

The home HTML is large because every concept demo is server-rendered in its complete static state (so it works without JavaScript and under reduced motion), and the React Server Component payload for the same tree is inlined in the page.

### 2.4 Static build output

Commands, run in `apps/website`:

```bash
find .next/static -name '*.js' | wc -l
find .next/static -name '*.js' -exec cat {} + | wc -c
for f in $(find .next/static -name '*.js'); do gzip -c "$f" | wc -c; done | awk '{s+=$1} END {print s}'
find .next/static -name '*.js' -size +20k -exec sh -c 'printf "%s %s\n" "$(gzip -c "$1" | wc -c)" "$1"' _ {} \;
du -sb .next/static
```

| Item | Value |
| --- | --- |
| JavaScript files | 27, 902,823 B raw, 285,077 B gzip (default level) |
| CSS | 1 file, 100,374 B raw, 17,800 B gzip |
| Fonts | Inter Variable (Latin, optical size axis) 72,920 B; JetBrains Mono (Latin, weight axis) 40,404 B; both WOFF2 |
| `.next/static` total | 1,117,030 B |
| Largest chunks (gzip) | 72,128 B (React DOM); 47,337 B; 39,496 B (legacy `noModule` polyfills, not loaded by modern browsers); 16,861 B (home demos); 10,306 B (sensor console); 9,583 B (Forge IDE demo); then 9,356, 8,665, 8,342, 8,023, 7,793 and 7,688 B |
| Shared JS on every route | 8 files, 147,521 B gzip (read from the script tags of the HTML, `noModule` excluded) |
| Route JS by page (gzip) | `/` 13 files, 200,301 B; `/product/forensics` 160,931 B; `/docs` 149,477 B; `/pricing` 147,521 B (shared JS only) |

## 3. Results: timing

Milliseconds. One run each, unthrottled desktop (Section 1).

| Route | Motion | FCP | LCP | LCP element | CLS | TTFB | Load | Long tasks | TBT (approx.) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `/` | allowed | 288 | 288 | Header wordmark text | 0.0001 | 6 | 317 | 1, before FCP | 0 |
| `/pricing` | allowed | 180 | 180 | Pricing lead paragraph | 0 | 5 | 209 | 0 | 0 |
| `/product/forensics` | allowed | 136 | 280 | Sensor console header line | 0 | 6 | 159 | 0 | 0 |
| `/docs` | allowed | 92 | 92 | Page `h1` | 0 | 4 | 119 | 0 | 0 |
| `/` | reduced | 280 | 280 | Hero private-preview pill | 0 | 7 | 309 | 1, before FCP | 0 |
| `/pricing` | reduced | 184 | 184 | Page `h1` | 0 | 6 | 212 | 0 | 0 |
| `/product/forensics` | reduced | 144 | 144 | Page `h1` | 0 | 5 | 191 | 0 | 0 |
| `/docs` | reduced | 88 | 88 | Page `h1` | 0 | 5 | 112 | 0 | 0 |

Note on the home LCP element: the hero `h1` was not reported as the LCP element in either motion setting, although it is the largest text on the page. It was not chosen under reduced motion either, where the fade-in is skipped, which points at the gradient text (transparent fill with a clipped background) rather than the animation; this was not investigated further. The reported LCP is therefore the header wordmark or the hero pill, and it may under-report when the headline itself becomes readable. See recommendation R-04.

## 4. Budgets

Budgets are set with headroom over the 2026-12-06 measurements so that ordinary content changes pass and real regressions fail. A failed budget is reported as FAIL in the Phase 0A evidence, never hidden (NFR-WEB-005).

### 4.1 Hard budgets (fail the review if exceeded)

| Budget | Limit | Measured | Result |
| --- | --- | --- | --- |
| Third-party requests on any route | 0 | 0 | PASS |
| Cookies set | 0 | 0 | PASS |
| Route JS, home (compressed) | 230 KiB | 196.4 KiB | PASS |
| Route JS, any other route | 180 KiB | 144.5 to 157.7 KiB | PASS |
| Shared JS on every route (gzip) | 160 KiB | 144.1 KiB (147,521 B) | PASS |
| CSS (compressed) | 25 KiB | 17.5 KiB | PASS |
| Web fonts | 2 files, 120 KiB | 2 files, 110.7 KiB | PASS |
| HTML, home (compressed) | 70 KiB | 54.5 KiB | PASS |
| HTML, any other route (compressed) | 30 KiB | 13.0 to 20.8 KiB | PASS |
| Critical path, home | 450 KiB | 379.1 KiB | PASS |
| Critical path, any other route | 350 KiB | 287.6 to 306.7 KiB | PASS |
| Raster images | 0 unless a real product screenshot is approved | 0 | PASS |
| Cumulative Layout Shift (lab) | 0.1 | 0 to 0.0001 | PASS |
| Largest Contentful Paint (lab, Section 1 profile) | 2.5 s | 88 to 288 ms | PASS, with the caveat in Section 3 |
| Total Blocking Time (lab proxy for INP) | 200 ms | approx. 0 ms | PASS (approximation) |
| Interaction to Next Paint | 200 ms | not run | NOT RUN |

### 4.2 Watch budgets (investigate if exceeded)

| Budget | Limit | Measured | Result |
| --- | --- | --- | --- |
| Total transfer after a full scroll, home | 650 KiB | 573.8 KiB | PASS |
| Total transfer after a full scroll, other routes | 600 KiB | 532.2 to 540.0 KiB | PASS |
| DOM elements, home | 4,000 | 3,265 | PASS |
| DOM elements, other routes | 1,500 | 535 to 881 | PASS |
| Long tasks after FCP | 0 | 0 | PASS |

Re-measure with the same script after any change that adds a dependency, a demo or a new font weight, and record the result in the [Phase 0A evidence](../evidence/phase-0a/README.md) or its successor.

## 5. Decision: no animation library

**Decision.** The website uses no animation library. Motion is built from CSS keyframes and transitions in [`globals.css`](../../apps/website/src/app/globals.css), small React state clocks (`useStoryClock` and a few local timers) and one event-delegated pointer handler (`InteractionLayer`).

**Why.**

1. **Cost.** The motion the site needs (fades, short reveals, progress bars, typed lines, scripted demo steps) is state-driven and simple. A general animation library would add JavaScript to every route that uses it, while the whole demo layer already fits within the budgets above (the largest demo chunk is 16,861 B gzip).
2. **Reduced motion is easier to guarantee.** One global CSS rule collapses every animation and transition, the reduced-motion token values do the same for token-based motion, and `useReducedMotion` returns `true` on the server so the first render is always the static state. With a library, every animated component would need its own reduced-motion branch.
3. **Off-screen pausing.** `useInView` stops the clocks and `data-offscreen` pauses CSS animations in demos that are not visible, so nothing animates where nobody can see it.
4. **Server rendering.** Most sections stay server components and opt into effects with attributes (`.spotlight`, `data-magnetic`, `data-pointer-glow`, `data-reveal`), so they ship no component JavaScript.
5. **Dependencies.** NFR-WEB-009 asks that every new runtime dependency be justified; this one was not needed.

**Trade-offs accepted.** No spring physics, no shared-layout or exit animations, and each demo's timing is hand-written. If a later surface needs gesture-driven or layout animation (for example Forge Web panels in Phase 11A), revisit this with an ADR and measure the bundle cost against these budgets first.

## 6. Observations and recommendations

| ID | Observation | Recommendation | When |
| --- | --- | --- | --- |
| R-01 | Footer link prefetching accounts for 71 of 98 requests and 150.8 KiB after a full scroll on every route | Set `prefetch={false}` on footer links (keep prefetch for header navigation) | Applied by the main session on 2026-12-06 (`SiteFooter.tsx`); the measurements in this document predate it and were not repeated |
| R-02 | Fonts are the largest single cost on the critical path (110.7 KiB) | Keep two families and the Latin subset; do not add weights or italics without measuring | Ongoing |
| R-03 | Home HTML is 55,748 B compressed and the DOM has 3,265 elements because every demo is server-rendered complete | Accept for Phase 0A (it is what makes the page work without JavaScript and under reduced motion). If it grows past the watch budget, render below-the-fold demo bodies only when near the viewport | Phase 14A |
| R-04 | The hero `h1` is not reported as the LCP element (probably because of its gradient text) | Add an Element Timing mark (`elementtiming` attribute) on the headline and record it alongside LCP, or test whether a solid-fill headline is picked up | Phase 14A |
| R-05 | A 39,496 B (gzip) `noModule` polyfill chunk is built but not loaded by modern browsers | No action; it costs nothing at runtime | None |
| R-06 | The measurement script lives outside the repository | Add it as a tracked script under `apps/website` with a `pnpm` command so the owner can rerun it on the Mac | Phase 0B or 14A |

## 7. Not run

| Check | Reason |
| --- | --- |
| Lighthouse | Not installed in this environment (`lighthouse` not on the path and not in the workspace dependencies). No Lighthouse score exists for this site |
| Interaction to Next Paint | Needs real or scripted interactions with field-style measurement; not set up |
| Throttled mobile profile (slow CPU, 4G) | Not configured in this review; the most important missing measurement |
| Firefox and WebKit timing | Only Chromium was used (NFR-WEB-010) |
| Field data | The site is not deployed anywhere |
| Peak memory of `pnpm build` and `pnpm test:e2e` (NFR-WEB-011) | `pnpm build` was not run in this review, by instruction |
| Offline build (NFR-WEB-012) | Not run in this review, for the same reason |
| Repeat runs and variance | One run per configuration; no medians or spread |

## Appendix: measurement script

The script used for Sections 2.1, 2.2 and 3, as run. The `require` path points at the Playwright installation of this cloud container; on another machine point it at the workspace's Playwright (`@playwright/test` in `apps/website`). Run with `node measure.cjs > results.json` while the production server is listening on port 3200.

```js
// Phase 0A lab measurement: local production build, unthrottled, single run per configuration.
const { chromium } = require("/opt/node-tools/node_modules/playwright");
const BASE = "http://127.0.0.1:3200";
const PATHS = ["/", "/pricing", "/product/forensics", "/docs"];
const KB = (b) => +(b / 1024).toFixed(1);

(async () => {
  const browser = await chromium.launch();
  console.error("chromium", browser.version());
  const out = [];
  for (const reducedMotion of ["no-preference", "reduce"]) {
    for (const path of PATHS) {
      const context = await browser.newContext({
        viewport: { width: 1440, height: 900 },
        reducedMotion,
      });
      const page = await context.newPage();
      await page.addInitScript(() => {
        window.__cls = 0;
        window.__lcp = null;
        window.__lcpEl = null;
        window.__lt = [];
        new PerformanceObserver((l) => {
          for (const e of l.getEntries()) if (!e.hadRecentInput) window.__cls += e.value;
        }).observe({ type: "layout-shift", buffered: true });
        new PerformanceObserver((l) => {
          const es = l.getEntries();
          const e = es[es.length - 1];
          window.__lcp = e.startTime;
          const el = e.element;
          window.__lcpEl = el
            ? el.tagName.toLowerCase() +
              (el.id ? "#" + el.id : "") +
              ": " +
              (el.textContent || "").trim().slice(0, 48)
            : String(e.url || "");
        }).observe({ type: "largest-contentful-paint", buffered: true });
        try {
          new PerformanceObserver((l) => {
            for (const e of l.getEntries()) window.__lt.push([e.startTime, e.duration]);
          }).observe({ type: "longtask", buffered: true });
        } catch {}
      });
      const origin = new URL(BASE).origin;
      let phase = "initial";
      const reqs = [];
      const external = [];
      page.on("request", (r) => {
        const u = r.url();
        if (!u.startsWith("data:") && !u.startsWith("blob:") && new URL(u).origin !== origin)
          external.push(u);
      });
      page.on("requestfinished", async (req) => {
        const ph = phase;
        try {
          const res = await req.response();
          const s = await req.sizes();
          reqs.push({
            ph,
            type: req.resourceType(),
            url: req.url(),
            ct: (res && res.headers()["content-type"]) || "",
            body: s.responseBodySize,
            hdr: s.responseHeadersSize,
          });
        } catch (e) {}
      });
      await page.goto(BASE + path, { waitUntil: "networkidle" });
      await page.waitForTimeout(500);
      const html = await (
        await context.request.get(BASE + path, { headers: { "accept-encoding": "identity" } })
      ).text();
      const m = await page.evaluate(() => {
        const n = performance.getEntriesByType("navigation")[0];
        const fcp = performance.getEntriesByName("first-contentful-paint")[0];
        return {
          lcp: window.__lcp,
          el: window.__lcpEl,
          fcp: fcp && fcp.startTime,
          ttfb: n.responseStart,
          load: n.loadEventEnd,
          lt: window.__lt,
        };
      });
      phase = "scroll";
      await page.evaluate(async () => {
        let y = 0;
        while (y < document.documentElement.scrollHeight) {
          window.scrollTo(0, y);
          y += 300;
          await new Promise((r) => setTimeout(r, 120));
        }
        window.scrollTo(0, document.documentElement.scrollHeight);
        await new Promise((r) => setTimeout(r, 800));
      });
      await page.waitForLoadState("networkidle");
      await page.waitForTimeout(300);
      const cls = await page.evaluate(() => window.__cls);
      const cat = (r) => {
        if (r.type === "document") return "html";
        if (r.type === "stylesheet") return "css";
        if (r.type === "font") return "font";
        if (r.type === "script")
          return html.includes(new URL(r.url).pathname) ? "js_route" : "js_prefetch";
        if (/x-component/.test(r.ct)) return "rsc_prefetch";
        if (r.type === "image") return "image";
        return "other:" + r.type;
      };
      const sum = (ph) => {
        const o = {};
        for (const r of reqs.filter((x) => !ph || x.ph === ph)) {
          const k = cat(r);
          o[k] = o[k] || { n: 0, kb: 0 };
          o[k].n++;
          o[k].kb += r.body;
        }
        for (const k in o) o[k].kb = KB(o[k].kb);
        return o;
      };
      const tot = (ph) => {
        const rs = reqs.filter((x) => !ph || x.ph === ph);
        return { n: rs.length, kb: KB(rs.reduce((a, r) => a + r.body, 0)) };
      };
      const tbt = m.lt
        .filter(([s]) => s >= (m.fcp || 0))
        .reduce((a, [, d]) => a + Math.max(0, d - 50), 0);
      out.push({
        reducedMotion,
        path,
        initial: { total: tot("initial"), byCat: sum("initial") },
        afterScroll: { total: tot(), byCat: sum() },
        external,
        cls: +cls.toFixed(4),
        fcpMs: Math.round(m.fcp),
        lcpMs: Math.round(m.lcp),
        lcpEl: m.el,
        ttfbMs: Math.round(m.ttfb),
        loadMs: Math.round(m.load),
        longTasks: m.lt.length,
        tbtApproxMs: Math.round(tbt),
      });
      await context.close();
    }
  }
  await browser.close();
  console.log(JSON.stringify(out, null, 1));
})();
```
