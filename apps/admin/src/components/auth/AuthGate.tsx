"use client";

import { ADMIN_MODE } from "@/lib/mode";
import { PREVIEW_ENABLED } from "@/preview/runtime";
import { AuthFlow } from "@/screens";
import { LiveAuth } from "../live/LiveAuth";
import type { FlowId } from "./flows";

/** The walkthroughs exist only in the fixture preview; the integrated build has the real pages. */
export function AuthGate({
  flow,
  returnTo,
  error,
}: {
  flow: FlowId;
  /** The `return` and `error` that the administration API adds to /auth/sign-in. */
  returnTo?: string;
  error?: string;
}) {
  if (ADMIN_MODE !== "fixture-preview" || !PREVIEW_ENABLED)
    return <LiveAuth flow={flow} returnTo={returnTo} error={error} />;
  return <AuthFlow flow={flow} />;
}
