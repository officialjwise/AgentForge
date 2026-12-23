/** The signed-out screens of the preview. A plain module so server route files can read it. */
export const AUTH_STEPS = [
  "sign-in",
  "sign-up",
  "verify-email",
  "recover",
  "mfa",
  "mfa-recovery",
  "invitation",
  "select-organization",
  "create-organization",
  "access-denied",
  "session-expired",
  "signed-out",
  "connect-provider",
] as const;
export type AuthStep = (typeof AUTH_STEPS)[number];

export const AUTH_TITLES: Record<AuthStep, string> = {
  "sign-in": "Sign in",
  "sign-up": "Create your account",
  "verify-email": "Verify your email",
  recover: "Recover your account",
  mfa: "Second sign-in step",
  "mfa-recovery": "Lost your second factor",
  invitation: "Invitation",
  "select-organization": "Choose an organization",
  "create-organization": "Create an organization",
  "access-denied": "Access denied",
  "session-expired": "Session expired",
  "signed-out": "Signed out",
  "connect-provider": "Connect a sign-in method",
};
