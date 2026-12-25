/**
 * State S2: an account change happens at the identity provider. `GET /api/v1/auth/login?action=…`
 * sends the person there, and the return address carries `action` and `action_status`
 * (`completed`, `cancelled`, `failed`). These are the actions main's contract lists.
 */
export const ACCOUNT_ACTIONS = {
  update_email: { start: "Change email address", noun: "your email address", done: "was changed" },
  update_profile: { start: "Change your name", noun: "your name", done: "was changed" },
  update_password: { start: "Change password", noun: "your password", done: "was changed" },
  add_authenticator: {
    start: "Add an authenticator app",
    noun: "an authenticator app",
    done: "was added",
  },
  add_passkey: { start: "Add a passkey or security key", noun: "a passkey", done: "was added" },
  replace_recovery_codes: {
    start: "Replace recovery codes",
    noun: "your recovery codes",
    done: "were replaced",
  },
  link_google: { start: "Link Google", noun: "Google", done: "was linked" },
  link_github: { start: "Link GitHub", noun: "GitHub", done: "was linked" },
} as const;
export type AccountAction = keyof typeof ACCOUNT_ACTIONS;
export type AccountActionStatus = "completed" | "cancelled" | "failed";

const upper = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** What the page says on return, or null when the address carries no known action. */
export function accountActionResult(
  action: string | null,
  status: string | null,
): { tone: "success" | "info" | "warning"; title: string; message: string } | null {
  if (!action || !Object.hasOwn(ACCOUNT_ACTIONS, action)) return null;
  const a = ACCOUNT_ACTIONS[action as AccountAction];
  switch (status) {
    case "completed":
      return {
        tone: "success",
        title: `${upper(a.noun)} ${a.done}`,
        message: "The change was made at your identity provider.",
      };
    case "cancelled":
      return {
        tone: "info",
        title: "Nothing changed",
        message: `You cancelled at the identity provider; ${a.noun} stays as it was.`,
      };
    case "failed":
      return {
        tone: "warning",
        title: "The change didn’t complete",
        message: `The identity provider couldn’t finish it, so ${a.noun} stays as it was. You can try again.`,
      };
    default:
      return null;
  }
}
