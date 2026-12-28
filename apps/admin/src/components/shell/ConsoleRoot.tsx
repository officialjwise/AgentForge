"use client";

import type { ReactNode } from "react";
import { ADMIN_MODE } from "@/lib/mode";
import { PREVIEW_ENABLED } from "@/preview/runtime";
import { PreviewConsole } from "@/screens";
import { LiveConsole } from "../live/LiveConsole";

/**
 * The console's gate. The integrated build renders the live console, which asks the administration
 * API who is signed in; the fixture preview renders its own console, which lives behind @/screens.
 */
export function ConsoleRoot({ children }: { children: ReactNode }) {
  if (ADMIN_MODE !== "fixture-preview" || !PREVIEW_ENABLED) return <LiveConsole />;
  return <PreviewConsole>{children}</PreviewConsole>;
}
