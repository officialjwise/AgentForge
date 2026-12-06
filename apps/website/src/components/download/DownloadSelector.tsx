"use client";

import { Apple, Ban, Monitor, Terminal } from "lucide-react";
import { useId, useState, useSyncExternalStore } from "react";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { channels, platforms, products } from "@/content/downloads";
import { cn } from "@/lib/cn";

const osIcon = { macOS: Apple, Windows: Monitor, Linux: Terminal } as const;

function detectPlatform(): string | null {
  if (typeof navigator === "undefined") return null;
  const ua = navigator.userAgent;
  // Browsers freeze the macOS user agent at "Intel Mac OS X" on every chip, and Windows on Arm
  // reports x64, so the architecture is a guess for both. The legend tells the visitor to confirm.
  if (/Mac/i.test(ua)) return "macos-arm64";
  if (/Windows/i.test(ua)) return "windows-x64";
  if (/Linux/i.test(ua) && !/Android/i.test(ua))
    return /aarch64|arm64/i.test(ua) ? "linux-arm64" : "linux-x64";
  return null;
}

const noopSubscribe = () => () => {};

/**
 * Platform, product and channel selection with an honest unavailable state. Detection runs only
 * in the browser from the user agent string; nothing is sent anywhere.
 */
export function DownloadSelector() {
  const detected = useSyncExternalStore(noopSubscribe, detectPlatform, () => null);
  const [chosenPlatform, setPlatformId] = useState<string | null>(null);
  const [productId, setProductId] = useState<string>("ide");
  const [channelId, setChannelId] = useState<string>("stable");
  const groupId = useId();
  const platformId = chosenPlatform ?? detected ?? "macos-arm64";

  const platform = platforms.find((p) => p.id === platformId) ?? platforms[0]!;
  const product = products.find((p) => p.id === productId) ?? products[0];

  return (
    <div className="panel overflow-hidden">
      <div className="grid lg:grid-cols-[minmax(0,1.2fr)_minmax(0,0.8fr)]">
        <div className="border-b border-line p-5 sm:p-7 lg:border-r lg:border-b-0">
          <fieldset>
            <legend className="text-sm font-medium text-fg">Product</legend>
            <div className="mt-3 grid gap-2 sm:grid-cols-3">
              {products.map((p) => (
                <label
                  key={p.id}
                  className={cn(
                    "cursor-pointer rounded-xl border px-4 py-3 transition-colors has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-[var(--af-color-border-focus)]",
                    productId === p.id
                      ? "border-accent bg-accent-soft"
                      : "border-line bg-surface-1 hover:border-line-strong",
                  )}
                >
                  <input
                    type="radio"
                    name={`${groupId}-product`}
                    value={p.id}
                    checked={productId === p.id}
                    onChange={() => setProductId(p.id)}
                    className="sr-only"
                  />
                  <span className="block text-sm font-medium text-fg">{p.name}</span>
                  <span className="mt-0.5 block text-[12.5px] leading-snug text-muted">
                    {p.detail}
                  </span>
                </label>
              ))}
            </div>
          </fieldset>

          <fieldset className="mt-7">
            <legend className="text-sm font-medium text-fg">
              Platform
              {detected && !chosenPlatform ? (
                <span className="ml-2 font-normal text-subtle">
                  {detected.startsWith("linux-")
                    ? "(preselected from your browser)"
                    : "(operating system preselected from your browser; confirm the processor type, which browsers do not report reliably)"}
                </span>
              ) : null}
            </legend>
            <div className="mt-3 grid gap-2 sm:grid-cols-2">
              {platforms.map((p) => {
                const Icon = osIcon[p.os];
                return (
                  <label
                    key={p.id}
                    className={cn(
                      "flex cursor-pointer items-center gap-3 rounded-xl border px-4 py-3 transition-colors has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-[var(--af-color-border-focus)]",
                      platformId === p.id
                        ? "border-accent bg-accent-soft"
                        : "border-line bg-surface-1 hover:border-line-strong",
                    )}
                  >
                    <input
                      type="radio"
                      name={`${groupId}-platform`}
                      value={p.id}
                      checked={platformId === p.id}
                      onChange={() => setPlatformId(p.id)}
                      className="sr-only"
                    />
                    <Icon
                      aria-hidden="true"
                      className="size-4 shrink-0 text-muted"
                      strokeWidth={1.7}
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm text-fg">{p.label}</span>
                      <span className="block text-[12px] text-muted">{p.formats}</span>
                    </span>
                  </label>
                );
              })}
            </div>
          </fieldset>

          <fieldset className="mt-7">
            <legend className="text-sm font-medium text-fg">Release channel</legend>
            <div className="mt-3 inline-flex rounded-full border border-line bg-surface-1 p-1">
              {channels.map((c) => (
                <label
                  key={c.id}
                  className={cn(
                    "cursor-pointer rounded-full px-4 py-1.5 text-[13px] transition-colors has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-[var(--af-color-border-focus)]",
                    channelId === c.id ? "bg-surface-3 text-fg" : "text-muted hover:text-fg",
                  )}
                >
                  <input
                    type="radio"
                    name={`${groupId}-channel`}
                    value={c.id}
                    checked={channelId === c.id}
                    onChange={() => setChannelId(c.id)}
                    className="sr-only"
                  />
                  {c.name}
                </label>
              ))}
            </div>
          </fieldset>
        </div>

        <div className="flex flex-col bg-bg-raised/60 p-5 sm:p-7" aria-live="polite">
          <p className="text-eyebrow">Your selection</p>
          <p className="mt-3 text-xl text-fg">{product.name}</p>
          <p className="mt-1 text-sm text-muted">
            {platform.label} · {channels.find((c) => c.id === channelId)?.name} channel
          </p>
          <StatusBadge
            status={platform.status}
            label="Not yet available"
            className="mt-4 self-start"
          />
          <p className="mt-4 text-sm leading-relaxed text-muted">{platform.note}</p>
          <div className="mt-auto pt-8">
            <button
              type="button"
              disabled
              className="inline-flex h-11 w-full cursor-not-allowed items-center justify-center gap-2 rounded-full border border-line-strong bg-surface-2 text-[14px] text-muted"
            >
              <Ban aria-hidden="true" className="size-4" />
              Download unavailable
            </button>
            <p className="mt-3 text-[12.5px] leading-relaxed text-subtle">
              No build of any AgentForge product exists yet. This button stays disabled until a
              signed, tested release is published for this platform.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
