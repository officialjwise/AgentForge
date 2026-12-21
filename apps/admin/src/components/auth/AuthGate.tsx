"use client";

import { ADMIN_MODE } from "@/lib/mode";
import { PREVIEW_ENABLED } from "@/preview/runtime";
import { AuthFlow } from "./AuthFlow";
import type { FlowId } from "./flows";
import { IntegratedUnavailable } from "./IntegratedUnavailable";

/** Walkthroughs exist only in the fixture preview; an integrated build shows the unavailable state. */
export function AuthGate({ flow }: { flow: FlowId }) {
  if (ADMIN_MODE !== "fixture-preview" || !PREVIEW_ENABLED) return <IntegratedUnavailable />;
  return <AuthFlow flow={flow} />;
}
