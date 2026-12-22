"use client";

import type { ReactNode } from "react";
import { ADMIN_MODE } from "@/lib/mode";
import { PREVIEW_ENABLED } from "@/preview/runtime";
import { PreviewConsole } from "@/screens";
import { IntegratedUnavailable } from "../auth/IntegratedUnavailable";

/**
 * The console's gate. The integrated build renders the unavailable state; the fixture preview
 * renders its console, which lives behind @/screens.
 */
export function ConsoleRoot({ children }: { children: ReactNode }) {
  if (ADMIN_MODE !== "fixture-preview" || !PREVIEW_ENABLED) return <IntegratedUnavailable />;
  return <PreviewConsole>{children}</PreviewConsole>;
}
