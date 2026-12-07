"use client";

import { useEffect, useRef, useState, type ComponentType } from "react";

/**
 * The homepage's long, below-the-fold concept demos, loaded after the page has settled instead
 * of with it, so their code stays out of the homepage's initial JavaScript (performance budget).
 * Each demo starts loading when it comes within 1,200 px of the viewport or when the browser is
 * first idle, whichever happens first. A placeholder of the demo's height (measured 2026-12-07 at
 * 390, 640, 768, 1024 and 1440 px, rounded down) holds
 * its place until the code has arrived, so the content below does not jump. The product pages
 * render the same demos directly.
 */

type Loader = () => Promise<ComponentType>;

function Deferred({ load, label, minHeight }: { load: Loader; label: string; minHeight: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [Demo, setDemo] = useState<ComponentType | null>(null);

  useEffect(() => {
    let started = false;
    let alive = true;
    const go = () => {
      if (started) return;
      started = true;
      void load().then((C) => {
        if (alive) setDemo(() => C);
      });
    };
    const el = ref.current;
    const io =
      el && typeof IntersectionObserver !== "undefined"
        ? new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && go(), {
            rootMargin: "1200px 0px",
          })
        : null;
    if (io && el) io.observe(el);
    const idle =
      typeof window.requestIdleCallback === "function"
        ? window.requestIdleCallback(go, { timeout: 4000 })
        : window.setTimeout(go, 2500);
    return () => {
      alive = false;
      io?.disconnect();
      if (typeof window.cancelIdleCallback === "function") window.cancelIdleCallback(idle);
      else window.clearTimeout(idle);
    };
  }, [load]);

  return (
    <div ref={ref} data-deferred-demo={label}>
      {Demo ? (
        <Demo />
      ) : (
        <div className={`window flex items-center justify-center ${minHeight}`} aria-busy="true">
          <p className="font-mono text-xs tracking-wide text-subtle uppercase">
            Loading the {label}
          </p>
        </div>
      )}
    </div>
  );
}

const loadWorkspace: Loader = () =>
  import("./workspace/ProjectWorkspaceDemo").then((m) => m.ProjectWorkspaceDemo);
const loadToolCall: Loader = () => import("./ToolCallDemo").then((m) => m.ToolCallDemo);
const loadDeployFlow: Loader = () => import("./DeployFlowDemo").then((m) => m.DeployFlowDemo);
const loadForensics: Loader = () =>
  import("./forensics/ForensicsShowcase").then((m) => m.ForensicsShowcase as ComponentType);

export function DeferredWorkspaceDemo() {
  return (
    <Deferred
      load={loadWorkspace}
      label="project workspace concept preview"
      minHeight="min-h-[1800px] sm:min-h-[1700px] md:min-h-[1220px] lg:min-h-[1090px] xl:min-h-[660px]"
    />
  );
}

export function DeferredToolCallDemo() {
  return (
    <Deferred
      load={loadToolCall}
      label="tool call concept preview"
      minHeight="min-h-[1740px] sm:min-h-[1240px] md:min-h-[1120px] lg:min-h-[800px] xl:min-h-[680px]"
    />
  );
}

export function DeferredDeployFlowDemo() {
  return (
    <Deferred
      load={loadDeployFlow}
      label="release concept preview"
      minHeight="min-h-[1470px] sm:min-h-[1280px] md:min-h-[1030px] lg:min-h-[650px] xl:min-h-[570px]"
    />
  );
}

export function DeferredForensicsShowcase() {
  return (
    <Deferred
      load={loadForensics}
      label="forensic readiness concept preview"
      minHeight="min-h-[1340px] sm:min-h-[1240px] md:min-h-[1120px] lg:min-h-[680px]"
    />
  );
}
