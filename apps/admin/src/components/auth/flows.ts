import {
  Clock,
  Fingerprint,
  LifeBuoy,
  LogIn,
  LogOut,
  ShieldBan,
  ShieldOff,
  Sparkles,
  type LucideIcon,
} from "lucide-react";

/** The staff authentication walkthroughs of the fixture preview. */
export const FLOWS = [
  "sign-in",
  "step-up",
  "expired",
  "denied",
  "suspended",
  "signed-out",
  "bootstrap",
  "recovery",
] as const;
export type FlowId = (typeof FLOWS)[number];

/**
 * The pages the integrated build has. The administration API and the hosted sign-in pages lead to
 * both, so their addresses do not change. The other flows happen at the identity provider or in a
 * terminal, and have no page of their own here.
 */
export const LIVE_FLOWS = ["sign-in", "signed-out"] as const satisfies readonly FlowId[];

export const FLOW_META: Record<FlowId, { title: string; summary: string; icon: LucideIcon }> = {
  "sign-in": {
    title: "Sign in",
    summary:
      "Staff realm sign-in through the identity provider, with a second factor. No credential field exists in the console.",
    icon: LogIn,
  },
  "step-up": {
    title: "Step-up",
    summary: "Re-authentication before a sensitive action, bound to that action only.",
    icon: Fingerprint,
  },
  expired: {
    title: "Session expired",
    summary: "Idle or absolute session end. Server-side proposals are kept; open dialogs are not.",
    icon: Clock,
  },
  denied: {
    title: "Access denied",
    summary: "An account without a staff role, or a customer account, reaching the console.",
    icon: ShieldBan,
  },
  suspended: {
    title: "Account suspended",
    summary: "A suspended staff principal: sessions revoked, reinstatement is governed.",
    icon: ShieldOff,
  },
  "signed-out": {
    title: "Signed out",
    summary: "Session ended by the person; tokens revoked and the staff cookie cleared.",
    icon: LogOut,
  },
  bootstrap: {
    title: "Owner bootstrap",
    summary: "The one-time ceremony that creates the first Platform Owner.",
    icon: Sparkles,
  },
  recovery: {
    title: "Owner recovery",
    summary: "Governed recovery from a trust anchor outside the console and its cloud account.",
    icon: LifeBuoy,
  },
};
