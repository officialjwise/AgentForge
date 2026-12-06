"use client";

import { useId, useEffect, useState } from "react";
import { MotionToggle } from "@/components/ui/MotionToggle";
import { PreviewLabel, previewRegionProps } from "@/components/ui/PreviewLabel";
import { useInView } from "@/hooks/useInView";
import { useReducedMotion } from "@/hooks/useReducedMotion";
import { cn } from "@/lib/cn";

type Line =
  | { kind: "cmd"; text: string }
  | { kind: "out"; text: string; tone?: "muted" | "ok" | "warn" | "accent" };

const SCRIPT: Line[] = [
  { kind: "cmd", text: 'forge plan "Add stock reservations with a TTL" --repo acme/inventory' },
  { kind: "out", text: "plan  run_8d41  6 steps  mode=plan  budget=$4.00", tone: "muted" },
  { kind: "out", text: "  1 read SRS-INV-001 and ADR-0004", tone: "muted" },
  { kind: "out", text: "  2 add expires_at migration and expiry worker", tone: "muted" },
  { kind: "out", text: "  3 run tests in sandbox (egress denied)", tone: "muted" },
  { kind: "cmd", text: "forge run run_8d41 --approve-each --output json | jq .status" },
  { kind: "out", text: '"awaiting_approval"  step 4: github.create_pull_request', tone: "warn" },
  { kind: "cmd", text: "forge evidence verify CASE-0192 --offline" },
  {
    kind: "out",
    text: "signatures 214/214 valid  chain intact  1 sequence gap reported",
    tone: "ok",
  },
];

const toneClass = {
  muted: "text-muted",
  ok: "text-success",
  warn: "text-warning",
  accent: "text-accent",
} as const;

/** Typed terminal transcript. Synthetic and labeled; reduced motion shows the final state. */
export function CliDemo({ className }: { className?: string }) {
  const labelId = useId();
  const reduced = useReducedMotion();
  const { ref, inView } = useInView<HTMLDivElement>();
  const [shown, setShown] = useState(SCRIPT.length);
  const [chars, setChars] = useState(0);
  const [userPaused, setUserPaused] = useState(false);
  const canAnimate = !reduced && inView;
  const animate = canAnimate && !userPaused;
  const finished = shown >= SCRIPT.length;

  const [couldAnimate, setCouldAnimate] = useState(canAnimate);

  // Restart the transcript when it scrolls into view; show it complete when it cannot animate.
  if (canAnimate !== couldAnimate) {
    setCouldAnimate(canAnimate);
    setShown(canAnimate ? 0 : SCRIPT.length);
    setChars(0);
  }

  const onToggle = () => {
    if (finished) {
      setShown(0);
      setChars(0);
      setUserPaused(false);
    } else {
      setUserPaused((p) => !p);
    }
  };

  useEffect(() => {
    if (!animate || shown >= SCRIPT.length) return;
    const line = SCRIPT[shown]!;
    if (line.kind === "cmd" && chars < line.text.length) {
      const id = window.setTimeout(() => setChars((c) => c + 2), 22);
      return () => window.clearTimeout(id);
    }
    const id = window.setTimeout(
      () => {
        setShown((s) => s + 1);
        setChars(0);
      },
      line.kind === "cmd" ? 380 : 140,
    );
    return () => window.clearTimeout(id);
  }, [animate, shown, chars]);

  return (
    <div
      ref={ref}
      {...previewRegionProps("Forge CLI terminal", labelId)}
      className={cn("window flex flex-col", className)}
    >
      <div className="flex items-center justify-between gap-3 border-b border-line px-4 py-2.5">
        <div className="flex items-center gap-1.5" aria-hidden="true">
          <span className="size-2.5 rounded-full bg-surface-3" />
          <span className="size-2.5 rounded-full bg-surface-3" />
          <span className="size-2.5 rounded-full bg-surface-3" />
        </div>
        <div className="flex items-center gap-3">
          {reduced ? null : (
            <MotionToggle
              state={finished ? "finished" : userPaused ? "paused" : "playing"}
              subject="terminal demo"
              onToggle={onToggle}
            />
          )}
          <PreviewLabel kind="illustrative-demo" id={labelId} />
        </div>
      </div>
      <div
        aria-hidden="true"
        className="min-h-[268px] flex-1 overflow-hidden px-4 py-4 font-mono text-[12px] leading-[1.75] sm:text-[12.5px]"
      >
        {SCRIPT.map((line, i) => {
          if (i > shown) return null;
          const typing = i === shown;
          if (line.kind === "cmd") {
            const text = typing ? line.text.slice(0, chars) : line.text;
            return (
              <p key={i} className={cn("whitespace-pre-wrap break-words text-fg", i > 0 && "mt-2")}>
                <span className="text-accent select-none">❯ </span>
                {text}
                {typing ? (
                  <span className="ml-px inline-block h-[1.1em] w-[7px] translate-y-[3px] animate-caret bg-fg/80" />
                ) : null}
              </p>
            );
          }
          if (typing) return null;
          return (
            <p
              key={i}
              className={cn("whitespace-pre-wrap break-words", toneClass[line.tone ?? "muted"])}
            >
              {line.text}
            </p>
          );
        })}
      </div>
      <p className="sr-only">
        Illustrative terminal transcript: planning a task with the planned Forge CLI, running it
        with approval for each consequential step, and verifying a case offline. Synthetic data.
      </p>
    </div>
  );
}
