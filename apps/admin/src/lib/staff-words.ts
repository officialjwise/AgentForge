import { CONSOLE_ROLE, type StaffRole } from "@/api/roles";
import type { StaffMemberDetail } from "@/api/staff";
import { ROLES } from "@/domain/roles";

/** The words for members of staff. What this console does not know is shown as the API wrote it. */

export const roleName = (role: StaffRole) =>
  Object.hasOwn(CONSOLE_ROLE, role) ? ROLES[CONSOLE_ROLE[role]].label : role;

const ORIGIN: Record<StaffMemberDetail["roles"][number]["origin"], string> = {
  api: "Given in the console",
  bootstrap: "From the first set-up",
  recovery: "From a recovery",
};
export const originWords = (origin: string) =>
  Object.hasOwn(ORIGIN, origin) ? ORIGIN[origin as keyof typeof ORIGIN] : origin;

const ACCOUNT: Record<StaffMemberDetail["account"], string> = {
  ready: "Ready",
  being_prepared: "Being prepared at the sign-in service",
  failed: "The sign-in service could not prepare it",
};
export const accountWords = (account: string) =>
  Object.hasOwn(ACCOUNT, account) ? ACCOUNT[account as keyof typeof ACCOUNT] : account;

const AUTHENTICATOR: Record<StaffMemberDetail["authenticators"][number]["kind"], string> = {
  passkey: "Passkey",
  authenticator_app: "Authenticator app",
};
export const authenticatorWords = (kind: string) =>
  Object.hasOwn(AUTHENTICATOR, kind) ? AUTHENTICATOR[kind as keyof typeof AUTHENTICATOR] : kind;
