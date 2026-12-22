"use client";

import { useSyncExternalStore } from "react";
import { PHONE_MAX, TABLET_MAX } from "@/lib/prefs";

/** The viewport band the shell is laid out for. Server render assumes a desktop. */
export type ViewportBand = "phone" | "tablet" | "desktop";

const PHONE = `(max-width: ${PHONE_MAX}px)`;
const TABLET = `(min-width: ${PHONE_MAX + 0.02}px) and (max-width: ${TABLET_MAX}px)`;

function read(): ViewportBand {
  if (window.matchMedia(PHONE).matches) return "phone";
  if (window.matchMedia(TABLET).matches) return "tablet";
  return "desktop";
}

function subscribe(listener: () => void): () => void {
  const queries = [window.matchMedia(PHONE), window.matchMedia(TABLET)];
  queries.forEach((q) => q.addEventListener("change", listener));
  return () => queries.forEach((q) => q.removeEventListener("change", listener));
}

export function useViewportBand(): ViewportBand {
  return useSyncExternalStore(subscribe, read, () => "desktop");
}
